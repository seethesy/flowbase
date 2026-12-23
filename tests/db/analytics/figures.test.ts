import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { answerValue, figuresReportSchema, type FigureKey } from "../../../shared/analytics";
import { baseInvoiceContent } from "../../../shared/document-template";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import type { RunWithDb } from "../../../worker/hono";
import { figuresReport } from "../../../worker/records/analytics/figures";
import { salesOverview } from "../../../worker/records/sales/sales-overview";
import { salesReport } from "../../../worker/records/sales/sales";
import { leadOfEvent } from "../lead-of-event";

// The shared business figures through the real API and database: whose records
// they read, what an event is worth, and the screens that show the same figure.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const people = {
  admin: "c1100000-0000-4000-8000-000000000001",
  manager: "c1100000-0000-4000-8000-000000000002",
  sam: "c1100000-0000-4000-8000-000000000003",
  rae: "c1100000-0000-4000-8000-000000000004",
  kit: "c1100000-0000-4000-8000-000000000005",
  tess: "c1100000-0000-4000-8000-000000000006",
};
const roleOf: Record<keyof typeof people, Role> = {
  admin: "admin", manager: "sales_manager", sam: "salesperson", rae: "salesperson", kit: "kitchen_staff", tess: "technical",
};
const actor = (who: keyof typeof people): Actor => ({ userId: people[who], role: roleOf[who] });
const call = (who: keyof typeof people, figures: FigureKey[], query = "from=2026-04-01&to=2026-04-30") =>
  createApp({ withDb, resolveActor: async () => actor(who) }).request(
    `/api/analytics/figures?${query}${figures.map((figure) => `&figure=${figure}`).join("")}`, {}, { ASSETS: { fetch } });
const read = async (...args: Parameters<typeof call>) => {
  const response = await call(...args);
  expect(response.status, await response.clone().text()).toBe(200);
  return figuresReportSchema.parse(await response.json());
};

