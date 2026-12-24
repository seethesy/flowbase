import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { cashFlowBy, cashFlowReportSchema } from "../../../shared/cash-flow";
import { baseInvoiceContent } from "../../../shared/document-template";
import { eventPaymentsSchema, type ScheduleKind } from "../../../shared/payments";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import type { RunWithDb } from "../../../worker/hono";
import { cashFlowReport } from "../../../worker/records/analytics/cash-flow";

// Cash Flow through the real API and database: whose scheduled payments it
// counts, what a payment takes off them, and who may read it.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const people = {
  admin: "c1300000-0000-4000-8000-000000000001",
  manager: "c1300000-0000-4000-8000-000000000002",
  sam: "c1300000-0000-4000-8000-000000000003",
  kit: "c1300000-0000-4000-8000-000000000004",
};
const roleOf: Record<keyof typeof people, Role> = { admin: "admin", manager: "sales_manager", sam: "salesperson", kit: "kitchen_staff" };
const actor = (who: keyof typeof people): Actor => ({ userId: people[who], role: roleOf[who] });
const call = (who: keyof typeof people, path = "/api/analytics/cash-flow", body?: unknown) =>
  createApp({ withDb, resolveActor: async () => actor(who) }).request(
    path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }, { ASSETS: { fetch } });

// A Wednesday: its week is December 21 to 27.
const TODAY = "2026-12-23";
const read = async () => cashFlowReportSchema.parse(await cashFlowReport(db, actor("admin"), TODAY));

const tables = sql`truncate table invoices, payments, payment_schedule_items, events, jobs, users, audit_log cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(s.users).values(Object.entries(people).map(([name, id], i) => ({
    id, email: `${name}@cash-flow.example`, name, role: roleOf[name as keyof typeof people], mobile: `20255513${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

let n = 0;
async function newEvent(values: Partial<typeof s.events.$inferInsert> = {}) {
  n += 1;
  const [event] = await db.insert(s.events).values({
    title: `Synthetic event ${n}`, startsAt: new Date("2027-02-06T18:00:00Z"), status: "preparation", eventType: "Wedding", assignedSalespersonId: people.sam, ...values,
  }).returning();
  return event.id;
}
const schedule = (eventId: string, dueDate: string, amountCents: number, kind: ScheduleKind = "balance", archivedAt: Date | null = null) =>
  db.insert(s.paymentScheduleItems).values({ eventId, dueDate, amountCents, kind, archivedAt });
const pay = (eventId: string, amountCents: number, receivedOn = "2026-11-02", archivedAt: Date | null = null) =>
  db.insert(s.payments).values({ eventId, method: "check", amountCents, receivedOn, archivedAt });
const invoiceFor = async (eventId: string, amountTotal: number, values: Partial<typeof s.invoices.$inferInsert> = {}) => {
  n += 1;
  const [invoice] = await db.insert(s.invoices).values({
    eventId, number: `INV-CF-${n}`, amountTotal, balanceDue: amountTotal, documentId: eventId,
    content: { lines: [], adjustments: [], paymentText: "" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "", logo: null },
    eventTitle: "Synthetic event", eventDate: "2027-02-06", clientName: "Example Client", recipient: "", ...values,
  }).returning();
  return invoice;
};

describe("who reads it", () => {
  it("answers an Admin and a Sales Manager, and refuses everyone else", async () => {
    await schedule(await newEvent(), "2099-01-15", 100_000);
    for (const who of ["admin", "manager"] as const) {
      const response = await call(who);
      expect(response.status, await response.clone().text()).toBe(200);
      expect(cashFlowReportSchema.parse(await response.json()).installments).toHaveLength(1);
    }
    for (const who of ["sam", "kit"] as const) expect((await call(who)).status, who).toBe(403);
  });

  it("refuses someone who reads all of Analytics but may not see payments", async () => {
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, analytics: "read" } });
    try {
      await expect(cashFlowReport(db, { userId: people.kit, role: "marketing" }, TODAY)).rejects.toMatchObject({ status: 403 });
    } finally {
      setPolicyMatrix(null);
    }
  });
});

