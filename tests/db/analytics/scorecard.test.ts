import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { z } from "zod";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { isAdminRole, roles, type Actor, type Role } from "../../../shared/access";
import { answerValue, notAllowed } from "../../../shared/analytics";
import { noTargets, targetsSchema, type YearTargets } from "../../../shared/analytics-targets";
import { apiErrorSchema } from "../../../shared/api";
import type { DateRange } from "../../../shared/report-periods";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { compareUnits, scorecardFigures, scorecardSchema, type ScorecardFigures } from "../../../shared/scorecard";
import { settingsHistoryEntrySchema } from "../../../shared/settings";
import type { RunWithDb } from "../../../worker/hono";
import { scorecard } from "../../../worker/records/analytics/scorecard";
import { saveTargets } from "../../../worker/records/analytics/targets";

// Analytics › Overview's scorecard and its yearly targets through the real API
// and database: the records each period counts, last year's beside them, what a
// target asks of a month, and who may read and set them.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
// One person to a role.
const actor = (role: Role): Actor => ({ userId: `c1400000-0000-4000-8000-${String(roles.indexOf(role) + 1).padStart(12, "0")}`, role });
const scorecardPath = "/api/analytics/scorecard?from=2026-04-01&to=2026-04-30";
const targetsPath = "/api/analytics/targets";
// With a body, a PUT.
const call = (role: Role, path: string, body?: unknown) =>
  createApp({ withDb, resolveActor: async () => actor(role) }).request(
    path, body === undefined ? {} : { method: "PUT", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, { ASSETS: { fetch } });
async function answer<S extends z.ZodType>(schema: S, ...request: Parameters<typeof call>): Promise<z.output<S>> {
  const response = await call(...request);
  expect(response.status, await response.clone().text()).toBe(200);
  return schema.parse(await response.json());
}

const april: DateRange = { from: "2026-04-01", to: "2026-04-30" };
const read = async ({ range = april, today = "2026-12-24", by = actor("admin") }: { range?: DateRange; today?: string; by?: Actor } = {}) =>
  scorecardSchema.parse(await scorecard(db, by, { ...range, types: [] }, today));
type Report = Awaited<ReturnType<typeof read>>;
// The same figures everywhere the report has them: the period, each row and
// total of a trend, and each event type.
const everywhere = (report: Report): ScorecardFigures[] =>
  [report, ...compareUnits.flatMap((unit) => [...report.trend[unit].rows, report.trend[unit].total]), ...report.types].map(({ figures }) => figures);
const values = (figures: ScorecardFigures, when: "now" | "before") => Object.fromEntries(scorecardFigures.map((figure) => [figure, answerValue(figures[figure][when])]));
// The first targets ever set.
const setTargets = (targets: Partial<YearTargets>) => saveTargets(db, actor("admin"), 2026, { ...noTargets, ...targets, updatedAt: null });

const tables = sql`truncate table invoices, event_cost_lines, event_financials, lead_status_history, lead_salespeople, proposal_mappings, proposal_versions, proposals, leads, events, users, audit_log cascade`;
const cleanUp = async () => {
  await db.execute(tables);
  await db.delete(s.settings).where(eq(s.settings.key, "targets"));
};
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await cleanUp();
  await db.insert(s.users).values(roles.map((role, i) => ({
    id: actor(role).userId, email: `${role}@scorecard.example`, name: `Synthetic ${role}`, role, mobile: `20255514${i}`, status: "active" as const,
  })));
});
afterEach(() => setPolicyMatrix(null));
afterAll(async () => {
  await cleanUp();
  await client.end();
});

