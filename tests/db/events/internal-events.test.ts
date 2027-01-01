import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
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
import type { BusinessSettings, ListValue } from "../../../shared/settings";
import type { SheetEvent } from "../../../shared/schedule";
import { proposalsOfRecord } from "../lead-of-event";

// Internal events: an event is internal exactly when its type is the built-in
// Internal. No client and no sales side, the same four statuses as any event, off
// Leads, Pipeline and Sales and never flagged. Changing the type to Internal archives the event's sales
// records after the app's confirm.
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
    eventType: event.eventType,
    ...changes,
    updatedAt: event.updatedAt,
  });
};
const internal = { eventType: "Internal" };
const leadIds = async (query = "") => (await json<Lead[]>("GET", `/api/leads${query}`)).map((lead) => lead.id);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_warning_dismissals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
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
  it("starts Confirmed with no client, takes any status, and refuses a client", async () => {
    expect(await newEvent(internal)).toMatchObject({ internal: true, eventType: "Internal", status: "preparation", client: null });
    expect((await newEvent({ ...internal, status: "pending" })).status).toBe("pending");
    const owner = await newClient();
    const refused = await call("POST", "/api/events", { title: "Staff meal", date: "2026-12-12", startTime: "12:00", ...internal, clientId: owner.id });
    expect(refused.status).toBe(400);
  });

  it("takes the type in any case, spelled as the built-in value", async () => {
    expect(await newEvent({ eventType: " internal " })).toMatchObject({ internal: true, eventType: "Internal" });
  });

  it("refuses internal on its own when it disagrees with the type", async () => {
    const at = { title: "Staff meal", date: "2026-12-12", startTime: "12:00" };
    expect((await call("POST", "/api/events", { ...at, internal: true })).status).toBe(400);
    expect((await call("POST", "/api/events", { ...at, internal: true, eventType: "Wedding" })).status).toBe(400);
    expect((await call("POST", "/api/events", { ...at, internal: false, eventType: "Internal" })).status).toBe(400);
    // Agreeing with the type is accepted.
    expect((await newEvent({ internal: true, eventType: "Internal" })).internal).toBe(true);
    expect((await newEvent({ internal: false, eventType: "Wedding" })).internal).toBe(false);
  });

  it("made Finished, makes no client or invoice", async () => {
    const event = await newEvent({ ...internal, status: "finished" });
    expect(event.status).toBe("finished");
    expect(await db.select().from(schema.invoices).where(eq(schema.invoices.eventId, event.id))).toEqual([]);
    expect((await getEvent(event.id)).client).toBeNull();
  });
});

describe("internal statuses", () => {
  it("moves between the four statuses, and is canceled with no reason needed", async () => {
    const event = await newEvent(internal);
    expect((await json<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "pending" }, 200)).status).toBe("pending");
    expect((await json<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "finished" }, 200)).status).toBe("finished");
    expect((await json<FlowEvent>("POST", `/api/events/${event.id}/status`, { status: "canceled" }, 200)).status).toBe("canceled");
    expect(await db.select().from(schema.invoices).where(eq(schema.invoices.eventId, event.id))).toEqual([]);
  });
});

describe("off Leads, Pipeline and Sales", () => {
  it("has no lead: an event made in the app is on no lead list, and making a lead's event internal archives the lead", async () => {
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
    // An event made in the app has no lead.
    await newEvent({ title: "Plain party", status: "preparation" });
    expect(await leadIds()).toEqual([lead.id]);
    // The lead gets its event at Closing; making that event internal archives the lead.
    const closing = await json<Lead>("POST", `/api/leads/${lead.id}/status`, { status: "closing", override: true }, 200);
    expect((await save(closing.event!.id, internal)).status).toBe(200);
    expect(await leadIds()).toEqual([]);
    expect(await leadIds("?needsReview=true")).toEqual([]);
    // The deleted lead is not the event's lead any more, also once the event is a client's again.
    expect(await getEvent(closing.event!.id)).toMatchObject({ internal: true, lead: null, leadId: null });
    expect((await save(closing.event!.id, { eventType: "Wedding" })).status).toBe(200);
    expect(await getEvent(closing.event!.id)).toMatchObject({ internal: false, lead: null, leadId: null });
    expect((await json<FlowEvent[]>("GET", "/api/events?heading=events")).map((event) => [event.id, event.leadId])).toEqual(
      expect.arrayContaining([[closing.event!.id, null]]),
    );
    // With no lead to follow, it is canceled on the event.
    expect((await json<FlowEvent>("POST", `/api/events/${closing.event!.id}/status`, { status: "canceled", reason: "Called off" }, 200)).status).toBe("canceled");
  });
});

