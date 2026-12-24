import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import { addLocalDays, businessTimeToUtc, businessToday } from "../../../shared/time";
import { resetUsageCaches, rollUpUsageDay, runUsageRollup, usageCode } from "../../../worker/records/settings/app-usage";

// App usage analytics' store against Postgres: what a batch stores, what it
// never stores, the codes, the collection switch and the daily job.
// Invented people and records.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const SECRET = "test-usage-secret-one";
const env = { ASSETS: { fetch }, USAGE_CODE_SECRET: SECRET };

const people = {
  ada: { id: "ab9a0000-0000-4000-8000-000000000001", role: "admin" as Role, name: "Adaline Quorra", email: "adaline.quorra@example.com" },
  sue: { id: "ab9a0000-0000-4000-8000-000000000002", role: "salesperson" as Role, name: "Suzette Vantablack", email: "suzette.v@example.com" },
  sam: { id: "ab9a0000-0000-4000-8000-000000000003", role: "salesperson" as Role, name: "Samwell Brightwater", email: "samwell.b@example.com" },
  kim: { id: "ab9a0000-0000-4000-8000-000000000004", role: "salesperson" as Role, name: "Kimberly Oakhurst", email: "kim.oak@example.com" },
  tia: { id: "ab9a0000-0000-4000-8000-000000000005", role: "staff" as Role, name: "Tiana Marlowe", email: "tiana.m@example.com" },
};
type Person = (typeof people)[keyof typeof people];
const ids = {
  lead: "ab9b0000-0000-4000-8000-000000000001",
  event: "ab9b0000-0000-4000-8000-000000000002",
  proposal: "ab9b0000-0000-4000-8000-000000000003",
  task: "ab9b0000-0000-4000-8000-000000000004",
};
const IP = "203.0.113.77";

const as = (person: Person, extraEnv: Record<string, unknown> = {}) => {
  const actor: Actor = { userId: person.id, role: person.role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return (body: unknown) => app.request("/api/app-usage/events", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": IP, "X-Forwarded-For": IP },
  }, { ...env, ...extraEnv });
};
const session = "a1b2c3d4e5f6a7b8";
const now = () => new Date().toISOString();
const click = (extra: Record<string, unknown> = {}) => ({ kind: "click", at: now(), screen: "/leads/:id", name: "lead.open-event", recordKind: "lead", recordId: ids.lead, ...extra });
const stored = () => db.select().from(schema.usageEvents);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.execute(sql`truncate table usage_events, usage_daily_totals`);
  await db.delete(schema.settings).where(eq(schema.settings.key, "usage"));
  await db.insert(schema.users).values(Object.values(people).map((person) => ({
    id: person.id, email: person.email, name: person.name, role: person.role, mobile: "", status: "active" as const,
  }))).onConflictDoNothing();
  await db.insert(schema.leads).values({ id: ids.lead, name: people.sue.name, email: people.sue.email, eventName: "Harbor gala", status: "closing" }).onConflictDoNothing();
  await db.insert(schema.events).values({ id: ids.event, title: "Harbor gala", startsAt: new Date("2027-03-01T23:00:00Z"), leadId: ids.lead }).onConflictDoNothing();
  await db.update(schema.leads).set({ eventId: ids.event }).where(eq(schema.leads.id, ids.lead));
  await db.insert(schema.proposals).values({ id: ids.proposal, leadId: ids.lead, title: "Harbor gala proposal" }).onConflictDoNothing();
  await db.insert(schema.tasks).values({ id: ids.task, title: "Confirm linens", eventId: ids.event }).onConflictDoNothing();
});
beforeEach(async () => {
  await db.execute(sql`truncate table usage_events, usage_daily_totals`);
  await db.delete(schema.settings).where(eq(schema.settings.key, "usage"));
  resetUsageCaches();
});
afterAll(async () => {
  await db.execute(sql`truncate table usage_events, usage_daily_totals`);
  await db.delete(schema.settings).where(eq(schema.settings.key, "usage"));
  await client.end();
});

