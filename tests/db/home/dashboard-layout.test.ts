import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { DashboardLayout } from "../../../shared/dashboard-layout";
import { dashboardCardsSchema } from "../../../shared/dashboard-library";
import type { StoredLayoutDoc } from "../../../shared/layout";

// Each person's own home Dashboard arrangement: saved, read back
// against the Admin's layout, reset, kept to its owner and gone with them.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: { id: "d1a50000-0000-4000-8000-000000000001", role: "admin" as Role },
  sam: { id: "d1a50000-0000-4000-8000-000000000002", role: "staff" as Role },
  sue: { id: "d1a50000-0000-4000-8000-000000000003", role: "salesperson" as Role },
};
const signedInAs = (person: { id: string; role: Role }) => {
  const actor: Actor = { userId: person.id, role: person.role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, body?: unknown) =>
    app.request("/api/home/dashboard-layout", {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  return {
    cards: async () => {
      const response = await app.request("/api/home/dashboard-cards", {}, env);
      expect(response.status).toBe(200);
      return dashboardCardsSchema.parse(await response.json());
    },
    get: async () => {
      const response = await call("GET");
      expect(response.status).toBe(200);
      return (await response.json()) as DashboardLayout | null;
    },
    put: (layout: unknown) => call("PUT", layout),
    reset: () => call("DELETE"),
  };
};
const sam = signedInAs(people.sam);
const sue = signedInAs(people.sue);

// The Admin's Dashboard: the built-in cards in two columns, plus whatever
// else a test adds (a layout saved before the page grid; it reads converted).
const adminLayout = (extra: object[] = [], deleted: string[] = []): StoredLayoutDoc => ({
  version: 1,
  blocks: [
    { kind: "builtin", id: "approvals", x: 0, y: 0, w: 12, h: 4 },
    { kind: "builtin", id: "my-leads", x: 0, y: 4, w: 6, h: 12 },
    { kind: "builtin", id: "my-tasks", x: 6, y: 4, w: 6, h: 12 },
    { kind: "builtin", id: "upcoming-events", x: 0, y: 16, w: 6, h: 12 },
    { kind: "builtin", id: "all-tasks", x: 6, y: 16, w: 6, h: 12 },
    { kind: "builtin", id: "working-staff", x: 0, y: 28, w: 6, h: 12 },
  ].map((block) => (deleted.includes(block.id) ? { ...block, deleted: { at: "2026-12-01T10:00:00.000Z", by: people.admin.id, name: block.id } } : block))
    .concat(extra as never[]),
  tables: {},
  fieldBoxes: {},
} as unknown as StoredLayoutDoc);
const customCard = {
  kind: "card",
  id: "card-1",
  x: 6,
  y: 28,
  w: 6,
  h: 8,
  card: { title: "Synthetic card", source: { type: "list", list: "events" }, filters: [], limit: 5, display: { type: "table", columns: [{ key: "title" }] } },
};
const saveAdminLayout = (layout: StoredLayoutDoc) =>
  db.insert(schema.uiLayout).values({ pageKey: "dashboard.home", layout })
    .onConflictDoUpdate({ target: schema.uiLayout.pageKey, set: { layout } });

const twoColumns: DashboardLayout = {
  columns: [["my-tasks", "approvals", "upcoming-events", "my-leads"], ["all-tasks"]],
  hidden: ["working-staff"],
};

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(sql`truncate table marketing_orders, dashboard_layouts, ui_layout, role_nav_hidden, audit_log, users cascade`);
  await db.insert(schema.users).values(Object.entries(people).map(([name, person], index) => ({
    id: person.id, role: person.role, email: `${name}@dashboard.example.test`, name, mobile: `202555140${index}`, status: "active" as const,
  })));
  await saveAdminLayout(adminLayout());
});
afterAll(async () => { await client.end(); });

it("creates dashboard_layouts with one row per person and RLS on", async () => {
  const [table] = await db.execute<{ relrowsecurity: boolean }>(sql`select relrowsecurity from pg_class where relname = 'dashboard_layouts'`);
  expect(table.relrowsecurity).toBe(true);
  await db.insert(schema.dashboardLayouts).values({ userId: people.sam.id, layout: twoColumns });
  await expect(db.insert(schema.dashboardLayouts).values({ userId: people.sam.id, layout: twoColumns })).rejects.toThrow();
});

it("a person with no saved layout gets none", async () => {
  expect(await sam.get()).toBeNull();
});

it("saves a two-column layout and reads it back unchanged", async () => {
  const saved = await sam.put(twoColumns);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual(twoColumns);
  expect(await sam.get()).toEqual(twoColumns);
  // A second save replaces the first.
  const oneColumn = { columns: [["all-tasks", "my-tasks", "approvals", "upcoming-events", "my-leads", "working-staff"]], hidden: [] };
  expect((await sam.put(oneColumn)).status).toBe(200);
  expect(await sam.get()).toEqual(oneColumn);
  expect(await db.select().from(schema.dashboardLayouts)).toHaveLength(1);
});

it("refuses a card in two places, four columns or too many cards, and saves nothing", async () => {
  for (const layout of [
    { columns: [["my-tasks"], ["my-tasks"]], hidden: [] },
    { columns: [["my-tasks"]], hidden: ["my-tasks"] },
    { columns: [["my-tasks"], ["all-tasks"], ["my-leads"], ["approvals"]], hidden: [] },
    { columns: [], hidden: [] },
    { columns: [Array.from({ length: 201 }, (_, index) => `card-${index}`)], hidden: [] },
    { columns: [["Not an id!"]], hidden: [] },
    { columns: [["my-tasks"]] },
  ]) {
    const response = await sam.put(layout);
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { message: string } }).error.message).toBeTruthy();
  }
  expect(await sam.get()).toBeNull();
});

