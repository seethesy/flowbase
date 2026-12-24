import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import type { Actor } from "../../../shared/access";
import { emptyLayout, layoutProblems, type LayoutDoc } from "../../../shared/layout";
import { getLayout, listLayouts, resetLayout, saveLayout } from "../../../worker/records/settings/layout";
import { layoutAsRead } from "../../../worker/records/settings/layout-read";

// Page layouts: the ui_layout migration, upsert, reset and audit.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const admin: Actor = { userId: "b2530000-0000-4000-8000-000000000001", role: "admin" };
const layout: LayoutDoc = {
  ...emptyLayout(),
  blocks: [{ kind: "builtin", id: "notes", x: 0, y: 0, w: 6, h: 8, hidden: true }],
};

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(sql`truncate table marketing_orders, ui_layout, audit_log, users cascade`);
  await db.insert(schema.users).values({
    id: admin.userId, role: "admin",
    email: "layout-admin@example.test", name: "Layout Admin", mobile: "2025551301", status: "active",
  });
});
afterAll(async () => { await client.end(); });

it("creates ui_layout with a unique page key and RLS on", async () => {
  const [table] = await db.execute<{ relrowsecurity: boolean }>(
    sql`select relrowsecurity from pg_class where relname = 'ui_layout'`,
  );
  expect(table.relrowsecurity).toBe(true);
  await db.insert(schema.uiLayout).values({ pageKey: "leads.detail", layout });
  await expect(db.insert(schema.uiLayout).values({ pageKey: "leads.detail", layout })).rejects.toThrow();
});

it("saves, updates and reads one layout per page, audit-logged", async () => {
  expect(await getLayout(db, "leads.detail")).toBeNull();
  const first = await saveLayout(db, admin, "leads.detail", layout);
  expect(first).toMatchObject({ pageKey: "leads.detail", layout, updatedBy: admin.userId });
  const changed: LayoutDoc = { ...layout, blocks: [{ ...layout.blocks[0], hidden: undefined }] as LayoutDoc["blocks"] };
  await saveLayout(db, admin, "leads.detail", changed);
  expect((await db.select().from(schema.uiLayout))).toHaveLength(1);
  expect((await getLayout(db, "leads.detail"))?.layout.blocks[0].id).toBe("notes");
  const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "ui_layout"));
  expect(audit.map((row) => row.action).sort()).toEqual(["create", "update"]);
});

it("resets a page to its code default and logs it; resetting nothing is a no-op", async () => {
  await saveLayout(db, admin, "leads.detail", layout);
  await resetLayout(db, admin, "leads.detail");
  await resetLayout(db, admin, "events.detail");
  expect(await getLayout(db, "leads.detail")).toBeNull();
  const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "ui_layout"));
  expect(audit.map((row) => row.action).sort()).toEqual(["archive", "create"]);
});

it("an event page layout saved with a lead's field reads without it and saves again", async () => {
  const box = (field: string, x: number) => ({ id: `box-${field}`, kind: "field", field, x, y: 0, w: 1, h: 1 });
  const stored = {
    ...emptyLayout(),
    glance: ["status", "source", "date"],
    fieldBoxes: { "event-facts": { boxes: [box("guestCount", 0), box("source", 1), box("channel", 2)] } },
  } as unknown as LayoutDoc;
  await db.insert(schema.uiLayout).values({ pageKey: "events.detail", layout: stored });
  // As GET /api/layout/events.detail answers it.
  const read = layoutAsRead("events.detail", (await getLayout(db, "events.detail"))!.layout);
  expect(read.glance).toEqual(["status", "date"]);
  // The page has no field card, so the boxes saved for one go too.
  expect(read.fieldBoxes).toEqual({});
  expect(layoutProblems("events.detail", read)).toEqual([]);
  const again = await saveLayout(db, admin, "events.detail", read);
  expect(again?.layout.glance).toEqual(["status", "date"]);
});

