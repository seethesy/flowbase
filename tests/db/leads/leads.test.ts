import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import {
  events,
  leads,
  leadStatusHistory,
  jobs,
  proposals,
} from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createLead } from "../../../worker/records/leads/leads";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { Lead, LeadIntake } from "../../../shared/leads";
import { and, eq, inArray } from "drizzle-orm";

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "a0000000-0000-4000-8000-000000000001",
  manager: "a0000000-0000-4000-8000-000000000002",
  sam: "a0000000-0000-4000-8000-000000000003",
  sue: "a0000000-0000-4000-8000-000000000004",
  kitchen: "a0000000-0000-4000-8000-000000000005",
};
const signedInAs = (
  userId: string,
  role: Role,
  employmentType: EmploymentType = "full_time",
) => {
  const actor: Actor = { userId, role: employmentType === "part_time" ? "part_time_staff" : role, employmentType };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
      env,
    );
  return {
    call,
    get: async <T>(path: string) => {
      const response = await call("GET", path);
      expect(response.status).toBe(200);
      return (await response.json()) as T;
    },
    post: async <T>(path: string, body: unknown, status = 200) => {
      const response = await call("POST", path, body);
      expect(response.status).toBe(status);
      return (await response.json()) as T;
    },
  };
};
const admin = signedInAs(people.admin, "admin");
const manager = signedInAs(people.manager, "sales_manager");
const sam = signedInAs(people.sam, "salesperson");
const sue = signedInAs(people.sue, "salesperson");
const partTimeSam = signedInAs(people.sam, "salesperson", "part_time");
const kitchen = signedInAs(people.kitchen, "kitchen_lead");

// Each seeded lead is its own source record: the same source and source lead id
// again would update the first lead.
let sourceLeadNumber = 1000;
const intake = (overrides: Partial<LeadIntake> = {}): LeadIntake => ({
  channel: "webhook",
  source: "Bark",
  sourceLeadId: `bark-${(sourceLeadNumber += 1)}`,
  sourceLeadUrl: "https://bark.example/leads/1001",
  purchased: true,
  name: "Maya Ortiz",
  email: "maya@example.com",
  phone: "(202) 555-0142",
  eventDate: "2026-11-14",
  guestCount: 80,
  location: "Brooklyn, NY",
  eventType: "Wedding",
  budget: "$12,000",
  message: "Plated dinner for 80.",
  ...overrides,
});
const seed = async (overrides: Partial<LeadIntake> = {}) =>
  (await createLead(db, intake(overrides))).id;
const names = (rows: Lead[]) => rows.map((row) => row.name);
const jobTypes = async () =>
  (await db.select({ type: jobs.type }).from(jobs)).map((row) => row.type);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  // Lead owners must be active sales users.
  await db
    .insert(schema.users)
    .values(
      (
        [
          ["admin", "admin"],
          ["manager", "sales_manager"],
          ["sam", "salesperson"],
          ["sue", "salesperson"],
          ["kitchen", "kitchen_lead"],
        ] as const
      ).map(([name, role], i) => ({
        id: people[name],
        email: `${name}@leads.example`,
        name: name[0].toUpperCase() + name.slice(1),
        role,
        mobile: `20255592${i}`,
        status: "active" as const,
      })),
    )
    // Another file may have left a user with the same id behind.
    .onConflictDoUpdate({
      target: schema.users.id,
      set: { role: sql`excluded.role`, status: "active", archivedAt: null },
    });
});
afterAll(async () => {
  // Leave no seeded users behind for later files (any order).
  await db.execute(sql`truncate table marketing_orders, users cascade`);
  await client.end();
});

