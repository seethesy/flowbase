import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createLead } from "../../../worker/records/leads/leads";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { Client, FlowEvent, InternalArchive } from "../../../shared/core-records";
import type { HistoryEntry } from "../../../shared/audit";
import type { Lead } from "../../../shared/leads";

// Internal events: no client and no sales side, three statuses
// (Scheduled, Done, Canceled stored as Closed, Finished, Lost), off Leads,
// Pipeline and Sales and never flagged. Turning Internal on archives the
// event's sales records after the app's confirm.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const adminId = "a7750000-0000-4000-8000-000000000001";
const actor: Actor = { userId: adminId, role: "admin", employmentType: "full_time" };
const app = createApp({ withDb, resolveActor: async () => actor });
const call = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  }, env);
const json = async <T>(method: string, path: string, body?: unknown, status = method === "POST" ? 201 : 200) => {
  const response = await call(method, path, body);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
};

const newClient = () => json<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] });
const newEvent = (body: Record<string, unknown> = {}) =>
  json<FlowEvent>("POST", "/api/events", { title: "Staff training", date: "2026-12-12", startTime: "09:00", ...body });
const getEvent = (id: string) => json<FlowEvent>("GET", `/api/events/${id}`);
// The Edit save: the event's own fields with the changes.
const save = async (id: string, changes: Record<string, unknown>) => {
  const event = await getEvent(id);
  return call("PUT", `/api/events/${id}`, {
    title: event.title,
    date: event.date,
    startTime: event.startTime,
    endTime: event.endTime,
    clientId: event.client?.id ?? null,
    pocContactId: event.pocContactId,
    ...changes,
    updatedAt: event.updatedAt,
  });
};
const leadIds = async (query = "") => (await json<Lead[]>("GET", `/api/leads${query}`)).map((lead) => lead.id);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, truck_assignments, event_planning_outputs, pull_list_lines, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_warning_dismissals, lead_duplicates, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  await db.insert(schema.users).values({
    id: adminId,
    email: "admin@internal-events.example",
    name: "Admin",
    role: "admin",
    mobile: "2025557750",
    status: "active" as const,
  }).onConflictDoUpdate({ target: schema.users.id, set: { role: sql`excluded.role`, status: "active", archivedAt: null } });
});
afterAll(async () => {
  await client.end();
});

describe("creating an internal event", () => {
  it("starts at Scheduled with no client, and refuses one", async () => {
    const event = await newEvent({ internal: true, status: "inquiry" });
    expect(event).toMatchObject({ internal: true, status: "closed", client: null });
    const owner = await newClient();
    const refused = await call("POST", "/api/events", { title: "Staff meal", date: "2026-12-12", startTime: "12:00", internal: true, clientId: owner.id });
    expect(refused.status).toBe(400);
  });

  it("made Done, makes no client or invoice", async () => {
    const event = await newEvent({ internal: true, status: "finished" });
    expect(event.status).toBe("finished");
    expect(await db.select().from(schema.invoices).where(eq(schema.invoices.eventId, event.id))).toEqual([]);
    expect((await getEvent(event.id)).client).toBeNull();
  });
});

describe("internal statuses", () => {
  it("moves only between Scheduled, Done and Canceled", async () => {
    const event = await newEvent({ internal: true });
    expect((await call("POST", `/api/events/${event.id}/status`, { status: "negotiation" })).status).toBe(400);
    expect((await json<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "finished" }, 200)).status).toBe("finished");
    expect((await json<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "lost", reason: "Rained out" }, 200)).status).toBe("lost");
    expect(await db.select().from(schema.invoices).where(eq(schema.invoices.eventId, event.id))).toEqual([]);
  });
});

describe("off Leads, Pipeline and Sales", () => {
  it("leaves the Leads list, the Needs review filter and has no warnings", async () => {
    const lead = await createLead(db, {
      channel: "webhook",
      source: "Bark",
      sourceLeadId: "bark-775-1",
      name: "Person 1",
      email: "person1@example.com",
      phone: "",
      eventDate: null,
    });
    expect(await leadIds("?needsReview=true")).toEqual([lead.id]);
    const plain = await newEvent({ title: "Plain party", status: "closed" });
    expect((await save(lead.id, { internal: true })).status).toBe(200);
    expect(await leadIds()).toEqual([plain.id]);
    // The internal one left the filter; the plain event was added in the app,
    // so it isn't flagged although it has no email or phone.
    expect(await leadIds("?needsReview=true")).toEqual([]);
    // The record itself still opens (the Operations page's lead cards).
    expect((await json<Lead>("GET", `/api/leads/${lead.id}`)).warnings).toEqual([]);
  });
});

describe("turning Internal on", () => {
  it("clears the client, moves to Scheduled and archives the sales records, in History", async () => {
    const owner = await newClient();
    const event = await newEvent({ title: "Juniper party", clientId: owner.id, status: "negotiation" });
    await json("POST", `/api/events/${event.id}/payments/schedule`, { kind: "balance", label: "Balance", amountCents: 50_000, dueDate: "2026-12-01" });
    await json("POST", `/api/events/${event.id}/payments`, { method: "check", amountCents: 25_000, receivedOn: "2026-11-01", reference: "check #1" });
    const preview = await json<InternalArchive>("GET", `/api/events/${event.id}/internal-archive`);
    expect(preview).toEqual({ proposals: 0, invoices: 0, paymentScheduleItems: 1, payments: 1 });

    const response = await save(event.id, { internal: true });
    expect(response.status).toBe(200);
    const saved = (await response.json()) as FlowEvent;
    expect(saved.internalArchived).toEqual(preview);
    const after = await getEvent(event.id);
    expect(after).toMatchObject({ internal: true, status: "closed", client: null });
    expect(await json<InternalArchive>("GET", `/api/events/${event.id}/internal-archive`))
      .toEqual({ proposals: 0, invoices: 0, paymentScheduleItems: 0, payments: 0 });
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.eventId, event.id));
    expect(payment.archivedAt).not.toBeNull();

    const history = await json<HistoryEntry[]>("GET", `/api/events/${event.id}/history`);
    const made = history.find((entry) => entry.changes.internal);
    expect(made?.changes.internal).toEqual({ before: false, after: true });
    expect(made?.changes.salesRecordsArchived?.after).toBe("1 scheduled payment and 1 payment");
    // Refuses payments and a client from now on.
    expect((await call("POST", `/api/events/${event.id}/payments`, { method: "check", amountCents: 100, receivedOn: "2026-11-02", reference: "" })).status).toBe(400);
    expect((await save(event.id, { clientId: owner.id })).status).toBe(400);
  });

  it("refuses a proposal for an internal event", async () => {
    const event = await newEvent({ internal: true });
    expect((await call("POST", "/api/proposals", { eventId: event.id, title: "Training" })).status).toBe(400);
  });
});
