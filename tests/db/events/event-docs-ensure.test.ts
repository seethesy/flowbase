import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { actorFor } from "../../../shared/access";
import { creatableEventDocTypes } from "../../../shared/event-hub";
import { ensureEventDoc, getEventDocs } from "../../../worker/records/events/event-docs";
import { leadOfEvent, proposalsOfRecord } from "../lead-of-event";

// The Documents menu's "Not created yet" rows. Making a document is
// idempotent under concurrent calls, follows each type's permission and is
// written to the event's audit log.
// Several connections, so the two calls really run at the same time.
const client = postgres(process.env.DATABASE_URL!, { max: 4 });
const db = drizzle(client, { schema });
const admin = actorFor("b6810000-0000-4000-8000-000000000001", "admin");
const kitchenLead = actorFor("b6810000-0000-4000-8000-000000000002", "kitchen_lead");
const salesperson = actorFor("b6810000-0000-4000-8000-000000000003", "salesperson");
const reset = () => db.execute(sql`truncate events, users, audit_log, document_templates, settings, jobs cascade`);

beforeAll(() => migrate(db, { migrationsFolder: "drizzle" }));
beforeEach(async () => {
  await reset();
  await db.insert(schema.users).values([
    { id: admin.userId, email: "docs-admin@example.com", name: "Docs Admin", role: "admin", mobile: "2025550101", status: "active" },
    { id: kitchenLead.userId, email: "docs-kitchen@example.com", name: "Docs Kitchen", role: "kitchen_lead", mobile: "2025550102", status: "active" },
    { id: salesperson.userId, email: "docs-sales@example.com", name: "Docs Sales", role: "salesperson", mobile: "2025550103", status: "active" },
  ]);
});
afterAll(async () => {
  await reset();
  await client.end();
});

async function event(values: Partial<typeof schema.events.$inferInsert> = {}) {
  const [row] = await db.insert(schema.events).values({
    title: "Docs gala", startsAt: new Date("2026-12-31T18:00:00Z"), status: "preparation",
    contactName: "Alex Example", contactEmail: "alex@example.com", paymentMethod: "zelle", guestCount: 40, ...values,
  }).returning();
  // The event of a lead: its proposal is the lead's.
  await leadOfEvent(db, row.id);
  return row;
}

const rows = async (type: (typeof creatableEventDocTypes)[number], eventId: string) => {
  const table = type === "proposal" ? schema.proposals : type === "beo" ? schema.beos : schema.invoices;
  return db.select({ id: table.id }).from(table).where(table === schema.proposals ? proposalsOfRecord(eventId) : eq((table as typeof schema.beos).eventId, eventId));
};

it.each(creatableEventDocTypes)("two concurrent calls make one %s and answer the same link", async (type) => {
  const row = await event();
  const [first, second] = await Promise.all([ensureEventDoc(db, admin, row.id, type), ensureEventDoc(db, admin, row.id, type)]);
  expect(first.url).toBeTruthy();
  expect(second.url).toBe(first.url);
  expect(await rows(type, row.id)).toHaveLength(1);
  // A later call opens the same one and writes no second History entry.
  expect((await ensureEventDoc(db, admin, row.id, type)).url).toBe(first.url);
  const audit = await db.select().from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityType, "event"), eq(schema.auditLog.entityId, row.id), eq(schema.auditLog.createdBy, admin.userId)));
  const made = audit.filter((entry) => entry.changes[type]?.after === "Created from the Documents menu");
  expect(made).toHaveLength(1);
  expect(made[0].changes[type].before).toBeNull();
});

it("opens the made documents at their pages", async () => {
  const row = await event();
  expect((await ensureEventDoc(db, admin, row.id, "proposal")).url).toMatch(/^\/proposals\/[0-9a-f-]+\/edit\?new=template$/);
  expect((await ensureEventDoc(db, admin, row.id, "beo")).url).toMatch(new RegExp(`^/events/${row.id}/beo/[0-9a-f-]+$`));
  expect((await ensureEventDoc(db, admin, row.id, "invoice")).url).toMatch(/^\/sales\/invoices\/[0-9a-f-]+$/);
  // The proposal is titled with the event's title.
  const [proposal] = await db.select().from(schema.proposals).where(proposalsOfRecord(row.id));
  expect(proposal.title).toBe("Docs gala");
  // The menu now opens each one.
  const docs = await getEventDocs(db, admin, row.id);
  for (const type of creatableEventDocTypes) expect(docs[type].url).toBeTruthy();
  // Each row's grey state: a BEO has no version, only when it
  // last changed; the invoice shows its number; a proposal with no version yet none.
  for (const type of creatableEventDocTypes) expect(Date.parse(docs[type].at ?? "")).not.toBeNaN();
  expect(docs.beo.version).toBeNull();
  expect(docs.invoice.version).toMatch(/\S/);
  expect(docs.proposal.version).toBeNull();
});

it("follows each type's permission: a missing permission makes nothing", async () => {
  const row = await event({ productionLeadId: kitchenLead.userId });
  // The production lead sees the event and its BEO but may make none of them.
  const docs = await getEventDocs(db, kitchenLead, row.id);
  expect(docs.beo).toMatchObject({ allowed: true, url: null });
  expect(docs.beo.creatable).toBeFalsy();
  expect(docs.proposal.allowed).toBe(false);
  expect(docs.invoice.allowed).toBe(false);
  for (const type of creatableEventDocTypes)
    await expect(ensureEventDoc(db, kitchenLead, row.id, type)).rejects.toMatchObject({ status: 403 });
  for (const type of creatableEventDocTypes) expect(await rows(type, row.id)).toHaveLength(0);
});

it("the Admin may make all three; a salesperson on their own event may make each one", async () => {
  const own = await event({ assignedSalespersonId: salesperson.userId });
  const adminDocs = await getEventDocs(db, admin, own.id);
  for (const type of creatableEventDocTypes) expect(adminDocs[type]).toMatchObject({ allowed: true, url: null, creatable: true });
  const salesDocs = await getEventDocs(db, salesperson, own.id);
  expect(salesDocs.proposal.creatable).toBe(true);
  expect(salesDocs.beo.creatable).toBe(true);
  expect(salesDocs.invoice.creatable).toBe(true);
  expect((await ensureEventDoc(db, salesperson, own.id, "proposal")).url).toBeTruthy();
});

it("an archived invoice is not made again", async () => {
  const row = await event();
  await ensureEventDoc(db, admin, row.id, "invoice");
  await db.update(schema.invoices).set({ archivedAt: new Date() }).where(eq(schema.invoices.eventId, row.id));
  expect((await getEventDocs(db, admin, row.id)).invoice).toMatchObject({ allowed: true, url: null });
  await expect(ensureEventDoc(db, admin, row.id, "invoice")).rejects.toMatchObject({ status: 409 });
  expect(await rows("invoice", row.id)).toHaveLength(1);
});