describe("inbox", () => {
  it("stores a lead from every channel and emits the matching event", async () => {
    await seed({ channel: "webhook", name: "Webhook", sourceLeadId: "bark-1001" });
    await seed({ channel: "collector", name: "Collector" });
    await seed({ channel: "manual", name: "Manual" });
    await seed({ channel: "import", name: "Import" });
    // The four share an email, so each later one also reports possible duplicates
    // (covered in lead-duplicates.test.ts).
    const types = (await jobTypes())
      .filter((type) => type !== "event:lead.duplicates_found")
      .sort();
    expect(types).toEqual([
      "event:lead.collected",
      "event:lead.received",
      "event:lead.received",
      "event:lead.received",
    ]);
    const list = await admin.get<Lead[]>("/api/leads");
    expect(list).toHaveLength(4);
    expect(list.find((row) => row.name === "Webhook")).toMatchObject({
      channel: "webhook",
      source: "Bark",
      sourceLeadId: "bark-1001",
      purchased: true,
      status: "inquiry",
      budget: "$12,000",
      assignedSalespersonId: null,
    });
  });

  it("lists several statuses at once for each heading's Overview", async () => {
    await seed({ name: "Early" });
    const late = await seed({ name: "Late" });
    const gone = await seed({ name: "Gone" });
    await admin.post<Lead>(`/api/leads/${late}/status`, { status: "negotiation" });
    await admin.post<Lead>(`/api/leads/${gone}/status`, { status: "lost", reason: "Booked elsewhere" });
    const listed = async (status: string) =>
      names(await admin.get<Lead[]>(`/api/leads?status=${status}`)).sort();
    expect(await listed("inquiry,pitching,p_creation,p_sent")).toEqual(["Early"]);
    expect(await listed("inquiry,pitching,p_creation,p_sent,lost")).toEqual(["Early", "Gone"]);
    expect(await listed("negotiation,closing,closed")).toEqual(["Late"]);
    // An unknown status lists nothing rather than everything.
    expect(await listed("negotiation,nonsense")).toEqual([]);
  });

  it("puts a lead with no event date or no contact method in needs review", async () => {
    await seed({ name: "Complete" });
    await seed({ name: "No date", eventDate: null });
    await seed({ name: "No contact", email: "", phone: "" });
    await seed({ name: "Phone only", email: "" });
    const review = await admin.get<Lead[]>("/api/leads?needsReview=true");
    expect(names(review).sort()).toEqual(["No contact", "No date"]);
    expect(review.every((row) => row.needsReview)).toBe(true);
    const all = await admin.get<Lead[]>("/api/leads");
    expect(all.find((row) => row.name === "Complete")?.needsReview).toBe(false);
  });

  it("filters by status, source, channel and search, newest first", async () => {
    await seed({
      name: "Older",
      receivedAt: "2026-10-01T12:00:00.000Z",
      source: "Thumbtack",
      channel: "collector",
    });
    await seed({ name: "Newer", receivedAt: "2026-10-02T12:00:00.000Z" });
    await seed({ name: "Searchable", email: "zed@example.com" });
    const all = await admin.get<Lead[]>("/api/leads");
    expect(names(all).slice(-2)).toEqual(["Newer", "Older"]);
    expect(names(await admin.get<Lead[]>("/api/leads?source=Thumbtack"))).toEqual([
      "Older",
    ]);
    expect(names(await admin.get<Lead[]>("/api/leads?channel=collector"))).toEqual([
      "Older",
    ]);
    expect(names(await admin.get<Lead[]>("/api/leads?search=zed"))).toEqual([
      "Searchable",
    ]);
    expect(await admin.get<Lead[]>("/api/leads?status=lost")).toEqual([]);
    expect(await admin.get<Lead[]>("/api/leads?status=bogus")).toEqual([]);
    expect(await admin.get<Lead[]>("/api/leads?channel=bogus")).toEqual([]);
  });

  it("combines source and owner selections and sorts before paging", async () => {
    const zed = await seed({ name: "Zed", source: "Bark", receivedAt: "2026-10-01T12:00:00.000Z" });
    const amy = await seed({ name: "Amy", source: "Referral", receivedAt: "2026-10-03T12:00:00.000Z" });
    await seed({ name: "Middle", source: "Phone", receivedAt: "2026-10-02T12:00:00.000Z" });
    await admin.post(`/api/leads/${zed}/assign`, { assignedSalespersonId: people.sam });
    await admin.post(`/api/leads/${amy}/assign`, { assignedSalespersonId: people.sue });
    expect(names(await admin.get<Lead[]>("/api/leads?source=Bark,Referral"))).toEqual(["Amy", "Zed"]);
    expect(names(await admin.get<Lead[]>(`/api/leads?assigned=${people.sam},unassigned`)).sort()).toEqual(["Middle", "Zed"]);
    expect(names(await admin.get<Lead[]>(`/api/leads?assigned=${people.sam},${people.sue},unassigned`)).sort()).toEqual(["Amy", "Middle", "Zed"]);
    expect(await admin.get<Lead[]>("/api/leads?source=none")).toEqual([]);
    const first = await admin.call("GET", "/api/leads?sort=name&direction=asc&limit=2");
    expect(names(await first.json() as Lead[])).toEqual(["Amy", "Middle"]);
    const cursor = first.headers.get("X-Next-Cursor");
    expect(cursor).toBeTruthy();
    const second = await admin.get<Lead[]>(`/api/leads?sort=name&direction=asc&limit=2&cursor=${cursor}`);
    expect(names(second)).toEqual(["Zed"]);
    expect(names(await admin.get<Lead[]>("/api/leads?sort=name&direction=desc"))).toEqual(["Zed", "Middle", "Amy"]);
    await db.update(leads).set({ status: "pitching" }).where(eq(leads.id, zed));
    expect(names(await admin.get<Lead[]>("/api/leads?sort=status&direction=desc"))[0]).toBe("Zed");
  });

  it("shows a salesperson only their assigned leads and answers 404 for others", async () => {
    const mine = await seed({ name: "Mine" });
    const theirs = await seed({ name: "Theirs" });
    await seed({ name: "Unassigned" });
    await admin.post(`/api/leads/${mine}/assign`, {
      assignedSalespersonId: people.sam,
    });
    await admin.post(`/api/leads/${theirs}/assign`, {
      assignedSalespersonId: people.sue,
    });
    expect(names(await sam.get<Lead[]>("/api/leads"))).toEqual(["Mine"]);
    expect(names(await sue.get<Lead[]>("/api/leads"))).toEqual(["Theirs"]);
    expect((await sam.call("GET", `/api/leads/${theirs}`)).status).toBe(404);
    expect(
      (
        await sam.call("POST", `/api/leads/${theirs}/status`, {
          status: "pitching",
        })
      ).status,
    ).toBe(404);
    expect((await sam.call("GET", `/api/leads/${mine}`)).status).toBe(200);
    expect(await manager.get<Lead[]>("/api/leads")).toHaveLength(3);
    expect(await admin.get<Lead[]>("/api/leads")).toHaveLength(3);
    expect((await kitchen.call("GET", "/api/leads")).status).toBe(403);
  });

  it("hides the raw payload from part-time users and from every list", async () => {
    const id = await seed({
      name: "Payload",
      rawPayload: { bark: { id: 1001, answers: ["a", "b"] } },
    });
    await admin.post(`/api/leads/${id}/assign`, {
      assignedSalespersonId: people.sam,
    });
    const full = await admin.get<Lead>(`/api/leads/${id}`);
    expect(full.rawPayload).toEqual({ bark: { id: 1001, answers: ["a", "b"] } });
    expect((await sam.get<Lead>(`/api/leads/${id}`)).rawPayload).toEqual({
      bark: { id: 1001, answers: ["a", "b"] },
    });
    // Part-time Staff can't open leads at all.
    const partTime = await partTimeSam.call("GET", `/api/leads/${id}`);
    expect(partTime.status).toBe(403);
    expect(await partTime.text()).not.toContain("answers");
    expect((await partTimeSam.call("GET", "/api/leads")).status).toBe(403);
    for (const list of [
      await admin.get<Lead[]>("/api/leads"),
      await sam.get<Lead[]>("/api/leads"),
    ])
      expect(list.every((row) => !("rawPayload" in row))).toBe(true);
  });
});