let n = 0;
// A Finished event at this instant, worth `revenueCents`. Its costs are complete
// once it has any, unless `complete` says otherwise.
async function finished(at: string, revenueCents: number, { costCents, complete = costCents !== undefined, eventType = "Wedding" }: { costCents?: number; complete?: boolean; eventType?: string } = {}) {
  n += 1;
  const [event] = await db.insert(s.events).values({ title: `Synthetic event ${n}`, startsAt: new Date(at), status: "finished", eventType }).returning();
  await db.insert(s.eventFinancials).values({ eventId: event.id, revenueCents, costsComplete: complete });
  if (costCents !== undefined) await db.insert(s.eventCostLines).values({ eventId: event.id, category: "Food", amountCents: costCents });
}
// A lead booked at this instant, worth its proposal's total.
async function booked(at: string, totalCents: number, eventType = "Wedding") {
  n += 1;
  const [lead] = await db.insert(s.leads).values({ name: `Person ${n}`, eventName: `Synthetic lead ${n}`, eventType, status: "closed" }).returning();
  await db.insert(s.leadStatusHistory).values({ leadId: lead.id, fromStatus: "closing", toStatus: "closed", createdAt: new Date(at) });
  const [proposal] = await db.insert(s.proposals).values({ leadId: lead.id, title: "Synthetic proposal", active: true }).returning();
  const [version] = await db.insert(s.proposalVersions).values({
    proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date("2025-01-02T12:00:00Z"),
    docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    pricing: { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
  }).returning();
  await db.update(s.proposals).set({ currentVersionId: version.id }).where(eq(s.proposals.id, proposal.id));
}

describe("who reads the scorecard", () => {
  it("answers an Admin, a Software Engineer and a Sales Manager, and refuses every other role what the figures refuse it", async () => {
    const figures = (role: Role, figure: string) => call(role, `/api/analytics/figures?from=2026-04-01&to=2026-04-30&figure=${figure}`);
    for (const role of roles) {
      const status = isAdminRole(role) || role === "sales_manager" ? 200 : 403;
      expect((await call(role, scorecardPath)).status, role).toBe(status);
      expect((await figures(role, "revenue")).status, role).toBe(status);
    }
    // A salesperson reads the sales figures of their own leads, never the company's.
    expect((await figures("salesperson", "bookings")).status).toBe(200);
  });

  it("tells someone who may not see payments that profit and margin are hidden, their targets too", async () => {
    await finished("2026-04-11T18:00:00Z", 800_000, { costCents: 600_000 });
    await setTargets({ revenue: 12_000_000, profit: 3_000_000, margin: 30, average_event_value: 500_000 });
    expect((await read()).figures.margin).toMatchObject({ now: { value: 25 }, target: 30 });
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "read" } });
    const report = await read({ by: actor("marketing") });
    for (const { profit, margin } of everywhere(report))
      for (const hidden of [profit, margin]) expect(hidden).toEqual({ now: notAllowed, before: notAllowed, target: null });
    expect(answerValue(report.figures.revenue.now)).toBe(800_000);
    expect(report.trend.month.total.figures.revenue.target).toBe(12_000_000);
    expect(report.figures.average_event_value.target).toBe(500_000);
  });

  it("refuses dates it can't read", async () => {
    for (const query of ["from=2026-04-30&to=2026-04-01", "from=2026-04-01"])
      expect((await call("admin", `/api/analytics/scorecard?${query}`)).status, query).toBe(400);
  });
});

