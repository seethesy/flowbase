import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { answerValue } from "../../../shared/analytics";
import { pastImportLostReason, type LeadStatus } from "../../../shared/leads";
import { revenueForecastSchema } from "../../../shared/revenue-forecast";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import type { RunWithDb } from "../../../worker/hono";
import { figuresReport } from "../../../worker/records/analytics/figures";
import { revenueForecast } from "../../../worker/records/analytics/revenue-forecast";
import { changeLeadStatusTx } from "../../../worker/records/leads/lead-status";

// The Revenue Forecast through the real database: which events and leads it
// counts, once each, what its weights are worked out from, and who may read it.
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
  tess: "c1200000-0000-4000-8000-000000000005",
};
const roleOf: Record<keyof typeof people, Role> = { admin: "admin", manager: "sales_manager", sam: "salesperson", kit: "kitchen_staff", tess: "technical" };
const actor = (who: keyof typeof people): Actor => ({ userId: people[who], role: roleOf[who] });
const today = "2026-12-23";
const read = async (types: string[] = [], by = actor("admin")) => revenueForecastSchema.parse(await revenueForecast(db, by, { types }, today));
const call = (who: keyof typeof people, query = "") =>
  createApp({ withDb, resolveActor: async () => actor(who) }).request(`/api/analytics/forecast${query}`, {}, { ASSETS: { fetch } });
type Report = Awaited<ReturnType<typeof read>>;
const february = (report: Report) => report.months.find(({ month }) => month === "2027-02")!;
const weight = (report: Report, stage: LeadStatus) => report.weights.find((row) => row.stage === stage)!;

const tables = sql`truncate table invoices, event_cost_lines, event_financials, lead_status_history, lead_salespeople, proposal_mappings, proposal_versions, proposals, leads, events, clients, jobs, users, audit_log cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(s.users).values(Object.entries(people).map(([name, id], i) => ({
    id, email: `${name}@forecast.example`, name, role: roleOf[name as keyof typeof people], mobile: `20255512${i}`, status: "active" as const,
  })));
});
afterEach(() => setPolicyMatrix(null));
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

let n = 0;
type LeadRow = typeof s.leads.$inferInsert;
type EventRow = typeof s.events.$inferInsert;
// A proposal whose versions have these totals, the last (or `current`) its current one.
async function proposalFor(leadId: string, totals: number[], { current = totals.length, ...values }: Partial<typeof s.proposals.$inferInsert> & { current?: number } = {}) {
  const [proposal] = await db.insert(s.proposals).values({ leadId, title: "Synthetic proposal", active: true, ...values }).returning();
  const versions = await db.insert(s.proposalVersions).values(totals.map((totalCents, index) => ({
    proposalId: proposal.id, number: index + 1, status: "ready" as const, completedAt: new Date("2026-11-01T12:00:00Z"),
    docx: { key: `p/${proposal.id}-${index}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    pricing: { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
  }))).returning();
  const now = versions.find(({ number }) => number === current)!;
  await db.update(s.proposals).set({ currentVersionId: now.id }).where(eq(s.proposals.id, proposal.id));
}
// An open lead at P Sent for an event in February 2027.
async function open(totalCents: number | null, values: Partial<LeadRow> = {}) {
  n += 1;
  const [lead] = await db.insert(s.leads).values({
    name: `Person ${n}`, eventName: `Synthetic lead ${n}`, email: `person${n}@forecast.example`, eventType: "Wedding", eventDate: "2027-02-20", status: "p_sent", ...values,
  }).returning();
  if (totalCents !== null) await proposalFor(lead.id, [totalCents]);
  return lead.id;
}
// A Confirmed event in February 2027, worth what its Financials card says.
async function booked(revenueCents: number | null, values: Partial<EventRow> = {}) {
  n += 1;
  const [event] = await db.insert(s.events).values({
    title: `Synthetic event ${n}`, startsAt: new Date("2027-02-13T18:00:00Z"), status: "preparation", eventType: "Wedding", ...values,
  }).returning();
  if (revenueCents !== null) await db.insert(s.eventFinancials).values({ eventId: event.id, revenueCents });
  return event.id;
}
// Leads that moved through these statuses, a day apart unless `days` is 0, the
// last move at `at`.
// Their events are over, so they are in no month themselves.
async function decided(count: number, moves: LeadStatus[], { at = "2026-10-05T16:00:00Z", days = 1, ...values }: Partial<LeadRow> & { at?: string; days?: number } = {}) {
  const rows = await db.insert(s.leads).values(Array.from({ length: count }, () => ({
    name: "Decided person", eventType: "Wedding", eventDate: "2026-06-01", status: moves[moves.length - 1], ...values,
  }))).returning({ id: s.leads.id });
  await db.insert(s.leadStatusHistory).values(rows.flatMap(({ id }) => moves.map((to, index) => ({
    leadId: id, fromStatus: index ? moves[index - 1] : null, toStatus: to, reason: to === "lost" ? values.lostReason : "",
    createdAt: new Date(Date.parse(at) - (moves.length - 1 - index) * days * 86_400_000),
  }))));
}
// 40 decided leads reached P Sent, and 10 of them booked: 25%.
async function quarter() {
  await decided(30, ["inquiry", "p_sent", "lost"]);
  await decided(10, ["inquiry", "p_sent", "closed"]);
}
const move = (leadId: string, to: LeadStatus) =>
  db.transaction((tx) => changeLeadStatusTx(tx, leadId, { to, reason: to === "lost" ? "Went elsewhere" : "", manual: true, actor: actor("admin") }));

