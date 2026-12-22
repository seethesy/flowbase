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
import type { Lead } from "../../../shared/leads";
import type { ProposalDetail } from "../../../shared/proposals";
import type { BeoView } from "../../../shared/beo";

// The lead is the one source for its proposals' client, salesperson and
// status: a proposal has no status of its own. An event's BEO writes its guest count back to the event.
// Synthetic people and records only.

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
const newLead = async () => {
  const owner = await newClient("Juniper & Co.");
  const lead = await sam.send<Lead>("POST", "/api/leads", {
    name: "Jordan Example", source: "Phone", eventName: "Fall gala", eventDate: "2027-03-14", guestCount: 80,
  }, 201);
  return sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { clientId: owner.id });
};
const newProposal = (lead: Lead, title = "Gala dinner") =>
  sam.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title }, 201);
const proposal = (id: string) => sam.send<ProposalDetail>("GET", `/api/proposals/${id}`);
const record = (id: string) => sam.send<Lead>("GET", `/api/leads/${id}`);
const setStatus = (lead: Lead, status: string, reason = "") =>
  admin.send<Lead>("POST", `/api/leads/${lead.id}/status`, { status, reason, override: true });
const statusRows = (leadId: string) =>
  db.select().from(schema.leadStatusHistory).where(eq(schema.leadStatusHistory.leadId, leadId));
const stageRows = (proposalId: string) =>
  db.select().from(schema.proposalStageHistory).where(eq(schema.proposalStageHistory.proposalId, proposalId));

