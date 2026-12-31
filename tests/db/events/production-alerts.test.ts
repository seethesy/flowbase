import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import * as s from "../../../worker/db/schema";
import { scanProductionAlerts } from "../../../worker/records/events/production-alerts";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs } from "../../../worker/jobs/queue";
import { businessTimeToUtc } from "../../../shared/time";
import { askReadinessQuestion, getReadiness, respondToReadiness } from "../../../worker/records/events/readiness";
import { getProductionList, getProductionOverview } from "../../../worker/records/events/production";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const lead = "c1530000-0000-4000-8000-000000000001";
const manager = "c1530000-0000-4000-8000-000000000002";
const eventId = "e1530000-0000-4000-8000-000000000001";
const taskId = "a1530000-0000-4000-8000-000000000001";
const now = new Date("2026-11-12T16:00:00.000Z");
const clear = sql`truncate table settings, marketing_orders, readiness_questions, readiness_responses, sms_outbox, notifications, notification_preferences, task_assignees, task_managers, tasks, event_staff_slots, event_shifts, truck_assignments, pull_list_lines, pull_list_groups, pull_lists, kitchen_menu_lines, kitchen_menus, reservation_conflicts, consumable_allocations, beos, payment_schedule_items, payments, event_salespeople, events, clients, jobs, users cascade`;

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(clear);
  await db.insert(s.users).values([
    { id: lead, email: "lead@example.test", name: "Lead", role: "staff", status: "active", mobile: "2025550101", smsConsentAt: now },
    { id: manager, email: "manager@example.test", name: "Manager", role: "sales_manager", status: "active", mobile: "2025550102", smsConsentAt: now },
  ]);
  const clientId = "c1530000-0000-4000-8000-000000000003";
  await db.insert(s.clients).values({ id: clientId, name: "Sample client", kind: "organization" });
  await db.insert(s.events).values({ id: eventId, title: "Autumn event", clientId, productionLeadId: lead, status: "preparation",
    startsAt: businessTimeToUtc("2026-11-14", "18:00"), guestCount: 120 });
  await db.insert(s.tasks).values({ id: taskId, eventId, type: "production", title: "Build arch",
    status: "todo", dueAt: businessTimeToUtc("2026-11-10", "09:00") });
  await db.insert(s.taskAssignees).values({ taskId, userId: lead });
  // Text is ticked, email isn't.
  await db.insert(s.notificationPreferences).values([lead, manager].map((userId) =>
    ({ userId, type: "production_alert" as const, email: false, sms: true })));
});
afterAll(async () => { await db.execute(clear); await client.end(); });

const drain = async () => {
  const registry = createJobRegistry({ emailProvider: () => undefined });
  for (let i = 0; i < 20; i++)
    if (!(await runDueJobs(db, registry, { now: () => new Date(Date.now() + 60_000) })).claimed) return;
};
const noticesOf = async (title: string) =>
  (await db.select().from(s.notifications).where(eq(s.notifications.title, title))).map(({ userId, type }) => ({ userId, type }));

it("raises one Production Alert for an overdue task to the event's lead, escalates it once to the Sales Manager, and stops when it is done", async () => {
  // The company texts production alerts.
  await db.insert(s.settings).values({ key: "defaults", value: { urgentNotificationTypes: ["production_alert"], monthlySmsCap: 100 } });
  expect(await scanProductionAlerts(db, now)).toBeGreaterThanOrEqual(1);
  expect(await scanProductionAlerts(db, now)).toBe(0);
  await drain();
  expect(await noticesOf("Build arch")).toEqual([{ userId: lead, type: "production_alert" }]);
  const afterDelay = new Date(now.getTime() + 25 * 60 * 60_000);
  expect(await scanProductionAlerts(db, afterDelay)).toBeGreaterThan(0);
  await drain();
  expect(await noticesOf("Build arch")).toHaveLength(1);
  expect(await noticesOf("Escalated: Build arch")).toEqual([{ userId: manager, type: "production_alert" }]);
  // By the channels each may choose: the manager's texts; the lead's staff role
  // isn't offered this one, so theirs stays in the app. Nobody ticked email.
  const texts = await db.select().from(s.smsOutbox);
  expect(texts.filter((row) => row.body.startsWith("Escalated: Build arch")).map((row) => row.userId)).toEqual([manager]);
  expect(texts.some((row) => row.userId === lead)).toBe(false);
  expect(await db.select().from(s.jobs).where(eq(s.jobs.type, "notification.email"))).toEqual([]);
  await db.update(s.tasks).set({ status: "done" }).where(eq(s.tasks.id, taskId));
  expect(await scanProductionAlerts(db, afterDelay)).toBe(0);
});