it("stores a valid batch and drops only the events the schema refuses", async () => {
  const response = await as(people.sue)({ session, events: [
    click(),
    { kind: "active", at: now(), screen: "/leads/:id", durationMs: 42_000, recordKind: "lead", recordId: ids.lead },
    { kind: "step", at: now(), screen: "/proposals/:id", name: "proposal.sent", recordKind: "proposal", recordId: ids.proposal },
    // An unknown field, free text in place of a name, a filled-in address,
    // and a message where the code goes: each is dropped on its own.
    click({ note: "Call back after the tasting" }),
    click({ name: "Call back after the tasting" }),
    click({ screen: `/leads/${ids.lead}` }),
    { kind: "error", at: now(), screen: "/leads/:id", errorCode: "The date must come first." },
  ] });
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ accepted: 3 });
  const rows = await stored();
  expect(rows.map((row) => row.kind).sort()).toEqual(["active", "click", "step"]);
  expect(rows.find((row) => row.kind === "active")).toMatchObject({ screen: "/leads/:id", durationMs: 42_000, recordKind: "lead" });
  expect(rows.find((row) => row.kind === "step")).toMatchObject({ name: "proposal.sent", recordKind: "proposal" });
});

it("refuses a batch that isn't shaped as one", async () => {
  const send = as(people.sue);
  expect((await send({ session, events: [click()], extra: "field" })).status).toBe(400);
  expect((await send({ session: "Suzette's laptop", events: [click()] })).status).toBe(400);
  expect(await stored()).toEqual([]);
});

it("keeps no user id, name, email, IP address, filled-in address or record id in any stored row", async () => {
  await as(people.sue)({ session, events: [
    click(),
    { kind: "active", at: now(), screen: "/events/:id", durationMs: 9_000, recordKind: "event", recordId: ids.event },
    { kind: "step", at: now(), screen: "/tasks/:id", name: "task.created", recordKind: "task", recordId: ids.task },
    { kind: "error", at: now(), screen: "/proposals/:id", errorCode: "VALIDATION_FAILED", name: "proposal.send", recordKind: "proposal", recordId: ids.proposal },
  ] });
  const dump = (await db.execute(sql`select row_to_json(e)::text as row from usage_events e`)) as unknown as { row: string }[];
  expect(dump).toHaveLength(4);
  const text = dump.map((each) => each.row).join("\n").toLowerCase();
  for (const secret of [people.sue.id, people.sue.name, people.sue.email, IP, ...Object.values(ids), `/leads/${ids.lead}`, session])
    expect(text).not.toContain(secret.toLowerCase());
  const rows = await stored();
  expect(rows.every((row) => row.createdBy === null && row.updatedBy === null)).toBe(true);
});

it("gives the same person the same code on two days, and a new code with a new secret", async () => {
  const yesterday = new Date(Date.now() - 20 * 60 * 60_000).toISOString();
  await as(people.sue)({ session, events: [click({ at: yesterday }), click()] });
  const rows = await stored();
  expect(rows).toHaveLength(2);
  expect(rows[0].personCode).toBe(rows[1].personCode);
  expect(rows[0].personCode).toBe(await usageCode(SECRET, "person", people.sue.id));
  expect(await usageCode("another-secret", "person", people.sue.id)).not.toBe(rows[0].personCode);
  // Different people, different codes.
  await as(people.sam)({ session, events: [click()] });
  expect(new Set((await stored()).map((row) => row.personCode)).size).toBe(2);
});

it("files a lead's event, proposal and task under the lead's job", async () => {
  await as(people.sue)({ session, events: [
    click(),
    { kind: "active", at: now(), screen: "/events/:id", durationMs: 5_000, recordKind: "event", recordId: ids.event },
    { kind: "step", at: now(), screen: "/proposals/:id", name: "proposal.sent", recordKind: "proposal", recordId: ids.proposal },
    { kind: "step", at: now(), screen: "/tasks/:id", name: "task.created", recordKind: "task", recordId: ids.task },
  ] });
  const rows = await stored();
  const job = await usageCode(SECRET, "job", `lead:${ids.lead}`);
  expect(rows.map((row) => row.jobCode)).toEqual([job, job, job, job]);
  // Each record keeps its own code.
  expect(new Set(rows.map((row) => row.recordCode)).size).toBe(4);
});

