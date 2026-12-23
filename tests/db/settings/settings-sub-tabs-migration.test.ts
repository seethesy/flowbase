import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { layoutDocSchema } from "../../../shared/layout";

// The sub-tabs migration copies saved Company, Staff and Collector
// health layouts to their new sub-tab pages and takes the moved cards off the
// old page; the repair migration completes those copies and drops the rows they
// left empty. Their statements run against a scratch schema holding a synthetic
// ui_layout table, so the real, already-migrated table is untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statementsOf = (name: string) => readFileSync(new URL(`../../../drizzle/${name}.sql`, import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);
const statements = statementsOf("0166_flow_745_748_settings_sub_tabs");
const repair = statementsOf("0224_flow_973_repair_sub_tab_layouts");
const json = (doc: unknown) => `'${JSON.stringify(doc).replace(/'/g, "''")}'::jsonb`;
type Stored = Record<string, unknown>;
// Runs `work` against a scratch schema with an empty ui_layout; returns its layouts by page.
async function migrated(schema: string, rows: Record<string, unknown>, sql: string[]): Promise<Record<string, Stored>> {
  const result = await client.begin(async (tx) => {
    await tx.unsafe(`create schema ${schema}`);
    await tx.unsafe(`set local search_path to ${schema}`);
    await tx.unsafe(`create table ui_layout (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(), created_by uuid, updated_by uuid, archived_at timestamptz,
      page_key text not null unique, layout jsonb not null)`);
    for (const [pageKey, layout] of Object.entries(rows)) await tx.unsafe(`insert into ui_layout (page_key, layout) values ('${pageKey}', ${json(layout)})`);
    for (const statement of sql) await tx.unsafe(statement);
    const layouts = await tx.unsafe(`select page_key, layout from ui_layout order by page_key`);
    await tx.unsafe(`drop schema ${schema} cascade`);
    return layouts;
  });
  return Object.fromEntries(result.map((row) => [row.page_key as string, row.layout as Stored]));
}

const block = (id: string, x: number, y: number) => ({ kind: "builtin", id, x, y, w: 1, h: 1 });
const grid = { rows: [{ height: 400, cols: [50, 50], merges: [], stacks: [] }] };
const boxes = (name: string) => ({ grid: { rows: [] }, boxes: [{ field: name }] });
const company = {
  version: 8,
  grid,
  blocks: [
    block("company", 0, 0),
    { ...block("defaults", 1, 0), style: { background: "#fff7e6" } },
    block("sms-settings", 0, 0),
    block("email-settings", 1, 0),
    { kind: "text", id: "note-1", x: 0, y: 0, w: 1, h: 1, variant: "note", text: "Synthetic note" },
  ],
  fieldBoxes: { company: boxes("name"), defaults: boxes("tax"), "sms-settings": boxes("from") },
};
const staff = {
  version: 8,
  grid,
  blocks: [block("invite", 0, 0), block("staff-access", 1, 0), block("roles", 0, 0), block("navigation", 1, 0)],
  tables: { "settings.staff-access": { columns: [] } },
};

