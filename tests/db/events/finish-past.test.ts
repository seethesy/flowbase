import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { eventHistory } from "../../../worker/records/events/events";
import { finishPastEvents } from "../../../worker/records/events/finish-past";
import { businessTimeToUtc } from "../../../shared/time";
import { actorFor } from "../../../shared/access";

// The nightly step that finishes booked events once their date has passed,
// against the real database.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const clear = sql`truncate table events, leads, clients, users, jobs, audit_log cascade`;
const admin = actorFor("c8800000-0000-4000-8000-000000000001", "admin");
// 12:05 AM on 15 November in New York.
const night = new Date("2026-11-15T05:05:00.000Z");

beforeAll(() => migrate(db, { migrationsFolder: "drizzle" }));
beforeEach(async () => {
  await db.execute(clear);
  await db.insert(schema.users).values({ id: admin.userId, email: "admin@finish-past.example", name: "Admin", role: "admin", mobile: "2025550188", status: "active" });
});
afterAll(async () => { await db.execute(clear); await client.end(); });

async function event(title: string, date: string, extra: Partial<typeof schema.events.$inferInsert> = {}) {
  const [row] = await db.insert(schema.events)
    .values({ title, startsAt: businessTimeToUtc(date, "18:00"), status: "preparation", ...extra }).returning();
  return row.id;
}
const statusOf = async (id: string) => (await db.select().from(schema.events).where(eq(schema.events.id, id)))[0].status;
const historyOf = (id: string) => db.select().from(schema.eventStatusHistory)
  .where(eq(schema.eventStatusHistory.eventId, id)).orderBy(asc(schema.eventStatusHistory.createdAt));

it("finishes a booked event dated yesterday, recorded as Flowbase's change", async () => {
  const [lead] = await db.insert(schema.leads)
    .values({ name: "Alex Example", email: "alex@example.com", eventName: "Harvest supper", status: "closed" }).returning();
  const id = await event("Harvest supper", "2026-11-14", { leadId: lead.id });
  expect(await finishPastEvents(db, night)).toBe(1);
  expect(await statusOf(id)).toBe("finished");
  expect(await historyOf(id)).toMatchObject([
    { fromStatus: "preparation", toStatus: "finished", reason: "Event date passed", manual: false, createdBy: null },
  ]);
  const { rows } = await eventHistory(db, admin, id);
  expect(rows).toContainEqual(expect.objectContaining({
    actorId: null, changes: expect.objectContaining({ status: { before: "preparation", after: "finished" } }),
  }));
  // The same steps as a person's change: a client from the lead's contact, one
  // domain event and the invoice.
  const [made] = await db.select({ name: schema.clients.name }).from(schema.events)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.events.clientId)).where(eq(schema.events.id, id));
  expect(made).toEqual({ name: "Alex Example" });
  const emitted = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:event.finished"));
  expect(emitted.map((job) => job.payload)).toMatchObject([{ entityId: id, reason: "Event date passed", manual: false }]);
  expect(await db.select().from(schema.invoices).where(eq(schema.invoices.eventId, id))).toHaveLength(1);
});

it("leaves today's events, and every event that isn't booked", async () => {
  const today = await event("Tonight's gala", "2026-11-15");
  const pending = await event("Pending dinner", "2026-11-08", { status: "pending" });
  const canceled = await event("Canceled brunch", "2026-11-08", { status: "canceled" });
  const undated = await event("Date to be decided", "2026-11-08", { dateTbd: true });
  const archived = await event("Deleted lunch", "2026-11-08", { archivedAt: night });
  expect(await finishPastEvents(db, night)).toBe(0);
  expect(await Promise.all([today, pending, canceled, undated, archived].map(statusOf)))
    .toEqual(["preparation", "pending", "canceled", "preparation", "preparation"]);
});

it("goes by the date in New York, not in UTC", async () => {
  const id = await event("Late supper", "2026-11-14");
  // 11:55 PM on the 14th in New York is already the 15th in UTC.
  expect(await finishPastEvents(db, new Date("2026-11-15T04:55:00.000Z"))).toBe(0);
  expect(await finishPastEvents(db, night)).toBe(1);
  expect(await statusOf(id)).toBe("finished");
});

it("moves an internal event to Done, with no client or invoice", async () => {
  const id = await event("Staff training", "2026-11-14", { internal: true, eventType: "Internal" });
  expect(await finishPastEvents(db, night)).toBe(1);
  expect(await statusOf(id)).toBe("finished");
  expect(await db.select().from(schema.invoices)).toEqual([]);
  expect((await db.select().from(schema.events).where(eq(schema.events.id, id)))[0].clientId).toBeNull();
});

it("changes nothing the second time", async () => {
  const id = await event("Harvest supper", "2026-11-14");
  expect(await finishPastEvents(db, night)).toBe(1);
  const before = { history: await historyOf(id), jobs: await db.select().from(schema.jobs), audit: await db.select().from(schema.auditLog) };
  expect(await finishPastEvents(db, night)).toBe(0);
  expect({ history: await historyOf(id), jobs: await db.select().from(schema.jobs), audit: await db.select().from(schema.auditLog) }).toEqual(before);
});

it("takes a backlog a few at a time, last night's first, and one failure doesn't stop the rest", async () => {
  const old = await event("Older", "2026-11-01");
  const recent = await event("Recent", "2026-11-14");
  const middle = await event("Middle", "2026-11-10");
  expect(await finishPastEvents(db, night, 1)).toBe(1);
  expect(await Promise.all([recent, middle, old].map(statusOf))).toEqual(["finished", "preparation", "preparation"]);
  // An event that can't be saved is logged and left for the next night.
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  await db.execute(sql.raw(`create function refuse_middle() returns trigger language plpgsql as $$ begin if new.id = '${middle}' then raise exception 'refused'; end if; return new; end $$`));
  await db.execute(sql`create trigger refuse_middle before update on events for each row execute function refuse_middle()`);
  try {
    expect(await finishPastEvents(db, night)).toBe(1);
    expect(log.mock.calls.flat().join("\n")).toContain("event_finish_failed");
  } finally {
    log.mockRestore();
    await db.execute(sql`drop trigger refuse_middle on events`);
    await db.execute(sql`drop function refuse_middle()`);
  }
  expect(await Promise.all([middle, old].map(statusOf))).toEqual(["preparation", "finished"]);
});
