import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { ProposalDetail } from "../../../shared/proposals";
import type { BeoView } from "../../../shared/beo";

// The Events record is the one source for its client, salesperson
// and guest count, and its status and its proposals' stages move together,
// both ways, without looping. Synthetic people and records only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c3950000-0000-4000-8000-000000000001",
  sam: "c3950000-0000-4000-8000-000000000002",
  sue: "c3950000-0000-4000-8000-000000000003",
};
const as = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = as(people.admin, "admin");
const sam = as(people.sam, "salesperson");

const tables = sql`truncate table marketing_orders, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, approval_requests, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, ingest_receipts, jobs cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const newClient = (name: string) => sam.send<Client>("POST", "/api/clients", { name, kind: "organization", contacts: [] }, 201);
const newEvent = async () => {
  const owner = await newClient("Juniper & Co.");
  return sam.send<FlowEvent>("POST", "/api/events", {
    title: "Fall gala", date: "2027-03-14", startTime: "18:00", clientId: owner.id, guestCount: 80,
  }, 201);
};
const newProposal = (event: FlowEvent, title = "Gala dinner") =>
  sam.send<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title }, 201);
const proposal = (id: string) => sam.send<ProposalDetail>("GET", `/api/proposals/${id}`);
const record = (id: string) => sam.send<FlowEvent>("GET", `/api/events/${id}`);
const setStatus = (event: FlowEvent, status: string, reason = "") =>
  admin.send<FlowEvent>("POST", `/api/events/${event.id}/status`, { status, reason });
const moveProposal = (id: string, stage: string, reason = "") =>
  sam.send<ProposalDetail>("POST", `/api/proposals/${id}/stage`, { stage, reason });
const statusRows = (eventId: string) =>
  db.select().from(schema.eventStatusHistory).where(eq(schema.eventStatusHistory.eventId, eventId));
const stageRows = (proposalId: string) =>
  db.select().from(schema.proposalStageHistory).where(eq(schema.proposalStageHistory.proposalId, proposalId));

describe("pipeline sync", () => {
  it("shows a new client on the event's proposals and BEO", async () => {
    const event = await newEvent();
    const first = await newProposal(event);
    await admin.send("POST", `/api/events/${event.id}/beo`, undefined, 201);
    const other = await newClient("Maple Studio");
    await sam.send<FlowEvent>("PUT", `/api/events/${event.id}`, {
      title: "Fall gala", date: "2027-03-14", startTime: "18:00", clientId: other.id, guestCount: 80, updatedAt: event.updatedAt,
    });
    expect((await proposal(first.id)).clientId).toBe(other.id);
    const beo = await admin.send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(beo.content.event.client).toBe("Maple Studio");
    // A proposal always takes the record's client, even when written directly.
    await db.update(schema.proposals).set({ clientId: null }).where(eq(schema.proposals.id, first.id));
    expect((await proposal(first.id)).clientId).toBe(other.id);
  });

  it("writes a proposal's salesperson to the record, and every proposal follows", async () => {
    const event = await newEvent();
    const first = await newProposal(event, "Plated");
    const second = await newProposal(event, "Buffet");
    await admin.send("PUT", `/api/proposals/${first.id}`, { title: "Plated", notes: "", assignedSalespersonId: people.sue });
    expect((await admin.send<FlowEvent>("GET", `/api/events/${event.id}`)).assignedSalespersonId).toBe(people.sue);
    expect((await admin.send<ProposalDetail>("GET", `/api/proposals/${second.id}`)).assignedSalesperson?.id).toBe(people.sue);
  });

  // Event details' Edit sends the salesperson with the
  // rest of the card. A salesperson's crafted change is ignored; a manager's
  // saves, the proposals follow, and null clears it.
  it("changes the salesperson only for a manager whose scope is every event", async () => {
    const event = await newEvent();
    const first = await newProposal(event);
    const fields = { title: "Fall gala", date: "2027-03-14", startTime: "18:00", clientId: event.client?.id ?? null, guestCount: 80 };
    const crafted = await sam.send<FlowEvent>("PUT", `/api/events/${event.id}`, { ...fields, assignedSalespersonId: people.sue, updatedAt: event.updatedAt });
    expect(crafted.assignedSalespersonId).toBe(people.sam);
    const moved = await admin.send<FlowEvent>("PUT", `/api/events/${event.id}`, { ...fields, assignedSalespersonId: people.sue, updatedAt: crafted.updatedAt });
    expect(moved.assignedSalespersonId).toBe(people.sue);
    expect((await admin.send<ProposalDetail>("GET", `/api/proposals/${first.id}`)).assignedSalesperson?.id).toBe(people.sue);
    const cleared = await admin.send<FlowEvent>("PUT", `/api/events/${event.id}`, { ...fields, assignedSalespersonId: null, updatedAt: moved.updatedAt });
    expect(cleared.assignedSalespersonId).toBeNull();
  });

  it("updates the record from the BEO editor's guest count", async () => {
    const event = await newEvent();
    await admin.send("POST", `/api/events/${event.id}/beo`, undefined, 201);
    const beo = await admin.send<BeoView>("PATCH", `/api/events/${event.id}/beo`, { guestCount: 120 });
    expect(beo.content.summary.guestCount).toBe(120);
    expect((await record(event.id)).guestCount).toBe(120);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, event.id));
    expect(audit.some((row) => JSON.stringify(row.changes).includes("120"))).toBe(true);
  });

  it("moves the open proposal with the record and the record with the proposal", async () => {
    const event = await newEvent();
    const first = await newProposal(event);
    await moveProposal(first.id, "negotiation");
    expect((await record(event.id)).status).toBe("negotiation");
    const eventRowsBefore = (await statusRows(event.id)).length;
    const stageRowsBefore = (await stageRows(first.id)).length;
    await setStatus(event, "closing");
    expect((await proposal(first.id)).stage).toBe("closing");
    // One row on each side for the change, none bounced back.
    const eventRows = await statusRows(event.id);
    const proposalRows = await stageRows(first.id);
    expect(eventRows).toHaveLength(eventRowsBefore + 1);
    expect(proposalRows).toHaveLength(stageRowsBefore + 1);
    expect(proposalRows.find((row) => row.toStage === "closing")).toMatchObject({ reason: "Synced from event", manual: false });
    // Moving the proposal back moves the record back, once.
    await moveProposal(first.id, "negotiation");
    expect((await record(event.id)).status).toBe("negotiation");
    expect(await statusRows(event.id)).toHaveLength(eventRowsBefore + 2);
    expect(await stageRows(first.id)).toHaveLength(stageRowsBefore + 2);
    expect((await statusRows(event.id)).some((row) => row.toStatus === "negotiation" && row.reason === "Synced from proposal")).toBe(true);
  });

  it("moves only the primary proposal: the most recently created open one", async () => {
    const event = await newEvent();
    const older = await newProposal(event, "Plated");
    const newer = await newProposal(event, "Buffet");
    // Editing the older one doesn't make it the primary one.
    await sam.send("PUT", `/api/proposals/${older.id}`, { title: "Plated dinner", notes: "" });
    await setStatus(event, "negotiation");
    expect((await proposal(newer.id)).stage).toBe("negotiation");
    expect((await proposal(older.id)).stage).toBe("p_creation");
  });

  it("marks open proposals Lost with the record's reason", async () => {
    const event = await newEvent();
    const first = await newProposal(event, "Plated");
    const second = await newProposal(event, "Buffet");
    await setStatus(event, "lost", "Went with another caterer");
    for (const id of [first.id, second.id]) {
      const detail = await proposal(id);
      expect(detail).toMatchObject({ stage: "lost", lostReason: "Went with another caterer" });
      expect(detail.history[0]).toMatchObject({ to: "lost", reason: "Synced from event", manual: false });
    }
    // The record changed once: no row bounced back from the proposals.
    expect((await statusRows(event.id)).filter((row) => row.toStatus === "lost")).toHaveLength(1);
  });

  it("moves the primary proposal to P Sent and Closed when the record is moved there by hand", async () => {
    const event = await newEvent();
    const first = await newProposal(event);
    await setStatus(event, "p_sent");
    expect((await proposal(first.id)).stage).toBe("p_sent");
    await setStatus(event, "closed");
    const detail = await proposal(first.id);
    expect(detail.stage).toBe("closed");
    expect(detail.history[0]).toMatchObject({ to: "closed", reason: "Synced from event", manual: false });
    // Nothing bounced back to the record.
    expect((await statusRows(event.id)).filter((row) => row.toStatus === "closed")).toHaveLength(1);
  });
});