const tables = sql`truncate table invoices, event_cost_lines, event_financials, lead_status_history, lead_salespeople, proposal_mappings, proposal_versions, proposals, leads, events, users, audit_log cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(s.users).values(Object.entries(people).map(([name, id], i) => ({
    id, email: `${name}@analytics.example`, name, role: roleOf[name as keyof typeof people], mobile: `20255511${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

let n = 0;
type EventRow = typeof s.events.$inferInsert;
// A Finished event worth `revenueCents`, typed on its Financials card.
async function finished(revenueCents: number | null, options: { costs?: number[]; complete?: boolean; event?: Partial<EventRow> } = {}) {
  n += 1;
  const [event] = await db.insert(s.events).values({
    title: `Synthetic event ${n}`, startsAt: new Date("2026-04-11T18:00:00Z"), status: "finished", eventType: "Wedding", ...options.event,
  }).returning();
  if (revenueCents !== null || options.complete)
    await db.insert(s.eventFinancials).values({ eventId: event.id, revenueCents, costsComplete: options.complete ?? false });
  for (const amountCents of options.costs ?? []) await db.insert(s.eventCostLines).values({ eventId: event.id, category: "Food", amountCents });
  return event.id;
}
async function proposalFor(leadId: string, totalCents: number, values: Partial<typeof s.proposals.$inferInsert> = {}) {
  const [proposal] = await db.insert(s.proposals).values({ leadId, title: "Synthetic proposal", active: true, ...values }).returning();
  const [version] = await db.insert(s.proposalVersions).values({
    proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date("2026-03-01T12:00:00Z"),
    docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    pricing: { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
  }).returning();
  await db.update(s.proposals).set({ currentVersionId: version.id }).where(eq(s.proposals.id, proposal.id));
}
// A lead booked on these instants, worth its proposal.
const eventOf = async (leadId: string, values: Partial<EventRow> = {}) => {
  n += 1;
  const [event] = await db.insert(s.events).values({ title: `Synthetic event ${n}`, startsAt: new Date("2026-06-01T18:00:00Z"), status: "preparation", leadId, ...values }).returning();
  return event.id;
};
async function booked(totalCents: number | null, at: string[], values: Partial<typeof s.leads.$inferInsert> = {}) {
  n += 1;
  const [lead] = await db.insert(s.leads).values({ name: `Person ${n}`, eventName: `Synthetic lead ${n}`, eventType: "Wedding", status: "closed", ...values }).returning();
  for (const createdAt of at) await db.insert(s.leadStatusHistory).values({ leadId: lead.id, fromStatus: "closing", toStatus: "closed", createdAt: new Date(createdAt) });
  if (totalCents !== null) await proposalFor(lead.id, totalCents);
  return lead.id;
}
const invoiceFor = (eventId: string, amountTotal: number, needsLines = false) => db.insert(s.invoices).values({
  eventId, number: `INV-AN-${n}`, amountTotal, balanceDue: amountTotal, documentId: eventId, needsLines,
  content: { lines: [], adjustments: [], paymentText: "" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "", logo: null },
  eventTitle: "Synthetic event", eventDate: "2026-04-11", clientName: "Example Client", recipient: "",
});

describe("who reads which figures", () => {
  it("refuses a salesperson everything but the sales figures, which cover their own leads", async () => {
    await finished(800_000, { costs: [600_000], complete: true });
    await booked(300_000, ["2026-04-03T16:00:00Z"], { assignedSalespersonId: people.sam });
    const shared = await booked(500_000, ["2026-04-20T16:00:00Z"], { assignedSalespersonId: people.rae });
    await db.insert(s.leadSalespeople).values({ leadId: shared, userId: people.sam });
    await booked(900_000, ["2026-04-21T16:00:00Z"], { assignedSalespersonId: people.rae });

    for (const figures of [["profit"], ["cost"], ["margin"], ["revenue"], ["booked_revenue"], ["bookings", "profit"]] satisfies FigureKey[][])
      expect((await call("sam", figures)).status, figures.join()).toBe(403);
    const own = await read("sam", ["bookings", "booked_value", "average_event_value"]);
    expect(own.scope).toBe("own");
    expect(own.figures.bookings).toMatchObject({ state: "value", value: 2, records: 2 });
    expect(own.figures.booked_value).toMatchObject({ value: 800_000 });
    expect(own.figures.average_event_value).toMatchObject({ value: 400_000 });
    for (const who of ["admin", "manager"] as const) {
      const all = await read(who, ["bookings", "booked_value", "profit"]);
      expect(all.scope).toBe("all");
      expect(all.figures.bookings).toMatchObject({ value: 3 });
      expect(all.figures.profit).toMatchObject({ value: 200_000 });
    }
    for (const who of ["kit", "tess"] as const) expect((await call(who, ["bookings"])).status).toBe(403);
  });

  it("tells someone who reads Analytics but not payments which figures they can't see", async () => {
    await finished(800_000, { costs: [600_000], complete: true });
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "read" } });
    try {
      const reader: Actor = { userId: people.kit, role: "marketing" };
      const { figures } = await figuresReport(db, reader, { from: "2026-04-01", to: "2026-04-30", figures: ["revenue", "profit"], types: [] });
      expect(figures).toMatchObject({ revenue: { value: 800_000 }, profit: { state: "not_allowed", records: 0 } });
      await expect(figuresReport(db, reader, { from: "2026-04-01", to: "2026-04-30", figures: ["profit", "cost"], types: [] })).rejects.toMatchObject({ status: 403 });
    } finally {
      setPolicyMatrix(null);
    }
  });

  it("refuses a request it can't read", async () => {
    for (const query of ["from=2026-04-30&to=2026-04-01", "from=2026-04-01", "from=2026-04-01&to=2026-04-30&by=week"])
      expect((await call("admin", ["revenue"], query)).status).toBe(400);
    expect((await call("admin", [])).status).toBe(400);
  });
});

