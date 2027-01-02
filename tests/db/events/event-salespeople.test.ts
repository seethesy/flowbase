import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { events, eventSalespeople, jobs } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createLead } from "../../../worker/records/leads/leads";
import { invalidatePolicy, loadMatrix } from "../../../worker/records/settings/permissions";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import type { FlowEvent } from "../../../shared/core-records";
import { leadSchema, type Lead, type LeadDashboard, type LeadIntake } from "../../../shared/leads";
import type { HomeDashboard } from "../../../shared/home-dashboard";

// An event or lead has a list of salespeople (event_salespeople);
// the first is the lead salesperson, mirrored by events.assigned_salesperson_id.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "79300000-0000-4000-8000-000000000001",
  jamie: "79300000-0000-4000-8000-000000000002",
  jenna: "79300000-0000-4000-8000-000000000003",
  marco: "79300000-0000-4000-8000-000000000004",
  kim: "79300000-0000-4000-8000-000000000005",
  pat: "79300000-0000-4000-8000-000000000006",
  ollie: "79300000-0000-4000-8000-000000000007",
  gone: "79300000-0000-4000-8000-000000000008",
};
const seededUsers: [keyof typeof people, string, string][] = [
  ["admin", "Ava Admin", "admin"],
  ["jamie", "Jamie Sales", "salesperson"],
  ["jenna", "Jenna Sales", "salesperson"],
  ["marco", "Marco Marketing", "marketing"],
  ["kim", "Kim Kitchen", "kitchen_staff"],
  ["pat", "Pat Parttime", "part_time_staff"],
];

const signedInAs = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, `${method} ${path}`).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send, get: <T>(path: string) => send<T>("GET", path) };
};
const admin = signedInAs(people.admin, "admin");
const jamie = signedInAs(people.jamie, "salesperson");
const jenna = signedInAs(people.jenna, "salesperson");

const ids = (refs: { id: string }[] | undefined) => (refs ?? []).map((ref) => ref.id);
const listOf = async (eventId: string) =>
  (await db.select({ userId: eventSalespeople.userId }).from(eventSalespeople)
    .where(eq(eventSalespeople.eventId, eventId)).orderBy(eventSalespeople.position)).map((row) => row.userId);
const columnOf = async (eventId: string) =>
  (await db.select({ owner: events.assignedSalespersonId }).from(events).where(eq(events.id, eventId)))[0].owner;

// A lead keeps its own list (lead_salespeople) and mirror column.
const leadListOf = async (leadId: string) =>
  (await db.select({ userId: schema.leadSalespeople.userId }).from(schema.leadSalespeople)
    .where(eq(schema.leadSalespeople.leadId, leadId)).orderBy(schema.leadSalespeople.position)).map((row) => row.userId);
const leadColumnOf = async (leadId: string) =>
  (await db.select({ owner: schema.leads.assignedSalespersonId }).from(schema.leads).where(eq(schema.leads.id, leadId)))[0].owner;

const newEvent = (body: Record<string, unknown> = {}) =>
  admin.send<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-10-17", startTime: "17:00", ...body }, 201);
const saveEvent = async (event: FlowEvent, changes: Record<string, unknown>, status = 200) => {
  const current = await admin.get<FlowEvent>(`/api/events/${event.id}`);
  return admin.send<FlowEvent>("PUT", `/api/events/${event.id}`, {
    title: current.title, date: current.date, startTime: current.startTime, clientId: current.client?.id ?? null,
    updatedAt: current.updatedAt, ...changes,
  }, status);
};
let leadNumber = 0;
const newLead = async (salespeople: string[] = [], overrides: Partial<LeadIntake> = {}) => {
  leadNumber += 1;
  const { id } = await createLead(db, {
    channel: "collector", source: "Bark", sourceLeadId: `flow793-${leadNumber}`, name: `Lead ${leadNumber}`,
    email: `lead${leadNumber}@example.com`, receivedAt: "2026-10-10T15:00:00.000Z", eventDate: "2026-11-14", ...overrides,
  });
  if (salespeople.length) await admin.send<Lead>("POST", `/api/leads/${id}/assign`, { salespeopleIds: salespeople });
  return id;
};
const owners = async () => ids(await admin.get<{ id: string }[]>("/api/leads/owners"));
const assignedJobs = async () =>
  (await db.select({ payload: jobs.payload }).from(jobs).where(sql`${jobs.type} = 'event:lead.assigned'`))
    .map((row) => row.payload as { assignedSalespersonId: string; previousSalespersonId: string | null; salespeopleIds?: string[] });

