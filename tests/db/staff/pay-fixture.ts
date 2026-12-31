import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { expect, vi } from "vitest";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import type { RunWithDb } from "../../../worker/hono";
import type { Role } from "../../../shared/access";
import type { EventHoursLine } from "../../../shared/event-hours";
import type { Approvals } from "../../../shared/hours-approvals";
import type { MyHours, StaffHours } from "../../../shared/compensation";
import type { HoursRow } from "../../../shared/work-hours";
import type { NotificationType } from "../../../shared/notifications";
import { addLocalDays, businessTimeToUtc } from "../../../shared/time";
import { askForEventHours } from "../../../worker/records/staff/event-hours";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";

// What the Compensation tests share: people of each kind, the API as each of
// them, and events with staff on them. Names and amounts are invented.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
export const client = postgres(url, { max: 1, onnotice: () => undefined });
export const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);

export const people = {
  admin: { id: "c2710000-0000-4000-8000-000000000001", role: "admin", name: "Avery Admin" },
  engineer: { id: "c2710000-0000-4000-8000-000000000002", role: "software_engineer", name: "Ellis Engineer" },
  tech: { id: "c2710000-0000-4000-8000-000000000003", role: "technical", name: "Toni Tech" },
  manager: { id: "c2710000-0000-4000-8000-000000000004", role: "sales_manager", name: "Morgan Manager" },
  captain: { id: "c2710000-0000-4000-8000-000000000005", role: "staff", name: "Cameron Captain" },
  second: { id: "c2710000-0000-4000-8000-000000000006", role: "staff", name: "Sidney Second" },
  casey: { id: "c2710000-0000-4000-8000-000000000007", role: "staff", name: "Casey Crew" },
  drew: { id: "c2710000-0000-4000-8000-000000000008", role: "staff", name: "Drew Driver" },
} as const satisfies Record<string, { id: string; role: Role; name: string }>;
export type Who = keyof typeof people;
// Someone in the directory without an account.
export const riley = { id: "c2710000-0000-4000-8000-000000000009", name: "Riley Runner" };

export const as = (who: Who) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who].id, role: people[who].role }), isolateCaches: false });
  const call = (method: string, path: string, body?: unknown) => app.request(path, {
    method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  }, { ASSETS: { fetch } } as Bindings);
  const send = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await call(method, path, body);
    expect(response.ok, `${method} ${path}: ${response.status} ${response.ok ? "" : await response.clone().text()}`).toBe(true);
    return response.json() as Promise<T>;
  };
  // A refusal: its status and message.
  const refused = async (method: string, path: string, body?: unknown) => {
    const response = await call(method, path, body);
    const answer = await response.json() as { error?: { message?: string } };
    return { status: response.status, message: answer.error?.message };
  };
  return { call, send, refused };
};

const tables = sql`truncate table hours_entries, event_hours, paychecks, payrolls, pay_schedules, staff_rates, position_rates, staff_pay,
  staff_pay_exceptions, notifications, sms_outbox, jobs, event_staff_slots, event_shifts, audit_log, event_salespeople, events, clients, role_permissions, users cascade`;
// The positions' colors, Approves Hours and earlier names as the migrations left them.
let positionPay: (typeof schema.positionPay.$inferSelect)[] = [];
const clear = async () => {
  await db.execute(tables);
  await db.delete(schema.positionPay);
  if (positionPay.length) await db.insert(schema.positionPay).values(positionPay);
  invalidatePolicy();
};
export const setUp = async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  positionPay = await db.select().from(schema.positionPay);
};
export const startAgain = async () => {
  await clear();
  await db.insert(schema.users).values(Object.entries(people).map(([key, { id, role, name }], index) => (
    { id, role, name, email: `${key}@pay.example`, mobile: `2025557${String(index).padStart(3, "0")}`, status: "active" as const })));
  await db.insert(schema.users).values({ id: riley.id, name: riley.name, email: "", role: "part_time_staff", hasAccount: false, mobile: "2025557999", status: "active" });
};
export const tearDown = async () => {
  await clear();
  await client.end();
};

export async function positionId(label: string) {
  const [row] = await db.select({ id: schema.listValues.id }).from(schema.listValues)
    .where(sql`${schema.listValues.listKey} = 'staff_position' and ${schema.listValues.label} = ${label}`);
  return row.id;
}

