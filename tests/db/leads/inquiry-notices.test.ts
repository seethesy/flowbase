import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Role } from "../../../shared/access";
import type { LeadIntake } from "../../../shared/leads";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { createJobRegistry, runScheduledJobs } from "../../../worker/jobs/cron";
import type { JobRegistry } from "../../../worker/jobs/queue";
import type { EmailMessage } from "../../../worker/notifications/email";
import { sendInquiryNotices } from "../../../worker/records/leads/inquiry-notices";
import { createLead } from "../../../worker/records/leads/leads";

// New Inquiry Received, through the public form, the webhooks, the lead
// collector and the cron itself: who is told, and that inquiries which come in
// together are one notice.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = {
  ASSETS: { fetch },
  APP_URL: "https://flowbase.example",
  HYPERDRIVE: { connectionString: "postgres://unused" },
  INGEST_TOKEN_LEADS: "collector-token",
  INGEST_TOKEN_THUMBTACK: "thumbtack-token-0123456789",
} satisfies Bindings;

const people = {
  admin: "c1083100-0000-4000-8000-000000000001",
  manager: "c1083100-0000-4000-8000-000000000002",
  sam: "c1083100-0000-4000-8000-000000000003",
  casey: "c1083100-0000-4000-8000-000000000004",
};
type Person = keyof typeof people;
const roles: Record<Person, Role> = { admin: "admin", manager: "sales_manager", sam: "salesperson", casey: "staff" };
const nameOf = (userId: string) => Object.entries(people).find(([, id]) => id === userId)![0];
const signedInAs = (who: Person) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role: roles[who], employmentType: "full_time" }) });
  return async (method: string, path: string, body: unknown) => {
    const response = await app.request(path, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, env);
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as { id: string };
  };
};
const admin = signedInAs("admin");

const mails: EmailMessage[] = [];
let registry: JobRegistry;
// One run of the cron, on a tick with only the five-minute sweeps. It answers
// how many inquiries it told about.
async function cron() {
  const summary = await runScheduledJobs(env, registry, { withDb, scheduledTime: Date.parse("2026-11-24T10:05:00.000Z") });
  expect((summary?.failedSweeps ?? []).filter((name) => name === "jobs" || name === "inquiry_notices")).toEqual([]);
  expect(await db.select({ type: schema.jobs.type, error: schema.jobs.lastError }).from(schema.jobs).where(eq(schema.jobs.status, "failed"))).toEqual([]);
  return summary?.inquiryNotices;
}
// The time between two runs, for the inquiries that wait.
const minutesPass = (minutes: number) =>
  db.update(schema.leads).set({ noticeWaitingSince: sql`${schema.leads.noticeWaitingSince} - make_interval(mins => ${minutes}::int)` });
const nextRun = async () => {
  await minutesPass(5);
  return cron();
};
const told = async (type: "inquiry_received" | "lead_assigned" = "inquiry_received") =>
  (await db.select().from(schema.notifications).where(eq(schema.notifications.type, type)).orderBy(schema.notifications.createdAt))
    .map(({ userId, title, body, link }) => ({ who: nameOf(userId), title, body, link }))
    .sort((a, b) => a.who.localeCompare(b.who));
const emailed = () => mails.filter((mail) => /inquir/i.test(mail.subject)).map((mail) => mail.to.split("@")[0]).sort();
const waiting = async () => (await db.select({ since: schema.leads.noticeWaitingSince }).from(schema.leads)).filter((lead) => lead.since).length;

const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const response = await createApp({ withDb }).request(path, { method: "POST", body: JSON.stringify(body), headers }, env);
  expect(response.ok, await response.clone().text()).toBe(true);
};
const inquiry = JSON.parse(readFileSync("tests/fixtures/website/inquiry.json", "utf8")) as Record<string, unknown>;
// The public inquiry form, from a visitor of its own each time.
const submit = (n: number, details: Record<string, unknown> = {}) =>
  post("/api/ingest/website", { ...inquiry, submissionId: `submission-${n}-abcdef`, name: `Visitor ${n}`, email: `visitor.${n}@example.test`, phone: "", ...details },
    { "CF-Connecting-IP": `203.0.113.${n}` });
const collect = (n: number, source = "Bark") =>
  post("/api/ingest/leads", { site: source.toLowerCase(), source, sourceLeadId: `lead-${n}`, sourceRecordId: `lead-${n}:0123456789abcdef`, name: `Person ${n}`, raw: {} },
    { Authorization: "Bearer collector-token" });
const thumbtack = (name: string) =>
  post("/api/ingest/thumbtack/thumbtack-token-0123456789", JSON.parse(readFileSync(`tests/fixtures/thumbtack/${name}.json`, "utf8")));
// A lead that arrives by the one door every source uses.
const arrive = (n: number, input: Partial<LeadIntake> = {}, options: Parameters<typeof createLead>[2] = {}) =>
  createLead(db, { channel: "webhook", source: "Website", sourceLeadId: `direct-${n}`, name: `Direct ${n}`, ...input }, options);

