import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { Closeout } from "../../../shared/closeout";
import type { FlowEvent } from "../../../shared/core-records";
import { baseInvoiceContent } from "../../../shared/document-template";
import type { EventHub } from "../../../shared/event-hub";
import { countingDb } from "../counting-db";

// What the client still owes on a Finished event, on its page and in the event
// lists, through the real API and database.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const env = { ASSETS: { fetch } };

const people: Record<"admin" | "sam" | "kit", { id: string; role: Role }> = {
  admin: { id: "c2380000-0000-4000-8000-000000000001", role: "admin" },
  sam: { id: "c2380000-0000-4000-8000-000000000002", role: "salesperson" },
  kit: { id: "c2380000-0000-4000-8000-000000000003", role: "kitchen_staff" },
};
async function send<T>(who: keyof typeof people, method: string, path: string, body?: unknown, status = 200, run: RunWithDb = (_env, work) => work(db)): Promise<T> {
  const app = createApp({ withDb: run, resolveActor: async () => ({ userId: people[who].id, role: people[who].role, employmentType: "full_time" as EmploymentType }) });
  const response = await app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
}
const tables = sql`truncate table events, clients, users, jobs, audit_log cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(Object.entries(people).map(([name, { id, role }], i) => ({
    id, email: `${name}@balance.example`, name, role, mobile: `20255594${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

// Kit works every event, so they open it without seeing its payments.
async function newEvent(values: Partial<typeof schema.events.$inferInsert> = {}) {
  const [event] = await db.insert(schema.events).values({
    title: "Synthetic gala", startsAt: new Date("2026-11-14T18:00:00Z"), status: "finished", assignedSalespersonId: people.sam.id, assistantLeadIds: [people.kit.id], ...values,
  }).returning();
  return event.id;
}
const scheduleItem = (eventId: string, kind: "deposit" | "balance", amountCents: number) =>
  db.insert(schema.paymentScheduleItems).values({ eventId, kind, amountCents, dueDate: "2026-11-01" });
const pay = (eventId: string, amountCents: number, archivedAt: Date | null = null) =>
  db.insert(schema.payments).values({ eventId, method: "check", amountCents, receivedOn: "2026-11-02", archivedAt });
let n = 0;
const invoiceFor = (eventId: string, amountTotal: number, needsLines = false) => db.insert(schema.invoices).values({
  eventId, number: `INV-DUE-${(n += 1)}`, amountTotal, balanceDue: amountTotal, documentId: eventId, needsLines,
  content: { lines: [], adjustments: [], paymentText: "" }, template: baseInvoiceContent(),
  company: { name: "Example Catering", address: "", logo: null },
  eventTitle: "Synthetic gala", eventDate: "2026-11-14", clientName: "Example Client", recipient: "",
});
const onPage = async (eventId: string, who: keyof typeof people = "sam") =>
  (await send<EventHub>(who, "GET", `/api/events/${eventId}/hub`)).event.balanceDueCents;
const inList = async (who: keyof typeof people = "sam") =>
  Object.fromEntries((await send<FlowEvent[]>(who, "GET", "/api/events")).map((event) => [event.id, event.balanceDueCents]));

it("tells a closed-out event with a balance from a paid one, and the final payment clears it", async () => {
  const eventId = await newEvent();
  const paid = await newEvent({ title: "Paid gala" });
  for (const id of [eventId, paid]) {
    await scheduleItem(id, "deposit", 150_000);
    await scheduleItem(id, "balance", 350_000);
    await pay(id, 150_000);
    expect((await send<Closeout>("admin", "POST", `/api/events/${id}/closeout`, { lines: [], notes: "" }, 201)).closedOut).toBe(true);
  }
  await pay(paid, 350_000);
  expect(await onPage(eventId)).toBe(350_000);
  expect(await inList()).toEqual({ [eventId]: 350_000, [paid]: 0 });

  await send("sam", "POST", `/api/events/${eventId}/payments`, { method: "check", amountCents: 350_000, receivedOn: "2026-11-20", reference: "", note: "" }, 201);
  expect(await onPage(eventId)).toBe(0);
  expect(await inList()).toEqual({ [eventId]: 0, [paid]: 0 });
  expect((await send<EventHub>("sam", "GET", `/api/events/${eventId}/hub`)).event.status).toBe("finished");
});

it("asks for the invoice's total when the schedule asks for less, and never for less than nothing", async () => {
  const eventId = await newEvent();
  expect(await onPage(eventId)).toBe(0);
  await scheduleItem(eventId, "deposit", 100_000);
  await invoiceFor(eventId, 250_000);
  await pay(eventId, 100_000);
  // A payment that was removed doesn't count.
  await pay(eventId, 150_000, new Date());
  expect(await onPage(eventId)).toBe(150_000);
  await pay(eventId, 200_000);
  expect(await onPage(eventId)).toBe(0);
  // An invoice still waiting for its lines asks for nothing.
  const imported = await newEvent();
  await invoiceFor(imported, 90_000, true);
  expect(await onPage(imported)).toBe(0);
});

it("is only on Finished client events, for those who see the event's payments", async () => {
  const finished = await newEvent();
  const booked = await newEvent({ status: "preparation" });
  const internal = await newEvent({ internal: true });
  for (const id of [finished, booked, internal]) await scheduleItem(id, "balance", 100_000);
  expect(await inList("admin")).toEqual({ [finished]: 100_000, [booked]: undefined, [internal]: undefined });
  expect(await onPage(booked, "admin")).toBeUndefined();
  expect(await onPage(finished, "kit")).toBeUndefined();
  expect(await inList("kit")).toEqual({ [finished]: undefined, [booked]: undefined, [internal]: undefined });
});

it("reads every listed event's balance in one query", async () => {
  const counted = countingDb(client);
  const count = async () =>
    (await counted.during(() => send("admin", "GET", "/api/events", undefined, 200, (_env, work) => work(counted.db)))).length;
  await scheduleItem(await newEvent(), "balance", 100_000);
  const one = await count();
  for (let i = 0; i < 5; i += 1) await scheduleItem(await newEvent(), "balance", 100_000);
  expect(await count()).toBe(one);
});