describe("triage and status", () => {
  it("lists only open, unassigned leads in the triage queue", async () => {
    const a = await seed({ name: "A" });
    await seed({ name: "B" });
    const lost = await seed({ name: "Lost" });
    await admin.post(`/api/leads/${a}/assign`, {
      assignedSalespersonId: people.sam,
    });
    await admin.post(`/api/leads/${lost}/status`, {
      status: "lost",
      reason: "No budget",
    });
    expect(names(await admin.get<Lead[]>("/api/leads?triage=true"))).toEqual(["B"]);
    expect(names(await manager.get<Lead[]>("/api/leads?triage=true"))).toEqual([
      "B",
    ]);
  });

  it("lets only Admin assign or reassign, and notifies the salesperson", async () => {
    const id = await seed();
    const body = { assignedSalespersonId: people.sam };
    for (const other of [manager, sam, kitchen])
      expect((await other.call("POST", `/api/leads/${id}/assign`, body)).status).toBe(
        403,
      );
    expect(
      (
        await manager.call("POST", "/api/leads/assign", {
          leadIds: [id],
          assignedSalespersonId: people.sam,
        })
      ).status,
    ).toBe(403);
    expect((await admin.get<Lead>(`/api/leads/${id}`)).assignedSalespersonId).toBeNull();

    const assigned = await admin.post<Lead>(`/api/leads/${id}/assign`, body);
    expect(assigned.assignedSalespersonId).toBe(people.sam);
    const reassigned = await admin.post<Lead>(`/api/leads/${id}/assign`, {
      assignedSalespersonId: people.sue,
    });
    expect(reassigned.assignedSalespersonId).toBe(people.sue);
    // Assigning the same person again changes nothing and notifies nobody.
    await admin.post(`/api/leads/${id}/assign`, {
      assignedSalespersonId: people.sue,
    });
    const assignedEvents = await db
      .select({ payload: jobs.payload })
      .from(jobs)
      .where(sql`${jobs.type} = 'event:lead.assigned'`);
    expect(assignedEvents.map((row) => row.payload)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entityId: id,
          assignedSalespersonId: people.sam,
          previousSalespersonId: null,
        }),
        expect.objectContaining({
          entityId: id,
          assignedSalespersonId: people.sue,
          previousSalespersonId: people.sam,
        }),
      ]),
    );
    expect(assignedEvents).toHaveLength(2);
  });

  it("bulk assigns from the queue, all or nothing", async () => {
    const ids = [await seed({ name: "One" }), await seed({ name: "Two" })];
    const missing = "a0000000-0000-4000-8000-0000000000ff";
    const failed = await admin.call("POST", "/api/leads/assign", {
      leadIds: [...ids, missing],
      assignedSalespersonId: people.sam,
    });
    expect(failed.status).toBe(404);
    expect(await admin.get<Lead[]>("/api/leads?triage=true")).toHaveLength(2);
    const done = await admin.post<Lead[]>("/api/leads/assign", {
      leadIds: ids,
      assignedSalespersonId: people.sam,
    });
    expect(done.map((row) => row.assignedSalespersonId)).toEqual([
      people.sam,
      people.sam,
    ]);
    expect(await admin.get<Lead[]>("/api/leads?triage=true")).toEqual([]);
    expect(names(await sam.get<Lead[]>("/api/leads")).sort()).toEqual(["One", "Two"]);
  });

  it("marks a lead lost with nothing said about it, and treats lost as final", async () => {
    const id = await seed();
    const lost = await admin.post<Lead>(`/api/leads/${id}/status`, { status: "lost" });
    expect(lost).toMatchObject({ status: "lost", lostCategory: "", lostCompetitor: "", lostBudgetCents: null, lostReason: "" });
    const again = await admin.call("POST", `/api/leads/${id}/status`, {
      status: "pitching",
    });
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("INVALID_TRANSITION");
  });

  it("keeps what was entered about a loss while the lead is open again", async () => {
    const id = await seed();
    const details = { lostCategory: "Price", lostCompetitor: "Example Catering", lostBudgetCents: 500_000 };
    const status = (body: object) => admin.post<Lead>(`/api/leads/${id}/status`, { override: true, ...body });
    expect(await status({ status: "lost", reason: "Too far", lost: details })).toMatchObject({ status: "lost", lostReason: "Too far", ...details });
    // The note is the move's reason in the lead's status history.
    expect(await db.select({ reason: leadStatusHistory.reason }).from(leadStatusHistory).where(and(eq(leadStatusHistory.leadId, id), eq(leadStatusHistory.toStatus, "lost"))))
      .toEqual([{ reason: "Too far" }]);
    expect(await status({ status: "pitching" })).toMatchObject({ status: "pitching", ...details });
    // Lost again: a field left out stays, one sent empty is cleared.
    expect(await status({ status: "lost", lost: { lostCompetitor: "" } }))
      .toMatchObject({ status: "lost", lostReason: "Too far", ...details, lostCompetitor: "" });
  });

  it("takes only a reason its list offers, and keeps an archived one on the leads that have it", async () => {
    const [value] = await db.insert(schema.listValues).values({ listKey: "lost_reason", label: "Synthetic reason", sortOrder: 99 }).returning();
    try {
      const [used, other] = [await seed(), await seed()];
      const lose = (id: string, lostCategory: string) => admin.call("POST", `/api/leads/${id}/status`, { status: "lost", lost: { lostCategory } });
      expect((await lose(used, "Synthetic reason")).status).toBe(200);
      expect((await lose(other, "Not on the list")).status).toBe(400);
      expect((await admin.call("POST", `/api/settings/values/${value.id}/archive`)).status).toBe(200);
      expect((await lose(other, "Synthetic reason")).status).toBe(400);
      expect((await admin.get<Lead>(`/api/leads/${other}`)).status).toBe("inquiry");
      expect((await admin.call("PUT", `/api/leads/${used}`, { lostCategory: "Synthetic reason", lostCompetitor: "Example Catering" })).status).toBe(200);
      expect(await admin.get<Lead>(`/api/leads/${used}`)).toMatchObject({ lostCategory: "Synthetic reason", lostCompetitor: "Example Catering" });
    } finally {
      await db.delete(schema.listValues).where(eq(schema.listValues.id, value.id));
    }
  });

  it("offers the competitors entered so far, each once, to whoever may edit leads", async () => {
    for (const lostCompetitor of ["Example Catering", "example catering", "Example Catering", "Another Table", ""])
      await admin.post(`/api/leads/${await seed()}/status`, { status: "lost", lost: { lostCompetitor } });
    expect(await sam.get("/api/leads/competitors")).toEqual(["Another Table", "Example Catering"]);
    expect((await kitchen.call("GET", "/api/leads/competitors")).status).toBe(403);
  });

  it("allows pipeline moves, Closing included: there is no Convert step", async () => {
    const id = await seed();
    const skip = await admin.call("POST", `/api/leads/${id}/status`, {
      status: "p_creation",
    });
    expect(skip.status).toBe(200);
    // Closed only follows Closing.
    expect(
      (await admin.call("POST", `/api/leads/${id}/status`, { status: "closed" }))
        .status,
    ).toBe(409);
    await admin.post(`/api/leads/${id}/status`, { status: "inquiry" });
    await admin.post(`/api/leads/${id}/assign`, {
      assignedSalespersonId: people.sam,
    });
    // A salesperson moves their own lead along.
    const contacted = await sam.post<Lead>(`/api/leads/${id}/status`, {
      status: "pitching",
    });
    expect(contacted.status).toBe("pitching");
    expect(
      (await sam.post<Lead>(`/api/leads/${id}/status`, { status: "p_creation" }))
        .status,
    ).toBe("p_creation");
    const changes = await db
      .select({ payload: jobs.payload })
      .from(jobs)
      .where(sql`${jobs.type} = 'event:lead.status_changed'`);
    expect(changes).toHaveLength(4);
  });

  it("records first-response time as received to the first move to contacted", async () => {
    const id = await seed({ receivedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    expect((await admin.get<Lead>(`/api/leads/${id}`)).firstResponseSeconds).toBeNull();
    const contacted = await admin.post<Lead>(`/api/leads/${id}/status`, {
      status: "pitching",
    });
    expect(contacted.firstRespondedAt).not.toBeNull();
    expect(contacted.firstResponseSeconds).toBeGreaterThanOrEqual(7200);
    expect(contacted.firstResponseSeconds).toBeLessThan(7200 + 120);
    const expected = Math.round(
      (new Date(contacted.firstRespondedAt!).getTime() -
        new Date(contacted.receivedAt).getTime()) /
        1000,
    );
    expect(contacted.firstResponseSeconds).toBe(expected);
    const qualified = await admin.post<Lead>(`/api/leads/${id}/status`, {
      status: "p_creation",
    });
    expect(qualified.firstRespondedAt).toBe(contacted.firstRespondedAt);
  });
});