const tables = sql`truncate table notifications, notification_preferences, sms_outbox, collector_runs, events, leads, client_contacts, clients, users, settings, audit_log, ingest_receipts, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  mails.length = 0;
  registry = createJobRegistry({ emailProvider: () => ({ name: "fake", send: async (message) => { mails.push(message); } }) });
  await db.insert(schema.users).values((Object.keys(people) as Person[]).map((who, i) => ({
    id: people[who], email: `${who}@inquiry.example`, name: who, role: roles[who], mobile: `202555018${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

it("an inquiry from the public form tells Admins and Sales Managers, and no salesperson, one run after its lead", async () => {
  await submit(1, { name: "Jordan Example" });
  // The run that makes the lead.
  expect(await cron()).toBe(0);
  expect(await told()).toEqual([]);
  expect(await nextRun()).toBe(1);
  const [lead] = await db.select().from(schema.leads);
  const notice = { title: "New inquiry: Jordan Example", body: "From Website.", link: `/leads/${lead.id}` };
  expect(await told()).toEqual([{ who: "admin", ...notice }, { who: "manager", ...notice }]);
  // By email without anyone having ticked it, one run later.
  await nextRun();
  expect(emailed()).toEqual(["admin", "manager"]);
  // Nothing more on the runs after, or when the same submission is sent again.
  await submit(1, { name: "Jordan Example" });
  await cron();
  await nextRun();
  expect(await told()).toHaveLength(2);
});

it("five inquiries within two minutes are one notice that says five, also when two runs bring them", async () => {
  for (const n of [1, 2, 3]) await submit(n);
  expect(await cron()).toBe(0);
  await submit(4);
  await collect(5);
  // Two more came with this run: wait for the next.
  expect(await nextRun()).toBe(0);
  expect(await nextRun()).toBe(5);
  const notices = await told();
  expect(notices.map((one) => one.who)).toEqual(["admin", "manager"]);
  expect(notices[0]).toMatchObject({ title: "5 new inquiries", link: "/leads" });
  for (const name of ["Visitor 1 (Website)", "Visitor 4 (Website)", "Person 5 (Bark)"]) expect(notices[0].body).toContain(name);
  await nextRun();
  expect(await nextRun()).toBe(0);
  expect(await told()).toHaveLength(2);
  expect(emailed()).toEqual(["admin", "manager"]);
});

it("tells them once when two runs overlap, and leaves the lead's last update as it was", async () => {
  await arrive(1);
  await minutesPass(5);
  const updated = async () => (await db.select({ at: schema.leads.updatedAt }).from(schema.leads))[0].at.getTime();
  const before = await updated();
  expect((await Promise.all([sendInquiryNotices(db), sendInquiryNotices(db)])).sort()).toEqual([0, 1]);
  expect(await told()).toHaveLength(2);
  expect(await waiting()).toBe(0);
  expect(await updated()).toBe(before);
});

it("doesn't keep inquiries waiting for more than 15 minutes when others keep coming", async () => {
  for (const n of [1, 2, 3]) {
    await arrive(n);
    expect(await sendInquiryNotices(db)).toBe(0);
    await minutesPass(2);
  }
  await arrive(4);
  await minutesPass(2);
  expect(await sendInquiryNotices(db)).toBe(0);
  await minutesPass(7);
  await arrive(5);
  expect(await sendInquiryNotices(db)).toBe(5);
  expect((await told()).map((one) => one.title)).toEqual(["5 new inquiries", "5 new inquiries"]);
});

it("hears of a marketplace lead and of a lead read from a mailbox, but not of an update to one", async () => {
  await thumbtack("lead");
  await collect(1, "Gmail");
  await cron();
  await nextRun();
  expect((await told()).map((one) => one.title)).toEqual(["2 new inquiries", "2 new inquiries"]);
  await thumbtack("status-update");
  await cron();
  expect(await waiting()).toBe(0);
  await nextRun();
  expect(await told()).toHaveLength(2);
});

it("says nothing about a lead someone here typed or imported", async () => {
  await admin("POST", "/api/leads", { name: "Typed Example", source: "Phone" });
  await arrive(1, { channel: "import" });
  await arrive(2, { channel: "collector", pastImport: true });
  expect(await waiting()).toBe(0);
  await cron();
  await nextRun();
  expect(await told()).toEqual([]);
});

it("assigned as it arrives, tells its salesperson with Lead Assigned only", async () => {
  await arrive(1, {}, { assignedSalespersonId: people.admin });
  await cron();
  await nextRun();
  expect((await told("lead_assigned")).map((one) => one.who)).toEqual(["admin"]);
  // The others who take inquiries still hear that one came in.
  expect((await told()).map((one) => one.who)).toEqual(["manager"]);
});

it("assigned while it waits, counts for everyone but its salesperson", async () => {
  await submit(1);
  await submit(2);
  await cron();
  const [first, second] = await db.select().from(schema.leads).orderBy(schema.leads.name);
  await admin("POST", `/api/leads/${first.id}/assign`, { salespeopleIds: [people.manager] });
  await nextRun();
  expect((await told("lead_assigned")).map((one) => one.who)).toEqual(["manager"]);
  expect(await told()).toEqual([
    { who: "admin", title: "2 new inquiries", body: expect.stringContaining("Visitor 1 (Website)"), link: "/leads" },
    { who: "manager", title: "New inquiry: Visitor 2", body: "From Website.", link: `/leads/${second.id}` },
  ]);
});

it("doesn't count one deleted while it waits", async () => {
  await arrive(1);
  await arrive(2);
  await db.update(schema.leads).set({ archivedAt: new Date() }).where(eq(schema.leads.name, "Direct 1"));
  await minutesPass(5);
  expect(await sendInquiryNotices(db)).toBe(1);
  expect((await told()).map((one) => one.title)).toEqual(["New inquiry: Direct 2", "New inquiry: Direct 2"]);
  await db.execute(tables);
  await arrive(3);
  await db.update(schema.leads).set({ archivedAt: new Date() });
  await minutesPass(5);
  expect(await sendInquiryNotices(db)).toBe(0);
  expect(await waiting()).toBe(0);
});

it("unticking Email stops only that person's emails", async () => {
  await signedInAs("manager")("PUT", "/api/notifications/preferences", { email: { inquiry_received: false } });
  await submit(1);
  await cron();
  await nextRun();
  await nextRun();
  expect((await told()).map((one) => one.who)).toEqual(["admin", "manager"]);
  expect(emailed()).toEqual(["admin"]);
});