describe("changing the type to Internal", () => {
  it("clears the client, keeps the status and archives the sales records, in History", async () => {
    const owner = await newClient();
    const event = await newEvent({ title: "Juniper party", clientId: owner.id, status: "pending" });
    await json("POST", `/api/events/${event.id}/payments/schedule`, { kind: "balance", label: "Balance", amountCents: 50_000, dueDate: "2026-12-01" });
    await json("POST", `/api/events/${event.id}/payments`, { method: "check", amountCents: 25_000, receivedOn: "2026-11-01", reference: "check #1" });
    const preview = await json<InternalArchive>("GET", `/api/events/${event.id}/internal-archive`);
    expect(preview).toEqual({ proposals: 0, invoices: 0, paymentScheduleItems: 1, payments: 1 });

    const response = await save(event.id, internal);
    expect(response.status).toBe(200);
    const saved = (await response.json()) as FlowEvent;
    expect(saved.internalArchived).toEqual(preview);
    const after = await getEvent(event.id);
    expect(after).toMatchObject({ internal: true, status: "pending", client: null });
    expect(await json<InternalArchive>("GET", `/api/events/${event.id}/internal-archive`))
      .toEqual({ proposals: 0, invoices: 0, paymentScheduleItems: 0, payments: 0 });
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.eventId, event.id));
    expect(payment.archivedAt).not.toBeNull();

    const history = await json<HistoryEntry[]>("GET", `/api/events/${event.id}/history`);
    const made = history.find((entry) => entry.changes.internal);
    expect(made?.changes.internal).toEqual({ before: false, after: true });
    expect(made?.changes.eventType).toEqual({ before: "", after: "Internal" });
    expect(made?.changes.salesRecordsArchived?.after).toBe("1 scheduled payment and 1 payment");
    // Refuses payments and a client from now on.
    expect((await call("POST", `/api/events/${event.id}/payments`, { method: "check", amountCents: 100, receivedOn: "2026-11-02", reference: "" })).status).toBe(400);
    expect((await save(event.id, { clientId: owner.id })).status).toBe(400);
  });

  it("refuses a proposal for an internal event", async () => {
    const event = await newEvent(internal);
    expect((await call("POST", "/api/proposals", { eventId: event.id, title: "Training" })).status).toBe(400);
  });
});

describe("the built-in Internal event type", () => {
  const migration = readFileSync("drizzle/0200_flow_873_internal_event_type.sql", "utf8");
  const eventTypes = async () => (await json<BusinessSettings>("GET", "/api/settings")).lists.event_type;

  it("is listed last, marked built in, and can't be renamed or archived", async () => {
    await client.unsafe(migration);
    const added = await json<ListValue>("POST", "/api/settings/lists/event_type", { label: "Gala" });
    const types = await eventTypes();
    const builtIn = types.at(-1)!;
    expect(builtIn).toMatchObject({ label: "Internal", builtIn: true, archived: false });
    expect(types.filter((value) => value.builtIn)).toHaveLength(1);
    expect(types.find((value) => value.id === added.id)?.builtIn).toBe(false);
    expect((await call("PATCH", `/api/settings/values/${builtIn.id}`, { label: "Staff" })).status).toBe(400);
    expect((await call("POST", `/api/settings/values/${builtIn.id}/archive`)).status).toBe(400);
    // Reordering keeps it last.
    await json("PUT", "/api/settings/lists/event_type/order", { ids: [builtIn.id, added.id] }, 200);
    expect((await eventTypes()).at(-1)?.id).toBe(builtIn.id);
    // A second Internal can't be added.
    expect((await call("POST", "/api/settings/lists/event_type", { label: "internal" })).status).toBe(409);
    await json("POST", `/api/settings/values/${added.id}/archive`, undefined, 200);
    // Archived values still list in Settings: take it away, so files that
    // run later on this database see only the seeded types.
    await db.delete(schema.listValues).where(eq(schema.listValues.id, added.id));
  });
});

describe("changing the type", () => {
  it("to Internal archives a proposal and clears the client, in History", async () => {
    // A lead with a proposal gets its event, and a client with it, at Closing.
    const lead = await createLead(db, {
      channel: "webhook", source: "Bark", sourceLeadId: "bark-juniper", name: "Juniper Example", email: "juniper@example.com",
      eventName: "Juniper party", eventType: "Wedding", eventDate: "2026-12-12",
    });
    await json("POST", "/api/proposals", { leadId: lead.id, title: "Juniper party" });
    const closing = await json<Lead>("POST", `/api/leads/${lead.id}/status`, { status: "closing", override: true }, 200);
    const event = closing.event!;
    expect((await getEvent(event.id)).client).not.toBeNull();
    expect((await json<InternalArchive>("GET", `/api/events/${event.id}/internal-archive`)).proposals).toBe(1);
    expect((await save(event.id, internal)).status).toBe(200);
    expect(await getEvent(event.id)).toMatchObject({ internal: true, eventType: "Internal", client: null, status: "pending" });
    const [proposal] = await db.select().from(schema.proposals).where(proposalsOfRecord(event.id));
    expect(proposal.archivedAt).not.toBeNull();
    const history = await json<HistoryEntry[]>("GET", `/api/events/${event.id}/history`);
    const made = history.find((entry) => entry.changes.eventType);
    expect(made?.changes.eventType).toEqual({ before: "Wedding", after: "Internal" });
    expect(made?.changes.salesRecordsArchived?.after).toBe("1 proposal");
  });

  it("from Internal to another type makes a client event, with or without a client", async () => {
    const owner = await newClient();
    const withClient = await newEvent(internal);
    expect((await save(withClient.id, { eventType: "Wedding", clientId: owner.id })).status).toBe(200);
    expect(await getEvent(withClient.id)).toMatchObject({ internal: false, eventType: "Wedding", client: { id: owner.id } });
    const without = await newEvent(internal);
    expect((await save(without.id, { eventType: "Wedding" })).status).toBe(200);
    expect(await getEvent(without.id)).toMatchObject({ internal: false, eventType: "Wedding", client: null });
    // While it stays Internal, naming a client is refused.
    const still = await newEvent(internal);
    expect((await save(still.id, { clientId: owner.id })).status).toBe(400);
  });

  it("isn't open to a lead", async () => {
    const lead = await createLead(db, {
      channel: "webhook", source: "Bark", sourceLeadId: "bark-873-1", name: "Person 2",
      email: "person2@example.com", phone: "", eventDate: null, eventType: "Internal",
    });
    // An Internal type from a source reads as none.
    expect((await json<Lead>("GET", `/api/leads/${lead.id}`)).eventType).toBe("");
    expect((await call("PUT", `/api/leads/${lead.id}`, { eventType: "Internal" })).status).toBe(400);
  });
});