describe("what the scorecard shows", () => {
  it("counts April's bookings and their average value beside April's part of the year's targets", async () => {
    await booked("2026-04-03T16:00:00Z", 300_000);
    await booked("2026-04-20T16:00:00Z", 500_000);
    // Nothing was booked last year, so April's part of 61 goes by its 30 days.
    await setTargets({ bookings: 61, average_event_value: 500_000 });
    const { figures } = await read();
    expect(figures.bookings).toEqual({
      now: { state: "value", value: 2, records: 2, leftOut: [] }, before: { state: "no_records", records: 0, leftOut: [] }, target: 5,
    });
    expect(figures.average_event_value).toMatchObject({ now: { value: 400_000, records: 2 }, target: 500_000 });
  });

  it("takes profit and margin from events with complete costs, and has no target until one is set", async () => {
    await finished("2026-04-11T18:00:00Z", 800_000, { costCents: 600_000 });
    const report = await read();
    expect(report.figures.revenue.now).toEqual({ state: "value", value: 800_000, records: 1, leftOut: [] });
    expect(report.figures.profit.now).toEqual({ state: "value", value: 200_000, records: 1, leftOut: [] });
    expect(report.figures.margin.now).toEqual({ state: "value", value: 25, of: 800_000, records: 1, leftOut: [] });
    expect(new Set(everywhere(report).flatMap((figures) => scorecardFigures.map((figure) => figures[figure].target)))).toEqual(new Set([null]));
  });

  it("says how many events with incomplete costs profit and margin leave out", async () => {
    await finished("2026-04-11T18:00:00Z", 800_000, { costCents: 600_000 });
    // One with no costs, one with some of them, and one in another month.
    await finished("2026-04-12T18:00:00Z", 900_000);
    await finished("2026-04-18T18:00:00Z", 900_000, { costCents: 100_000, complete: false });
    await finished("2026-05-09T18:00:00Z", 900_000);
    const { figures, trend: { month } } = await read();
    for (const [span, count] of [[figures, 2], [month.rows[3].figures, 2], [month.total.figures, 3]] as const) {
      const leftOut = [{ reason: "costs_incomplete", count }];
      expect(span.profit.now).toEqual({ state: "value", value: 200_000, records: 1, leftOut });
      expect(span.margin.now).toEqual({ state: "value", value: 25, of: 800_000, records: 1, leftOut });
    }
    expect(month.rows[3].key).toBe("2026-04");
    // None of May's can be used.
    expect(month.rows[4].figures.profit.now).toEqual({ state: "not_enough_data", reason: "no_complete_costs", records: 0, leftOut: [{ reason: "costs_incomplete", count: 1 }] });
  });

  it("gives April the part of the yearly target it brought of last year's revenue", async () => {
    await finished("2025-04-12T18:00:00Z", 1_000_000);
    await finished("2025-09-06T18:00:00Z", 9_000_000);
    await answer(targetsSchema, "admin", `${targetsPath}/2026`, { ...noTargets, revenue: 12_000_000, updatedAt: null });
    const { figures, trend: { month } } = await answer(scorecardSchema, "sales_manager", scorecardPath);
    expect(figures.revenue.target).toBe(1_200_000);
    expect(month.rows.map((row) => row.figures.revenue.target)).toEqual([0, 0, 0, 1_200_000, 0, 0, 0, 0, 10_800_000, 0, 0, 0]);
    expect(month.total.figures.revenue.target).toBe(12_000_000);
  });

  it("sets last year's same dates beside the period, by New York's days", async () => {
    await finished("2026-04-11T18:00:00Z", 800_000, { costCents: 600_000 });
    await finished("2025-04-12T18:00:00Z", 400_000, { costCents: 300_000 });
    // 11:30 PM on April 30, 2025 in New York, and an hour later: May 1.
    await finished("2025-05-01T03:30:00Z", 100_000, { costCents: 100_000 });
    await finished("2025-05-01T04:30:00Z", 900_000, { costCents: 100_000 });
    await booked("2026-04-03T16:00:00Z", 300_000);
    await booked("2025-04-20T16:00:00Z", 100_000);
    await booked("2025-05-20T16:00:00Z", 700_000);
    const report = await read();
    expect(report).toMatchObject({ ...april, lastYear: { from: "2025-04-01", to: "2025-04-30" }, elapsed: null });
    for (const figures of [report.figures, report.trend.month.rows[3].figures]) {
      expect(values(figures, "now")).toEqual({ revenue: 800_000, profit: 200_000, margin: 25, bookings: 1, average_event_value: 300_000 });
      expect(values(figures, "before")).toEqual({ revenue: 500_000, profit: 100_000, margin: 20, bookings: 1, average_event_value: 100_000 });
    }
    expect(answerValue(report.trend.month.rows[4].figures.revenue.before)).toBe(900_000);
  });

  it("compares a period still running with as many days of last year's", async () => {
    const december: DateRange = { from: "2026-12-01", to: "2026-12-31" };
    await finished("2026-12-12T18:00:00Z", 300_000);
    // The night of December 24, 2025 in New York, and the next day.
    await finished("2025-12-25T04:30:00Z", 100_000);
    await finished("2025-12-25T18:00:00Z", 700_000);
    const running = await read({ range: december });
    expect(running).toMatchObject({ elapsed: 24, lastYear: { from: "2025-12-01", to: "2025-12-24" } });
    for (const { figures } of [running, running.trend.month.rows[11], running.trend.month.total])
      expect([answerValue(figures.revenue.now), answerValue(figures.revenue.before)]).toEqual([300_000, 100_000]);
    // Once it is over, with all of it.
    const over = await read({ range: december, today: "2027-01-02" });
    expect(over).toMatchObject({ elapsed: null, lastYear: { from: "2025-12-01", to: "2025-12-31" } });
    expect(answerValue(over.figures.revenue.before)).toBe(800_000);
  });

  it("keeps to the event types chosen, this year and last, without the targets", async () => {
    await finished("2026-04-11T18:00:00Z", 800_000);
    await finished("2026-04-12T18:00:00Z", 250_000, { eventType: "Gala" });
    await finished("2025-04-12T18:00:00Z", 400_000);
    await finished("2025-04-13T18:00:00Z", 100_000, { eventType: "Gala" });
    await booked("2026-04-03T16:00:00Z", 300_000);
    await booked("2026-04-04T16:00:00Z", 200_000, "Gala");
    await setTargets({ revenue: 12_000_000, bookings: 60 });
    const all = await answer(scorecardSchema, "admin", scorecardPath);
    expect(all.chosen).toEqual([]);
    expect(all.types.map(({ key, label }) => [key, label])).toEqual([["gala", "Gala"], ["wedding", "Wedding"]]);
    // April was all of last year's revenue.
    expect(all.figures.revenue).toMatchObject({ now: { value: 1_050_000 }, before: { value: 500_000 }, target: 12_000_000 });
    const gala = await answer(scorecardSchema, "admin", `${scorecardPath}&type=gala`);
    expect(gala.chosen).toEqual(["gala"]);
    expect(gala.types.map(({ key }) => key)).toEqual(["gala"]);
    for (const figures of [gala.figures, gala.trend.month.rows[3].figures]) {
      expect(figures.revenue).toMatchObject({ now: { value: 250_000 }, before: { value: 100_000 }, target: null });
      expect(figures.bookings).toMatchObject({ now: { value: 1 }, target: null });
      expect(figures.average_event_value).toMatchObject({ now: { value: 200_000 } });
    }
  });
});