describe("pipeline sync", () => {
  it("shows a lead's new client on its proposals", async () => {
    const lead = await newLead();
    const first = await newProposal(lead);
    const other = await newClient("Maple Studio");
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { clientId: other.id });
    expect((await proposal(first.id)).clientId).toBe(other.id);
    // A proposal always takes the lead's client, even when written directly.
    await db.update(schema.proposals).set({ clientId: null }).where(eq(schema.proposals.id, first.id));
    expect((await proposal(first.id)).clientId).toBe(other.id);
  });

  it("writes a proposal's salesperson to the lead, and every proposal follows", async () => {
    const lead = await newLead();
    const first = await newProposal(lead, "Plated");
    const second = await newProposal(lead, "Buffet");
    await admin.send("PUT", `/api/proposals/${first.id}`, { title: "Plated", assignedSalespersonId: people.sue });
    expect((await admin.send<Lead>("GET", `/api/leads/${lead.id}`)).assignedSalespersonId).toBe(people.sue);
    expect((await admin.send<ProposalDetail>("GET", `/api/proposals/${second.id}`)).assignedSalesperson?.id).toBe(people.sue);
  });

  it("writes a proposal's salesperson to the lead's event too, Canceled or not", async () => {
    await db.insert(schema.users).values({ id: people.sue, email: "sue@pipeline-sync.example", name: "Sue Seller", role: "salesperson", mobile: "2025550172", status: "active" }).onConflictDoNothing();
    const lead = await newLead();
    const first = await newProposal(lead);
    await setStatus(lead, "closing");
    const eventId = (await record(lead.id)).event!.id;
    const sellerOf = async () =>
      (await db.select({ id: schema.events.assignedSalespersonId }).from(schema.events).where(eq(schema.events.id, eventId)))[0].id;
    expect(await sellerOf()).toBe(people.sam);
    await admin.send("PUT", `/api/proposals/${first.id}`, { title: first.title, assignedSalespersonId: people.sue });
    expect(await sellerOf()).toBe(people.sue);
    // First on the event, as on the lead; the others stay behind them.
    const onEvent = await db.select({ userId: schema.eventSalespeople.userId }).from(schema.eventSalespeople)
      .where(eq(schema.eventSalespeople.eventId, eventId)).orderBy(schema.eventSalespeople.position);
    const onLead = await db.select({ userId: schema.leadSalespeople.userId }).from(schema.leadSalespeople)
      .where(eq(schema.leadSalespeople.leadId, lead.id)).orderBy(schema.leadSalespeople.position);
    expect(onEvent).toEqual([{ userId: people.sue }, { userId: people.sam }]);
    expect(onEvent).toEqual(onLead);

    // Back before Closing the event is Canceled and still shares the lead's list.
    await setStatus(lead, "negotiation");
    await admin.send("PUT", `/api/proposals/${first.id}`, { title: first.title, assignedSalespersonId: people.sam });
    expect((await record(lead.id)).assignedSalespersonId).toBe(people.sam);
    expect(await sellerOf()).toBe(people.sam);
  });

  it("moves the proposals to the salesperson a manager assigns the lead to", async () => {
    const lead = await newLead();
    const first = await newProposal(lead);
    expect(lead.assignedSalespersonId).toBe(people.sam);
    await db.insert(schema.users).values({ id: people.sue, email: "sue@pipeline-sync.example", name: "Sue Seller", role: "salesperson", mobile: "2025550172", status: "active" }).onConflictDoNothing();
    const moved = await admin.send<Lead>("POST", `/api/leads/${lead.id}/assign`, { assignedSalespersonId: people.sue });
    expect(moved.assignedSalespersonId).toBe(people.sue);
    expect((await admin.send<ProposalDetail>("GET", `/api/proposals/${first.id}`)).assignedSalesperson?.id).toBe(people.sue);
  });

  it("updates the event from the BEO editor's guest count", async () => {
    const owner = await newClient("Juniper & Co.");
    const event = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Fall gala", date: "2027-03-14", startTime: "18:00", clientId: owner.id, guestCount: 80,
    }, 201);
    await admin.send("POST", `/api/events/${event.id}/beo`, undefined, 201);
    const beo = await admin.send<BeoView>("PATCH", `/api/events/${event.id}/beo`, { guestCount: 120 });
    expect(beo.content.summary.guestCount).toBe(120);
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).guestCount).toBe(120);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, event.id));
    expect(audit.some((row) => JSON.stringify(row.changes).includes("120"))).toBe(true);
  });

  it("shows every proposal at its lead's status, and changes nothing on them when it moves", async () => {
    const lead = await newLead();
    const older = await newProposal(lead, "Plated");
    const newer = await newProposal(lead, "Buffet");
    const stored = () => db.select().from(schema.proposals).where(eq(schema.proposals.leadId, lead.id)).orderBy(schema.proposals.createdAt);
    const before = await stored();
    for (const [status, reason] of [["negotiation", ""], ["closing", ""], ["lost", "Went with another caterer"]]) {
      await setStatus(lead, status, reason);
      for (const { id } of [older, newer]) expect((await proposal(id)).leadStatus).toBe(status);
    }
    expect(await stored()).toEqual(before);
    for (const { id } of [older, newer]) expect(await stageRows(id)).toEqual([]);
    expect((await record(lead.id)).lostReason).toBe("Went with another caterer");
    // One row for each of the lead's changes.
    expect((await statusRows(lead.id)).map((row) => row.toStatus).filter((status) => ["negotiation", "closing", "lost"].includes(status)).sort())
      .toEqual(["closing", "lost", "negotiation"]);
  });

  it("keeps the statuses a proposal had while proposals had their own, readable in its history", async () => {
    const lead = await newLead();
    const first = await newProposal(lead);
    // Stored by the time a proposal had a status: not the lead's now.
    await db.update(schema.proposals).set({ stage: "closed", lostReason: "", sentAt: new Date("2026-11-01T12:00:00Z"), sentMethod: "email" }).where(eq(schema.proposals.id, first.id));
    await db.insert(schema.proposalStageHistory).values([
      { proposalId: first.id, fromStage: null, toStage: "p_creation", reason: "", manual: false, createdBy: people.sam, createdAt: new Date("2026-10-01T12:00:00Z") },
      { proposalId: first.id, fromStage: "p_creation", toStage: "p_sent", reason: "By email", manual: true, createdBy: people.sam, createdAt: new Date("2026-11-01T12:00:00Z") },
    ]);
    const status = (await record(lead.id)).status;
    const detail = await proposal(first.id);
    expect(detail).toMatchObject({ leadStatus: status, sentAt: "2026-11-01T12:00:00.000Z", sentMethod: "email" });
    expect(detail).not.toHaveProperty("stage");
    expect(detail.history).toMatchObject([
      { from: "p_creation", to: "p_sent", reason: "By email" },
      { from: null, to: "p_creation" },
    ]);
    // Reading it, and moving the lead, leave the old record as it is.
    await setStatus(lead, "negotiation");
    expect(await stageRows(first.id)).toHaveLength(2);
    expect((await record(lead.id)).status).toBe("negotiation");
  });
});