it("forces no text: an overdue task and an unpaid balance reach only the app when production alerts aren't texted", async () => {
  await db.insert(s.paymentScheduleItems).values({ eventId, kind: "deposit", label: "Balance", amountCents: 50_000, dueDate: "2026-11-01" });
  await scanProductionAlerts(db, now);
  await scanProductionAlerts(db, now);
  await drain();
  expect(await noticesOf("Build arch")).toEqual([{ userId: lead, type: "production_alert" }]);
  expect(await noticesOf("Unpaid balance: Autumn event")).toEqual([{ userId: lead, type: "production_alert" }]);
  expect(await db.select().from(s.smsOutbox)).toEqual([]);
  expect(await db.select().from(s.jobs).where(eq(s.jobs.type, "notification.email"))).toEqual([]);
});

it("opens the event's production list on Production from the daily notice, or Operations for an assistant and once the event is past", async () => {
  const assistant = "c1530000-0000-4000-8000-000000000004";
  await db.insert(s.users).values({ id: assistant, email: "assistant@example.test", name: "Assistant", role: "staff", status: "active", mobile: "2025550103" });
  await db.update(s.events).set({ assistantLeadIds: [assistant] }).where(eq(s.events.id, eventId));
  const notices = async () => (await db.select().from(s.jobs).where(eq(s.jobs.type, "event:production.alert_raised")))
    .map((job) => job.payload as { title: string; link: string; recipientIds: string[] })
    .filter((payload) => payload.title === "Production list: Autumn event")
    .map(({ link, recipientIds }) => ({ link, recipientIds: [...recipientIds].sort() }))
    .sort((a, b) => a.link.localeCompare(b.link));
  await scanProductionAlerts(db, now);
  expect(await notices()).toEqual([
    { link: `/events/${eventId}/operations`, recipientIds: [assistant] },
    { link: `/production?event=${eventId}&days=7`, recipientIds: [lead, manager].sort() },
  ]);
  // Whoever is sent to Production may open it, and finds the event there.
  for (const actor of [{ userId: lead, role: "staff" as const }, { userId: manager, role: "sales_manager" as const }])
    expect((await getProductionOverview(db, actor, 7, now)).days).toHaveLength(7);
  await expect(getProductionOverview(db, { userId: assistant, role: "staff" }, 7, now)).rejects.toThrow();
  await db.delete(s.jobs);
  await scanProductionAlerts(db, new Date("2026-11-15T16:00:00.000Z"));
  expect(await notices()).toEqual([{ link: `/events/${eventId}/operations`, recipientIds: [lead, manager, assistant].sort() }]);
});

it("keeps alerting about a Finished event the day after it, until it is closed out", async () => {
  await db.update(s.events).set({ status: "finished" }).where(eq(s.events.id, eventId));
  const dayAfter = new Date("2026-11-15T16:00:00.000Z");
  expect(await scanProductionAlerts(db, dayAfter)).toBeGreaterThan(0);
  await db.delete(s.jobs);
  // Two days after it, the event is over, also when a change asks for its scan.
  const later = new Date("2026-11-16T16:00:00.000Z");
  expect(await scanProductionAlerts(db, later)).toBe(0);
  expect(await scanProductionAlerts(db, later, eventId)).toBe(0);
  await db.insert(s.eventCloseouts).values({ eventId });
  expect(await scanProductionAlerts(db, dayAfter)).toBe(0);
});