// Today, at noon in New York.
export const on = (day: string, time = "12:00") => vi.setSystemTime(businessTimeToUtc(day, time));

// The period most tests work in: November 2 to 15, 2026, due on the 17th and paid
// on the 20th.
export const period = "2026-11-02";
export const nextPeriod = "2026-11-16";
export const setSchedule = () => as("admin").send("PUT", "/api/pay-settings/schedule", { firstDay: period, dueDays: 2, paycheckDays: 5 });
export const setRate = async (label: string, rateCents: number | null) =>
  as("admin").send("PATCH", `/api/pay-settings/positions/${await positionId(label)}`, { rateCents });
export const addRate = async <T = { id: string }>(person: { id: string }, label: string | null, rateCents: number, payType = "hourly") =>
  as("admin").send<T>("POST", "/api/pay-settings/staff-rates", { userId: person.id, payType, positionId: label ? await positionId(label) : null, rateCents });

// Someone's hours through the API, as they type them.
type Typed = { date: string; start: string; end: string; position?: string; eventId?: string | null };
export const typed = async ({ date, start, end, position = "Server", eventId = null }: Typed) => ({ date, start, end, positionId: await positionId(position), eventId });
export const log = async (who: Who, row: Typed) => as(who).send<HoursRow>("POST", "/api/hours", await typed(row));
export const submit = (who: Who, anyway = false, of = period) => as(who).send<{ submitted: number }>("POST", "/api/hours/submit", { period: of, anyway });
export const hoursOf = (who: Who, of = period) => as(who).send<MyHours>("GET", `/api/hours?period=${of}`);
export const approvals = (who: Who) => as(who).send<Approvals>("GET", "/api/hours/approvals");
export const staffHours = (of = period, who: Who = "admin") => as(who).send<StaffHours>("GET", `/api/staff-hours?period=${of}`);

// An event of one shift with people on it. It has ended and is finished, unless
// `of` says otherwise.
type Slot = { position: string; who?: Who; name?: string; timeText?: string };
export async function addEvent(title: string, date: string, slots: readonly Slot[], { start = "14:00", end = "23:00", ...of }: { start?: string; end?: string } & Partial<typeof schema.events.$inferInsert> = {}) {
  const [client_] = await db.insert(schema.clients).values({ name: "Juniper Test", kind: "organization" }).returning({ id: schema.clients.id });
  const times = { startsAt: businessTimeToUtc(date, start), endsAt: businessTimeToUtc(end < start ? addLocalDays(date, 1) : date, end) };
  const [event] = await db.insert(schema.events).values({ clientId: client_.id, title, status: "finished", ...times, ...of }).returning({ id: schema.events.id });
  const [shift] = await db.insert(schema.eventShifts).values({ eventId: event.id, kind: "event_day", ...times }).returning({ id: schema.eventShifts.id });
  const add = (more: readonly Slot[]) => db.insert(schema.eventStaffSlots).values(more.map(({ position, who, name = "", timeText = "" }) => (
    { shiftId: shift.id, position, department: "service" as const, assigneeId: who ? people[who].id : null, personName: name, timeText }))).returning({ id: schema.eventStaffSlots.id });
  await add(slots);
  return { id: event.id, shiftId: shift.id, add };
}
// What the scheduled check does after events end.
export const askHours = () => askForEventHours(db, new Date());

// A card's line as the person sends it back.
export const withoutRate = ({ date, start, end, positionId: id, position }: EventHoursLine): EventHoursLine => ({ date, start, end, positionId: id, position });

// The notifications of a kind, oldest first.
export const notices = async (type: NotificationType) => {
  const rows = await db.select({ userId: schema.notifications.userId, title: schema.notifications.title, body: schema.notifications.body, link: schema.notifications.link })
    .from(schema.notifications).where(sql`${schema.notifications.type} = ${type}`).orderBy(schema.notifications.createdAt);
  return rows.map(({ userId, ...row }) => ({ who: Object.values(people).find((person) => person.id === userId)!.name, ...row }));
};
export const audited = async (entityType: string) => (await db.select({ action: schema.auditLog.action, by: schema.auditLog.createdBy })
  .from(schema.auditLog).where(sql`${schema.auditLog.entityType} = ${entityType}`).orderBy(schema.auditLog.createdAt));
