import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { clientContacts, clients, events, leadDuplicates, leads } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createLead } from "../../../worker/records/leads/leads";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Lead, LeadIntake } from "../../../shared/leads";

// A new lead is linked to the one client its contact matches; a person who
// isn't a client becomes one when the lead's event is made, at Closing or Closed.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "a4170000-0000-4000-8000-000000000001",
  sam: "a4170000-0000-4000-8000-000000000002",
  sue: "a4170000-0000-4000-8000-000000000003",
};
const roleOf: Record<keyof typeof people, Role> = { admin: "admin", sam: "salesperson", sue: "salesperson" };
const as = (who: keyof typeof people) => {
  const actor: Actor = { userId: people[who], role: roleOf[who] };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json().catch(() => null)) as T;
  };
};
const admin = as("admin");
const sam = as("sam");

const intake = (overrides: Partial<LeadIntake> = {}): LeadIntake => ({
  channel: "webhook",
  source: "Thumbtack",
  name: "Maya Ortiz",
  email: "maya@example.com",
  phone: "(202) 555-0142",
  eventDate: "2026-11-14",
  ...overrides,
});
const seed = async (input: LeadIntake, assignedSalespersonId?: string) =>
  (await createLead(db, input, { assignedSalespersonId })).id;
async function addClient(name: string, contact: { email?: string; phone?: string }, owner: string | null = null) {
  const [row] = await db.insert(clients).values({ name, kind: "person", assignedSalespersonId: owner }).returning({ id: clients.id });
  const [poc] = await db.insert(clientContacts).values({
    clientId: row.id,
    name,
    role: "primary_poc",
    email: contact.email ?? "",
    phone: contact.phone ?? "",
    phoneDigits: (contact.phone ?? "").replace(/\D/g, ""),
  }).returning({ id: clientContacts.id });
  return { id: row.id, contactId: poc.id };
}
const recordOf = async (id: string) => (await db.select().from(leads).where(eq(leads.id, id)))[0];
const moveTo = (id: string, status: string) =>
  admin("POST", `/api/leads/${id}/status`, { status, reason: "", override: true });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  await db.insert(schema.users).values(
    (Object.keys(people) as (keyof typeof people)[]).map((who, i) => ({
      id: people[who], email: `${who}@link.example`, name: who, role: roleOf[who], mobile: `20255597${i}`, status: "active" as const,
    })),
  ).onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

describe("match at intake", () => {
  it("links the one client whose contact has the lead's email (any case), with that contact, in the history", async () => {
    const known = await addClient("Maya Ortiz", { email: "MAYA@Example.com" });
    const id = await seed(intake({ phone: "" }));
    expect(await recordOf(id)).toMatchObject({ clientId: known.id, pocContactId: known.contactId });
    const audit = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityType, "lead"), eq(schema.auditLog.entityId, id)));
    expect(JSON.stringify(audit)).toContain(known.id);
    expect(await db.select().from(leadDuplicates).where(eq(leadDuplicates.status, "open"))).toEqual([]);
  });

  it("links by phone in any formatting", async () => {
    const known = await addClient("Maya Ortiz", { phone: "202.555.0142" });
    const id = await seed(intake({ email: "" }));
    expect((await recordOf(id)).clientId).toBe(known.id);
  });

  it(": links nothing when the contact matches two clients, and Link client links the chosen one", async () => {
    const byEmail = await addClient("Maya Ortiz", { email: "maya@example.com" });
    await addClient("M. Ortiz", { phone: "2025550142" });
    const id = await seed(intake());
    expect((await recordOf(id)).clientId).toBeNull();
    const lead = await admin<Lead>("GET", `/api/leads/${id}`);
    const duplicates = lead.duplicates ?? [];
    expect(duplicates.map((match) => match.client?.id).sort()).toHaveLength(2);
    const choice = duplicates.find((match) => match.client?.id === byEmail.id)!;
    const linked = await admin<Lead>("POST", `/api/leads/duplicates/${choice.duplicateId}/link-client`);
    expect(linked.convertedClientId).toBe(byEmail.id);
    expect(await recordOf(id)).toMatchObject({ clientId: byEmail.id, pocContactId: byEmail.contactId });
    // A second link is refused: the record has its client.
    const other = duplicates.find((match) => match.client?.id !== byEmail.id)!;
    await admin("POST", `/api/leads/duplicates/${other.duplicateId}/link-client`, undefined, 409);
  });

  it("doesn't link another salesperson's client; the match stays flagged for Admin", async () => {
    await addClient("Maya Ortiz", { email: "maya@example.com" }, people.sue);
    const id = await seed(intake(), people.sam);
    expect((await recordOf(id)).clientId).toBeNull();
    const queue = await admin<{ crossOwner: boolean; matchedClient: unknown }[]>("GET", "/api/leads/duplicates");
    expect(queue).toEqual([expect.objectContaining({ crossOwner: true })]);
    // Sam sees no sign of Sue's client.
    const seen = await sam<Lead>("GET", `/api/leads/${id}`);
    expect(seen.duplicates).toEqual([]);
    expect(seen.convertedClientId).toBeNull();
  });

  it("links a client that lists the record's salesperson second", async () => {
    const shared = await addClient("Maya Ortiz", { email: "maya@example.com" }, people.sue);
    await db.insert(schema.clientSalespeople).values({ clientId: shared.id, userId: people.sam, position: 1 });
    const id = await seed(intake(), people.sam);
    expect((await recordOf(id)).clientId).toBe(shared.id);
    expect(await db.select().from(leadDuplicates).where(eq(leadDuplicates.status, "open"))).toEqual([]);
  });
});

