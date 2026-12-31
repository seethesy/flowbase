import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { expect } from "vitest";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import type { RunWithDb } from "../../../worker/hono";
import type { Role } from "../../../shared/access";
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
