import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { EventHub } from "../../../shared/event-hub";
import type { EventTimeline } from "../../../shared/event-timeline";
import { LIST_PAGE } from "../../../shared/list-pages";
import { paymentHistory, type EventPayments, type PaymentListRow } from "../../../shared/payments";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import { countingDb } from "../counting-db";
import { emitPaymentReminders, PAYMENT_REMINDER_BATCH } from "../../../worker/records/sales/payments";
import { eventNumber, expectPortions, latestFirst, manyEvents } from "./portions";

// The event timeline, payment schedule and log and payment
// reminders and overdue through the real API and database.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c1260000-0000-4000-8000-000000000001",
  sam: "c1260000-0000-4000-8000-000000000002",
  pat: "c1260000-0000-4000-8000-000000000003",
  casey: "c1260000-0000-4000-8000-000000000004",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["sam", "salesperson", "full_time"],
  // A part-time salesperson: assigned to an event, but not FT+.
  ["pat", "salesperson", "part_time"],
  ["casey", "staff", "full_time"],
];
const signedInAs = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({
    withDb,
    resolveActor: async () => ({ userId: people[who], role: employmentType === "part_time" ? "part_time_staff" : role, employmentType }),
  });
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
  const send = async <T>(
    method: string,
    path: string,
    body?: unknown,
    status = method === "POST" ? 201 : 200,
  ) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const sam = signedInAs("sam");
const pat = signedInAs("pat");

const tables = sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, event_staff_slots, event_shifts, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs, staff_time_off, staff_usual_weeks, chat_messages, conversation_members, conversations, action_bar_pins, dashboard_layouts, users`;
// The vendors this suite adds. Other tables point at vendors, so they can't be
// truncated here; the timeline entries that name them are gone after the truncate.
const partnerNames = ["DJ Nova", "Food Co"];
const dropPartners = () =>
  db.delete(schema.vendors).where(inArray(schema.vendors.name, partnerNames));
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await dropPartners();
  await db.insert(schema.users).values(
    directory.map(([name, role, employmentType], i) => ({
      id: people[name],
      email: `${name}@pay.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role: employmentType === "part_time" ? "part_time_staff" : role,
      mobile: `20255591${i}`,
      status: "active" as const,
    })),
  );
});
afterAll(async () => {
  await db.execute(tables);
  await dropPartners();
  await client.end();
});

const newEvent = async (title: string, date = "2026-11-14") => {
  const owner = await sam.send<Client>("POST", "/api/clients", {
    name: `Client of ${title}`,
    kind: "organization",
    contacts: [],
  });
  const event = await sam.send<FlowEvent>("POST", "/api/events", {
    title,
    date,
    startTime: "18:00",
    endTime: "23:00",
    clientId: owner.id,
  });
  await db
    .update(schema.events)
    .set({ assignedSalespersonId: people.sam })
    .where(eq(schema.events.id, event.id));
  return event;
};
const entry = (date: string, startTime: string, endTime: string, activity: string, extra = {}) => ({
  kind: "event",
  date,
  startTime,
  endTime,
  activity,
  ...extra,
});
const timelineOf = (event: FlowEvent) =>
  sam.send<EventTimeline>("GET", `/api/events/${event.id}/timeline`);
const paymentsOf = (event: FlowEvent, as = sam) =>
  as.send<EventPayments>("GET", `/api/events/${event.id}/payments`);

