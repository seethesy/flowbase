import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import type { EventActivity } from "../../../shared/event-activity";
import { baseInvoiceContent } from "../../../shared/document-template";
import type { EventHub } from "../../../shared/event-hub";
import { financialTotals, type EventFinancials } from "../../../shared/event-financials";
import type { BusinessSettings } from "../../../shared/settings";
import { leadOfEvent } from "../lead-of-event";

// A Finished event's revenue, costs and profit through the real API and database.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c8810000-0000-4000-8000-000000000001",
  manager: "c8810000-0000-4000-8000-000000000002",
  sam: "c8810000-0000-4000-8000-000000000003",
  rae: "c8810000-0000-4000-8000-000000000004",
  kit: "c8810000-0000-4000-8000-000000000005",
};
const directory: [keyof typeof people, Role][] = [
  ["admin", "admin"], ["manager", "sales_manager"], ["sam", "salesperson"], ["rae", "salesperson"], ["kit", "kitchen_staff"],
];
const signedInAs = (who: keyof typeof people) => {
  const role = directory.find(([name]) => name === who)![1];
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role, employmentType: "full_time" as EmploymentType }) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = method === "POST" ? 201 : 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const manager = signedInAs("manager");
const sam = signedInAs("sam");
const rae = signedInAs("rae");
const kit = signedInAs("kit");