describe("who reads the forecast", () => {
  it("answers an Admin and a Sales Manager, and refuses a salesperson, kitchen staff and Technical", async () => {
    for (const who of ["admin", "manager"] as const) {
      const response = await call(who);
      expect(response.status, await response.clone().text()).toBe(200);
      expect(revenueForecastSchema.parse(await response.json()).months).toHaveLength(12);
    }
    for (const who of ["sam", "kit", "tess"] as const) expect((await call(who)).status, who).toBe(403);
  });

  it("names the listed leads only for someone who may open them", async () => {
    const own = await open(null, { eventName: "Own gala", assignedSalespersonId: people.kit });
    await open(null, { eventName: "Another gala" });
    const reader: Actor = { userId: people.kit, role: "marketing" };
    const namesAt = async (level: "none" | "own" | "read") => {
      setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "read", leads: level } });
      return (await read([], reader)).noPrice;
    };
    expect(await namesAt("none")).toEqual({ count: 2, leads: [] });
    expect(await namesAt("own")).toEqual({ count: 2, leads: [{ id: own, name: "Own gala" }] });
    expect((await namesAt("read")).leads.map(({ name }) => name).sort()).toEqual(["Another gala", "Own gala"]);
  });
});

describe("what the forecast counts", () => {
  it("adds an open proposal at its weight to what is booked, and drops it once its lead is lost", async () => {
    await quarter();
    await booked(1_000_000);
    const lead = await open(400_000);
    const before = await read();
    expect(february(before)).toEqual({ month: "2027-02", confirmedCents: 1_000_000, openCents: 400_000, weightedCents: 100_000 });
    expect(before.forecast).toEqual({ state: "value", value: 1_100_000, records: 2, leftOut: [] });
    await move(lead, "lost");
    const after = await read();
    expect(february(after)).toEqual({ month: "2027-02", confirmedCents: 1_000_000, openCents: 0, weightedCents: 0 });
    expect(answerValue(after.forecast)).toBe(1_000_000);
  });

  it("moves a won lead's proposal to Confirmed, once", async () => {
    await quarter();
    await booked(1_000_000);
    await move(await open(400_000), "closed");
    const won = await read();
    expect(february(won)).toEqual({ month: "2027-02", confirmedCents: 1_400_000, openCents: 0, weightedCents: 0 });
    expect(won.forecast).toMatchObject({ value: 1_400_000, records: 2 });
  });

  it("counts a proposal's current version alone, and one proposal to a lead", async () => {
    await quarter();
    const lead = await open(null);
    await proposalFor(lead, [100_000, 900_000, 400_000]);
    expect(february(await read())).toMatchObject({ openCents: 400_000, weightedCents: 100_000 });
    // An older proposal beside the Active one adds nothing.
    await proposalFor(lead, [700_000], { active: false });
    expect(february(await read()).openCents).toBe(400_000);
    // Going back to an earlier version makes that one the price.
    const other = await open(null);
    await proposalFor(other, [200_000, 800_000], { current: 1 });
    expect(february(await read()).openCents).toBe(600_000);
  });

  it("counts nothing for a canceled, archived, internal or Pending event", async () => {
    await quarter();
    await booked(1_000_000);
    await booked(500_000, { status: "canceled", leadId: await open(500_000, { status: "lost" }) });
    await booked(500_000, { archivedAt: new Date() });
    await booked(500_000, { internal: true, eventType: "Internal" });
    await booked(500_000, { status: "pending" });
    const report = await read();
    expect(february(report)).toEqual({ month: "2027-02", confirmedCents: 1_000_000, openCents: 0, weightedCents: 0 });
    expect(report.forecast).toEqual({ state: "value", value: 1_000_000, records: 1, leftOut: [] });
  });

  it("counts a lead that already has a booked event in Confirmed only", async () => {
    await quarter();
    // Its event stayed Finished when the lead went back to Closing.
    const lead = await open(400_000, { status: "closing" });
    await booked(450_000, { leadId: lead, status: "finished", startsAt: new Date("2026-12-12T18:00:00Z") });
    const report = await read();
    expect(report.months[0]).toMatchObject({ month: "2026-12", confirmedCents: 450_000 });
    expect(report.months.every(({ openCents }) => openCents === 0)).toBe(true);
    expect([report.noPrice.count, report.noDate.count, report.passed.count]).toEqual([0, 0, 0]);
  });

  it("reads an open lead by its own date, with a Pending event that has none yet or a Canceled one", async () => {
    await quarter();
    const undated = await open(400_000, { status: "closing", eventDate: null });
    // The event's date only stands in until there is one.
    await booked(null, { leadId: undated, status: "pending", dateTbd: true });
    const back = await open(300_000);
    await booked(null, { leadId: back, status: "canceled", eventType: "Gala", startsAt: new Date("2027-05-01T18:00:00Z") });
    const report = await read(["Wedding"]);
    expect(february(report).openCents).toBe(300_000);
    expect(report.months.filter(({ openCents }) => openCents > 0)).toHaveLength(1);
    expect(report.noDate.leads.map(({ id }) => id)).toEqual([undated]);
  });

  it("keeps the money of a Closed lead that has no event, on the lead's date", async () => {
    await open(400_000, { status: "closed" });
    await open(250_000, { status: "closed", eventDate: null });
    await open(900_000, { status: "closed", eventDate: "2026-11-30" });
    const report = await read();
    expect(february(report).confirmedCents).toBe(400_000);
    expect(report.forecast).toEqual({ state: "value", value: 400_000, records: 1, leftOut: [{ reason: "no_date", count: 1 }] });
  });

  it("lists leads with no price, no date or a passed one, and puts them in no month", async () => {
    await quarter();
    const unpriced = await open(null);
    const [first, second] = [await open(400_000, { eventDate: null }), await open(200_000, { eventDate: null })];
    const passed = await open(300_000, { eventDate: "2026-12-22" });
    await open(100_000, { eventDate: today });
    const report = await read();
    expect(report.months.map(({ openCents }) => openCents)).toEqual([100_000, ...Array<number>(11).fill(0)]);
    expect(report.noPrice).toMatchObject({ count: 1, leads: [{ id: unpriced }] });
    expect(report.noDate.count).toBe(2);
    expect(report.noDate.leads.map(({ id }) => id).sort()).toEqual([first, second].sort());
    expect(report.passed).toMatchObject({ count: 1, leads: [{ id: passed }] });
  });

  it("shows the booked revenue figure of each month as its Confirmed", async () => {
    await booked(1_000_000);
    await booked(300_000, { status: "finished", startsAt: new Date("2026-12-05T18:00:00Z") });
    // 11:30 PM on the last night of February in New York is March in UTC.
    await booked(200_000, { startsAt: new Date("2027-03-01T04:30:00Z") });
    await booked(null, { startsAt: new Date("2027-04-10T18:00:00Z") });
    await booked(700_000, { dateTbd: true });
    // Before and after the twelve months.
    await booked(900_000, { startsAt: new Date("2026-11-30T18:00:00Z") });
    await booked(900_000, { startsAt: new Date("2027-12-01T18:00:00Z") });
    const report = await read();
    const figures = await figuresReport(db, actor("admin"), { from: "2026-12-01", to: "2027-11-30", figures: ["booked_revenue"], types: [], by: "month" });
    expect(report.months.map(({ month, confirmedCents }) => [month, confirmedCents ?? 0]))
      .toEqual(figures.groups.map(({ key, figures: { booked_revenue } }) => [key, answerValue(booked_revenue!) ?? 0]));
    expect(february(report).confirmedCents).toBe(1_200_000);
    // An event with no total is unknown, never zero.
    expect(report.months[4]).toMatchObject({ month: "2027-04", confirmedCents: null });
    expect(report.forecast).toEqual({ state: "value", value: 1_500_000, records: 3, leftOut: [{ reason: "no_total", count: 1 }, { reason: "no_date", count: 1 }] });
  });

  it("follows the Event Type filter, by the event's type before the lead's, and keeps the company's weights", async () => {
    await quarter();
    // Today and its month, as the API works them out.
    const soon = new Date();
    await booked(1_000_000, { startsAt: soon });
    await booked(500_000, { startsAt: soon, eventType: "Gala" });
    await open(null, { eventType: "Gala" });
    const lead = await open(null, { status: "closing" });
    await booked(null, { leadId: lead, status: "pending", eventType: "Gala" });
    const ask = async (query: string) => revenueForecastSchema.parse(await (await call("manager", query)).json());
    const [all, gala, wedding, both] = [await ask(""), await ask("?type=gala"), await ask("?type=Wedding"), await ask("?type=Wedding&type=Gala")];
    expect([all, gala, wedding, both].map(({ months, noPrice }) => [months[0].confirmedCents, noPrice.count])).toEqual([[1_500_000, 2], [500_000, 2], [1_000_000, 0], [1_500_000, 2]]);
    expect(gala.weights).toEqual(all.weights);
  });
});