it("an event layout saved with cards the page doesn't have opens at the default, with no empty row", async () => {
  const line = (height: number) => ({ height, cols: [10000], merges: [], stacks: [] });
  const block = (id: string, y: number) => ({ kind: "builtin" as const, id, x: 0, y, w: 1, h: 1 });
  const ids = ["at-a-glance", "event-details", "client", "drinks", "kitchen-menu", "production", "payments", "rental-pull-list"];
  const stored: LayoutDoc = { ...emptyLayout(), grid: { rows: ids.map(() => line(200)) }, blocks: ids.map(block) };
  await db.insert(schema.uiLayout).values({ pageKey: "events.detail", layout: stored });
  const read = layoutAsRead("events.detail", (await getLayout(db, "events.detail"))!.layout);
  expect(read.blocks.map((each) => each.kind === "builtin" && each.id)).toEqual([
    "at-a-glance", "event-notes", "guest-restrictions", "kitchen-menu", "staff", "pull-list", "poster", "canva-designs", "influencers", "financials",
  ]);
  // Every row has a card in it.
  expect(read.grid.rows.map((_, y) => read.blocks.some((each) => each.y === y))).toEqual([true, true, true, true]);
  expect(layoutProblems("events.detail", read)).toEqual([]);
  // The saved row stays as it was until the page is saved.
  expect((await getLayout(db, "events.detail"))!.layout.blocks).toHaveLength(ids.length);
  expect((await saveLayout(db, admin, "events.detail", read))?.layout.blocks).toHaveLength(10);
});

it("saves over a stored layout without tables or field boxes, and logs what was deleted and restored", async () => {
  const deleted = { at: "2026-11-23T20:00:00.000Z", by: "Admin", name: "Card" };
  const block = (id: string, y: number) => ({ kind: "builtin" as const, id, x: 0, y, w: 1, h: 1 });
  const line = (height: number) => ({ height, cols: [10000], merges: [], stacks: [] });
  // As a migration that copied only the grid and the blocks left it.
  const stored = {
    version: 8,
    grid: { rows: [line(40), line(300), line(120)] },
    blocks: [block("email-settings", 1), { ...block("general", 2), deleted }],
  } as unknown as LayoutDoc;
  await db.insert(schema.uiLayout).values({ pageKey: "settings.notifications", layout: stored });
  const read = (await getLayout(db, "settings.notifications"))!.layout;
  expect(read).toMatchObject({ tables: {}, fieldBoxes: {} });
  expect((await listLayouts(db))[0].layout).toEqual(read);
  // The empty first row removed, one card deleted and the other restored.
  const edited: LayoutDoc = {
    ...read,
    grid: { rows: read.grid.rows.slice(1) },
    blocks: [{ ...block("email-settings", 0), deleted }, block("general", 1)],
  };
  await saveLayout(db, admin, "settings.notifications", edited);
  expect((await getLayout(db, "settings.notifications"))?.layout).toEqual(edited);
  const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "ui_layout"));
  expect(audit.changes.lifecycle.after).toEqual([{ key: "block/email-settings", action: "delete" }, { key: "block/general", action: "restore" }]);
});

it("a stored layout no version can be read from counts as none, and the next save replaces it", async () => {
  const malformed = [null, [], {}, { version: 8, blocks: [], tables: {}, fieldBoxes: {} }, { ...emptyLayout(), blocks: [null] }];
  for (const stored of malformed) {
    // A JSON null, not an SQL one.
    await db.execute(sql`insert into ui_layout (page_key, layout) values ('leads.detail', ${JSON.stringify(stored)}::text::jsonb)`);
    expect(await getLayout(db, "leads.detail")).toBeNull();
    expect(await listLayouts(db)).toEqual([]);
    expect((await saveLayout(db, admin, "leads.detail", layout))?.layout).toEqual(layout);
    expect((await getLayout(db, "leads.detail"))?.layout).toEqual(layout);
    await resetLayout(db, admin, "leads.detail");
  }
});