// A lead is its own record in the leads table. It has no event until it
// reaches Closing or Closed, and the events API doesn't know it.
describe("the lead record", () => {
  it("stores every new lead at Inquiry with its fields, and makes no event", async () => {
    const id = await seed({ eventName: "Ortiz wedding" });
    const [row] = await db.select().from(leads).where(eq(leads.id, id));
    expect(row).toMatchObject({
      status: "inquiry",
      eventName: "Ortiz wedding",
      name: "Maya Ortiz",
      email: "maya@example.com",
      guestCount: 80,
      location: "Brooklyn, NY",
      eventType: "Wedding",
      budget: "$12,000",
      source: "Bark",
      channel: "webhook",
      clientId: null,
      eventId: null,
    });
    expect(await db.select().from(leadStatusHistory).where(eq(leadStatusHistory.leadId, id))).toHaveLength(1);
    expect(await db.select({ id: events.id }).from(events)).toEqual([]);
    const lead = await admin.get<Lead>(`/api/leads/${id}`);
    expect(lead).toMatchObject({ id, eventName: "Ortiz wedding", eventDate: "2026-11-14", event: null, convertedEventId: null });
    // The events API has no such event, and names the lead the id belongs to.
    const missing = await admin.call("GET", `/api/events/${id}`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: "NOT_FOUND" }, leadId: id });
  });

  it("files a past lead email import as Lost when its event date has passed, New otherwise", async () => {
    const pastId = await seed({ channel: "collector", pastImport: true, eventDate: "2025-03-01", receivedAt: "2025-01-10T15:00:00.000Z" });
    const futureId = await seed({ channel: "collector", pastImport: true, eventDate: "2099-06-12", receivedAt: "2025-01-03T15:00:00.000Z" });
    // Only the import does this: a normal lead for a past date stays at Inquiry.
    const normalId = await seed({ channel: "collector", eventDate: "2025-03-01" });
    const [past] = await db.select().from(leads).where(eq(leads.id, pastId));
    expect(past).toMatchObject({ status: "lost", lostReason: "past date, imported" });
    expect(past.receivedAt.toISOString()).toBe("2025-01-10T15:00:00.000Z");
    const history = await db.select().from(leadStatusHistory).where(eq(leadStatusHistory.leadId, pastId));
    expect(history.map((row) => [row.fromStatus, row.toStatus])).toEqual(
      expect.arrayContaining([[null, "inquiry"], ["inquiry", "lost"]]),
    );
    const [future] = await db.select().from(leads).where(eq(leads.id, futureId));
    expect(future).toMatchObject({ status: "inquiry", lostReason: "" });
    expect(future.receivedAt.toISOString()).toBe("2025-01-03T15:00:00.000Z");
    const [normal] = await db.select().from(leads).where(eq(leads.id, normalId));
    expect(normal.status).toBe("inquiry");
  });

  it("keeps a lead with no event date and no event name, and takes a date later", async () => {
    const id = await seed({ name: "Noah Kim", eventDate: null });
    const lead = await admin.get<Lead>(`/api/leads/${id}`);
    expect(lead).toMatchObject({ eventDate: null, eventName: "", needsReview: true });
    expect((await admin.call("PUT", `/api/leads/${id}`, { eventDate: "2026-12-01" })).status).toBe(200);
    expect(await admin.get<Lead>(`/api/leads/${id}`)).toMatchObject({ eventDate: "2026-12-01" });
  });

  it("moves through the pipeline to Closed as the same lead, with no Convert step", async () => {
    const id = await seed();
    for (const status of ["pitching", "negotiation", "closing", "closed"])
      expect((await admin.call("POST", `/api/leads/${id}/status`, { status })).status).toBe(200);
    expect((await admin.get<Lead>(`/api/leads/${id}`)).status).toBe("closed");
    expect(await db.select({ id: leads.id }).from(leads)).toEqual([{ id }]);
    expect((await admin.call("POST", `/api/leads/${id}/convert`, {})).status).toBe(404);
  });

  it("lists only each heading's statuses, whatever ?status= asks for, and never lists a lead as an event", async () => {
    await seed({ name: "Early" });
    const late = await seed({ name: "Late" });
    const gone = await seed({ name: "Gone" });
    await admin.post<Lead>(`/api/leads/${late}/status`, { status: "negotiation" });
    await admin.post<Lead>(`/api/leads/${gone}/status`, { status: "lost", reason: "Booked elsewhere" });
    const listed = async (query: string) => names(await admin.get<Lead[]>(`/api/leads?${query}`)).sort();
    expect(await listed("heading=leads")).toEqual(["Early"]);
    expect(await listed("heading=leads&status=negotiation")).toEqual([]);
    expect(await listed("heading=sales")).toEqual(["Gone", "Late"]);
    expect(await listed("heading=sales&status=negotiation,closing,closed")).toEqual(["Late"]);
    expect(await listed("heading=sales&status=lost")).toEqual(["Gone"]);
    expect(await admin.get<FlowEvent[]>("/api/events?heading=events")).toEqual([]);
  });

  it("list rows carry the lead's event with its status, and its proposals' total", async () => {
    const booked = await seed({ name: "Booked", eventName: "Booked gala" });
    const open = await seed({ name: "Open" });
    const gone = await seed({ name: "Gone" });
    for (const status of ["negotiation", "closing"])
      await admin.post<Lead>(`/api/leads/${booked}/status`, { status });
    for (const status of ["closing", "lost"])
      await admin.post<Lead>(`/api/leads/${gone}/status`, { status, ...(status === "lost" && { reason: "Booked elsewhere" }) });
    await admin.post<Lead>(`/api/leads/${open}/status`, { status: "negotiation" });
    // Two live proposals count, an archived one and a Lost lead's don't.
    const priced = async (leadId: string, totalCents: number, extra: Partial<typeof proposals.$inferInsert> = {}) => {
      const [proposal] = await db.insert(proposals).values({ leadId, title: `Proposal ${totalCents}`, active: false, ...extra }).returning();
      const [version] = await db.insert(schema.proposalVersions).values({
        proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(),
        docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
        pricing: { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
      }).returning();
      await db.update(proposals).set({ currentVersionId: version.id }).where(eq(proposals.id, proposal.id));
    };
    await priced(booked, 250_000);
    await priced(booked, 100_000);
    await priced(gone, 999_999);
    await priced(booked, 888_888, { archivedAt: new Date() });
    const rows = await admin.get<Lead[]>("/api/leads?heading=sales&status=negotiation,closing,lost");
    const row = (id: string) => rows.find((lead) => lead.id === id)!;
    expect(row(booked).event).toMatchObject({ name: "Booked gala", status: "pending", canceled: false });
    expect(row(booked).proposalTotalCents).toBe(350_000);
    expect(row(open).event).toBeNull();
    expect(row(open).proposalTotalCents).toBeNull();
    expect(row(gone).event).toMatchObject({ status: "canceled", canceled: true });
    expect(row(gone).proposalTotalCents ?? 0).toBe(0);
    // Sorting by the total puts a lead with no proposal first.
    const sorted = await admin.get<Lead[]>("/api/leads?heading=sales&status=negotiation,closing&sort=proposalTotal&direction=asc");
    expect(sorted.map((lead) => lead.id)).toEqual([open, booked]);
  });

  it("lists a lead's tasks by lead, only for someone who may open the lead", async () => {
    const sams = await seed({ name: "Sam's lead" });
    const other = await seed({ name: "Other lead" });
    await db.update(leads).set({ assignedSalespersonId: people.sam }).where(eq(leads.id, sams));
    const made = await db.insert(schema.tasks).values([
      { title: "Call back", type: "sales", leadId: sams },
      { title: "Send menu", type: "sales", leadId: sams, status: "done" },
      { title: "Other follow-up", type: "sales", leadId: other },
      { title: "No lead", type: "sales" },
    ]).returning({ id: schema.tasks.id });
    try {
      const titles = async (as: typeof admin, query: string) =>
        (await as.get<{ title: string }[]>(`/api/tasks?${query}`)).map((task) => task.title).sort();
      expect(await titles(admin, `leadId=${sams}&includeDone=true`)).toEqual(["Call back", "Send menu"]);
      expect(await titles(admin, `leadId=${sams}`)).toEqual(["Call back"]);
      expect(await titles(admin, `leadId=${other}&includeDone=true`)).toEqual(["Other follow-up"]);
      // The lead's salesperson sees them; a salesperson who can't open the lead
      // gets none, though an open unassigned task is otherwise theirs to see.
      expect(await titles(sam, `leadId=${sams}&includeDone=true`)).toEqual(["Call back", "Send menu"]);
      expect(await titles(sue, `leadId=${sams}&includeDone=true`)).toEqual([]);
      expect(await titles(sue, "includeDone=true")).toEqual(expect.arrayContaining(["Call back", "No lead"]));
      expect((await admin.call("GET", "/api/tasks?leadId=not-an-id")).status).toBe(400);
    } finally {
      await db.delete(schema.tasks).where(inArray(schema.tasks.id, made.map((task) => task.id)));
    }
  });
});