describe("what the weights are worked out from", () => {
  it("counts the leads that reached a stage and were decided, and how many booked", async () => {
    await quarter();
    // Straight from Inquiry to Lost: it never reached P Sent.
    await decided(5, ["inquiry", "lost"]);
    // Open leads are not decided.
    await open(400_000);
    const report = await read();
    expect(weight(report, "inquiry")).toEqual({ stage: "inquiry", decided: 45, booked: 10 });
    expect(weight(report, "p_creation")).toEqual({ stage: "p_creation", decided: 40, booked: 10 });
    expect(weight(report, "p_sent")).toEqual({ stage: "p_sent", decided: 40, booked: 10 });
    expect(weight(report, "closing")).toEqual({ stage: "closing", decided: 10, booked: 10 });
  });

  it("isn't moved by archived leads, or by the status one arrived with", async () => {
    await quarter();
    const { weights } = await read();
    await decided(20, ["closed"], { channel: "import" });
    await decided(20, ["inquiry", "closed"], { channel: "import", days: 0 });
    await decided(20, ["p_sent", "lost"], { channel: "import", days: 0 });
    await decided(20, ["inquiry", "p_sent", "lost"], { archivedAt: new Date() });
    await decided(20, ["closed"], { channel: "app" });
    expect((await read()).weights).toEqual(weights);
    // An imported lead someone decided since counts, from the stage it came in at.
    await decided(3, ["p_sent", "closed"], { channel: "import" });
    await decided(7, ["p_sent", "lost"], { channel: "import" });
    expect(weight(await read(), "p_sent")).toEqual({ stage: "p_sent", decided: 50, booked: 13 });
  });

  it("isn't moved by a past lead brought in as Lost", async () => {
    await quarter();
    const { weights } = await read();
    await decided(20, ["inquiry", "lost"], { channel: "collector", lostReason: pastImportLostReason, days: 0 });
    expect((await read()).weights).toEqual(weights);
    // Any other lost lead counts.
    await decided(20, ["inquiry", "lost"], { channel: "collector", lostReason: "Went elsewhere" });
    expect(weight(await read(), "inquiry")).toEqual({ stage: "inquiry", decided: 60, booked: 10 });
    // So does a past one that was opened again and booked.
    const [past] = await db.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.lostReason, pastImportLostReason)).limit(1);
    await db.update(s.leads).set({ status: "closed" }).where(eq(s.leads.id, past.id));
    await db.insert(s.leadStatusHistory).values({ leadId: past.id, fromStatus: "lost", toStatus: "closed", createdAt: new Date("2026-11-02T16:00:00Z") });
    expect(weight(await read(), "inquiry")).toEqual({ stage: "inquiry", decided: 61, booked: 11 });
  });

  it("covers the twelve months up to today", async () => {
    // The last move decides: late on December 23, 2025 in New York is a day too early.
    await decided(3, ["inquiry", "p_sent", "lost"], { at: "2025-12-24T04:30:00Z" });
    await decided(4, ["inquiry", "p_sent", "lost"], { at: "2025-12-24T05:30:00Z" });
    await decided(5, ["inquiry", "p_sent", "closed"], { at: "2026-12-24T04:30:00Z" });
    await decided(6, ["inquiry", "p_sent", "closed"], { at: "2026-12-24T05:30:00Z" });
    expect(weight(await read(), "p_sent")).toEqual({ stage: "p_sent", decided: 9, booked: 5 });
  });

  it("dates a booked lead by its first move to Closed and a lost one by its last to Lost, at the status it has now", async () => {
    const long = "2025-06-01T16:00:00Z";
    // Closed long ago, reopened and closed again since: decided long ago.
    await decided(1, ["inquiry", "closing", "closed", "closing", "closed"], { at: long });
    const [again] = await db.select().from(s.leads);
    await db.insert(s.leadStatusHistory).values([
      { leadId: again.id, fromStatus: "closed", toStatus: "closing", createdAt: new Date("2026-09-01T16:00:00Z") },
      { leadId: again.id, fromStatus: "closing", toStatus: "closed", createdAt: new Date("2026-09-02T16:00:00Z") },
    ]);
    expect(weight(await read(), "closing")).toMatchObject({ decided: 0 });
    // Booked, then lost this year: lost, having reached every stage.
    await decided(1, ["inquiry", "closing", "closed", "lost"]);
    expect(weight(await read(), "closing")).toEqual({ stage: "closing", decided: 1, booked: 0 });
    // Lost and won back, open again: not decided.
    await decided(1, ["inquiry", "lost", "negotiation"]);
    expect(weight(await read(), "inquiry")).toEqual({ stage: "inquiry", decided: 1, booked: 0 });
  });

  it("leaves a stage with eight decided leads out of the forecast", async () => {
    await decided(5, ["inquiry", "p_sent", "lost"]);
    await decided(3, ["inquiry", "p_sent", "closed"]);
    await booked(1_000_000);
    await open(400_000);
    const report = await read();
    expect(report.unweighted).toEqual([{ stage: "p_sent", leads: 1, cents: 400_000 }]);
    expect(february(report)).toEqual({ month: "2027-02", confirmedCents: 1_000_000, openCents: 400_000, weightedCents: 0 });
    expect(answerValue(report.forecast)).toBe(1_000_000);
  });
});