it("adds a card the Admin added since to the bottom of the first column", async () => {
  await sam.put(twoColumns);
  await saveAdminLayout(adminLayout([customCard]));
  expect(await sam.get()).toEqual({ ...twoColumns, columns: [[...twoColumns.columns[0], "card-1"], twoColumns.columns[1]] });
});

it("drops a card the Admin removed", async () => {
  await saveAdminLayout(adminLayout([customCard]));
  await sam.put({ columns: [["my-tasks", "card-1"], ["all-tasks", "approvals", "upcoming-events", "my-leads"]], hidden: ["working-staff"] });
  // The custom card taken off, and Working Staff deleted.
  await saveAdminLayout(adminLayout([], ["working-staff"]));
  expect(await sam.get()).toEqual({ columns: [["my-tasks"], ["all-tasks", "approvals", "upcoming-events", "my-leads"]], hidden: [] });
});

// Sam (staff) may open Vendors but not Invoices; Sue (salesperson) both.
const withCards: DashboardLayout = {
  columns: [["my-tasks", "approvals", "upcoming-events", "my-leads"], ["vendors.list/list", "all-tasks", "marketing.overview/open-orders"]],
  hidden: ["working-staff"],
};

it("lists the cards of the pages each person may open", async () => {
  const sams = (await sam.cards()).map((card) => card.id);
  const sues = (await sue.cards()).map((card) => card.id);
  expect(sams).toEqual(expect.arrayContaining(["my-tasks", "vendors.list/list", "marketing.overview/open-orders"]));
  expect(sams).not.toContain("sales.invoices/invoices");
  expect(sues).toContain("sales.invoices/invoices");
});

it("saves cards from other pages and reads them back in their columns", async () => {
  const saved = await sam.put(withCards);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual(withCards);
  expect(await sam.get()).toEqual(withCards);
});

it("refuses a card of a page the person can't open, and saves nothing", async () => {
  await sam.put(withCards);
  const invoices = { columns: [["my-tasks", "sales.invoices/invoices"]], hidden: [] };
  const refused = await sam.put(invoices);
  expect(refused.status).toBe(403);
  expect(((await refused.json()) as { error: { message: string } }).error.message).toBeTruthy();
  expect(await sam.get()).toEqual(withCards);
  expect((await sam.put({ columns: [["my-tasks"]], hidden: ["sales.invoices/invoices"] })).status).toBe(403);
  expect((await sam.put({ columns: [["events.detail/tasks"]], hidden: [] })).status).toBe(403);
  // The same card is fine for a role that may see it.
  expect((await sue.put(invoices)).status).toBe(200);
});

it("leaves out a page's cards once the person can't open it", async () => {
  await sam.put(withCards);
  await db.insert(schema.roleNavHidden).values({ role: "staff", hidden: ["inventory.vendors"] })
    .onConflictDoUpdate({ target: schema.roleNavHidden.role, set: { hidden: ["inventory.vendors"] } });
  expect(await sam.get()).toEqual({ ...withCards, columns: [withCards.columns[0], ["all-tasks", "marketing.overview/open-orders"]] });
  expect((await sam.cards()).map((card) => card.id)).not.toContain("vendors.list/list");
});

it("a card the Admin adds to another page joins nobody's Dashboard, but can be added", async () => {
  await sam.put(withCards);
  await db.insert(schema.uiLayout).values({ pageKey: "marketing.partners", layout: { ...adminLayout(), blocks: [customCard] } as unknown as StoredLayoutDoc });
  expect(await sam.get()).toEqual(withCards);
  expect((await sam.cards()).find((card) => card.id === "marketing.partners/card-1")).toMatchObject({ title: "Synthetic card", path: "/marketing/partners" });
  const added = { ...withCards, columns: [[...withCards.columns[0], "marketing.partners/card-1"], withCards.columns[1]] };
  expect((await sam.put(added)).status).toBe(200);
  expect(await sam.get()).toEqual(added);
});

it("Reset to default removes the saved layout", async () => {
  await sam.put(twoColumns);
  expect((await sam.reset()).status).toBe(204);
  expect(await sam.get()).toBeNull();
  // Resetting again changes nothing.
  expect((await sam.reset()).status).toBe(204);
});

it("each person reads and changes only their own layout", async () => {
  await sam.put(twoColumns);
  expect(await sue.get()).toBeNull();
  const sues = { columns: [["all-tasks"], ["my-tasks"], ["approvals", "upcoming-events", "my-leads", "working-staff"]], hidden: [] };
  await sue.put(sues);
  expect(await sam.get()).toEqual(twoColumns);
  expect(await sue.get()).toEqual(sues);
  await sue.reset();
  expect(await sam.get()).toEqual(twoColumns);
});

it("deleting a person deletes their saved layout", async () => {
  await sam.put(twoColumns);
  await sue.put(twoColumns);
  await db.delete(schema.users).where(eq(schema.users.id, people.sam.id));
  const rows = await db.select({ userId: schema.dashboardLayouts.userId }).from(schema.dashboardLayouts);
  expect(rows).toEqual([{ userId: people.sue.id }]);
});
