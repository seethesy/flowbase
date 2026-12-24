import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { layoutDocSchema } from "../../../shared/layout";
import { blockShown, withCodeBlocks } from "../../../shared/page-grid";

// The sub-tabs migration copies saved Company, Staff and Collector
// health layouts to their new sub-tab pages and takes the moved cards off the
// old page; the repair migration completes those copies and drops the rows they
// left empty; the last one shows the Defaults and SMS cards again where a saved
// layout keeps them off their page. Their statements run against a scratch schema holding a synthetic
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
const showCards = statementsOf("0243_flow_1097_show_sub_tab_cards");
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

describe("Defaults and SMS cards repair migration", () => {
  const line = (height: number, extra: Stored = {}) => ({ height, cols: [10000], merges: [], stacks: [], ...extra });
  const doc = (blocks: unknown[], extra: Stored = {}) => ({ version: 8, grid: { rows: [line(400)] }, blocks, tables: {}, fieldBoxes: {}, ...extra });
  const own = (extra: Stored = {}, id = "defaults") => ({ ...block(id, 0, 0), ...extra });
  const tombstone = { at: "2026-01-05T10:00:00.000Z", by: "11111111-1111-4111-8111-111111111111", name: "Synthetic Admin" };
  const note = { kind: "text", id: "note-1", x: 0, y: 0, w: 1, h: 1, variant: "text", text: "Synthetic text" };
  const fields = (box: Stored = {}) => ({ grid: { rows: [line(54)] },
    boxes: [{ id: "field-1", kind: "field", field: "time-interval", x: 0, y: 0, w: 1, h: 1, ...box }] });
  const halves = { cols: [5000, 5000] };
  const subRow = { height: 200, cols: [10000], merges: [] };
  const stack = { rows: [line(400, { ...halves, stacks: [{ x: 1, w: 1, rows: [subRow, subRow] }] })] };
  const merge = { rows: [line(400, { ...halves, merges: [{ x: 0, w: 2 }] })] };
  // Runs the repair twice on one page's layout: the second run changes nothing.
  let run = 0;
  const repaired = async (layout: unknown, page = "settings.defaults") => {
    const once = await migrated(`cards_repair_${++run}`, { [page]: layout }, showCards);
    expect(await migrated(`cards_repair_${++run}`, { [page]: layout }, [...showCards, ...showCards])).toEqual(once);
    return once[page];
  };
  // The page as the app reads it: its card on the grid, in its default place.
  const shows = (layout: Stored, id = "defaults") => {
    const read = layoutDocSchema.safeParse(layout);
    expect(read.error?.issues ?? []).toEqual([]);
    const card = withCodeBlocks(read.data!, [{ id, h: 16 }]).blocks.filter((one) => one.kind === "builtin" && one.id === id);
    expect(card.map(blockShown)).toEqual([true]);
  };

  it.each([
    ["hidden", doc([own({ hidden: true })])],
    ["waiting in Deleted", doc([own({ deleted: tombstone })])],
    ["deleted for good", doc([own({ removed: true })])],
    ["listed twice", doc([own(), own()])],
    ["below the last row", doc([own({ y: 7 })])],
    ["beside the last column", doc([own({ x: 3 })])],
    ["on a cell split into a stack", doc([own({ x: 1 })], { grid: stack })],
    ["in a stack row that isn't there", doc([own({ at: 1, sub: 4 })], { grid: stack })],
    ["on part of a merged area", doc([own({ x: 1 })], { grid: merge })],
    ["hidden in a version 1 layout", { version: 1, blocks: [own({ w: 12, h: 16, hidden: true })], tables: {}, fieldBoxes: {} }],
  ])("a card %s shows again with every setting", async (_name, layout) => {
    const page = await repaired({ ...layout, fieldBoxes: { defaults: fields() } });
    expect(page.blocks).toEqual([]);
    expect(page.fieldBoxes).toEqual({});
    shows(page);
  });

  it("does the same for the SMS card, and keeps the page's other blocks", async () => {
    const page = await repaired(doc([own({ hidden: true }, "sms-settings"), note]), "settings.sms");
    expect(page.blocks).toEqual([note]);
    shows(page, "sms-settings");
  });

  it("drops a field grid that shows no field", async () => {
    const page = await repaired(doc([own()], { fieldBoxes: { defaults: fields({ removed: true }) } }));
    expect(page).toEqual(doc([own()]));
  });

  const malformed: unknown[] = [null, [], "text", {}, { version: 9, blocks: [] }, { version: "eight", blocks: [] }, { version: 8, grid: { rows: [] } },
    doc([null]), doc([own({ x: "left" })]), doc([own()], { grid: { rows: ["row"] } }), doc([own()], { grid: "grid" })];
  it.each(malformed.map((layout) => ({ layout })))("deletes a layout no version can be read from (%#)", async ({ layout }) => {
    expect(await repaired(layout)).toBeUndefined();
  });

  it.each([
    doc([own({ style: { background: "#fff7e6" } }), note], { fieldBoxes: { defaults: fields() } }),
    doc([own({ at: 1, sub: 1 })], { grid: stack }),
    doc([own({ w: 2 })], { grid: merge }),
    doc([]),
    { version: 4, grid: { cols: [100], rows: [40], regions: [] }, blocks: [own()], tables: {}, fieldBoxes: {} },
  ])("leaves a layout alone that shows its card, or lacks it (%#)", async (layout) => {
    expect(await repaired(layout)).toEqual(layout);
  });

  it("touches no other page, whatever its layout hides", async () => {
    const rows = {
      "settings.company": doc([own({ hidden: true }, "company")]),
      "settings.notifications": doc([own({ hidden: true }, "email-settings")]),
      "events.list": doc([own({ hidden: true }, "calendar"), own({ hidden: true }, "map")]),
    };
    expect(await migrated("cards_repair_others", rows, showCards)).toEqual(rows);
  });
});