// A record reaching P Creation by any path, with no open proposal, gets
// one; moving back and forth never makes a second.
describe("proposal at P Creation", () => {
  const live = async (leadId: string) =>
    (await db.select().from(proposals).where(eq(proposals.leadId, leadId))).filter((row) => row.archivedAt === null);

  it("starts one proposal when the lead API moves a record to P Creation", async () => {
    const id = await seed({ eventName: "Ortiz wedding" });
    await admin.post(`/api/leads/${id}/status`, { status: "pitching" });
    expect(await live(id)).toHaveLength(0);
    await admin.post(`/api/leads/${id}/status`, { status: "p_creation" });
    const [proposal] = await live(id);
    expect(proposal).toMatchObject({ title: "Ortiz wedding", clientId: null });
    await admin.post(`/api/leads/${id}/status`, { status: "pitching" });
    await admin.post(`/api/leads/${id}/status`, { status: "p_creation" });
    expect(await live(id)).toHaveLength(1);
  });

  it("isn't reachable through the events API: a lead is not an event", async () => {
    const id = await seed();
    expect((await admin.call("POST", `/api/events/${id}/status`, { status: "preparation", reason: "" })).status).toBe(404);
    expect((await admin.get<Lead>(`/api/leads/${id}`)).status).toBe("inquiry");
    expect(await live(id)).toHaveLength(0);
  });
});