describe("event timeline", () => {
  it("shows two days in order, each in start order", async () => {
    const event = await newEvent("Fall gala");
    const path = `/api/events/${event.id}/timeline`;
    await sam.send("POST", path, entry("2026-11-14", "21:00", "22:00", "Cake cutting"));
    await sam.send("POST", path, entry("2026-11-13", "09:00", "11:00", "Pull rentals", { kind: "production" }));
    await sam.send("POST", path, entry("2026-11-14", "16:00", "17:30", "Guest arrival"));
    const timeline = await timelineOf(event);
    expect(timeline.days.map((day) => day.date)).toEqual(["2026-11-13", "2026-11-14"]);
    expect(timeline.days[0].entries.map((e) => e.activity)).toEqual(["Pull rentals"]);
    expect(timeline.days[1].entries.map((e) => e.activity)).toEqual([
      "Guest arrival",
      "Cake cutting",
    ]);
    expect(timeline.days[1].isEventDay).toBe(true);
  });

  it("lets an outside event partner be who without being a user", async () => {
    const event = await newEvent("Fall gala");
    const [dj] = await db
      .insert(schema.vendors)
      .values({ name: "DJ Nova", type: "event_partner" })
      .returning();
    const saved = await sam.send<EventTimeline>(
      "POST",
      `/api/events/${event.id}/timeline`,
      entry("2026-11-14", "19:00", "23:00", "Music", {
        who: { type: "vendor", vendorId: dj.id },
      }),
    );
    const music = saved.days.flatMap((d) => d.entries).find((e) => e.activity === "Music");
    expect(music?.who).toEqual({ type: "vendor", id: dj.id, name: "DJ Nova" });
    // Only event partners qualify: a food distributor is refused.
    const [food] = await db
      .insert(schema.vendors)
      .values({ name: "Food Co", type: "food_distributor" })
      .returning();
    const refused = await sam.call(
      "POST",
      `/api/events/${event.id}/timeline`,
      entry("2026-11-14", "19:00", "20:00", "Delivery", {
        who: { type: "vendor", vendorId: food.id },
      }),
    );
    expect(refused.status).toBe(400);
  });

  it("names a staff member or a role, and rejects a role not on the list", async () => {
    const event = await newEvent("Fall gala");
    const path = `/api/events/${event.id}/timeline`;
    const staffed = await sam.send<EventTimeline>(
      "POST",
      path,
      entry("2026-11-14", "17:00", "18:00", "Door", { who: { type: "staff", userId: people.casey } }),
    );
    expect(staffed.days[0].entries[0].who).toMatchObject({ type: "staff", name: "Casey" });
    await sam.send(
      "POST",
      path,
      entry("2026-11-14", "18:00", "19:00", "Passed apps", { who: { type: "role", label: "Server" } }),
    );
    const bad = await sam.call(
      "POST",
      path,
      entry("2026-11-14", "18:00", "19:00", "Mystery", { who: { type: "role", label: "Wizard" } }),
    );
    expect(bad.status).toBe(400);
  });

  it("edits and removes an entry, with an audit row each time", async () => {
    const event = await newEvent("Fall gala");
    const created = await sam.send<EventTimeline>(
      "POST",
      `/api/events/${event.id}/timeline`,
      entry("2026-11-14", "16:00", "17:00", "Guest arrival"),
    );
    const id = created.days[0].entries[0].id;
    const edited = await sam.send<EventTimeline>(
      "PUT",
      `/api/events/${event.id}/timeline/${id}`,
      entry("2026-11-14", "16:30", "17:30", "Guest arrival and welcome drink"),
    );
    expect(edited.days[0].entries[0]).toMatchObject({
      startTime: "16:30",
      activity: "Guest arrival and welcome drink",
    });
    const removed = await sam.send<EventTimeline>(
      "POST",
      `/api/events/${event.id}/timeline/${id}/archive`,
      {},
      200,
    );
    expect(removed.days.flatMap((d) => d.entries)).toEqual([]);
    const actions = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, id));
    expect(actions.map((a) => a.action).sort()).toEqual(["archive", "create", "update"]);
  });

  it("rejects an entry that ends when it starts, and an area the event doesn't have", async () => {
    const event = await newEvent("Fall gala");
    const path = `/api/events/${event.id}/timeline`;
    expect((await sam.call("POST", path, entry("2026-11-14", "16:00", "16:00", "Nothing"))).status).toBe(400);
    expect(
      (await sam.call("POST", path, entry("2026-11-14", "16:00", "17:00", "Toast", { where: "Moon" }))).status,
    ).toBe(400);
  });

  it("is on the hub for everyone who can open the event", async () => {
    const event = await newEvent("Fall gala");
    const hub = await sam.send<EventHub>("GET", `/api/events/${event.id}/hub`);
    expect(hub.sections).toContain("timeline");
  });
});