describe("a client with the event", () => {
  it("has no client before Closing; Closing makes one Person client from the contact with the event, once", async () => {
    const id = await seed(intake(), people.sam);
    await moveTo(id, "negotiation");
    expect((await recordOf(id)).clientId).toBeNull();
    expect(await db.select().from(clients)).toEqual([]);
    await moveTo(id, "closing");
    const record = await recordOf(id);
    const [made] = await db.select().from(clients);
    expect(made).toMatchObject({ id: record.clientId, name: "Maya Ortiz", kind: "person", assignedSalespersonId: people.sam });
    expect(await db.select({ name: clientContacts.name, email: clientContacts.email, phone: clientContacts.phone, role: clientContacts.role })
      .from(clientContacts).where(eq(clientContacts.clientId, made.id)))
      .toEqual([{ name: "Maya Ortiz", email: "maya@example.com", phone: "(202) 555-0142", role: "primary_poc" }]);
    expect(record.pocContactId).not.toBeNull();
    // The event has the same client and contact.
    const [event] = await db.select().from(events).where(eq(events.leadId, id));
    expect(event).toMatchObject({ clientId: made.id, pocContactId: record.pocContactId });
    // Back and to Closing again, then Closed: nothing new.
    await moveTo(id, "negotiation");
    await moveTo(id, "closing");
    await moveTo(id, "closed");
    expect(await db.select().from(clients)).toHaveLength(1);
  });

  it("links a client added since instead of making a new one", async () => {
    const id = await seed(intake());
    const later = await addClient("Maya Ortiz", { email: "maya@example.com" });
    await moveTo(id, "closed");
    expect((await recordOf(id)).clientId).toBe(later.id);
    expect(await db.select().from(clients)).toHaveLength(1);
  });

  it("makes no client for a lead with no contact, and its history says why", async () => {
    const id = await seed(intake({ name: "", email: "", phone: "", eventName: "Mystery party" }));
    await moveTo(id, "closing");
    expect((await recordOf(id)).clientId).toBeNull();
    const [event] = await db.select().from(events).where(eq(events.leadId, id));
    expect(event).toMatchObject({ title: "Mystery party", clientId: null });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(JSON.stringify(audit)).toContain("No client was created with the event");
  });

  it("moves a proposal on a lead with no client to Closing", async () => {
    const id = await seed(intake(), people.sam);
    const proposal = await sam<{ id: string }>("POST", "/api/proposals", { leadId: id, title: "Dinner" }, 201);
    await sam("POST", `/api/proposals/${proposal.id}/stage`, { stage: "negotiation" });
    const moved = await sam<{ stage: string }>("POST", `/api/proposals/${proposal.id}/stage`, { stage: "closing" });
    expect(moved.stage).toBe("closing");
  });
});