describe("what the figures count", () => {
  it("leaves internal, archived and unbooked events out of every figure", async () => {
    await finished(800_000, { costs: [500_000, 100_000], complete: true });
    const keys: FigureKey[] = ["revenue", "booked_revenue", "cost", "profit", "margin", "bookings", "booked_value", "average_event_value"];
    const lead = await booked(300_000, ["2026-04-03T16:00:00Z"]);
    const before = await read("admin", keys);
    expect(before.figures.cost).toMatchObject({ value: 600_000 });
    expect(before.figures.margin).toMatchObject({ value: 25, of: 800_000 });
    await finished(900_000, { costs: [100], complete: true, event: { internal: true, eventType: "Internal" } });
    await finished(700_000, { complete: true, event: { archivedAt: new Date() } });
    await finished(600_000, { complete: true, event: { status: "pending" } });
    await finished(600_000, { complete: true, event: { status: "canceled" } });
    await booked(400_000, ["2026-04-03T16:00:00Z"], { archivedAt: new Date() });
    await booked(400_000, ["2026-04-03T16:00:00Z"], { status: "lost" });
    for (const values of [{ internal: true, eventType: "Internal" }, { archivedAt: new Date() }, { status: "canceled" as const }])
      await eventOf(await booked(400_000, ["2026-04-03T16:00:00Z"]), values);
    expect((await read("admin", keys)).figures).toEqual(before.figures);
    expect(lead).toBeTruthy();
  });

  it("dates an event by New York, so one late on the last night of a month counts in that month", async () => {
    // 11:30 PM on March 31 in New York is April 1 in UTC.
    await finished(100_000, { event: { startsAt: new Date("2026-04-01T03:30:00Z") } });
    expect((await read("admin", ["revenue"], "from=2026-03-01&to=2026-03-31")).figures.revenue).toMatchObject({ state: "value", value: 100_000, records: 1 });
    expect((await read("admin", ["revenue"])).figures.revenue).toMatchObject({ state: "no_records", records: 0 });
    const months = await read("admin", ["revenue"], "from=2026-03-01&to=2026-04-30&by=month");
    expect(months.groups.map((group) => [group.label, group.figures.revenue?.state])).toEqual([["March 2026", "value"], ["April 2026", "no_records"]]);
  });

  it("takes an event's revenue from what was typed, then its invoice, then its proposal, and counts an unknown one as left out", async () => {
    const eventId = await finished(null);
    const revenue = async () => (await read("admin", ["revenue"])).figures.revenue;
    expect(await revenue()).toMatchObject({ state: "not_enough_data", reason: "no_totals", leftOut: [{ reason: "no_total", count: 1 }] });
    await proposalFor(await leadOfEvent(db, eventId), 300_000);
    expect(await revenue()).toMatchObject({ value: 300_000 });
    await invoiceFor(eventId, 0, true);
    expect(await revenue()).toMatchObject({ value: 300_000 });
    await db.update(s.invoices).set({ amountTotal: 350_000, needsLines: false }).where(eq(s.invoices.eventId, eventId));
    expect(await revenue()).toMatchObject({ value: 350_000 });
    await db.insert(s.eventFinancials).values({ eventId, revenueCents: 0 });
    expect(await revenue()).toMatchObject({ state: "zero", value: 0, records: 1 });
  });

  it("values a lead with no event by its Active proposal, else its newest", async () => {
    const lead = await booked(null, ["2026-04-03T16:00:00Z"]);
    const value = async () => answerValue((await read("admin", ["booked_value"])).figures.booked_value!);
    await proposalFor(lead, 100_000, { active: false, createdAt: new Date("2026-03-01T12:00:00Z") });
    await proposalFor(lead, 200_000, { active: false, createdAt: new Date("2026-03-02T12:00:00Z") });
    expect(await value()).toBe(200_000);
    await db.update(s.proposals).set({ active: true }).where(sql`${s.proposals.createdAt} = '2026-03-01T12:00:00Z'`);
    expect(await value()).toBe(100_000);
  });

  it("counts a lead once, on the day it was first booked", async () => {
    await booked(300_000, ["2026-04-03T16:00:00Z", "2026-05-04T16:00:00Z"]);
    expect((await read("admin", ["bookings"])).figures.bookings).toMatchObject({ value: 1 });
    expect((await read("admin", ["bookings"], "from=2026-05-01&to=2026-05-31")).figures.bookings).toMatchObject({ state: "no_records" });
  });

  it("doesn't take the day a lead was imported as booked for the day it was booked", async () => {
    const imported = await booked(300_000, []);
    await db.insert(s.leadStatusHistory).values({ leadId: imported, fromStatus: null, toStatus: "closed", createdAt: new Date("2026-04-15T16:00:00Z") });
    const bookings = async () => (await read("admin", ["bookings"])).figures.bookings;
    expect(await bookings()).toEqual({ state: "no_records", records: 0, leftOut: [{ reason: "no_booking_date", count: 1 }] });
    // Its event's contract says when.
    await eventOf(imported, { bookedAt: new Date("2026-04-02T16:00:00Z") });
    expect(await bookings()).toEqual({ state: "value", value: 1, records: 1, leftOut: [] });
  });

  it("reads an event with no costs entered as unknown until its costs are marked complete", async () => {
    const eventId = await finished(100_000);
    const cost = async () => (await read("admin", ["cost"])).figures.cost;
    expect(await cost()).toMatchObject({ state: "not_enough_data", reason: "no_costs", leftOut: [{ reason: "no_costs", count: 1 }] });
    await db.update(s.eventFinancials).set({ costsComplete: true }).where(eq(s.eventFinancials.eventId, eventId));
    expect(await cost()).toMatchObject({ state: "zero", value: 0, records: 1 });
  });

  it("counts upcoming booked events in booked revenue, and says how many have no date", async () => {
    await finished(100_000);
    await finished(250_000, { event: { status: "preparation", startsAt: new Date("2026-04-25T18:00:00Z") } });
    await finished(400_000, { event: { status: "preparation", dateTbd: true } });
    expect((await read("admin", ["revenue", "booked_revenue"])).figures).toEqual({
      revenue: { state: "value", value: 100_000, records: 1, leftOut: [] },
      booked_revenue: { state: "value", value: 350_000, records: 2, leftOut: [{ reason: "no_date", count: 1 }] },
    });
  });

  it("follows the Event Type filter, one type or several, and splits by type", async () => {
    await finished(100_000);
    await finished(250_000, { event: { eventType: "Gala" } });
    await finished(400_000, { event: { eventType: "" } });
    const revenue = async (types: string) => answerValue((await read("admin", ["revenue"], `from=2026-04-01&to=2026-04-30${types}`)).figures.revenue!);
    expect([await revenue(""), await revenue("&type=wedding"), await revenue("&type=Wedding&type=Gala"), await revenue("&type=")]).toEqual([750_000, 100_000, 350_000, 400_000]);
    const split = await read("admin", ["revenue"], "from=2026-04-01&to=2026-04-30&by=event_type");
    expect(split.groups.map((group) => [group.label, answerValue(group.figures.revenue!)])).toEqual([["Gala", 250_000], ["Wedding", 100_000], ["", 400_000]]);
  });
});