describe("Settings sub-tabs migration", () => {
  it("moves each card with its saved style and field boxes to its sub-tab and keeps the rest", async () => {
    // A saved Roles page already exists: it is left as it is.
    const byKey = await migrated("sub_tabs_migration",
      { "settings.company": company, "settings.staff": staff, "settings.roles": { version: 8, blocks: [] } }, statements);
    expect(Object.keys(byKey)).toEqual(["settings.company", "settings.defaults", "settings.notifications", "settings.roles",
      "settings.sms", "settings.staff", "settings.staff-navigation"]);
    expect(byKey["settings.company"].blocks).toEqual([company.blocks[0], company.blocks[4]]);
    expect(byKey["settings.company"].fieldBoxes).toEqual({ company: company.fieldBoxes.company });
    expect(byKey["settings.defaults"].blocks).toEqual([company.blocks[1]]);
    expect(byKey["settings.defaults"].fieldBoxes).toEqual({ defaults: company.fieldBoxes.defaults });
    expect(byKey["settings.defaults"].grid).toEqual(grid);
    expect(byKey["settings.sms"].fieldBoxes).toEqual({ "sms-settings": company.fieldBoxes["sms-settings"] });
    expect(byKey["settings.notifications"].blocks).toEqual([company.blocks[3]]);
    expect(byKey["settings.notifications"].fieldBoxes).toEqual({});
    expect(byKey["settings.roles"]).toEqual({ version: 8, blocks: [] });
    expect(byKey["settings.staff-navigation"].blocks).toEqual([staff.blocks[3]]);
    expect(byKey["settings.staff-navigation"].tables).toBeUndefined();
    expect(byKey["settings.staff"].blocks).toEqual([staff.blocks[0], staff.blocks[1]]);
    expect(byKey["settings.staff"].tables).toEqual(staff.tables);
  });

  // Company saved in four rows: its card, an empty row, My notifications with
  // a stack beside it, then Defaults.
  const line = (height: number, extra: Stored = {}) => ({ height, cols: [10000], merges: [], stacks: [], ...extra });
  const tall = {
    version: 8,
    grid: { rows: [line(400), line(40), line(300, { cols: [5000, 5000] }), line(120)] },
    blocks: [block("company", 0, 0), { ...block("email-settings", 0, 2), style: { background: "#fff7e6" } }, block("defaults", 0, 3)],
    fieldBoxes: { defaults: boxes("tax") },
    tables: { "settings.locations": { columns: [] } },
  };

  it("the repair adds the missing parts and drops only the rows the copy left empty", async () => {
    const byKey = await migrated("sub_tabs_repair", { "settings.company": tall }, [...statements, ...repair]);
    expect(byKey["settings.notifications"]).toEqual({
      version: 8, grid: { rows: [tall.grid.rows[2]] }, blocks: [{ ...tall.blocks[1], y: 0 }], tables: {}, fieldBoxes: {},
    });
    expect(byKey["settings.defaults"]).toEqual({
      version: 8, grid: { rows: [tall.grid.rows[3]] }, blocks: [{ ...tall.blocks[2], y: 0 }], tables: {}, fieldBoxes: tall.fieldBoxes,
    });
    // Company keeps its own rows, the empty one included.
    expect(byKey["settings.company"].grid).toEqual(tall.grid);
    for (const key of ["settings.notifications", "settings.defaults"]) {
      const read = layoutDocSchema.safeParse({ ...byKey[key], fieldBoxes: {} });
      expect(read.error?.issues ?? [], key).toEqual([]);
    }
  });

  it("the repair keeps the order of several cards, rows merged down, and a copy with no card", async () => {
    const rows = [line(40), line(200, { downs: [{ x: 0, w: 1, h: 2 }] }), line(200), line(40), line(90)];
    const byKey = await migrated("sub_tabs_repair_rows", {
      "settings.roles": { version: 8, grid: { rows }, blocks: [block("cards", 0, 4), { ...block("roles", 0, 1), hidden: true }] },
      "settings.sms": { version: 8, grid: { rows: [line(40), line(50)] }, blocks: [] },
    }, repair);
    expect(byKey["settings.roles"].grid).toEqual({ rows: [rows[1], rows[2], rows[4]] });
    expect(byKey["settings.roles"].blocks).toEqual([block("cards", 0, 2), { ...block("roles", 0, 0), hidden: true }]);
    expect(byKey["settings.sms"]).toEqual({ version: 8, grid: { rows: [line(40), line(50)] }, blocks: [], tables: {}, fieldBoxes: {} });
  });

  it("the repair leaves complete layouts and every other page unchanged", async () => {
    const complete = { version: 8, grid: { rows: [line(40), line(300)] }, blocks: [block("email-settings", 0, 1)], tables: {}, fieldBoxes: {} };
    const rows = {
      "settings.notifications": complete,
      "events.detail": { version: 8, grid: complete.grid, blocks: complete.blocks },
      navigation: { version: 1, items: [] },
    };
    expect(await migrated("sub_tabs_repair_complete", rows, repair)).toEqual(rows);
  });
});