it("stores nothing while collection is off or the secret is not set", async () => {
  const engineerApp = createApp({ withDb, resolveActor: async () => ({ userId: people.ada.id, role: "software_engineer" }) });
  const off = await engineerApp.request("/api/app-usage/collection", {
    method: "PUT", body: JSON.stringify({ enabled: false }), headers: { "Content-Type": "application/json" },
  }, env);
  expect(off.status).toBe(200);
  expect(await off.json()).toEqual({ enabled: false, configured: true, collecting: false });
  const response = await as(people.sue)({ session, events: [click()] });
  expect(response.status).toBe(202);
  expect(await stored()).toEqual([]);
  // On again, but with no secret: still nothing.
  await engineerApp.request("/api/app-usage/collection", {
    method: "PUT", body: JSON.stringify({ enabled: true }), headers: { "Content-Type": "application/json" },
  }, env);
  expect((await as(people.sue, { USAGE_CODE_SECRET: "" })({ session, events: [click()] })).status).toBe(202);
  expect(await stored()).toEqual([]);
  // The switch is the Software Engineer's, not an Admin's.
  const adminApp = createApp({ withDb, resolveActor: async () => ({ userId: people.ada.id, role: "admin" }) });
  const sueApp = createApp({ withDb, resolveActor: async () => ({ userId: people.sue.id, role: "salesperson" }) });
  for (const app of [adminApp, sueApp]) {
    const refused = await app.request("/api/app-usage/collection", {
      method: "PUT", body: JSON.stringify({ enabled: false }), headers: { "Content-Type": "application/json" },
    }, env);
    expect(refused.status).toBe(403);
  }
  const status = await sueApp.request("/api/app-usage/status", {}, env);
  expect(await status.json()).toEqual({ enabled: true, configured: true, collecting: true });
});

// ---- The daily job ------------------------------------------------------------------------------

const today = businessToday();
const at = (day: string, time = "10:00") => businessTimeToUtc(day, time);
const detail = async (day: string, person: Person, values: Partial<typeof schema.usageEvents.$inferInsert> = {}) =>
  db.insert(schema.usageEvents).values({
    occurredAt: at(day), sessionCode: "s", personCode: await usageCode(SECRET, "person", person.id), role: person.role,
    screen: "/leads/:id", kind: "click", name: "lead.open-event", ...values,
  });
const t = schema.usageDailyTotals;
const totals = () => db.select().from(t).orderBy(t.day, t.kind, t.screen, t.name, t.errorCode, t.role);

it("rolls each finished day into totals, then deletes detail older than 30 days and totals older than 12 months", async () => {
  const old = addLocalDays(today, -31);
  const recent = addLocalDays(today, -2);
  for (const person of [people.sue, people.sam, people.kim]) {
    await detail(old, person);
    await detail(recent, person, { kind: "active", name: null, durationMs: person === people.sue ? 1_000 : person === people.sam ? 3_000 : 8_000 });
  }
  await detail(today, people.sue);
  const ancient = addLocalDays(today, -400);
  await db.insert(schema.usageDailyTotals).values({ day: ancient, kind: "click", screen: "/leads/:id", name: "lead.open-event", people: 3, events: 9 });

  const summary = await runUsageRollup(db);
  expect(summary.usageDaysRolled).toBe(2);
  const rows = await totals();
  expect(rows.map((row) => row.day)).toEqual([old, recent]);
  expect(rows.find((row) => row.day === old)).toMatchObject({ kind: "click", name: "lead.open-event", role: "salesperson", people: 3, events: 3 });
  expect(rows.find((row) => row.day === recent)).toMatchObject({ kind: "active", name: "", role: "salesperson", people: 3, events: 3,
    durationMs: 12_000, medianDurationMs: 3_000 });
  // Detail older than 30 days is gone; the recent days and today stay.
  const left = await stored();
  expect(left).toHaveLength(4);
  expect(left.every((row) => row.occurredAt >= at(addLocalDays(today, -30), "00:00"))).toBe(true);
});

// A total's figures, without its row id and timestamps.
const content = (row: typeof schema.usageDailyTotals.$inferSelect) => {
  const figures: Partial<typeof row> = { ...row };
  delete figures.id;
  delete figures.createdAt;
  delete figures.updatedAt;
  return figures;
};

it("leaves the same totals when the job runs twice for a day", async () => {
  const day = addLocalDays(today, -3);
  for (const person of [people.sue, people.sam, people.kim, people.tia]) await detail(day, person);
  await runUsageRollup(db);
  const first = (await totals()).map(content);
  await rollUpUsageDay(db, day);
  await runUsageRollup(db);
  const second = (await totals()).map(content);
  expect(second).toEqual(first);
  expect(first.reduce((sum, row) => sum + (row.events ?? 0), 0)).toBe(4);
});

it("stores a total that would describe fewer than 3 people without its role", async () => {
  const day = addLocalDays(today, -4);
  for (const person of [people.sue, people.sam, people.kim]) await detail(day, person);
  // Two Admin-or-staff clicks: too few people for their roles.
  await detail(day, people.ada);
  await detail(day, people.tia);
  await runUsageRollup(db);
  const rows = await totals();
  expect(rows.map((row) => ({ role: row.role, people: row.people, events: row.events }))).toEqual([
    { role: "", people: 2, events: 2 },
    { role: "salesperson", people: 3, events: 3 },
  ]);
});