describe("the yearly targets", () => {
  const year = (each: number, targets: Partial<YearTargets>, updatedAt: string | null) =>
    ["admin", `${targetsPath}/${each}`, { ...noTargets, ...targets, updatedAt }] as const;
  const current = () => answer(targetsSchema, "admin", targetsPath);

  it("are saved and read by an Admin or a Software Engineer alone", async () => {
    expect(await current()).toEqual({ years: {}, updatedAt: null });
    const saved = await answer(targetsSchema, ...year(2026, { revenue: 12_000_000, margin: 32.5 }, null));
    expect(saved).toEqual({ years: { 2026: { ...noTargets, revenue: 12_000_000, margin: 32.5 } }, updatedAt: expect.any(String) as string });
    for (const role of roles.filter((each) => !isAdminRole(each))) {
      expect((await call(role, targetsPath)).status, role).toBe(403);
      expect((await call(role, `${targetsPath}/2026`, { ...noTargets, updatedAt: saved.updatedAt })).status, role).toBe(403);
    }
    expect((await call("sales_manager", scorecardPath)).status).toBe(200);
    expect(await current()).toEqual(saved);
    // A Software Engineer does here what an Admin does.
    expect(await answer(targetsSchema, "software_engineer", targetsPath)).toEqual(saved);
    const theirs = await answer(targetsSchema, "software_engineer", `${targetsPath}/2026`, { ...noTargets, revenue: 13_000_000, updatedAt: saved.updatedAt });
    expect(theirs.years).toEqual({ 2026: { ...noTargets, revenue: 13_000_000 } });
  });

  it("write one History row, as the form reads", async () => {
    await answer(targetsSchema, ...year(2026, { revenue: 12_000_000 }, null));
    const changes = { "2026 Revenue": { before: null, after: "$120,000" } };
    const rows = await db.select().from(s.auditLog);
    expect(rows).toMatchObject([{ entityType: "setting", action: "update", createdBy: actor("admin").userId }]);
    expect(rows[0].changes).toEqual(changes);
    const history = await answer(settingsHistoryEntrySchema.array(), "admin", "/api/settings/history");
    expect(history).toMatchObject([{ entityType: "setting", subject: "Analytics targets", action: "update", actorName: "Synthetic admin" }]);
    expect(history[0].changes).toEqual(changes);
  });

  it("aren't changed by a save from an outdated copy", async () => {
    const refused = async (updatedAt: string | null) => {
      const response = await call(...year(2026, { revenue: 1_000_000 }, updatedAt));
      expect(response.status).toBe(409);
      expect(apiErrorSchema.parse(await response.json()).error.code).toBe(STALE_CODE);
    };
    const old = "2026-01-01T00:00:00.000Z";
    await refused(old);
    expect(await current()).toEqual({ years: {}, updatedAt: null });
    const saved = await answer(targetsSchema, ...year(2026, { revenue: 12_000_000 }, null));
    // Opened before any target was set, or before this one was.
    for (const updatedAt of [null, old]) await refused(updatedAt);
    expect(await current()).toEqual(saved);
    expect(await db.select().from(s.auditLog)).toHaveLength(1);
  });

  it("keep one year's when another's are saved", async () => {
    const first = await answer(targetsSchema, ...year(2026, { revenue: 12_000_000 }, null));
    const both = await answer(targetsSchema, ...year(2027, { bookings: 80 }, first.updatedAt));
    expect(both.years).toEqual({ 2026: { ...noTargets, revenue: 12_000_000 }, 2027: { ...noTargets, bookings: 80 } });
    expect(await current()).toEqual(both);
  });

  it("refuse a year or a number they can't be", async () => {
    for (const each of ["1999", "2100", "2026.5", "soon"])
      expect((await call("admin", `${targetsPath}/${each}`, { ...noTargets, updatedAt: null })).status, each).toBe(400);
    for (const targets of [{ revenue: 0 }, { bookings: 0 }, { margin: 101 }])
      expect((await call(...year(2026, targets, null))).status, JSON.stringify(targets)).toBe(400);
    expect(await current()).toEqual({ years: {}, updatedAt: null });
  });
});
