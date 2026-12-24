import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { answerValue, figuresReportSchema, type Answer, type FigureKey } from "../../../shared/analytics";
import { clientsReportSchema } from "../../../shared/analytics-clients";
import { partnerFigures, partnersReportSchema } from "../../../shared/analytics-partners";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import type { RunWithDb } from "../../../worker/hono";
import { salesClient } from "../../../worker/records/sales/sales";

// The reports about clients, venues and lead sources through the real API and
// database: which events, bookings and leads each row counts, that they add up
// to the shared figures, and who may read them.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const people = {
  admin: "c1200000-0000-4000-8000-000000000001",
  manager: "c1200000-0000-4000-8000-000000000002",
  sam: "c1200000-0000-4000-8000-000000000003",
  kit: "c1200000-0000-4000-8000-000000000004",
  mia: "c1200000-0000-4000-8000-000000000005",
};
const roleOf: Record<keyof typeof people, Role> = {
  admin: "admin", manager: "sales_manager", sam: "salesperson", kit: "kitchen_staff", mia: "marketing",
};
const actor = (who: keyof typeof people): Actor => ({ userId: people[who], role: roleOf[who] });
const april = "from=2026-04-01&to=2026-04-30";
const call = (who: keyof typeof people, report: "clients" | "partners" | "figures", query = april) =>
  createApp({ withDb, resolveActor: async () => actor(who) }).request(`/api/analytics/${report}?${query}`, {}, { ASSETS: { fetch } });
const read = async (...args: Parameters<typeof call>): Promise<unknown> => {
  const response = await call(...args);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json();
};
const clientsReport = async (who: keyof typeof people = "admin", query = april) => clientsReportSchema.parse(await read(who, "clients", query));
const partnersReport = async (who: keyof typeof people = "admin", query = april) => partnersReportSchema.parse(await read(who, "partners", query));

