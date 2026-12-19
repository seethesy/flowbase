import { inArray, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "../../worker/db/schema";
import type { Actor, Role } from "../../shared/access";
import type { UsageEventInput } from "../../shared/app-usage";
import { addLocalDays, businessTimeToUtc } from "../../shared/time";
import { recordUsageEvents, resetUsageCaches, usageCode } from "../../worker/records/settings/app-usage";

// A fixed week of invented work for the App analytics reports, far from any
// other test's records: "today" is Friday 21 May 2021 and the report range is
// 8 to 21 May. Every expected figure in tests/db/settings/app-usage-reports.test.ts
// is worked out by hand from the rows below. The browser tests move the
// whole week forward by whole weeks (`weeks`), so weekdays and working hours
// stay the same, and code it with the browser Worker's key (`secret`).
type Db = PostgresJsDatabase<typeof schema>;

export const TODAY = "2021-05-21";
export const NOW = businessTimeToUtc(TODAY, "18:00");
export const RANGE = { from: "2021-05-08", to: TODAY };
export const SECRET = "test-usage-report-secret";

export const reportPeople = {
  ada: { id: "ab9c0000-0000-4000-8000-000000000001", role: "admin" as Role, name: "Odalys Fenwright", email: "odalys.f@example.com" },
  sue: { id: "ab9c0000-0000-4000-8000-000000000002", role: "salesperson" as Role, name: "Perrin Ashdown", email: "perrin.a@example.com" },
  sam: { id: "ab9c0000-0000-4000-8000-000000000003", role: "salesperson" as Role, name: "Quill Harrowgate", email: "quill.h@example.com" },
  kim: { id: "ab9c0000-0000-4000-8000-000000000004", role: "salesperson" as Role, name: "Rosalind Teague", email: "rosalind.t@example.com" },
  tia: { id: "ab9c0000-0000-4000-8000-000000000005", role: "staff" as Role, name: "Saoirse Pendle", email: "saoirse.p@example.com" },
  tom: { id: "ab9c0000-0000-4000-8000-000000000006", role: "staff" as Role, name: "Thaddeus Wren", email: "thaddeus.w@example.com" },
};
type Person = keyof typeof reportPeople;

// L1 to L3 arrive in the range and are booked in it; L4 is still an inquiry;
// L5 is lost at once; L0 was booked in the range before.
export const reportLeads = {
  L0: "ab9d0000-0000-4000-8000-000000000000",
  L1: "ab9d0000-0000-4000-8000-000000000001",
  L2: "ab9d0000-0000-4000-8000-000000000002",
  L3: "ab9d0000-0000-4000-8000-000000000003",
  L4: "ab9d0000-0000-4000-8000-000000000004",
  L5: "ab9d0000-0000-4000-8000-000000000005",
};
export const L1_EVENT = "ab9e0000-0000-4000-8000-000000000001";

// The seed being written: how many days the week moves and the codes' key.
let shiftDays = 0;
let codeKey = SECRET;
const at = (day: string, time: string) => businessTimeToUtc(addLocalDays(day, shiftDays), time);
const FRI = "2021-05-14";
const MON = "2021-05-17";
const TUE = "2021-05-18";
const minutes = (date: Date, count: number) => new Date(date.getTime() + count * 60_000);

const actor = (person: Person): Actor => ({ userId: reportPeople[person].id, role: reportPeople[person].role });
export const personCode = (person: Person) => usageCode(codeKey, "person", reportPeople[person].id);

type Row = typeof schema.usageEvents.$inferInsert;
async function row(person: Person, occurredAt: Date, values: Partial<Row> & Pick<Row, "kind">): Promise<Row> {
  return {
    occurredAt,
    sessionCode: "5e55105e55105e55",
    personCode: await personCode(person),
    role: reportPeople[person].role,
    screen: "/leads/:id",
    ...values,
  };
}

export async function seedReportPeople(db: Db) {
  await db.insert(schema.users).values(Object.values(reportPeople).map((person) => ({
    id: person.id, email: person.email, name: person.name, role: person.role, mobile: "", status: "active" as const,
  }))).onConflictDoNothing();
}

// The whole weeks from the seeded Friday to the latest Friday on or before `today`.
export const weeksBefore = (today: string) =>
  Math.floor((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${TODAY}T00:00:00Z`)) / (7 * 86_400_000));

export async function seedReport(db: Db, options: { weeks?: number; secret?: string } = {}) {
  shiftDays = (options.weeks ?? 0) * 7;
  codeKey = options.secret ?? SECRET;
  resetUsageCaches();
  await db.execute(sql`truncate table usage_events, usage_daily_totals`);
  await seedReportPeople(db);
  await seedLeads(db);
  await seedBookedJobs(db);
  await seedErrors(db);
  await seedWorkflows(db);
  await seedSequences(db);
}

// ---- Leads and their status history (the journey and first response) ---------------------------

async function seedLeads(db: Db) {
  const { sue, sam, kim, ada } = reportPeople;
  const lead = (id: string, receivedAt: Date, status: string, firstRespondedAt: Date | null) => ({
    id, name: "Invented client", eventName: "Invented party", status: status as "inquiry", receivedAt, firstRespondedAt,
  });
  await db.insert(schema.leads).values([
    lead(reportLeads.L0, at("2021-04-26", "10:00"), "closed", at("2021-04-26", "11:00")),
    lead(reportLeads.L1, at(FRI, "16:00"), "closed", at(MON, "10:00")),
    lead(reportLeads.L2, at(MON, "09:00"), "closed", at(MON, "13:00")),
    lead(reportLeads.L3, at(MON, "10:00"), "closed", at(MON, "11:00")),
    lead(reportLeads.L4, at(MON, "10:00"), "inquiry", null),
    lead(reportLeads.L5, at(FRI, "10:00"), "lost", null),
  ]).onConflictDoNothing();
  await db.insert(schema.events).values({ id: L1_EVENT, title: "Invented party", startsAt: at("2021-06-12", "18:00"), leadId: reportLeads.L1 })
    .onConflictDoNothing();
  await db.delete(schema.leadStatusHistory).where(inArray(schema.leadStatusHistory.leadId, Object.values(reportLeads)));
  type Status = (typeof schema.leadStatusHistory.$inferInsert)["toStatus"];
  const change = (leadId: string, fromStatus: Status | null, toStatus: Status, createdAt: Date, by: string | null) =>
    ({ leadId, fromStatus, toStatus, createdAt, createdBy: by, manual: by !== null });
  await db.insert(schema.leadStatusHistory).values([
    change(reportLeads.L0, null, "inquiry", at("2021-04-26", "10:00"), null),
    change(reportLeads.L0, "inquiry", "closed", at("2021-05-01", "10:00"), sue.id),
    change(reportLeads.L1, null, "inquiry", at(FRI, "16:00"), null),
    change(reportLeads.L1, "inquiry", "pitching", at(MON, "10:00"), sue.id),
    change(reportLeads.L1, "pitching", "p_sent", at(MON, "12:00"), ada.id),
    change(reportLeads.L1, "p_sent", "closing", at(MON, "14:00"), kim.id),
    change(reportLeads.L1, "closing", "closed", at(MON, "16:00"), sue.id),
    change(reportLeads.L2, null, "inquiry", at(MON, "09:00"), null),
    change(reportLeads.L2, "inquiry", "pitching", at(MON, "13:00"), sam.id),
    change(reportLeads.L2, "pitching", "p_sent", at(MON, "15:00"), kim.id),
    change(reportLeads.L2, "p_sent", "closing", at(TUE, "09:00"), sue.id),
    change(reportLeads.L2, "closing", "closed", at(TUE, "11:00"), kim.id),
    change(reportLeads.L3, null, "inquiry", at(MON, "10:00"), null),
    change(reportLeads.L3, "inquiry", "p_creation", at(MON, "11:00"), kim.id),
    change(reportLeads.L3, "p_creation", "closed", at(TUE, "10:00"), sam.id),
    change(reportLeads.L4, null, "inquiry", at(MON, "10:00"), null),
    change(reportLeads.L5, null, "inquiry", at(FRI, "10:00"), null),
    change(reportLeads.L5, "inquiry", "lost", at(FRI, "11:00"), sue.id),
  ]);
}

// ---- Active time and clicks on the booked jobs, stored the way a batch is ----------------------

async function seedBookedJobs(db: Db) {
  const env = { USAGE_CODE_SECRET: codeKey };
  const send = (person: Person, events: UsageEventInput[]) =>
    recordUsageEvents(db, actor(person), { session: "a1b2c3d4e5f6a7b8", events }, env);
  const active = (day: string, recordKind: "lead" | "event", recordId: string, durationMs: number): UsageEventInput =>
    ({ kind: "active", at: at(day, "12:00").toISOString(), screen: "/leads/:id", durationMs, recordKind, recordId });
  const clicks = (day: string, recordId: string, count: number): UsageEventInput[] =>
    Array.from({ length: count }, () => ({ kind: "click", at: at(day, "12:05").toISOString(), screen: "/leads/:id", name: "lead.open-event", recordKind: "lead", recordId }));
  // L1: 60 s on the lead, then 30 s on its event, 4 clicks. L2: 120 s, 2
  // clicks. L3: 30 s, 6 clicks. Median 90 s and 4 clicks.
  await send("sue", [active(MON, "lead", reportLeads.L1, 60_000), ...clicks(MON, reportLeads.L1, 4)]);
  await send("sam", [active(TUE, "event", L1_EVENT, 30_000), active(MON, "lead", reportLeads.L2, 120_000), ...clicks(MON, reportLeads.L2, 2)]);
  await send("kim", [active(MON, "lead", reportLeads.L3, 30_000), ...clicks(MON, reportLeads.L3, 6)]);
  // L0, the range before: 60 s by three people and 3 clicks.
  await send("sue", [active("2021-04-30", "lead", reportLeads.L0, 20_000), ...clicks("2021-04-30", reportLeads.L0, 3)]);
  await send("sam", [active("2021-04-30", "lead", reportLeads.L0, 20_000)]);
  await send("kim", [active("2021-04-30", "lead", reportLeads.L0, 20_000)]);
  // Two staff people only.
  await send("tia", [active(MON, "lead", reportLeads.L4, 5_000)]);
  await send("tom", [active(MON, "lead", reportLeads.L4, 5_000)]);
}

// 3 errors on Send proposal by three people, 1 on Save lead; the qualify
// workflow adds 1 with no control.
async function seedErrors(db: Db) {
  const error = (person: Person, name: string | null) =>
    row(person, at(MON, "15:30"), { kind: "error", name, errorCode: "FORM_BLOCKED", screen: "/proposals/:id" });
  await db.insert(schema.usageEvents).values(await Promise.all([
    error("sue", "proposal.send"), error("sam", "proposal.send"), error("kim", "proposal.send"), error("sue", "lead.save"),
  ]));
}

// ---- Workflow runs ------------------------------------------------------------------------------

type Run = { person: Person; start: Date; end: Date | null; activeMs: number; clicks: number; repeats: number; errors: number };
const workflowRuns = (): Record<"qualify" | "proposal" | "beo" | "staffing", { start: string; end: string; runs: Run[] }> => ({
  qualify: { start: "lead.inquiry-opened", end: "lead.first-response", runs: [
    { person: "sue", start: at("2021-05-16", "10:00"), end: at("2021-05-16", "10:10"), activeMs: 60_000, clicks: 3, repeats: 2, errors: 0 },
    { person: "sam", start: at("2021-05-16", "11:00"), end: at("2021-05-16", "11:20"), activeMs: 120_000, clicks: 5, repeats: 0, errors: 1 },
    // Started 12 days before "today" and never finished: abandoned.
    { person: "kim", start: at("2021-05-09", "10:00"), end: null, activeMs: 30_000, clicks: 1, repeats: 0, errors: 0 },
  ] },
  proposal: { start: "proposal.created", end: "proposal.sent", runs: [
    { person: "sue", start: at("2021-05-17", "09:00"), end: at("2021-05-17", "09:40"), activeMs: 100_000, clicks: 2, repeats: 0, errors: 0 },
    { person: "sam", start: at("2021-05-17", "10:00"), end: at("2021-05-17", "10:40"), activeMs: 200_000, clicks: 4, repeats: 0, errors: 0 },
    { person: "kim", start: at("2021-05-17", "11:00"), end: at("2021-05-17", "11:40"), activeMs: 300_000, clicks: 6, repeats: 3, errors: 0 },
  ] },
  beo: { start: "beo.opened", end: "beo.saved", runs: [
    { person: "sue", start: at("2021-05-18", "09:00"), end: at("2021-05-18", "09:30"), activeMs: 50_000, clicks: 1, repeats: 0, errors: 0 },
    { person: "sam", start: at("2021-05-18", "10:00"), end: at("2021-05-18", "10:30"), activeMs: 50_000, clicks: 1, repeats: 0, errors: 0 },
    { person: "kim", start: at("2021-05-18", "11:00"), end: at("2021-05-18", "11:30"), activeMs: 80_000, clicks: 1, repeats: 0, errors: 2 },
  ] },
  staffing: { start: "staffing.opened", end: "staff.assigned", runs: [
    { person: "sue", start: at("2021-05-18", "13:00"), end: at("2021-05-18", "13:30"), activeMs: 10_000, clicks: 0, repeats: 0, errors: 0 },
    { person: "sam", start: at("2021-05-18", "14:00"), end: at("2021-05-18", "14:30"), activeMs: 20_000, clicks: 0, repeats: 0, errors: 0 },
    { person: "kim", start: at("2021-05-18", "15:00"), end: at("2021-05-18", "15:30"), activeMs: 30_000, clicks: 0, repeats: 0, errors: 0 },
  ] },
});

async function seedWorkflows(db: Db) {
  const rows: Promise<Row>[] = [];
  for (const [workflow, { start, end, runs }] of Object.entries(workflowRuns())) {
    runs.forEach((run, index) => {
      const jobCode = `job-${workflow}-${index}`;
      const inside = minutes(run.start, 1);
      rows.push(row(run.person, run.start, { kind: "step", name: start, jobCode }));
      if (run.end) rows.push(row(run.person, run.end, { kind: "step", name: end, jobCode }));
      rows.push(row(run.person, inside, { kind: "active", durationMs: run.activeMs, jobCode }));
      for (let i = 0; i < run.clicks; i++) rows.push(row(run.person, inside, { kind: "click", name: "lead.save", jobCode }));
      if (run.repeats) rows.push(row(run.person, inside, { kind: "repeat", name: "lead.save", count: run.repeats, jobCode }));
      for (let i = 0; i < run.errors; i++) rows.push(row(run.person, inside, { kind: "error", errorCode: "PAGE_ERROR", jobCode }));
    });
  }
  await db.insert(schema.usageEvents).values(await Promise.all(rows));
}

// ---- Repeated sequences -------------------------------------------------------------------------

// "Proposal sent, then a new task" by three people, four times each, taking
// 1 to 12 minutes: median 6.5 minutes, 78 minutes in all. Two more proposals
// are sent with no task, and the proposal workflow sends three: 12 of 17.
// "Open BEO, then open staffing" twelve times by only two people.
async function seedSequences(db: Db) {
  const rows: Promise<Row>[] = [];
  (["sue", "sam", "kim"] as const).forEach((person, k) => {
    for (let i = 0; i < 4; i++) {
      const start = at("2021-05-19", `${String(9 + k).padStart(2, "0")}:${String(i * 10).padStart(2, "0")}`);
      const jobCode = `seq-${person}-${i}`;
      rows.push(row(person, start, { kind: "step", name: "proposal.sent", jobCode }));
      rows.push(row(person, minutes(start, k * 4 + i + 1), { kind: "step", name: "task.created", jobCode }));
    }
  });
  for (let i = 0; i < 2; i++) rows.push(row("sue", at("2021-05-20", `09:0${i}`), { kind: "step", name: "proposal.sent", jobCode: `lone-${i}` }));
  (["sue", "sam"] as const).forEach((person) => {
    for (let i = 0; i < 6; i++) {
      const start = at("2021-05-20", `${person === "sue" ? 13 : 14}:${String(i * 5).padStart(2, "0")}`);
      const jobCode = `pair-${person}-${i}`;
      rows.push(row(person, start, { kind: "step", name: "beo.opened", jobCode }));
      rows.push(row(person, minutes(start, 2), { kind: "step", name: "staffing.opened", jobCode }));
    }
  });
  await db.insert(schema.usageEvents).values(await Promise.all(rows));
}

// Daily totals for a March 2021 day, older than the detail kept.
export async function seedOldTotals(db: Db) {
  const total = (values: Partial<typeof schema.usageDailyTotals.$inferInsert> & Pick<typeof schema.usageDailyTotals.$inferInsert, "kind" | "screen">) =>
    ({ day: "2021-03-10", name: "", errorCode: "", role: "", people: 4, events: 1, ...values });
  await db.insert(schema.usageDailyTotals).values([
    total({ kind: "active", screen: "/leads/:id", people: 5, events: 20, durationMs: 600_000, medianDurationMs: 30_000 }),
    total({ kind: "step", screen: "/proposals/:id", name: "proposal.sent", events: 9 }),
    total({ kind: "error", screen: "/proposals/:id", name: "proposal.send", errorCode: "FORM_BLOCKED", people: 3, events: 2 }),
    total({ kind: "error", screen: "*", errorCode: "PAGE_ERROR", people: 3, events: 1 }),
  ]);
}