describe("screens that show a shared figure", () => {
  it("gives Sales › Overview the same bookings and booked value as the figures", async () => {
    const now = new Date("2026-04-15T16:00:00Z");
    await booked(300_000, ["2026-04-03T16:00:00Z"], { assignedSalespersonId: people.sam });
    // Its event's invoice is what it is worth, not its two proposals added up.
    const lead = await booked(500_000, ["2026-04-20T16:00:00Z"]);
    await proposalFor(lead, 450_000, { active: false });
    const eventId = await finished(null, { event: { leadId: lead } });
    await invoiceFor(eventId, 520_000);
    await booked(700_000, ["2026-03-31T16:00:00Z"]);
    for (const who of ["admin", "sam"] as const) {
      const { figures } = await read(who, ["bookings", "booked_value"]);
      expect((await salesOverview(db, actor(who), now)).bookedThisMonth).toEqual({ count: answerValue(figures.bookings!), cents: answerValue(figures.booked_value!) });
    }
    expect((await salesOverview(db, actor("admin"), now)).bookedThisMonth).toEqual({ count: 2, cents: 820_000 });
    expect((await salesOverview(db, actor("sam"), now)).bookedThisMonth).toEqual({ count: 1, cents: 300_000 });
  });

  it("gives Sales › Analytics the booked revenue of each event month", async () => {
    await finished(100_000);
    const upcoming = await finished(null, { event: { status: "preparation" } });
    await invoiceFor(upcoming, 250_000);
    await finished(400_000, { event: { status: "preparation", startsAt: new Date("2026-05-02T18:00:00Z") } });
    // No date yet: it belongs to no month.
    await finished(900_000, { event: { status: "preparation", dateTbd: true } });
    const months = await read("admin", ["booked_revenue"], "from=2026-04-01&to=2026-05-31&by=month");
    const report = await salesReport(db, actor("admin"), { from: "2026-04-01", to: "2026-05-31" });
    expect(report.bookedByMonth.map((row) => row.totalCents)).toEqual([350_000, 400_000]);
    expect(months.groups.map((group) => answerValue(group.figures.booked_revenue!))).toEqual([350_000, 400_000]);
  });
});