const tables = sql`truncate table invoices, event_cost_lines, event_financials, lead_status_history, lead_salespeople, proposal_mappings, proposal_versions, proposals, leads, events, venues, clients, users, audit_log cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(s.users).values(Object.entries(people).map(([name, id], i) => ({
    id, email: `${name}@clients.example`, name, role: roleOf[name as keyof typeof people], mobile: `20255512${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

let n = 0;
const clientNamed = async (name: string) => (await db.insert(s.clients).values({ name, kind: "person" }).returning())[0].id;
const venueNamed = async (name: string) => (await db.insert(s.venues).values({ name }).returning())[0].id;
// A Finished event in April worth `revenueCents`, typed on its Financials card.
async function eventWorth(revenueCents: number | null, values: Partial<typeof s.events.$inferInsert> = {}, costCents?: number) {
  n += 1;
  const [event] = await db.insert(s.events).values({
    title: `Synthetic event ${n}`, startsAt: new Date("2026-04-11T18:00:00Z"), status: "finished", eventType: "Wedding", ...values,
  }).returning();
  if (revenueCents !== null) await db.insert(s.eventFinancials).values({ eventId: event.id, revenueCents, costsComplete: costCents !== undefined });
  if (costCents !== undefined) await db.insert(s.eventCostLines).values({ eventId: event.id, category: "Food", amountCents: costCents });
  return event.id;
}
// A Closed lead that moved there on these instants.
async function leadFrom(source: string, closedAt: string[] = [], values: Partial<typeof s.leads.$inferInsert> = {}) {
  n += 1;
  const [lead] = await db.insert(s.leads).values({ name: `Person ${n}`, eventName: `Synthetic lead ${n}`, eventType: "Wedding", status: "closed", source, ...values }).returning();
  for (const createdAt of closedAt) await db.insert(s.leadStatusHistory).values({ leadId: lead.id, fromStatus: "closing", toStatus: "closed", createdAt: new Date(createdAt) });
  return lead.id;
}
async function proposalFor(leadId: string, totalCents: number, active: boolean) {
  const [proposal] = await db.insert(s.proposals).values({ leadId, title: "Synthetic proposal", active }).returning();
  const [version] = await db.insert(s.proposalVersions).values({
    proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date("2026-03-01T12:00:00Z"),
    docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    pricing: { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
  }).returning();
  await db.update(s.proposals).set({ currentVersionId: version.id }).where(eq(s.proposals.id, proposal.id));
}
type Figures = Partial<Record<FigureKey, Answer>>;
const amount = (row: { figures: Figures }, key: FigureKey = "revenue") => answerValue(row.figures[key]!);

describe("what each client has been worth", () => {
  it("adds up a client's finished and confirmed events, and agrees with the client's page", async () => {
    const clientId = await clientNamed("Avery Example");
    const lifetime = async () => (await clientsReport()).lifetime.rows.map((row) => [row.key, row.events, amount(row), amount(row, "booked_revenue")]);
    const onPage = async () => (await salesClient(db, actor("admin"), clientId)).lifetimeBookedCents;
    await eventWorth(200_000, { clientId });
    await eventWorth(200_000, { clientId });
    await eventWorth(300_000, { clientId, status: "preparation", startsAt: new Date("2027-06-12T18:00:00Z") });
    expect(await lifetime()).toEqual([[clientId, 3, 400_000, 700_000]]);
    expect(await onPage()).toBe(700_000);
    expect((await clientsReport()).period.rows.map((row) => [row.events, amount(row), amount(row, "booked_revenue")])).toEqual([[2, 400_000, 400_000]]);

    await eventWorth(900_000, { clientId, status: "canceled" });
    await eventWorth(900_000, { clientId, internal: true, eventType: "Internal" });
    await eventWorth(900_000, { clientId, archivedAt: new Date() });
    expect(await lifetime()).toEqual([[clientId, 3, 400_000, 700_000]]);
    expect(await onPage()).toBe(700_000);

    // All time counts a booked event that has no date yet; a period can't.
    await eventWorth(100_000, { clientId, status: "preparation", dateTbd: true });
    expect(await lifetime()).toEqual([[clientId, 4, 400_000, 800_000]]);
    expect(await onPage()).toBe(800_000);
    expect((await clientsReport()).period.rows.map((row) => row.events)).toEqual([2]);
  });

  it("counts an event once however many proposals its lead has", async () => {
    const clientId = await clientNamed("Avery Example");
    const leadId = await leadFrom("Planner", ["2026-03-02T16:00:00Z"], { clientId });
    await eventWorth(null, { clientId, leadId });
    await proposalFor(leadId, 300_000, true);
    await proposalFor(leadId, 450_000, false);
    await proposalFor(leadId, 600_000, false);
    const { lifetime } = await clientsReport();
    expect(lifetime.answer).toMatchObject({ state: "value", value: 1, records: 1 });
    expect(lifetime.rows.map((row) => [row.events, amount(row)])).toEqual([[1, 300_000]]);
  });
});

describe("when a client booked", () => {
  it("dates a booking by its lead's first move to Closed in New York, else by its contract", async () => {
    const [avery, blake, casey] = [await clientNamed("Avery Example"), await clientNamed("Blake Example"), await clientNamed("Casey Example")];
    // 11:30 PM on March 31 in New York. It closed again later, and its contract was signed later still.
    const leadId = await leadFrom("Planner", ["2026-04-01T03:30:00Z", "2026-04-20T16:00:00Z"]);
    await eventWorth(100_000, { clientId: avery, leadId, bookedAt: new Date("2026-04-25T16:00:00Z") });
    const last = async () => Object.fromEntries((await clientsReport()).lifetime.rows.map((row) => [row.name, row.lastBooking]));
    expect(await last()).toEqual({ "Avery Example": "2026-03-31" });
    // An event with no lead has its contract's day.
    await eventWorth(100_000, { clientId: avery, bookedAt: new Date("2026-04-10T16:00:00Z") });
    // A lead that came in already Closed never moved there.
    const imported = await leadFrom("Planner");
    await db.insert(s.leadStatusHistory).values({ leadId: imported, fromStatus: null, toStatus: "closed", createdAt: new Date("2026-04-15T16:00:00Z") });
    await eventWorth(100_000, { clientId: blake, leadId: imported, bookedAt: new Date("2026-03-20T16:00:00Z") });
    await eventWorth(100_000, { clientId: casey, bookedAt: new Date("2026-04-05T16:00:00Z") });
    // A canceled booking is none: Blake didn't come back.
    await eventWorth(100_000, { clientId: blake, status: "canceled", bookedAt: new Date("2026-04-12T16:00:00Z") });
    expect(await last()).toEqual({ "Avery Example": "2026-04-10", "Blake Example": "2026-03-20", "Casey Example": "2026-04-05" });
    // Avery and Blake booked in March, and only Avery again in April.
    expect((await clientsReport()).repeat).toEqual({
      before: { from: "2026-03-01", to: "2026-03-31" }, again: 1, of: 2,
      answer: { state: "value", value: 50, of: 2, records: 2, leftOut: [] },
    });
  });
});

describe("the same events by venue and by source", () => {
  it("has one event in one venue's row and one source's", async () => {
    const [venueA, venueB] = [await venueNamed("Example Venue A"), await venueNamed("Example Venue B")];
    const eventId = await eventWorth(500_000, { venueId: venueA, leadId: await leadFrom("Source B", ["2026-03-02T16:00:00Z"]) });
    // Booked in April for June: rows of their own, with no revenue yet.
    await eventWorth(900_000, { venueId: venueB, leadId: await leadFrom("Source C", ["2026-04-03T16:00:00Z"]), status: "preparation", startsAt: new Date("2026-06-01T18:00:00Z") });
    const { venues, referrals } = await partnersReport();
    expect(venues.rows.map((row) => [row.key, row.events, amount(row), amount(row, "bookings")])).toEqual([[venueA, 1, 500_000, null], [venueB, 0, null, 1]]);
    expect(referrals.rows.map((row) => [row.name, row.events, amount(row), amount(row, "bookings")])).toEqual([["Source B", 1, 500_000, null], ["Source C", 0, null, 1]]);
    for (const view of [venues, referrals]) {
      expect(amount(view.total)).toBe(500_000);
      expect(view.rows[0].finishedEvents.map((record) => record.id)).toEqual([eventId]);
    }
  });

  it("adds up to the shared figures, for every event type or some", async () => {
    const [hall, barn] = [await venueNamed("Example Hall"), await venueNamed("Example Barn")];
    await eventWorth(500_000, { venueId: hall, leadId: await leadFrom("Planner", ["2026-04-02T16:00:00Z"]) }, 300_000);
    await eventWorth(250_000, { venueId: barn, eventType: "Gala", leadId: await leadFrom("planner ", ["2026-03-02T16:00:00Z"]) });
    await eventWorth(120_000, { leadId: await leadFrom("Web", ["2026-03-02T16:00:00Z"]) });
    await eventWorth(90_000, { venueId: hall, eventType: "Gala" });
    await eventWorth(40_000);
    // Not finished, and finished with no date: in no row's revenue.
    await eventWorth(700_000, { venueId: hall, status: "preparation" });
    await eventWorth(60_000, { venueId: barn, dateTbd: true });
    const byKey = (rows: { key: string; figures: Figures }[]) => Object.fromEntries(rows.map((row) => [row.key, amount(row)]));
    const all = await partnersReport();
    expect(byKey(all.venues.rows)).toEqual({ [hall]: 590_000, [barn]: 250_000, "": 160_000 });
    expect(byKey(all.referrals.rows)).toEqual({ planner: 750_000, web: 120_000, "": 130_000 });
    for (const [types, revenue] of [["", 1_000_000], ["&type=Wedding", 660_000], ["&type=gala", 340_000], ["&type=Wedding&type=Gala", 1_000_000]] as const) {
      const query = `${april}${types}`;
      const { figures } = figuresReportSchema.parse(await read("admin", "figures", `${query}${partnerFigures.map((key) => `&figure=${key}`).join("")}`));
      expect(answerValue(figures.revenue!), types).toBe(revenue);
      const { venues, referrals } = await partnersReport("admin", query);
      for (const view of [venues, referrals]) {
        expect(view.total.figures, types).toEqual(figures);
        expect(Object.values(byKey(view.rows)).reduce<number>((sum, cents) => sum + (cents ?? 0), 0), types).toBe(revenue);
      }
    }
  });
});

describe("how many of a source's leads were booked", () => {
  it("is the booked share of the decided leads received in the period, with the open ones beside it", async () => {
    const receivedAt = new Date("2026-04-05T16:00:00Z");
    for (const status of ["closed", "closed", "lost", "lost", "lost", "inquiry", "negotiation", "closing"] as const)
      await leadFrom("Planner", [], { status, receivedAt });
    // 11:30 PM on March 31 in New York, and an archived one.
    await leadFrom("Planner", [], { receivedAt: new Date("2026-04-01T03:30:00Z") });
    await leadFrom("Planner", [], { receivedAt, archivedAt: new Date() });
    await leadFrom("", [], { status: "lost", receivedAt });
    const { rows, total } = (await partnersReport()).referrals;
    expect(rows.map(({ key, leads, booked, decided, open }) => ({ key, leads, booked, decided, open }))).toEqual([
      { key: "planner", leads: 8, booked: 2, decided: 5, open: 3 },
      { key: "", leads: 1, booked: 0, decided: 1, open: 0 },
    ]);
    expect(rows[0].conversion).toEqual({ state: "value", value: 40, of: 5, records: 5, leftOut: [] });
    expect(rows[0].receivedLeads).toHaveLength(8);
    expect(total).toMatchObject({ leads: 9, booked: 2, decided: 6, open: 3 });
  });
});

describe("a booked lead whose event is off", () => {
  it("is a lead received, but no booking and not lost; one of an internal event is no lead", async () => {
    const receivedAt = new Date("2026-04-05T16:00:00Z");
    const lead = () => leadFrom("Planner", ["2026-04-06T16:00:00Z"], { receivedAt });
    await eventWorth(100_000, { leadId: await lead() });
    await eventWorth(100_000, { leadId: await lead(), status: "canceled" });
    await eventWorth(100_000, { leadId: await lead(), archivedAt: new Date() });
    await eventWorth(100_000, { leadId: await lead(), internal: true, eventType: "Internal" });
    const { rows } = (await partnersReport()).referrals;
    expect(rows).toMatchObject([{ key: "planner", leads: 3, booked: 1, decided: 1, open: 0, events: 1 }]);
    expect(amount(rows[0], "bookings")).toBe(1);
    expect(rows[0].receivedLeads.map((record) => record.outcome).sort()).toEqual(["booked", "canceled", "canceled"]);
  });
});

describe("who reads them", () => {
  it("shows profit and margin only to someone who sees payments, and nothing to someone who reads no company reports", async () => {
    await eventWorth(800_000, {
      clientId: await clientNamed("Avery Example"), venueId: await venueNamed("Example Hall"), leadId: await leadFrom("Planner", ["2026-04-02T16:00:00Z"]),
    }, 600_000);
    // The figures of every row and total: two of each per report.
    const reports = async (who: keyof typeof people) => {
      const [clients, partners] = [await clientsReport(who), await partnersReport(who)];
      return {
        costs: [clients.costs, partners.costs],
        clients: [clients.lifetime, clients.period].flatMap((values): Figures[] => [values.figures, ...values.rows.map((row) => row.figures)]),
        partners: [partners.venues, partners.referrals].flatMap((view): Figures[] => [view.total.figures, ...view.rows.map((row) => row.figures)]),
      };
    };
    for (const who of ["admin", "manager"] as const) {
      const { costs, clients, partners } = await reports(who);
      expect(costs).toEqual([true, true]);
      expect(clients.map((figures) => answerValue(figures.profit!))).toEqual([200_000, 200_000, 200_000, 200_000]);
      expect(partners.map((figures) => [answerValue(figures.profit!), answerValue(figures.margin!)])).toEqual(Array(4).fill([200_000, 25]));
    }
    for (const who of ["sam", "kit"] as const)
      for (const report of ["clients", "partners"] as const) expect((await call(who, report)).status, `${who} ${report}`).toBe(403);

    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "read" } });
    try {
      const { costs, clients, partners } = await reports("mia");
      expect(costs).toEqual([false, false]);
      expect(clients.map((figures) => Object.keys(figures).sort())).toEqual(Array(4).fill(["booked_revenue", "revenue"]));
      expect(partners.map((figures) => Object.keys(figures).sort())).toEqual(Array(4).fill(["bookings", "revenue"]));
      expect([...clients, ...partners].map((figures) => answerValue(figures.revenue!))).toEqual(Array(8).fill(800_000));
    } finally {
      setPolicyMatrix(null);
    }
  });

  it("refuses a period that ends before it starts", async () => {
    for (const report of ["clients", "partners"] as const) expect((await call("admin", report, "from=2026-04-30&to=2026-04-01")).status).toBe(400);
  });
});