describe("what it counts", () => {
  it("leaves out canceled, archived and internal events, and removed scheduled payments", async () => {
    const counted = [await newEvent({ status: "pending" }), await newEvent(), await newEvent({ status: "finished" })];
    for (const eventId of counted) await schedule(eventId, "2026-12-24", 100_000);
    await schedule(counted[1], "2026-12-24", 900_000, "balance", new Date());
    for (const values of [{ status: "canceled" as const }, { archivedAt: new Date() }, { internal: true, eventType: "Internal" }]) {
      const eventId = await newEvent(values);
      await schedule(eventId, "2026-12-24", 700_000);
      await invoiceFor(eventId, 800_000);
    }
    const report = await read();
    expect(report.installments.map(({ eventId }) => eventId).sort()).toEqual([...counted].sort());
    expect(cashFlowBy("week", report).status).toEqual({ state: "value", value: 300_000, records: 3, leftOut: [] });
    expect(report.undated).toEqual({ invoices: 0, cents: 0 });
  });

  it("takes a partial payment off the oldest due, the same as the event's own payments, and a removed one off nothing", async () => {
    const eventId = await newEvent();
    await schedule(eventId, "2026-12-30", 200_000);
    await schedule(eventId, "2026-12-16", 100_000, "deposit");
    const { number, id } = await invoiceFor(eventId, 300_000);
    await pay(eventId, 60_000, "2026-11-02", new Date());
    const response = await call("admin", `/api/events/${eventId}/payments`, { method: "check", amountCents: 40_000, receivedOn: "2026-12-22", reference: "", note: "" });
    expect(response.status, await response.clone().text()).toBe(201);
    const own = eventPaymentsSchema.parse(await response.json());
    const report = await read();
    expect(report.installments).toMatchObject([
      { kind: "deposit", dueDate: "2026-12-16", amountCents: 100_000, remainingCents: 60_000, overdue: true, invoice: { id, number } },
      { kind: "balance", dueDate: "2026-12-30", amountCents: 200_000, remainingCents: 200_000, overdue: false },
    ]);
    expect(report.installments.map((item) => [item.id, item.remainingCents])).toEqual(own.schedule.map((item) => [item.id, item.remainingCents]));
    expect(report.received).toEqual([{ date: "2026-12-22", cents: 40_000 }]);
    expect(report.undated.cents).toBe(0);
  });

  it("spreads payments over items due the same day in the order they were added", async () => {
    const eventId = await newEvent();
    await db.insert(s.paymentScheduleItems).values([
      { eventId, dueDate: "2026-12-24", amountCents: 200_000, kind: "balance", createdAt: new Date("2026-11-02T12:00:00Z") },
      { eventId, dueDate: "2026-12-24", amountCents: 100_000, kind: "deposit", createdAt: new Date("2026-11-01T12:00:00Z") },
    ]);
    await pay(eventId, 100_000);
    expect((await read()).installments).toMatchObject([{ kind: "balance", remainingCents: 200_000 }]);
  });

  it("adds up what was received by day, a canceled event's too, from the start of the month to today", async () => {
    const [eventId, canceled] = [await newEvent(), await newEvent({ status: "canceled" })];
    for (const [id, cents, on] of [
      [eventId, 1_000, "2026-11-30"], [eventId, 2_000, "2026-12-01"], [eventId, 4_000, "2026-12-22"], [canceled, 8_000, "2026-12-22"], [eventId, 16_000, "2026-12-24"],
    ] as const) await pay(id, cents, on);
    await pay(eventId, 32_000, "2026-12-22", new Date());
    await pay(await newEvent({ archivedAt: new Date() }), 64_000, "2026-12-22");
    const report = await read();
    expect(report.received).toEqual([{ date: "2026-12-01", cents: 2_000 }, { date: "2026-12-22", cents: 12_000 }]);
    expect(cashFlowBy("week", report)).toMatchObject({ receivedCents: 12_000, status: { state: "no_records" } });
    expect(cashFlowBy("month", report).receivedCents).toBe(14_000);
  });

  it("counts what invoices ask for past their schedule apart, but not one still waiting for its lines", async () => {
    // No schedule; a schedule for less, part of it paid; as much as its schedule.
    await invoiceFor(await newEvent(), 50_000);
    const [less, same] = [await newEvent(), await newEvent()];
    await schedule(less, "2026-12-24", 100_000);
    await invoiceFor(less, 170_000);
    await pay(less, 30_000);
    await schedule(same, "2026-12-24", 100_000);
    await invoiceFor(same, 100_000);
    await invoiceFor(await newEvent(), 90_000, { needsLines: true });
    const archived = await invoiceFor(await newEvent(), 90_000);
    await db.update(s.invoices).set({ archivedAt: new Date() }).where(eq(s.invoices.id, archived.id));
    const report = await read();
    expect(report.undated).toEqual({ invoices: 2, cents: 120_000 });
    expect(cashFlowBy("week", report).status).toMatchObject({ value: 170_000, records: 2 });
  });
});