describe("manual entry", () => {
  const phoneCall = {
    source: "Phone",
    name: "Priya Shah",
    phone: "(202) 555-0177",
    eventDate: "2026-12-12",
    guestCount: 40,
    message: "Called about a rehearsal dinner.",
  };

  it("shows a lead entered by phone in the inbox with source Phone", async () => {
    const created = await admin.post<Lead>("/api/leads", phoneCall, 201);
    expect(created).toMatchObject({
      channel: "manual",
      source: "Phone",
      status: "inquiry",
      name: "Priya Shah",
      assignedSalespersonId: null,
    });
    const inbox = await admin.get<Lead[]>("/api/leads?source=Phone");
    expect(inbox.map((lead) => lead.id)).toEqual([created.id]);
    expect(await jobTypes()).toContain("event:lead.received");
  });

  it("assigns a salesperson's lead to them, so only they and managers see it", async () => {
    const created = await sam.post<Lead>("/api/leads", phoneCall, 201);
    expect(created.assignedSalespersonId).toBe(people.sam);
    expect(names(await sam.get<Lead[]>("/api/leads"))).toEqual(["Priya Shah"]);
    expect(await sue.get<Lead[]>("/api/leads")).toEqual([]);
  });

  it("audits the creation and flags a duplicate on save", async () => {
    await seed({ name: "Priya Shah", email: "", phone: "(202) 555-0177" });
    const created = await admin.post<Lead>("/api/leads", phoneCall, 201);
    const history = await admin.get<{ action: string }[]>(
      `/api/leads/${created.id}/history`,
    );
    expect(history.map((entry) => entry.action)).toEqual(["create"]);
    const duplicates = await admin.get<{ lead: { id: string } }[]>(
      "/api/leads/duplicates",
    );
    expect(duplicates.map((pair) => pair.lead.id)).toContain(created.id);
  });

  it("requires a name and a source, and refuses roles that don't sell", async () => {
    expect((await admin.call("POST", "/api/leads", { ...phoneCall, name: " " })).status).toBe(400);
    expect((await admin.call("POST", "/api/leads", { ...phoneCall, source: "" })).status).toBe(400);
    expect((await kitchen.call("POST", "/api/leads", phoneCall)).status).toBe(403);
    expect(await db.select().from(events)).toHaveLength(0);
  });
});