describe("payment schedule and log", () => {
  it("shows a $3,500 balance on $5,000 with a $1,500 deposit paid", async () => {
    const event = await newEvent("Fall gala");
    const base = `/api/events/${event.id}/payments`;
    await sam.send("POST", `${base}/schedule`, {
      kind: "deposit",
      label: "Deposit",
      amountCents: 150_000,
      dueDate: "2027-01-10",
    });
    await sam.send("POST", `${base}/schedule`, {
      kind: "balance",
      label: "Balance",
      amountCents: 350_000,
      dueDate: "2027-02-10",
    });
    const paid = await sam.send<EventPayments>("POST", base, {
      method: "zelle",
      amountCents: 150_000,
      receivedOn: "2026-11-01",
      reference: "ZEL-8841",
    });
    expect(paid).toMatchObject({
      totalCents: 500_000,
      paidCents: 150_000,
      balanceCents: 350_000,
      overdueCount: 0,
    });
    expect(paid.payments[0]).toMatchObject({
      method: "zelle",
      reference: "ZEL-8841",
      recordedBy: { id: people.sam, name: "Sam" },
    });
    const across = await sam.send<{ eventId: string; type: string; kind: string | null; amountCents: number; paidCents: number; balanceCents: number }[]>("GET", "/api/events/payments/all");
    expect(across.filter((row) => row.eventId === event.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "scheduled", kind: "deposit", amountCents: 150_000, paidCents: 150_000, balanceCents: 0 }),
      expect.objectContaining({ type: "scheduled", kind: "balance", amountCents: 350_000, paidCents: 0, balanceCents: 350_000 }),
      expect.objectContaining({ type: "received", kind: null, amountCents: 150_000 }),
    ]));
  });

  it("counts each event's payments against its own schedule in the list across events", async () => {
    const [gala, picnic] = [await newEvent("Fall gala"), await newEvent("Picnic")];
    for (const [event, amountCents] of [[gala, 30_000], [picnic, 10_000]] as const) {
      for (const dueDate of ["2027-02-10", "2027-01-10"])
        await sam.send("POST", `/api/events/${event.id}/payments/schedule`, { kind: "installment", amountCents: 20_000, dueDate });
      await sam.send("POST", `/api/events/${event.id}/payments`, { method: "check", amountCents, receivedOn: "2026-11-01" });
    }
    const rows = await sam.send<{ eventTitle: string; type: string; dueDate: string; paidCents: number; balanceCents: number }[]>("GET", "/api/events/payments/all");
    const of = (title: string) => rows.filter((row) => row.eventTitle === title).map((row) => [row.type, row.dueDate, row.paidCents, row.balanceCents]);
    expect(of("Fall gala")).toEqual([["scheduled", "2027-02-10", 10_000, 10_000], ["scheduled", "2027-01-10", 20_000, 0], ["received", "2026-11-01", 30_000, 0]]);
    expect(of("Picnic")).toEqual([["scheduled", "2027-02-10", 0, 20_000], ["scheduled", "2027-01-10", 10_000, 10_000], ["received", "2026-11-01", 10_000, 0]]);
    expect(rows.map((row) => row.dueDate)).toEqual(rows.map((row) => row.dueDate).sort().reverse());
  });

  it("gives the money to the scheduled payment added first when two are due on one day, on the event's page and in the list", async () => {
    const event = await newEvent("Fall gala");
    const item = (label: string, createdAt: string, dueDate = "2027-01-10") => ({ eventId: event.id, kind: "installment" as const, label, amountCents: 20_000, dueDate, createdAt: sql`${createdAt}::timestamptz` });
    // Added a microsecond apart, and stored the other way round.
    await db.insert(schema.paymentScheduleItems).values([
      item("Second", "2026-10-01T12:00:00.000002Z"), item("Later", "2026-09-01T12:00:00Z", "2027-02-10"), item("First", "2026-10-01T12:00:00.000001Z"),
    ]);
    await sam.send("POST", `/api/events/${event.id}/payments`, { method: "check", amountCents: 25_000, receivedOn: "2026-11-01" });
    const { schedule } = await paymentsOf(event);
    expect(schedule.map((row) => [row.label, row.paidCents, row.remainingCents])).toEqual([["First", 20_000, 0], ["Second", 5_000, 15_000], ["Later", 0, 20_000]]);
    const rows = await sam.send<PaymentListRow[]>("GET", "/api/events/payments/all");
    for (const row of schedule) expect(rows.find((each) => each.id === row.id)).toMatchObject({ paidCents: row.paidCents, balanceCents: row.remainingCents });
    // The reminders count the same way: First is paid.
    await emitPaymentReminders(db, new Date("2027-01-08T17:00:00Z"));
    const jobs = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:payment.due"));
    expect(jobs.map((job) => (job.payload as { body: string }).body)).toEqual(["$150.00 is still owed (Second)."]);
  });

  it("answers more rows than two portions hold in portions, each scheduled payment with what its event's page says", async () => {
    // Four rows an event: two scheduled payments due on one day of 2025, one in
    // 2027, and a payment received in 2026 that covers the first and half of the second.
    await manyEvents(db, 303, { mine: people.sam, theirs: people.admin });
    await db.execute(sql`update events set production_lead_id = ${people.casey}`);
    await db.execute(sql`
      insert into payment_schedule_items (event_id, kind, label, amount_cents, due_date, created_at)
      select e.id, 'installment', label, 20000, due + ${eventNumber} % 40, timestamptz '2025-01-01 12:00:00Z' + added * interval '1 microsecond'
      from events e, (values ('Second', date '2025-03-01', 2), ('First', date '2025-03-01', 1), ('Last', date '2027-03-01', 1)) as item (label, due, added)
    `);
    await db.execute(sql`insert into payments (event_id, method, amount_cents, received_on) select e.id, 'check', 30000, date '2026-03-01' + ${eventNumber} % 40 from events e`);
    // What was removed, and an archived event's, isn't listed or counted.
    await db.execute(sql`insert into payments (event_id, method, amount_cents, received_on, archived_at) select e.id, 'cash', 50000, '2026-03-01', now() from events e where ${eventNumber} < 5`);
    await db.execute(sql`insert into payment_schedule_items (event_id, kind, amount_cents, due_date, archived_at) select e.id, 'deposit', 50000, '2025-01-01', now() from events e where ${eventNumber} < 5`);
    await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.title, "Event 10"));

    const [events, items, received] = [await db.select().from(schema.events), await db.select().from(schema.paymentScheduleItems), await db.select().from(schema.payments)];
    const eventOf = new Map(events.map((event) => [event.id, event]));
    const live = [...items.map((row) => ({ ...row, at: row.dueDate })), ...received.map((row) => ({ ...row, at: row.receivedOn }))]
      .filter((row) => !row.archivedAt && !eventOf.get(row.eventId)!.archivedAt);
    expect(live).toHaveLength(302 * 4);
    const path = "/api/events/payments/all";
    const idOf = (row: PaymentListRow) => row.id;
    const { pages } = await expectPortions((asked) => admin.call("GET", asked), path, LIST_PAGE.payments, idOf, latestFirst(live));
    const owned = live.filter((row) => eventOf.get(row.eventId)!.assignedSalespersonId === people.sam);
    await expectPortions((asked) => sam.call("GET", asked), path, LIST_PAGE.payments, idOf, latestFirst(owned));

    // The last portion holds the oldest scheduled payments; the rest of their
    // events' rows are in the portions before it.
    const last = pages.at(-1)!;
    expect(new Set(last.map((row) => row.type))).toEqual(new Set(["scheduled"]));
    expect(new Set(last.map((row) => row.paidCents))).toEqual(new Set([10_000, 20_000]));
    for (const eventId of new Set([last[0], last[Math.floor(last.length / 2)], last.at(-1)!].map((row) => row.eventId))) {
      const own = await admin.send<EventPayments>("GET", `/api/events/${eventId}/payments`);
      expect(own.schedule.map((row) => [row.label, row.paidCents, row.remainingCents])).toEqual([["First", 20_000, 0], ["Second", 10_000, 10_000], ["Last", 0, 20_000]]);
      const shown = pages.flat().filter((row) => row.eventId === eventId && row.type === "scheduled");
      expect(new Map(shown.map((row) => [row.id, [row.paidCents, row.balanceCents]]))).toEqual(new Map(own.schedule.map((row) => [row.id, [row.paidCents, row.remainingCents]])));
    }

    // Casey leads the production of every event and sees no event's payments.
    const casey = signedInAs("casey");
    expect((await casey.call("GET", `/api/events/${last[0].eventId}`)).status).toBe(200);
    expect(await casey.send<PaymentListRow[]>("GET", path)).toEqual([]);
  });

  it("rejects a full card number in the reference", async () => {
    const event = await newEvent("Fall gala");
    const response = await sam.call("POST", `/api/events/${event.id}/payments`, {
      method: "card",
      amountCents: 10_000,
      receivedOn: "2026-11-01",
      reference: "4242 4242 4242 4242",
    });
    expect(response.status).toBe(400);
    expect((await paymentsOf(event)).payments).toEqual([]);
  });

  it("hides amounts from part-time users, even the event's own salesperson", async () => {
    const event = await newEvent("Fall gala");
    await sam.send("POST", `/api/events/${event.id}/payments/schedule`, {
      kind: "deposit",
      amountCents: 150_000,
      dueDate: "2027-01-10",
    });
    await db
      .update(schema.events)
      .set({ assignedSalespersonId: people.pat })
      .where(eq(schema.events.id, event.id));
    // Part-time Staff can't open the event's payments at all.
    const read = await pat.call("GET", `/api/events/${event.id}/payments`);
    expect([403, 404]).toContain(read.status);
    expect(await read.text()).not.toContain("150000");
    const across = await pat.call("GET", "/api/events/payments/all");
    expect(await across.text()).not.toContain("150000");
    const write = await pat.call("POST", `/api/events/${event.id}/payments`, {
      method: "cash",
      amountCents: 100,
      receivedOn: "2026-11-01",
    });
    expect([403, 404]).toContain(write.status);
    expect((await paymentsOf(event, admin)).payments).toEqual([]);
  });

  it("shows payments to Admin and to the event's FT salesperson, not to other salespeople", async () => {
    const event = await newEvent("Fall gala");
    expect((await admin.call("GET", `/api/events/${event.id}/payments`)).status).toBe(200);
    expect((await sam.call("GET", `/api/events/${event.id}/payments`)).status).toBe(200);
    const hub = await sam.send<EventHub>("GET", `/api/events/${event.id}/hub`);
    expect(hub.sections).toContain("payments");
  });

  it("emits payment.recorded once, in the same transaction as the payment", async () => {
    const event = await newEvent("Fall gala");
    await sam.send("POST", `/api/events/${event.id}/payments`, {
      method: "check",
      amountCents: 25_000,
      receivedOn: "2026-11-01",
      reference: "check #1042",
    });
    const jobs = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.type, "event:payment.recorded"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toMatchObject({ eventId: event.id, amountCents: 25_000 });
  });

  it("removes a mistaken payment and recalculates the balance", async () => {
    const event = await newEvent("Fall gala");
    const base = `/api/events/${event.id}/payments`;
    await sam.send("POST", `${base}/schedule`, {
      kind: "balance",
      amountCents: 100_000,
      dueDate: "2027-01-10",
    });
    const paid = await sam.send<EventPayments>("POST", base, {
      method: "cash",
      amountCents: 40_000,
      receivedOn: "2026-11-01",
    });
    expect(paid.balanceCents).toBe(60_000);
    const undone = await sam.send<EventPayments>(
      "POST",
      `${base}/${paid.payments[0].id}/archive`,
      {},
      200,
    );
    expect(undone.balanceCents).toBe(100_000);
  });
});