it("reminds nobody to open the BEO offline the day before", async () => {
  await scanProductionAlerts(db, new Date("2026-11-13T16:00:00.000Z"));
  const jobs = await db.select().from(s.jobs);
  expect(jobs.length).toBeGreaterThan(0);
  expect(new Set(jobs.map((job) => job.type))).toEqual(new Set(["event:production.alert_raised"]));
  expect(JSON.stringify(jobs.map((job) => job.payload))).not.toMatch(/offline|in Flowbase today/i);
});

it("raises BEO missing for an event close to its date that has none, and nothing about a BEO it has", async () => {
  const alerts = async () => (await db.select().from(s.jobs).where(eq(s.jobs.type, "event:production.alert_raised")))
    .map((job) => (job.payload as { title: string }).title).filter((title) => title.includes("BEO"));
  // Four days before it, there is still time.
  await scanProductionAlerts(db, new Date("2026-11-10T16:00:00.000Z"));
  expect(await alerts()).toEqual([]);
  await scanProductionAlerts(db, now);
  await scanProductionAlerts(db, now);
  expect(await alerts()).toEqual(["BEO missing: Autumn event"]);

  await db.delete(s.jobs);
  const [beo] = await db.insert(s.beos).values({ eventId }).returning();
  await scanProductionAlerts(db, now);
  expect(await alerts()).toEqual([]);
  // A deleted BEO is no BEO.
  await db.update(s.beos).set({ archivedAt: now }).where(eq(s.beos.id, beo.id));
  await scanProductionAlerts(db, now);
  expect(await alerts()).toEqual(["BEO missing: Autumn event"]);
});

it("records a readiness answer and reopens it when the source changes", async () => {
  const actor = { userId: lead, role: "staff" as const };
  const [pull] = await db.insert(s.pullLists).values({ eventId }).returning();
  const [check] = await getReadiness(db, actor, eventId, now);
  expect(check.question).toBe("What day and time are items being pulled from inventory?");
  const answered = await respondToReadiness(db, actor, eventId, check.key,
    { signature: check.signature, state: "answered", response: "Sam will pull at 9am." }, now);
  expect(answered[0]).toMatchObject({ state: "answered", response: "Sam will pull at 9am.", respondedBy: lead });
  await db.update(s.pullLists).set({ scheduledAt: businessTimeToUtc("2026-11-13", "09:00") }).where(eq(s.pullLists.id, pull.id));
  expect(await getReadiness(db, actor, eventId, now)).toEqual([]);
  await db.update(s.pullLists).set({ scheduledAt: null, updatedAt: new Date(now.getTime() + 3_600_000) }).where(eq(s.pullLists.id, pull.id));
  expect((await getReadiness(db, actor, eventId, now))[0].state).toBe("open");
});