describe("the Staffing sheet's Internal check", () => {
  it("adds an event of type Internal, and checking or clearing it changes the type", async () => {
    const shift = await json<SheetEvent>("POST", "/api/schedule/sheet/events", { title: "Prep day", date: "2026-12-14", internal: true });
    expect(shift).toMatchObject({ internal: true, status: "preparation" });
    expect((await getEvent(shift.id)).eventType).toBe("Internal");
    const plain = await json<SheetEvent>("POST", "/api/schedule/sheet/events", { title: "Corporate lunch", date: "2026-12-14" });
    expect((await getEvent(plain.id)).eventType).toBe("");
    await json("PATCH", `/api/schedule/sheet/events/${plain.id}`, { internal: true }, 200);
    expect(await getEvent(plain.id)).toMatchObject({ internal: true, eventType: "Internal" });
    await json("PATCH", `/api/schedule/sheet/events/${plain.id}`, { internal: false }, 200);
    expect(await getEvent(plain.id)).toMatchObject({ internal: false, eventType: "" });
  });
});

describe("moving existing events to the Internal type", () => {
  const migration = readFileSync("drizzle/0200_flow_873_internal_event_type.sql", "utf8");
  const seed = (title: string, values: Partial<typeof schema.events.$inferInsert>) =>
    db.insert(schema.events).values({
      title, startsAt: new Date("2026-12-12T14:00:00Z"), status: "preparation", ...values,
    }).returning({ id: schema.events.id }).then(([row]) => row.id);
  const typeHistory = (id: string) =>
    db.select({ changes: schema.auditLog.changes, by: schema.auditLog.createdBy }).from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityType, "event"), eq(schema.auditLog.entityId, id)));

  it("gives internal events the Internal type, clears it from client events, and runs twice safely", async () => {
    const owner = await newClient();
    const training = await seed("Staff training", { internal: true, eventType: "Corporate" });
    const meal = await seed("Staff meal", { internal: true, eventType: "" });
    const typed = await seed("Pickup run", { internal: true, eventType: "Internal" });
    const party = await seed("Juniper party", { internal: false, eventType: "internal", clientId: owner.id, status: "pending" });
    await db.insert(schema.paymentScheduleItems).values({ eventId: party, kind: "balance", label: "Balance", amountCents: 50_000, dueDate: "2026-12-01" });

    await client.unsafe(migration);
    await client.unsafe(migration);

    expect(await getEvent(training)).toMatchObject({ internal: true, eventType: "Internal" });
    expect(await typeHistory(training)).toEqual([{ changes: { eventType: { before: "Corporate", after: "Internal" } }, by: null }]);
    expect(await getEvent(meal)).toMatchObject({ internal: true, eventType: "Internal" });
    expect(await typeHistory(meal)).toEqual([{ changes: { eventType: { before: "", after: "Internal" } }, by: null }]);
    expect(await typeHistory(typed)).toEqual([]);
    // The client event stays one, with its client and sales records.
    expect(await getEvent(party)).toMatchObject({ internal: false, eventType: "", client: { id: owner.id }, status: "pending" });
    expect(await typeHistory(party)).toEqual([{ changes: { eventType: { before: "internal", after: "" } }, by: null }]);
    const [item] = await db.select().from(schema.paymentScheduleItems).where(eq(schema.paymentScheduleItems.eventId, party));
    expect(item.archivedAt).toBeNull();
    // One built-in value, however often it ran.
    const values = await db.select().from(schema.listValues)
      .where(and(eq(schema.listValues.listKey, "event_type"), sql`lower(${schema.listValues.label}) = 'internal'`, sql`${schema.listValues.archivedAt} is null`));
    expect(values.map((value) => value.label)).toEqual(["Internal"]);
  });
});