const tables = sql`truncate table events, leads, clients, users, jobs, audit_log cascade`;
const dropAddedCategories = () =>
  db.delete(schema.listValues).where(and(eq(schema.listValues.listKey, "cost_category"), sql`${schema.listValues.sortOrder} > 6`));
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await dropAddedCategories();
  await db.insert(schema.users).values(directory.map(([name, role], i) => ({
    id: people[name], email: `${name}@financials.example`, name, role, mobile: `20255593${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await dropAddedCategories();
  await client.end();
});

let n = 0;
// Kit works every event, so they open it without seeing its payments.
async function newEvent(values: Partial<typeof schema.events.$inferInsert> = {}) {
  const [event] = await db.insert(schema.events).values({
    title: "Synthetic gala", startsAt: new Date("2026-11-14T18:00:00Z"), status: "finished", assignedSalespersonId: people.sam, assistantLeadIds: [people.kit], ...values,
  }).returning();
  return event.id;
}
async function invoiceFor(eventId: string, amountTotal: number, needsLines = false) {
  n += 1;
  await db.insert(schema.invoices).values({
    eventId, number: `INV-FIN-${n}`, amountTotal, balanceDue: amountTotal, documentId: eventId, needsLines,
    content: { lines: [], adjustments: [], paymentText: "" }, template: baseInvoiceContent(),
    company: { name: "Example Catering", address: "", logo: null },
    eventTitle: "Synthetic gala", eventDate: "2026-11-14", clientName: "Example Client", recipient: "",
  });
}
const pathOf = (eventId: string) => `/api/events/${eventId}/financials`;
const cost = (category: string, amountCents: number, extra = {}) => ({ id: crypto.randomUUID(), category, amountCents, ...extra });
const categoriesOf = async () =>
  (await admin.send<BusinessSettings>("GET", "/api/settings")).lists.cost_category.filter((value) => !value.archived).map((value) => value.label);

describe("revenue, cost and profit", () => {
  it("opens once the event is Finished, and its revenue starts as the invoice's total", async () => {
    const eventId = await newEvent({ status: "preparation" });
    // The hub names it before that, so the card says when it opens.
    expect((await sam.send<EventHub>("GET", `/api/events/${eventId}/hub`)).sections).toContain("financials");
    expect((await sam.call("PUT", pathOf(eventId), { revenueCents: 100 })).status).toBe(409);
    await db.update(schema.events).set({ status: "finished" }).where(eq(schema.events.id, eventId));
    await invoiceFor(eventId, 1_248_000);
    expect((await sam.send<EventHub>("GET", `/api/events/${eventId}/hub`)).sections).toContain("financials");
    expect(await sam.send<EventFinancials>("GET", pathOf(eventId))).toEqual({
      eventId, revenueCents: null, prefill: { source: "invoice", cents: 1_248_000 }, costs: [], costsComplete: false, canEdit: true,
    });
  });

  it("starts the revenue from the proposal while the invoice has no lines, and from nothing with neither", async () => {
    const eventId = await newEvent();
    expect((await sam.send<EventFinancials>("GET", pathOf(eventId))).prefill).toBeNull();
    const [proposal] = await db.insert(schema.proposals).values({ leadId: await leadOfEvent(db, eventId), title: "Synthetic proposal" }).returning();
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "test", fileName: "test.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 },
    }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
    await db.insert(schema.proposalMappings).values({
      proposalId: proposal.id, versionId: version.id,
      data: { versionId: version.id, totalCents: 990_000, fields: {}, lines: [], staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [] },
    });
    await invoiceFor(eventId, 0, true);
    expect((await sam.send<EventFinancials>("GET", pathOf(eventId))).prefill).toEqual({ source: "proposal", cents: 990_000 });
  });

  it("keeps a typed revenue, and goes back to the invoice's total when it is cleared", async () => {
    const eventId = await newEvent();
    await invoiceFor(eventId, 1_248_000);
    const typed = await sam.send<EventFinancials>("PUT", pathOf(eventId), { revenueCents: 1_200_000 });
    expect(financialTotals(typed)).toMatchObject({ revenueCents: 1_200_000, revenueFrom: null });
    const cleared = await sam.send<EventFinancials>("PUT", pathOf(eventId), { revenueCents: null });
    expect(financialTotals(cleared)).toMatchObject({ revenueCents: 1_248_000, revenueFrom: "invoice" });
  });

  it("adds up the cost lines in the order they were added", async () => {
    const eventId = await newEvent();
    await invoiceFor(eventId, 1_248_000);
    await sam.send("POST", `${pathOf(eventId)}/costs`, cost("Food", 312_000, { note: "Produce" }));
    const card = await manager.send<EventFinancials>("POST", `${pathOf(eventId)}/costs`, cost("Staff", 289_000));
    expect(card.costs.map((line) => [line.category, line.note, line.amountCents])).toEqual([["Food", "Produce", 312_000], ["Staff", "", 289_000]]);
    expect(financialTotals(card)).toMatchObject({ costCents: 601_000, profitCents: 647_000, marginPercent: 51.8 });
    const [food, staff] = card.costs;
    await sam.send("PUT", `${pathOf(eventId)}/costs/${food.id}`, { category: "Food", note: "Produce and dairy", amountCents: 320_000 });
    const left = await sam.send<EventFinancials>("POST", `${pathOf(eventId)}/costs/${staff.id}/archive`, {}, 200);
    expect(left.costs).toEqual([{ id: food.id, category: "Food", note: "Produce and dairy", amountCents: 320_000 }]);
  });

  it("adds a line once when it is sent twice", async () => {
    const eventId = await newEvent();
    const line = cost("Food", 100);
    await sam.send("POST", `${pathOf(eventId)}/costs`, line);
    expect((await sam.send<EventFinancials>("POST", `${pathOf(eventId)}/costs`, line)).costs).toHaveLength(1);
    // The same id on another event adds nothing there.
    expect((await sam.call("POST", `${pathOf(await newEvent())}/costs`, line)).status).toBe(404);
  });

  it("adds a new category to the list with the line, once whatever its capitals", async () => {
    const eventId = await newEvent();
    const card = await sam.send<EventFinancials>("POST", `${pathOf(eventId)}/costs`, cost("Valet", 25_000, { newCategory: true }));
    expect(card.costs[0].category).toBe("Valet");
    expect(await categoriesOf()).toEqual(["Food", "Drinks", "Staff", "Rentals", "Venue", "Travel", "Other", "Valet"]);
    const again = await sam.send<EventFinancials>("POST", `${pathOf(eventId)}/costs`, cost("valet", 100, { newCategory: true }));
    expect(again.costs[1].category).toBe("Valet");
    expect((await categoriesOf()).filter((label) => /valet/i.test(label))).toEqual(["Valet"]);
    // A category on no list, not asked to be added, is refused.
    expect((await sam.call("POST", `${pathOf(eventId)}/costs`, cost("Fireworks", 100))).status).toBe(400);
  });

  it("keeps a category on the lines using it after it is removed from the list", async () => {
    const eventId = await newEvent();
    const { costs: [line] } = await sam.send<EventFinancials>("POST", `${pathOf(eventId)}/costs`, cost("Valet", 25_000, { newCategory: true }));
    const valet = (await admin.send<BusinessSettings>("GET", "/api/settings")).lists.cost_category.find((value) => value.label === "Valet")!;
    await admin.send("POST", `/api/settings/values/${valet.id}/archive`, {}, 200);
    expect(await categoriesOf()).not.toContain("Valet");
    const edited = await sam.send<EventFinancials>("PUT", `${pathOf(eventId)}/costs/${line.id}`, { category: "Valet", note: "Two attendants", amountCents: 30_000 });
    expect(edited.costs[0]).toMatchObject({ category: "Valet", note: "Two attendants", amountCents: 30_000 });
    // Another line can't take it any more.
    expect((await sam.call("POST", `${pathOf(eventId)}/costs`, cost("Valet", 100))).status).toBe(400);
  });

  it("keeps whether the event's costs are complete, beside its revenue", async () => {
    const eventId = await newEvent();
    expect((await sam.send<EventFinancials>("PUT", `${pathOf(eventId)}/costs-complete`, { costsComplete: true })).costsComplete).toBe(true);
    // Saved again as it is, it writes nothing.
    await sam.send("PUT", `${pathOf(eventId)}/costs-complete`, { costsComplete: true });
    expect(await sam.send<EventFinancials>("PUT", pathOf(eventId), { revenueCents: 500_000 })).toMatchObject({ costsComplete: true, revenueCents: 500_000 });
    expect(await manager.send<EventFinancials>("PUT", `${pathOf(eventId)}/costs-complete`, { costsComplete: false })).toMatchObject({ costsComplete: false, revenueCents: 500_000 });
    const history = (await sam.send<HistoryEntry[]>("GET", `/api/events/${eventId}/history`)).map((entry) => entry.changes);
    expect(history).toEqual([
      { costsComplete: { before: true, after: false } },
      { revenueCents: { before: null, after: 500_000 } },
      { costsComplete: { before: false, after: true } },
    ]);
    expect(await kit.send<HistoryEntry[]>("GET", `/api/events/${eventId}/history`)).toEqual([]);
    expect((await sam.call("PUT", `${pathOf(eventId)}/costs-complete`, { costsComplete: "yes" })).status).toBe(400);
  });

  it("is refused to everyone who can't see the event's payments", async () => {
    const eventId = await newEvent();
    expect((await kit.send<EventHub>("GET", `/api/events/${eventId}/hub`)).sections).not.toContain("financials");
    // A salesperson who isn't on the event can't open it at all.
    for (const [who, status] of [[kit, 403], [rae, 404]] as const) {
      expect((await who.call("GET", pathOf(eventId))).status).toBe(status);
      expect((await who.call("PUT", pathOf(eventId), { revenueCents: 100 })).status).toBe(status);
      expect((await who.call("POST", `${pathOf(eventId)}/costs`, cost("Food", 100))).status).toBe(status);
      expect((await who.call("PUT", `${pathOf(eventId)}/costs-complete`, { costsComplete: true })).status).toBe(status);
    }
    expect(await db.select().from(schema.eventFinancials)).toEqual([]);
    expect(await db.select().from(schema.eventCostLines)).toEqual([]);
  });

  it("refuses changes to an event that isn't Finished, and to an internal one", async () => {
    const booked = await newEvent({ status: "preparation" });
    expect((await sam.call("PUT", pathOf(booked), { revenueCents: 100 })).status).toBe(409);
    expect((await sam.call("PUT", `${pathOf(booked)}/costs-complete`, { costsComplete: true })).status).toBe(409);
    expect((await sam.call("POST", `${pathOf(booked)}/costs`, cost("Food", 100))).status).toBe(409);
    const internal = await newEvent({ internal: true, assignedSalespersonId: null });
    expect((await admin.send<EventHub>("GET", `/api/events/${internal}/hub`)).sections).not.toContain("financials");
    expect((await admin.call("PUT", pathOf(internal), { revenueCents: 100 })).status).toBe(400);
  });

  it("writes each change to the event's History, for those who see the event's payments", async () => {
    const eventId = await newEvent();
    await sam.send("PUT", pathOf(eventId), { revenueCents: 1_200_000 });
    const { costs: [line] } = await sam.send<EventFinancials>("POST", `${pathOf(eventId)}/costs`, cost("Food", 12_000, { note: "Produce" }));
    await sam.send("POST", `${pathOf(eventId)}/costs/${line.id}/archive`, {}, 200);
    const history = async (who: typeof sam) =>
      (await who.send<HistoryEntry[]>("GET", `/api/events/${eventId}/history`)).map((entry) => entry.changes);
    expect(await history(sam)).toEqual([
      { costLine: { before: "Food · Produce · $120.00", after: null } },
      { costLine: { before: null, after: "Food · Produce · $120.00" } },
      { revenueCents: { before: null, after: 1_200_000 } },
    ]);
    expect(await history(kit)).toEqual([]);
  });

  it("keeps every entry about the event's payments from the people who can't see them, whichever list they ask for", async () => {
    const eventId = await newEvent();
    await sam.send("PUT", pathOf(eventId), { revenueCents: 1_200_000 });
    const [event] = await db.select().from(schema.events).where(eq(schema.events.id, eventId));
    const entry = { entityType: "event", entityId: eventId, action: "update" as const, createdBy: people.sam };
    await db.insert(schema.auditLog).values([
      { ...entry, changes: { paymentMethod: { before: null, after: "check" } } },
      { ...entry, changes: { invoice: { before: null, after: "Synthetic invoice 12" } } },
      { ...entry, changes: { paymentMethod: { before: "check", after: "cash" }, dressCode: { before: "", after: "Synthetic black tie" } } },
    ]);
    const fields = (entries: { changes: Record<string, unknown> }[]) => [...new Set(entries.flatMap((one) => Object.keys(one.changes)))].sort();
    const activity = (who: typeof sam, filter: string) => who.send<EventActivity[]>("GET", `/api/events/${eventId}/activity?filter=${filter}`);
    const history = (who: typeof sam) => who.send<HistoryEntry[]>("GET", `/api/events/${eventId}/history`);
    expect(fields(await activity(sam, "all"))).toEqual(expect.arrayContaining(["dressCode", "invoice", "paymentMethod", "revenueCents"]));
    expect(fields(await history(sam))).toEqual(expect.arrayContaining(["invoice", "paymentMethod", "revenueCents"]));
    expect((await activity(kit, "all")).map((one) => one.kind)).not.toContain("payments");
    for (const entries of [await activity(kit, "all"), await activity(kit, "details"), await history(kit)]) expect(fields(entries)).toEqual(["dressCode"]);
    expect(await activity(kit, "payments")).toEqual([]);
    // The field itself is the event's, for everyone who opens it.
    await db.update(schema.events).set({ paymentMethod: "cash" }).where(eq(schema.events.id, event.id));
    expect((await kit.send<{ paymentMethod: string | null }>("GET", `/api/events/${eventId}`)).paymentMethod).toBe("cash");
  });
});