it("lets a primary lead and Sales Manager see every event list while staff see assigned work only", async () => {
  const otherId = "e1530000-0000-4000-8000-000000000002";
  const clientId = "c1530000-0000-4000-8000-000000000003";
  await db.insert(s.events).values({ id: otherId, title: "Second event", clientId,
    startsAt: businessTimeToUtc("2026-11-15", "18:00") });
  const [assignedTask] = await db.insert(s.tasks).values({ eventId: otherId, type: "production", title: "Set tables",
    dueAt: businessTimeToUtc("2026-11-14", "10:00") }).returning();
  await db.insert(s.tasks).values({ eventId: otherId, type: "production", title: "Build dais",
    dueAt: businessTimeToUtc("2026-11-14", "11:00") });
  const leadActor = { userId: lead, role: "staff" as const };
  const managerActor = { userId: manager, role: "sales_manager" as const };
  expect((await getProductionList(db, leadActor, otherId, now)).items.some((item) => item.title === "Set tables")).toBe(true);
  expect((await getProductionList(db, managerActor, otherId, now)).items.some((item) => item.title === "Set tables")).toBe(true);
  const staffId = "c1530000-0000-4000-8000-000000000004";
  await db.insert(s.users).values({ id: staffId, email: "staff@example.test", name: "Staff", role: "part_time_staff",
    status: "active", mobile: "2025550103" });
  await expect(getProductionList(db, { userId: staffId, role: "part_time_staff" }, otherId, now)).rejects.toMatchObject({ status: 404 });
  const [shift] = await db.insert(s.eventShifts).values({ eventId: otherId, kind: "event_day",
    startsAt: businessTimeToUtc("2026-11-15", "12:00"), endsAt: businessTimeToUtc("2026-11-15", "22:00") }).returning();
  await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: staffId });
  await db.insert(s.taskAssignees).values({ taskId: assignedTask.id, userId: staffId });
  const staffList = await getProductionList(db, { userId: staffId, role: "part_time_staff" }, otherId, now);
  expect(staffList.items.some((item) => item.title === "Set tables")).toBe(true);
  expect(staffList.items.some((item) => item.title === "Build dais")).toBe(false);
});


it("task questions use the task deadline and reopen with their source", async () => {
  const actor = { userId: lead, role: "staff" as const };
  await db.delete(s.taskAssignees).where(eq(s.taskAssignees.taskId, taskId));
  const check = (await getReadiness(db, actor, eventId, now)).find((row) => row.key === `task:${taskId}`)!;
  expect(check).toMatchObject({ dueAt: businessTimeToUtc("2026-11-10", "09:00").toISOString(), askedByName: "System", state: "open" });
  await db.update(s.tasks).set({ dueAt: businessTimeToUtc("2026-11-13", "10:00") }).where(eq(s.tasks.id, taskId));
  expect((await getReadiness(db, actor, eventId, now)).find((row) => row.key === check.key)?.dueAt)
    .toBe(businessTimeToUtc("2026-11-13", "10:00").toISOString());
});

it("manual questions preserve names, deadlines, answers, dismissal and reopening", async () => {
  const actor = { userId: lead, role: "staff" as const };
  const deadline = businessTimeToUtc("2026-11-13", "16:00").toISOString();
  const asked = await askReadinessQuestion(db, actor, eventId, { question: "Which entrance is available?", dueAt: deadline });
  const check = asked.find((row) => row.key.startsWith("manual:"))!;
  expect(check).toMatchObject({ question: "Which entrance is available?", askedByName: "Lead", dueAt: deadline, state: "open" });
  await expect(respondToReadiness(db, actor, eventId, check.key, { signature: "old", state: "answered", response: "West" }, now)).rejects.toMatchObject({ status: 409 });
  await expect(respondToReadiness(db, actor, eventId, check.key, { signature: check.signature, state: "answered", response: " " }, now)).rejects.toMatchObject({ status: 400 });
  let changed = await respondToReadiness(db, actor, eventId, check.key, { signature: check.signature, state: "answered", response: "West entrance" }, now);
  expect(changed.find((row) => row.key === check.key)).toMatchObject({ state: "answered", response: "West entrance", respondedByName: "Lead", respondedAt: now.toISOString() });
  changed = await respondToReadiness(db, actor, eventId, check.key, { signature: check.signature, state: "dismissed", response: "" }, now);
  expect(changed.find((row) => row.key === check.key)?.state).toBe("dismissed");
  changed = await respondToReadiness(db, actor, eventId, check.key, { signature: check.signature, state: "open", response: "" }, now);
  expect(changed.find((row) => row.key === check.key)).toMatchObject({ state: "open", response: null, respondedByName: null });
  await db.update(s.events).set({ assignedSalespersonId: manager }).where(eq(s.events.id, eventId));
  await expect(askReadinessQuestion(db, { userId: manager, role: "salesperson" }, eventId, { question: "Not allowed", dueAt: null })).rejects.toMatchObject({ status: 403 });
});
