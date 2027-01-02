import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { Actor, Role } from "../../../shared/access";
import { emptyNavHidden } from "../../../shared/nav-visibility";
import { NAV_LAYOUT_KEY, type NavLayoutDoc } from "../../../shared/navigation-layout";
import { setPolicyMatrix } from "../../../shared/role-permissions";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";

// Deleting and renaming tabs a Software Engineer added, through the real API and
// database: the tab's page layout, Notes docs, page header wording and "Who
// sees this" key go or move with it, in one transaction, audit-logged.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;
const engineerId = "67200000-0000-4000-8000-000000000001";

const signedInAs = (role: Role) => {
  const actor: Actor = { userId: engineerId, role };
  const app = createApp({ withDb, resolveActor: async () => actor, loadPolicy: true });
  return (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      env,
    );
};
// Who arranges the sidebar.
const engineer = signedInAs("software_engineer");
const staff = signedInAs("staff");

const page = "custom.sales.vendors-list";
const doc: NavLayoutDoc = {
  version: 1,
  groups: [{ id: "sales", tabs: [{ id: "pricing" }, { id: "vendors-list", custom: true, name: "Vendors list" }] }],
};
const tabs = (body: unknown) => engineer("POST", "/api/permissions/navigation-layout/tabs", body);
const storedDoc = async () =>
  (await db.select().from(schema.uiLayout).where(eq(schema.uiLayout.pageKey, NAV_LAYOUT_KEY)))[0]?.layout as unknown as NavLayoutDoc;
const pageKeys = async () => (await db.select({ key: schema.uiLayout.pageKey }).from(schema.uiLayout)).map((row) => row.key).sort();
const copyKeys = async () => (await db.select({ key: schema.uiCopy.key }).from(schema.uiCopy)).map((row) => row.key).sort();
const salespersonHidden = async () =>
  (await db.select().from(schema.roleNavHidden).where(eq(schema.roleNavHidden.role, "salesperson")))[0]?.hidden ?? [];

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table marketing_orders, ui_layout, ui_copy, notes_docs, role_nav_hidden, audit_log, users cascade`);
  invalidatePolicy();
  setPolicyMatrix(null);
  await db.insert(schema.users).values({
    id: engineerId, role: "software_engineer", email: "nav-tabs-engineer@example.test", name: "Nav Engineer", mobile: "2025556720", status: "active",
  });
  // A Vendors list tab of their own under Sales, with a page, a Note, a header
  // name and hidden from Salesperson.
  expect((await engineer("PUT", "/api/permissions/navigation-layout", doc)).status).toBe(200);
  await db.insert(schema.uiLayout).values({ pageKey: page, layout: { version: 6, blocks: [] } as never, createdBy: engineerId, updatedBy: engineerId });
  await db.insert(schema.notesDocs).values({ title: "Linen", content: { type: "doc", content: [] }, source: `${page}:note-1` });
  await db.insert(schema.uiCopy).values([
    { key: `page-header.${page}.name`, text: "Vendors" },
    { key: "page-header.sales.pricing.name", text: "Prices" },
  ]);
  const hidden = { ...emptyNavHidden(), salesperson: ["sales.pricing", "sales.vendors-list"] };
  expect((await engineer("PUT", "/api/permissions/navigation", { hidden })).status).toBe(200);
  await db.execute(sql`truncate table audit_log`);
});
afterAll(async () => {
  setPolicyMatrix(null);
  await client.end();
});

describe("deleting a tab of the Admin's own", () => {
  it("removes the tab, its page layout row, its wording and its who-sees key; its Notes are archived", async () => {
    const response = await tabs({ deletes: [{ group: "sales", tab: "vendors-list" }], renames: [] });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { layout: NavLayoutDoc; hidden: Record<string, string[]> };
    expect(body.layout.groups[0].tabs).toEqual([{ id: "pricing" }]);
    expect(body.hidden.salesperson).toEqual(["sales.pricing"]);
    expect((await storedDoc()).groups[0].tabs).toEqual([{ id: "pricing" }]);
    expect(await pageKeys()).toEqual([NAV_LAYOUT_KEY]);
    expect(await copyKeys()).toEqual(["page-header.sales.pricing.name"]);
    expect(await salespersonHidden()).toEqual(["sales.pricing"]);
    const [note] = await db.select().from(schema.notesDocs);
    expect(note.archivedAt).not.toBeNull();
    const audit = await db.select().from(schema.auditLog);
    expect(audit.filter((row) => row.entityType === "ui_layout").map((row) => row.action).sort()).toEqual(["archive", "update"]);
    expect(audit.some((row) => row.entityType === "role_nav_hidden")).toBe(true);
  });
});

describe("renaming a tab of the Admin's own", () => {
  it("moves its page, Notes, wording and who-sees key to the new key in one save", async () => {
    const response = await tabs({ deletes: [], renames: [{ group: "sales", from: "vendors-list", to: "suppliers", name: "Suppliers" }] });
    expect(response.status).toBe(200);
    expect((await storedDoc()).groups[0].tabs[1]).toEqual({ id: "suppliers", custom: true, name: "Suppliers" });
    expect(await pageKeys()).toEqual([NAV_LAYOUT_KEY, "custom.sales.suppliers"].sort());
    expect(await copyKeys()).toEqual(["page-header.custom.sales.suppliers.name", "page-header.sales.pricing.name"]);
    const [note] = await db.select().from(schema.notesDocs);
    expect(note).toMatchObject({ source: "custom.sales.suppliers:note-1", archivedAt: null });
    expect(await salespersonHidden()).toEqual(["sales.pricing", "sales.suppliers"]);
    const moved = (await db.select().from(schema.auditLog)).filter((row) => row.entityType === "ui_layout");
    expect(moved).toHaveLength(2);
  });
});

describe("what is refused", () => {
  it("refuses a built-in tab, a clash and a non-Admin, and changes nothing", async () => {
    expect((await tabs({ deletes: [{ group: "sales", tab: "pricing" }], renames: [] })).status).toBe(400);
    const clash = await tabs({ deletes: [], renames: [{ group: "sales", from: "vendors-list", to: "invoices", name: "Invoices" }] });
    expect(clash.status).toBe(400);
    expect(((await clash.json()) as { error: { message: string } }).error.message).toBe('"sales.invoices" is already a tab.');
    expect((await staff("POST", "/api/permissions/navigation-layout/tabs", { deletes: [{ group: "sales", tab: "vendors-list" }], renames: [] })).status).toBe(403);
    expect((await storedDoc()).groups[0].tabs).toEqual(doc.groups[0].tabs);
    expect(await pageKeys()).toEqual([NAV_LAYOUT_KEY, page].sort());
    expect(await salespersonHidden()).toEqual(["sales.pricing", "sales.vendors-list"]);
    expect(await db.select().from(schema.auditLog)).toEqual([]);
  });
});