describe("the event's payment method", () => {
  const setMethod = (event: FlowEvent, paymentMethod: string | null, as = sam) =>
    as.call("PUT", `/api/events/${event.id}/payment-method`, { paymentMethod });

  it("saves on its own, changes nothing else, and is written to the event's History", async () => {
    const event = await newEvent("Fall gala");
    const response = await setMethod(event, "zelle");
    expect(response.status).toBe(200);
    const saved = (await response.json()) as FlowEvent;
    expect(saved).toEqual({ ...event, paymentMethod: "zelle", updatedAt: saved.updatedAt, assignedSalespersonId: people.sam, salespeople: saved.salespeople });
    // The version it answers with is the one the page's Edit saves from.
    const [row] = await db.select().from(schema.events).where(eq(schema.events.id, event.id));
    expect(row.updatedAt.toISOString()).toBe(saved.updatedAt);
    const entries = await sam.send<HistoryEntry[]>("GET", `/api/events/${event.id}/history`);
    expect(entries[0].changes).toEqual({ paymentMethod: { before: null, after: "zelle" } });
    // Picking the same one again writes nothing.
    await setMethod(event, "zelle");
    expect(await sam.send<HistoryEntry[]>("GET", `/api/events/${event.id}/history`)).toHaveLength(entries.length);
    expect(((await (await setMethod(event, null)).json()) as FlowEvent).paymentMethod).toBeNull();
  });

  it("is left alone by a save of the event that doesn't name it", async () => {
    const event = await newEvent("Fall gala");
    const saved = (await (await setMethod(event, "wire")).json()) as FlowEvent;
    const after = await sam.send<FlowEvent>("PUT", `/api/events/${event.id}`, {
      title: "Autumn gala", date: saved.date, startTime: saved.startTime, endTime: saved.endTime, clientId: saved.client!.id, updatedAt: saved.updatedAt,
    }, 200);
    expect(after).toMatchObject({ title: "Autumn gala", paymentMethod: "wire" });
  });

  it("leaves each payment the method it was recorded with", async () => {
    const event = await newEvent("Fall gala");
    await setMethod(event, "zelle");
    const paid = await sam.send<EventPayments>("POST", `/api/events/${event.id}/payments`, { method: "check", amountCents: 25_000, receivedOn: "2026-11-01" });
    expect(paid.payments.map((payment) => payment.method)).toEqual(["check"]);
    await setMethod(event, "cash");
    expect((await paymentsOf(event)).payments.map((payment) => payment.method)).toEqual(["check"]);
  });

  it("is refused to someone who can't change events, for an internal event and for a method that isn't one", async () => {
    const event = await newEvent("Fall gala");
    expect([403, 404]).toContain((await setMethod(event, "zelle", pat)).status);
    expect((await setMethod(event, "barter")).status).toBe(400);
    await db.update(schema.events).set({ internal: true, clientId: null }).where(eq(schema.events.id, event.id));
    expect((await setMethod(event, "zelle", admin)).status).toBe(400);
    const [row] = await db.select().from(schema.events).where(eq(schema.events.id, event.id));
    expect(row.paymentMethod).toBeNull();
  });
});

