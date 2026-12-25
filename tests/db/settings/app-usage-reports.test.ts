import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import { usageReportSchema, type UsageReport } from "../../../shared/app-usage-reports";
import { usageReport } from "../../../worker/records/settings/app-usage-reports";
import { usageCode } from "../../../worker/records/settings/app-usage";
import { L1_EVENT, NOW, personCode, RANGE, reportLeads, reportPeople, SECRET, seedOldTotals, seedReport } from "../../fixtures/app-usage-report";

// App analytics reports against Postgres, on the invented week in
// app-usage-seed.ts. Every expected figure is worked out there by hand.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch }, USAGE_CODE_SECRET: SECRET };
const report = (query: Parameters<typeof usageReport>[2] = {}) => usageReport(db, env, { ...RANGE, ...query }, NOW);
let seeded: UsageReport;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.delete(schema.settings).where(eq(schema.settings.key, "usage"));
  await seedReport(db);
  seeded = await report();
});
afterAll(async () => {
  await db.execute(sql`truncate table usage_events, usage_daily_totals`);
  await client.end();
});

it("works out the headline figures from the booked jobs, the leads and the errors", () => {
  expect(seeded).toMatchObject({ source: "detail", status: "ok" });
  expect(seeded.headline).toEqual({
    activePerJob: { state: "ok", value: { median: 90_000, change: 30_000 } },
    clicksPerJob: { state: "ok", value: { median: 4, change: 1 } },
    firstResponseHours: { state: "ok", value: 2 },
    errors: { state: "ok", value: { count: 7, top: { name: "proposal.send", count: 3 } } },
  });
  expect(usageReportSchema.parse(seeded)).toEqual(seeded);
});

it("counts the leads at each journey step and the median hours from the step before", async () => {
  expect(seeded.journey).toEqual([
    { step: "inquiry", figure: { state: "ok", value: { leads: 5, medianHours: null } } },
    { step: "first_response", figure: { state: "ok", value: { leads: 3, medianHours: 4 } } },
    { step: "proposal_sent", figure: { state: "ok", value: { leads: 3, medianHours: 2 } } },
    { step: "closing", figure: { state: "ok", value: { leads: 3, medianHours: 2 } } },
    { step: "closed", figure: { state: "ok", value: { leads: 3, medianHours: 2 } } },
  ]);
  // The 30 s spent on the first lead's event is filed under the lead's job,
  // which is why that job's active time (and so the median) is 90 s.
  const [onEvent] = await db.select().from(schema.usageEvents)
    .where(and(eq(schema.usageEvents.recordKind, "event"), eq(schema.usageEvents.durationMs, 30_000)));
  expect(onEvent.jobCode).toBe(await usageCode(SECRET, "job", `lead:${reportLeads.L1}`));
  expect(onEvent.recordCode).toBe(await usageCode(SECRET, "record", `event:${L1_EVENT}`));
});

it("reports each workflow's completed and abandoned runs, medians, repeats and errors", () => {
  const ok = (value: number | null) => ({ state: "ok", value });
  expect(seeded.workflows).toEqual([
    { workflow: "qualify", completed: ok(2), abandoned: ok(1), medianActiveMs: ok(90_000), medianClicks: ok(4), repeatsPerRun: ok(0.7), errors: ok(1) },
    { workflow: "proposal", completed: ok(3), abandoned: ok(0), medianActiveMs: ok(200_000), medianClicks: ok(4), repeatsPerRun: ok(1), errors: ok(0) },
    { workflow: "beo", completed: ok(3), abandoned: ok(0), medianActiveMs: ok(50_000), medianClicks: ok(1), repeatsPerRun: ok(0), errors: ok(2) },
    { workflow: "staffing", completed: ok(3), abandoned: ok(0), medianActiveMs: ok(20_000), medianClicks: ok(0), repeatsPerRun: ok(0), errors: ok(0) },
  ]);
});

it("lists a sequence three people repeat, and not one only two people do", () => {
  expect(seeded.automation).toEqual({
    available: true,
    rows: [{ sequence: ["proposal.sent", "task.created"], times: 12, of: 17, medianMs: 390_000, totalMs: 4_680_000 }],
  });
});

it("answers not enough data for a role with two people", async () => {
  expect(await report({ role: "staff" })).toMatchObject({
    role: "staff", status: "few_people", headline: null, journey: null, workflows: null, automation: null,
  });
});

it("uses the daily totals for a range older than the detail and marks sequences unavailable", async () => {
  await seedOldTotals(db);
  const old = await report({ from: "2021-03-01", to: "2021-03-31" });
  expect(old).toMatchObject({ source: "totals", status: "ok" });
  expect(old.headline).toMatchObject({
    activePerJob: { state: "detail_only" },
    clicksPerJob: { state: "detail_only" },
    errors: { state: "ok", value: { count: 3, top: { name: "proposal.send", count: 2 } } },
  });
  expect(old.workflows?.find((row) => row.workflow === "proposal")).toEqual({
    workflow: "proposal", completed: { state: "ok", value: 9 }, abandoned: { state: "detail_only" },
    medianActiveMs: { state: "detail_only" }, medianClicks: { state: "detail_only" }, repeatsPerRun: { state: "detail_only" }, errors: { state: "detail_only" },
  });
  expect(old.automation).toEqual({ available: false, rows: [] });
});

// ---- The route ---------------------------------------------------------------------------------

const get = (actor: Actor, query = "") =>
  createApp({ withDb, resolveActor: async () => actor }).request(`/api/app-usage/report${query}`, {}, env);
const engineer: Actor = { userId: reportPeople.ada.id, role: "software_engineer" };

it("never returns a person, a person code or a session code", async () => {
  // Recent events, so the route's own last 30 days has enough people.
  const recent = new Date();
  await db.insert(schema.usageEvents).values(await Promise.all((["sue", "sam", "kim"] as const).map(async (person) => ({
    occurredAt: recent, sessionCode: "5e55105e55105e55", personCode: await personCode(person), role: "salesperson",
    screen: "/leads/:id", kind: "click" as const, name: "lead.save",
  }))));
  const response = await get(engineer);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.status).toBe("ok");
  const users = await db.select({ id: schema.users.id, email: schema.users.email }).from(schema.users);
  const codes = await db.selectDistinct({ person: schema.usageEvents.personCode, session: schema.usageEvents.sessionCode }).from(schema.usageEvents);
  for (const text of [JSON.stringify(body), JSON.stringify(seeded)]) {
    for (const user of users) for (const value of [user.id, user.email].flatMap((value) => (value ? [value] : []))) expect(text).not.toContain(value);
    for (const person of Object.values(reportPeople)) expect(text).not.toContain(person.name);
    for (const code of codes) {
      expect(text).not.toContain(code.person);
      expect(text).not.toContain(code.session);
    }
  }
});

it("refuses everyone but Software Engineers, Admins too, and a range that ends before it starts", async () => {
  for (const person of ["ada", "sue", "tia"] as const) {
    const response = await get({ userId: reportPeople[person].id, role: reportPeople[person].role });
    expect(response.status).toBe(403);
  }
  expect((await get(engineer, "?from=2021-05-21&to=2021-05-08")).status).toBe(400);
});