describe("lead page edits", () => {
  const put = (who: typeof admin, id: string, body: unknown) => who.call("PUT", `/api/leads/${id}`, body);
  const edits = {
    name: "Maya O.",
    email: "maya.o@example.com",
    phone: "(202) 555-0199",
    eventName: "Ortiz rehearsal",
    eventDate: "2026-11-21",
    guestCount: 60,
    eventType: "Rehearsal dinner",
    location: "Queens, NY",
    budget: "around $40/person",
    message: "Buffet for 60.",
    source: "Referral",
    channel: "manual",
    receivedAt: "2026-10-19T13:00:00.000Z",
    sourceLeadId: "ref-7",
    sourceLeadUrl: "https://referrals.example/7",
  } as const;

  it("accepts every editable field and keeps them after a reload", async () => {
    const id = await seed();
    const response = await put(admin, id, edits);
    expect(response.status).toBe(200);
    const after = await admin.get<Lead>(`/api/leads/${id}`);
    expect(after).toMatchObject(edits);
  });

  it("refuses calculated values and the status", async () => {
    const id = await seed();
    for (const body of [
      { firstResponseSeconds: 60 },
      { firstRespondedAt: "2026-10-20T15:00:00.000Z" },
      { needsReview: false },
      { status: "pitching" },
    ])
      expect((await put(admin, id, body)).status).toBe(400);
    expect((await admin.get<Lead>(`/api/leads/${id}`)).status).toBe("inquiry");
  });

  // Nothing about a loss is required, so any of it may be cleared.
  it("edits or clears what is known of a lost lead, and refuses it on an open lead", async () => {
    const id = await seed();
    for (const body of [{ lostReason: "Budget" }, { lostCategory: "Price" }, { lostCompetitor: "Example Catering" }, { lostBudgetCents: 100 }])
      expect((await put(admin, id, body)).status).toBe(400);
    await admin.post<Lead>(`/api/leads/${id}/status`, { status: "lost", reason: "Went elsewhere" });
    expect((await put(admin, id, { lostReason: "" })).status).toBe(200);
    expect((await admin.get<Lead>(`/api/leads/${id}`)).lostReason || "").toBe("");
    expect((await put(admin, id, { lostReason: "Budget" })).status).toBe(200);
    expect((await admin.get<Lead>(`/api/leads/${id}`)).lostReason).toBe("Budget");
    const details = { lostCategory: "Price", lostCompetitor: "Example Catering", lostBudgetCents: 500_000 };
    expect((await put(admin, id, details)).status).toBe(200);
    expect(await admin.get<Lead>(`/api/leads/${id}`)).toMatchObject(details);
    expect((await put(admin, id, { lostCategory: "", lostBudgetCents: null })).status).toBe(200);
    expect(await admin.get<Lead>(`/api/leads/${id}`)).toMatchObject({ lostCategory: "", lostCompetitor: "Example Catering", lostBudgetCents: null });
  });

  it("refuses a user without leads.update in the API", async () => {
    const id = await seed();
    expect((await put(kitchen, id, { location: "Elsewhere" })).status).toBe(403);
    expect((await admin.get<Lead>(`/api/leads/${id}`)).location).toBe("Brooklyn, NY");
  });

  it("lets a salesperson edit only the leads they can see", async () => {
    const id = await seed({ name: "Sam lead" });
    await admin.post(`/api/leads/${id}/assign`, { assignedSalespersonId: people.sam });
    expect((await put(sam, id, { budget: "$5k", source: "Phone" })).status).toBe(200);
    expect((await put(sue, id, { location: "Elsewhere" })).status).toBe(404);
  });

  it("audits Source, Channel and Received changes", async () => {
    const id = await seed();
    expect((await put(admin, id, { source: "Referral", channel: "manual", receivedAt: "2026-10-19T13:00:00.000Z" })).status).toBe(200);
    const history = await admin.get<{ action: string; changes: Record<string, { before: unknown; after: unknown }> }[]>(`/api/leads/${id}/history`);
    const update = history.find((entry) => entry.action === "update");
    expect(update?.changes).toMatchObject({
      source: { before: "Bark", after: "Referral" },
      channel: { before: "webhook", after: "manual" },
      receivedAt: { after: "2026-10-19T13:00:00.000Z" },
    });
  });
});