describe("payment reminders and overdue", () => {
  const today = () => utcToBusinessTime(new Date()).date;

  it("flags a past-due item with no matching payment as overdue", async () => {
    const event = await newEvent("Fall gala");
    const base = `/api/events/${event.id}/payments`;
    await sam.send("POST", `${base}/schedule`, {
      kind: "deposit",
      amountCents: 150_000,
      dueDate: addLocalDays(today(), -1),
    });
    const page = await paymentsOf(event);
    expect(page.overdueCount).toBe(1);
    expect(page.overdueCents).toBe(150_000);
    expect(page.schedule[0].overdue).toBe(true);
    expect(paymentHistory(page).rows).toMatchObject([{ type: "scheduled", date: addLocalDays(today(), -1), item: { overdue: true, remainingCents: 150_000 } }]);
    const cleared = await sam.send<EventPayments>("POST", base, {
      method: "ach",
      amountCents: 150_000,
      receivedOn: today(),
    });
    expect(cleared.overdueCount).toBe(0);
    expect(paymentHistory(cleared).rows.map((row) => row.type)).toEqual(["received"]);
  });

  it("queues one reminder for the salesperson when a payment is due in 3 days", async () => {
    const event = await newEvent("Fall gala");
    await sam.send("POST", `/api/events/${event.id}/payments/schedule`, {
      kind: "balance",
      label: "Balance",
      amountCents: 350_000,
      dueDate: "2026-11-07",
    });
    // Noon in New York on Nov 4, 2026: three days before the due date.
    const now = new Date("2026-11-04T17:00:00Z");
    await emitPaymentReminders(db, now);
    await emitPaymentReminders(db, now);
    await emitPaymentReminders(db, new Date("2026-11-04T21:00:00Z"));
    const jobs = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.type, "event:payment.due"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].payload).toMatchObject({
      recipientIds: [people.sam],
      link: `/events/${event.id}`,
    });
  });

  it("sends nothing before the window opens or once the item is paid", async () => {
    const event = await newEvent("Fall gala");
    const base = `/api/events/${event.id}/payments`;
    await sam.send("POST", `${base}/schedule`, {
      kind: "balance",
      amountCents: 100_000,
      dueDate: "2026-11-07",
    });
    await emitPaymentReminders(db, new Date("2026-11-03T17:00:00Z"));
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:payment.due"))).toHaveLength(0);
    await sam.send("POST", base, { method: "wire", amountCents: 100_000, receivedOn: "2026-11-03" });
    await emitPaymentReminders(db, new Date("2026-11-04T17:00:00Z"));
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:payment.due"))).toHaveLength(0);
  });

  it("queues one overdue notice per item once it is past due", async () => {
    const event = await newEvent("Fall gala");
    await sam.send("POST", `/api/events/${event.id}/payments/schedule`, {
      kind: "balance",
      amountCents: 100_000,
      dueDate: "2026-11-07",
    });
    const later = new Date("2026-11-09T17:00:00Z");
    await emitPaymentReminders(db, later);
    await emitPaymentReminders(db, new Date("2026-11-10T17:00:00Z"));
    const jobs = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.type, "event:payment.overdue"));
    expect(jobs).toHaveLength(1);
  });

  const queuedReminders = async () =>
    (await db.select().from(schema.jobs)).filter((job) => job.type === "event:payment.due" || job.type === "event:payment.overdue")
      .map((job) => [job.type, (job.payload as { body: string }).body]).sort();
  const scheduled = (event: FlowEvent, rows: [label: string, amountCents: number, dueDate: string][]) =>
    db.insert(schema.paymentScheduleItems).values(rows.map(([label, amountCents, dueDate]) => ({ eventId: event.id, kind: "installment" as const, label, amountCents, dueDate })));

  it("doesn't try an item again once its reminder is queued, and still tells about the next ones", async () => {
    const event = await newEvent("Fall gala");
    await scheduled(event, [["First", 10_000, "2026-11-07"], ["Second", 20_000, "2026-11-12"]]);
    const counted = countingDb(client);
    const sweep = (at: string) => counted.during(() => emitPaymentReminders(counted.db, new Date(at)));
    const inserts = (queries: string[]) => queries.filter((query) => query.startsWith('insert into "jobs"')).length;
    expect(inserts(await sweep("2026-11-05T17:00:00Z"))).toBe(1);
    expect(inserts(await sweep("2026-11-05T18:00:00Z"))).toBe(0);
    // Overdue from the 8th, and the second due within 3 days from the 9th.
    expect(inserts(await sweep("2026-11-08T17:00:00Z"))).toBe(1);
    expect(inserts(await sweep("2026-11-08T18:00:00Z"))).toBe(0);
    expect(inserts(await sweep("2026-11-09T17:00:00Z"))).toBe(1);
    expect(inserts(await sweep("2026-11-09T18:00:00Z"))).toBe(0);
    expect(await queuedReminders()).toEqual([
      ["event:payment.due", "$100.00 is still owed (First)."],
      ["event:payment.due", "$200.00 is still owed (Second)."],
      ["event:payment.overdue", "$100.00 was due Nov 7, 2026 (First)."],
    ]);
  });

  it("sends each reminder once even after its job is cleared away, and once more for a new due date", async () => {
    const event = await newEvent("Fall gala");
    await scheduled(event, [["Balance", 10_000, "2026-11-07"]]);
    const clearJobs = () => db.delete(schema.jobs);
    expect(await emitPaymentReminders(db, new Date("2026-11-05T17:00:00Z"))).toBe(1);
    await clearJobs();
    expect(await emitPaymentReminders(db, new Date("2026-11-06T17:00:00Z"))).toBe(0);
    expect(await emitPaymentReminders(db, new Date("2026-11-08T17:00:00Z"))).toBe(1);
    await clearJobs();
    expect(await emitPaymentReminders(db, new Date("2026-12-08T17:00:00Z"))).toBe(0);
    // Moved to a later date: one due reminder and one overdue notice for it.
    await db.update(schema.paymentScheduleItems).set({ dueDate: "2026-12-20" }).where(eq(schema.paymentScheduleItems.eventId, event.id));
    expect(await emitPaymentReminders(db, new Date("2026-12-18T17:00:00Z"))).toBe(1);
    expect(await emitPaymentReminders(db, new Date("2026-12-19T17:00:00Z"))).toBe(0);
    expect(await emitPaymentReminders(db, new Date("2026-12-21T17:00:00Z"))).toBe(1);
    expect(await emitPaymentReminders(db, new Date("2026-12-22T17:00:00Z"))).toBe(0);
  });

  it("asks for what is left after the payments received, oldest due date first, and skips settled, archived and unassigned events", async () => {
    const partly = await newEvent("Partly paid");
    await scheduled(partly, [["Deposit", 10_000, "2026-11-01"], ["Middle", 20_000, "2026-11-06"], ["Later", 5_000, "2026-12-30"]]);
    await db.insert(schema.payments).values([
      { eventId: partly.id, method: "cash", amountCents: 15_000, receivedOn: "2026-11-01" },
      // A removed payment doesn't count.
      { eventId: partly.id, method: "cash", amountCents: 50_000, receivedOn: "2026-11-01", archivedAt: new Date() },
    ]);
    const settled = await newEvent("Settled");
    await scheduled(settled, [["Settled", 10_000, "2026-11-01"]]);
    await db.insert(schema.payments).values({ eventId: settled.id, method: "cash", amountCents: 10_000, receivedOn: "2026-11-01" });
    const archived = await newEvent("Archived");
    await scheduled(archived, [["Archived", 10_000, "2026-11-01"]]);
    await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.id, archived.id));
    const unassigned = await newEvent("Unassigned");
    await scheduled(unassigned, [["Unassigned", 10_000, "2026-11-01"]]);
    await db.update(schema.events).set({ assignedSalespersonId: null }).where(eq(schema.events.id, unassigned.id));
    expect(await emitPaymentReminders(db, new Date("2026-11-04T17:00:00Z"))).toBe(1);
    expect(await queuedReminders()).toEqual([["event:payment.due", "$150.00 is still owed (Middle)."]]);
  });

  it("tells about a limited number of items a run, the oldest first, and the rest on the next", async () => {
    const event = await newEvent("Fall gala");
    await scheduled(event, [["Newest", 100, "2026-11-03"], ...Array.from({ length: PAYMENT_REMINDER_BATCH }, (_, i): [string, number, string] => [`Item ${i}`, 100, "2026-11-01"])]);
    const now = new Date("2026-11-04T17:00:00Z");
    expect(await emitPaymentReminders(db, now)).toBe(PAYMENT_REMINDER_BATCH);
    expect(JSON.stringify(await queuedReminders())).not.toContain("Newest");
    expect(await emitPaymentReminders(db, now)).toBe(1);
    expect(await emitPaymentReminders(db, now)).toBe(0);
  });

  it("follows the reminder days in the business settings", async () => {
    const event = await newEvent("Fall gala");
    await sam.send("POST", `/api/events/${event.id}/payments/schedule`, {
      kind: "balance",
      amountCents: 100_000,
      dueDate: "2026-11-14",
    });
    // Settings outlive the truncate above, so put the default back afterwards.
    try {
      await admin.send("PUT", "/api/settings/defaults", await defaultsWith(7), 200);
      await emitPaymentReminders(db, new Date("2026-11-07T17:00:00Z"));
      expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:payment.due"))).toHaveLength(1);
    } finally {
      await admin.send("PUT", "/api/settings/defaults", await defaultsWith(3), 200);
    }
  });
});

async function defaultsWith(paymentReminderDays: number) {
  const current = await admin.send<{ defaults: Record<string, unknown> }>("GET", "/api/settings");
  return { ...current.defaults, paymentReminderDays };
}