async function removeCustomRoles() {
  const custom = await db.select({ key: schema.roleRecords.key }).from(schema.roleRecords).where(eq(schema.roleRecords.builtIn, false));
  const keys = custom.map((row) => row.key);
  if (keys.length) {
    await db.delete(schema.users).where(inArray(schema.users.role, keys));
    await db.delete(schema.rolePermissions).where(inArray(schema.rolePermissions.role, keys));
    await db.delete(schema.roleNavHidden).where(inArray(schema.roleNavHidden.role, keys));
    await db.delete(schema.roleRecords).where(inArray(schema.roleRecords.key, keys));
  }
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_warning_dismissals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  await removeCustomRoles();
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await db.insert(schema.users).values(seededUsers.map(([key, name, role], index) => ({
    id: people[key], email: `${key}@flow793.example`, name, role, mobile: `20255579${String(index).padStart(2, "0")}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await client.end();
});

describe("the salespeople list and the column stay in step", () => {
  it("copies every event's current salesperson into the list as its only entry", async () => {
    // The migration's copy, run against rows written before the trigger existed.
    await db.execute(sql`alter table events disable trigger events_sync_salespeople`);
    try {
      const event = await newEvent({ assignedSalespersonId: people.jamie });
      await db.delete(eventSalespeople).where(eq(eventSalespeople.eventId, event.id));
      const none = await newEvent({ title: "Nobody's" });
      expect(await listOf(event.id)).toEqual([]);
      await db.execute(sql`
        insert into event_salespeople (event_id, user_id, position, created_by, updated_by)
        select e.id, e.assigned_salesperson_id, 0, e.updated_by, e.updated_by from events as e
        where e.assigned_salesperson_id is not null
          and not exists (select 1 from event_salespeople as s where s.event_id = e.id)`);
      expect(await listOf(event.id)).toEqual([people.jamie]);
      expect(await listOf(none.id)).toEqual([]);
    } finally {
      await db.execute(sql`alter table events enable trigger events_sync_salespeople`);
    }
  });

  it("brings a row written only through the column in step, and leaves an app-written list alone", async () => {
    const [row] = await db.insert(events).values({ title: "Imported", startsAt: new Date("2026-10-17T21:00:00Z"), assignedSalespersonId: people.jamie })
      .returning({ id: events.id });
    expect(await listOf(row.id)).toEqual([people.jamie]);
    await db.update(events).set({ assignedSalespersonId: people.jenna }).where(eq(events.id, row.id));
    expect(await listOf(row.id)).toEqual([people.jenna]);
    await db.update(events).set({ assignedSalespersonId: null }).where(eq(events.id, row.id));
    expect(await listOf(row.id)).toEqual([]);
    // The app writes the list first, then the column as its first entry.
    const event = await newEvent({ salespeopleIds: [people.jamie, people.jenna] });
    expect(await listOf(event.id)).toEqual([people.jamie, people.jenna]);
    expect(await columnOf(event.id)).toBe(people.jamie);
    await db.update(events).set({ title: "Renamed", assignedSalespersonId: people.jamie }).where(eq(events.id, event.id));
    expect(await listOf(event.id)).toEqual([people.jamie, people.jenna]);
  });
});

describe("the API carries the list", () => {
  it("creates and saves an event with several salespeople, the first being the lead one", async () => {
    const event = await newEvent({ salespeopleIds: [people.jamie, people.jenna, people.jamie] });
    expect(event.salespeople).toEqual([{ id: people.jamie, name: "Jamie Sales" }, { id: people.jenna, name: "Jenna Sales" }]);
    expect(event.assignedSalespersonId).toBe(people.jamie);
    const reordered = await saveEvent(event, { salespeopleIds: [people.jenna, people.jamie] });
    expect(ids(reordered.salespeople)).toEqual([people.jenna, people.jamie]);
    expect(reordered.assignedSalespersonId).toBe(people.jenna);
    // Clearing everyone is allowed.
    const cleared = await saveEvent(reordered, { salespeopleIds: [] });
    expect(cleared.salespeople).toEqual([]);
    expect(cleared.assignedSalespersonId).toBeNull();
    // The old single field still writes the list as one entry.
    const single = await saveEvent(cleared, { assignedSalespersonId: people.marco });
    expect(ids(single.salespeople)).toEqual([people.marco]);
    const listed = await admin.get<FlowEvent[]>("/api/events");
    expect(ids(listed.find((row) => row.id === event.id)?.salespeople)).toEqual([people.marco]);
  });

  it("creates a manual lead with several salespeople", async () => {
    const lead = await admin.send<Lead>("POST", "/api/leads", { source: "Phone", name: "Priya Shah", salespeopleIds: [people.jenna, people.jamie] }, 201);
    expect(leadSchema.safeParse(lead).success).toBe(true);
    expect(ids(lead.salespeople)).toEqual([people.jenna, people.jamie]);
    expect(lead.assignedSalespersonId).toBe(people.jenna);
    expect(await leadListOf(lead.id)).toEqual([people.jenna, people.jamie]);
    // A salesperson's own lead is theirs, whatever the body says.
    const own = await jamie.send<Lead>("POST", "/api/leads", { source: "Phone", name: "Walk in", salespeopleIds: [people.jenna] }, 201);
    expect(ids(own.salespeople)).toEqual([people.jamie]);
  });

  it("assigns a lead to a list, notifying each person newly added", async () => {
    const lead = await newLead();
    const assigned = await admin.send<Lead>("POST", `/api/leads/${lead}/assign`, { salespeopleIds: [people.jamie, people.jenna] });
    expect(ids(assigned.salespeople)).toEqual([people.jamie, people.jenna]);
    expect(assigned.assignedSalespersonId).toBe(people.jamie);
    expect((await assignedJobs()).map((job) => job.assignedSalespersonId).sort()).toEqual([people.jamie, people.jenna].sort());
    // A reorder tells nobody new; an addition tells only the newcomer.
    await admin.send<Lead>("POST", `/api/leads/${lead}/assign`, { salespeopleIds: [people.jenna, people.jamie] });
    expect(await assignedJobs()).toHaveLength(2);
    await admin.send<Lead>("POST", `/api/leads/${lead}/assign`, { salespeopleIds: [people.jenna, people.jamie, people.marco] });
    const jobsNow = await assignedJobs();
    expect(jobsNow).toHaveLength(3);
    expect(jobsNow[2]).toMatchObject({ assignedSalespersonId: people.marco, previousSalespersonId: people.jenna, salespeopleIds: [people.jenna, people.jamie, people.marco] });
    // Bulk assign takes a list too, and an empty one clears.
    const other = await newLead([people.jamie]);
    await admin.send("POST", "/api/leads/assign", { leadIds: [lead, other], salespeopleIds: [] });
    expect(await leadListOf(lead)).toEqual([]);
    expect(await leadColumnOf(other)).toBeNull();
    // A body naming nobody to assign is refused.
    expect((await admin.call("POST", `/api/leads/${lead}/assign`, {})).status).toBe(400);
  });

  it("adds one person to several leads and takes them off, leaving each lead's others as they are", async () => {
    const leads = [await newLead([people.jamie]), await newLead([people.jenna, people.marco]), await newLead()];
    await db.delete(jobs);
    const change = (body: Record<string, unknown>) => admin.send<Lead[]>("POST", "/api/leads/assign", { leadIds: leads, ...body });
    const saved = await change({ addSalespersonId: people.jenna });
    expect(leadSchema.array().safeParse(saved).success).toBe(true);
    expect(saved.map((lead) => lead.id).sort()).toEqual([...leads].sort());
    expect(await Promise.all(leads.map(leadListOf))).toEqual([[people.jamie, people.jenna], [people.jenna, people.marco], [people.jenna]]);
    // Only the leads they are new on tell them.
    expect((await assignedJobs()).map((job) => job.assignedSalespersonId)).toEqual([people.jenna, people.jenna]);
    // Adding them again changes nothing.
    await change({ addSalespersonId: people.jenna });
    expect(await assignedJobs()).toHaveLength(2);

    await change({ removeSalespersonId: people.jenna });
    expect(await Promise.all(leads.map(leadListOf))).toEqual([[people.jamie], [people.marco], []]);
    expect(await Promise.all(leads.map(leadColumnOf))).toEqual([people.jamie, people.marco, null]);

    // Each lead's history has its own changes, by name, with who made them.
    const history = await admin.get<HistoryEntry[]>(`/api/leads/${leads[1]}/history`);
    expect(history.map((entry) => [entry.actorName, entry.changes.salespeople])).toEqual([
      ["Ava Admin", { before: ["Jenna Sales", "Marco Marketing"], after: ["Marco Marketing"] }],
      ["Ava Admin", { before: [], after: ["Jenna Sales", "Marco Marketing"] }],
    ]);
    const added = await admin.get<HistoryEntry[]>(`/api/leads/${leads[0]}/history`);
    expect(added[1].changes).toEqual({ salespeople: { before: ["Jamie Sales"], after: ["Jamie Sales", "Jenna Sales"] } });
  });

  it("changes no lead when the person can't be a salesperson, a lead is gone or the asker may not assign", async () => {
    const leads = [await newLead([people.jamie]), await newLead()];
    const refused = async (body: Record<string, unknown>, status: number, by = admin) => {
      expect((await by.call("POST", "/api/leads/assign", { leadIds: leads, ...body })).status).toBe(status);
      expect(await Promise.all(leads.map(leadListOf))).toEqual([[people.jamie], []]);
    };
    await refused({ addSalespersonId: people.kim }, 400);
    await refused({ leadIds: [...leads, "79300000-0000-4000-8000-0000000000ff"], addSalespersonId: people.jenna }, 404);
    await refused({ addSalespersonId: people.jenna }, 403, jamie);
    await refused({ removeSalespersonId: people.jamie }, 403, jamie);
    // Someone already on a lead whose role changed doesn't stop another person's change, and can be taken off.
    await db.update(schema.users).set({ role: "kitchen_staff" }).where(eq(schema.users.id, people.jamie));
    await admin.send("POST", "/api/leads/assign", { leadIds: leads, addSalespersonId: people.jenna });
    expect(await leadListOf(leads[0])).toEqual([people.jamie, people.jenna]);
    await admin.send("POST", "/api/leads/assign", { leadIds: leads, removeSalespersonId: people.jamie });
    expect(await leadListOf(leads[0])).toEqual([people.jenna]);
  });
});

describe("a lead and its event share one list", () => {
  const closing = async (leadId: string) => {
    await admin.send<Lead>("POST", `/api/leads/${leadId}/status`, { status: "closing", reason: "", override: true });
    const [event] = await db.select().from(events).where(eq(events.leadId, leadId));
    return event;
  };
  const historyOf = async (entityId: string) =>
    (await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, entityId))).map((row) => row.changes.assignedSalespersonId?.after);

  it("writes an assignment of the lead to its event, so the event opens for whoever has the lead", async () => {
    const leadId = await newLead([people.jamie]);
    const event = await closing(leadId);
    expect(await listOf(event.id)).toEqual([people.jamie]);

    await admin.send<Lead>("POST", `/api/leads/${leadId}/assign`, { salespeopleIds: [people.jenna] });
    expect(await listOf(event.id)).toEqual([people.jenna]);
    expect(await columnOf(event.id)).toBe(people.jenna);
    expect((await jamie.call("GET", `/api/events/${event.id}`)).status).toBe(404);
    expect((await jenna.get<FlowEvent>(`/api/events/${event.id}`)).salespeople?.map((person) => person.id)).toEqual([people.jenna]);
    expect(await historyOf(event.id)).toContain(people.jenna);

    // Several leads at once, from a list.
    await admin.send<Lead[]>("POST", "/api/leads/assign", { leadIds: [leadId], salespeopleIds: [people.jamie, people.jenna] });
    expect(await listOf(event.id)).toEqual([people.jamie, people.jenna]);
    expect(await columnOf(event.id)).toBe(people.jamie);
  });

  it("writes the same to an event its lead canceled", async () => {
    const leadId = await newLead([people.jamie]);
    const event = await closing(leadId);
    await admin.send<Lead>("POST", `/api/leads/${leadId}/status`, { status: "negotiation", reason: "", override: true });
    expect((await db.select().from(events).where(eq(events.id, event.id)))[0].status).toBe("canceled");
    await admin.send<Lead>("POST", `/api/leads/${leadId}/assign`, { salespeopleIds: [people.jenna] });
    expect(await listOf(event.id)).toEqual([people.jenna]);
    expect((await jamie.call("GET", `/api/events/${event.id}`)).status).toBe(404);
    expect((await jenna.get<FlowEvent>(`/api/events/${event.id}`)).id).toBe(event.id);
  });

  it("writes the salespeople saved on the event to its lead", async () => {
    const leadId = await newLead([people.jamie]);
    const event = await closing(leadId);
    const saved = await saveEvent(await admin.get<FlowEvent>(`/api/events/${event.id}`), { salespeopleIds: [people.jenna, people.marco] });
    expect(ids(saved.salespeople)).toEqual([people.jenna, people.marco]);
    expect(await leadListOf(leadId)).toEqual([people.jenna, people.marco]);
    expect(await leadColumnOf(leadId)).toBe(people.jenna);
    expect((await jamie.call("GET", `/api/leads/${leadId}`)).status).toBe(404);
    expect((await jenna.get<Lead>(`/api/leads/${leadId}`)).id).toBe(leadId);
    expect(await historyOf(leadId)).toContain(people.jenna);
  });
});

describe("who may be a salesperson", () => {
  it("offers Admin, Sales Manager, Salesperson and Marketing, and a custom role based on one of them", async () => {
    // The API refuses a new role based on Admin, so an "Owner" role is stored
    // directly (the Roles page can't make one, but a stored one still counts).
    await db.insert(schema.roleRecords).values({ key: "owner", label: "Owner", basedOn: "admin" });
    await signedInAs(people.admin, "software_engineer").send("POST", "/api/roles", { key: "line_cook", label: "Line Cook", basedOn: "kitchen_staff" }, 201);
    invalidatePolicy();
    await loadMatrix(db);
    await db.insert(schema.users).values([
      { id: people.ollie, email: "ollie@flow793.example", name: "Ollie Owner", role: "owner", mobile: "2025557920", status: "active" as const },
      { id: people.gone, email: "gone@flow793.example", name: "Gone Cook", role: "line_cook", mobile: "2025557921", status: "active" as const },
    ]);
    const offered = await owners();
    expect(offered).toEqual(expect.arrayContaining([people.admin, people.jamie, people.jenna, people.marco, people.ollie]));
    expect(offered).not.toContain(people.kim);
    expect(offered).not.toContain(people.pat);
    expect(offered).not.toContain(people.gone);
    // Someone without an account, or inactive, is never offered.
    await db.update(schema.users).set({ hasAccount: false }).where(eq(schema.users.id, people.jenna));
    await db.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, people.marco));
    const now = await owners();
    expect(now).not.toContain(people.jenna);
    expect(now).not.toContain(people.marco);
  });

  it("refuses Kitchen Staff on an event or a lead and accepts Marketing", async () => {
    const event = await newEvent();
    const refused = await admin.call("PUT", `/api/events/${event.id}`, {
      title: event.title, date: event.date, startTime: event.startTime, clientId: null, updatedAt: event.updatedAt,
      salespeopleIds: [people.jamie, people.kim],
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: "INVALID_OWNER" } });
    expect(await listOf(event.id)).toEqual([]);
    const saved = await saveEvent(event, { salespeopleIds: [people.marco] });
    expect(ids(saved.salespeople)).toEqual([people.marco]);
    const lead = await newLead();
    expect((await admin.call("POST", `/api/leads/${lead}/assign`, { salespeopleIds: [people.kim] })).status).toBe(400);
    expect((await admin.call("POST", `/api/leads/${lead}/assign`, { salespeopleIds: [people.pat] })).status).toBe(400);
    expect(ids((await admin.send<Lead>("POST", `/api/leads/${lead}/assign`, { salespeopleIds: [people.marco] })).salespeople)).toEqual([people.marco]);
  });
});

describe("a shared lead is each salesperson's", () => {
  it("shows in both people's My Leads, lead lists and events, and opens for the second one", async () => {
    const shared = await newLead([people.jamie, people.jenna]);
    const jamiesOwn = await newLead([people.jamie]);
    const nobodys = await newLead();
    const leadIds = async (who: typeof jamie, query = "") => ids(await who.get<Lead[]>(`/api/leads${query}`)).sort();
    expect(await leadIds(jamie)).toEqual([shared, jamiesOwn].sort());
    expect(await leadIds(jenna)).toEqual([shared]);
    // A salesperson with own-leads scope opens a lead where they are second.
    expect((await jenna.get<Lead>(`/api/leads/${shared}`)).id).toBe(shared);
    expect((await jenna.call("GET", `/api/leads/${jamiesOwn}`)).status).toBe(404);
    // The Owner filter matches any salesperson; "unassigned" means nobody at all.
    expect(await leadIds(admin, `?assigned=${people.jenna}`)).toEqual([shared]);
    expect(await leadIds(admin, `?assigned=${people.jamie}`)).toEqual([shared, jamiesOwn].sort());
    expect(await leadIds(admin, "?assigned=unassigned")).toEqual([nobodys]);
    // My leads on the home page.
    const home = await jenna.get<HomeDashboard>("/api/home/dashboard");
    expect(ids(home.myLeads ?? [])).toEqual([shared]);
    const jamiesHome = await jamie.get<HomeDashboard>("/api/home/dashboard");
    expect(ids(jamiesHome.myLeads ?? []).sort()).toEqual([shared, jamiesOwn].sort());
    // The lead's event, made at Closing, has the same salespeople and is both people's too.
    expect(await jenna.get<FlowEvent[]>("/api/events")).toEqual([]);
    const closing = await admin.send<Lead>("POST", `/api/leads/${shared}/status`, { status: "closing", override: true });
    const sharedEvent = closing.event!.id;
    expect(await listOf(sharedEvent)).toEqual([people.jamie, people.jenna]);
    expect(ids(await jenna.get<FlowEvent[]>("/api/events"))).toEqual([sharedEvent]);
    expect((await jenna.call("GET", `/api/events/${sharedEvent}`)).status).toBe(200);
  });
});

describe("reports count a shared event once per salesperson", () => {
  it("gives each salesperson the whole lead in their row, and the company total counts it once", async () => {
    await newLead([people.jamie, people.jenna]);
    await newLead([people.jamie]);
    await newLead();
    const dashboard = await admin.get<LeadDashboard>("/api/leads/dashboard?from=2026-10-01&to=2026-10-31");
    expect(dashboard.totals.leads).toBe(3);
    expect(Object.fromEntries(dashboard.bySalesperson.map((row) => [String(row.salespersonId), row.leads])))
      .toEqual({ [people.jamie]: 2, [people.jenna]: 1, null: 1 });
    // A salesperson's own dashboard counts the shared lead too, in their row
    // and in the row of the colleague they share it with.
    const jennas = await jenna.get<LeadDashboard>("/api/leads/dashboard?from=2026-10-01&to=2026-10-31");
    expect(jennas.totals.leads).toBe(1);
    expect(Object.fromEntries(jennas.bySalesperson.map((row) => [String(row.salespersonId), row.leads])))
      .toEqual({ [people.jamie]: 1, [people.jenna]: 1 });
  });
});
