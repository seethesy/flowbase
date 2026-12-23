import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// Migration 0136 copies a saved Settings › Records layout to
// the Lists, Events, Inventory and Imports tabs. Its statements run against a
// scratch schema holding the two tables it touches (synthetic rows only), so
// the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0136_flow_626_settings_tabs.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);

const block = (id: string, x: number, y: number, w: number, h: number) => ({ kind: "builtin", id, x, y, w, h });
const records = {
  version: 8,
  grid: { rows: [{ height: 400, cols: [60, 40], merges: [], stacks: [] }, { height: 300, cols: [100], merges: [], stacks: [] }] },
  blocks: [
    block("lists", 1, 0, 1, 1),
    block("fields", 0, 0, 1, 1),
    { ...block("locations", 0, 1, 1, 1), style: { background: "#fff7e6" } },
    block("ratio-defaults", 1, 0, 1, 1),
    block("imports", 0, 1, 1, 1),
    { kind: "text", id: "note-1", x: 0, y: 1, w: 1, h: 1, variant: "note", text: "Synthetic note" },
  ],
  tables: { "settings.locations": { columns: [] }, "settings.import-log": { columns: [] } },
  fieldBoxes: { "ratio-defaults": { grid: { rows: [] }, boxes: [] } },
};

describe("Settings › Records split migration", () => {
  it("gives each tab only its cards with their saved place, moves custom notes to Lists and drops Records", async () => {
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema flow626_migration");
      await tx.unsafe("set local search_path to flow626_migration");
      await tx.unsafe(`create table ui_layout (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), created_by uuid, updated_by uuid, archived_at timestamptz,
        page_key text not null unique, layout jsonb not null)`);
      await tx.unsafe(`create table notes_docs (id uuid primary key default gen_random_uuid(), updated_at timestamptz not null default now(), source text unique)`);
      // Inline, so the document is stored as a JSON object (a bound string
      // parameter would be stored as a JSON string). Synthetic data only.
      await tx.unsafe(`insert into ui_layout (page_key, layout) values ('settings.records', '${JSON.stringify(records).replace(/'/g, "''")}'::jsonb),
        ('settings.company', '{"version":8,"blocks":[]}'::jsonb)`);
      await tx.unsafe(`insert into notes_docs (source) values ('settings.records:note-1'), ('settings.company:note-9')`);
      for (const statement of statements) await tx.unsafe(statement);
      const layouts = await tx.unsafe(`select page_key, layout from ui_layout order by page_key`);
      const notes = await tx.unsafe(`select source from notes_docs order by source`);
      await tx.unsafe("drop schema flow626_migration cascade");
      return { layouts, notes };
    });
    const byKey = Object.fromEntries(result.layouts.map((row) => [row.page_key as string, row.layout as typeof records]));
    expect(Object.keys(byKey)).toEqual(["settings.company", "settings.events", "settings.imports", "settings.inventory", "settings.lists"]);
    expect(byKey["settings.lists"].blocks.map((b) => b.id)).toEqual(["lists", "note-1"]);
    expect(byKey["settings.events"].blocks).toEqual([block("fields", 0, 0, 1, 1)]);
    expect(byKey["settings.inventory"].blocks).toEqual([records.blocks[2], records.blocks[3]]);
    expect(byKey["settings.imports"].blocks).toEqual([block("imports", 0, 1, 1, 1)]);
    // Each tab keeps the Records grid, so a card keeps its position and size.
    for (const key of ["settings.lists", "settings.events", "settings.inventory", "settings.imports"])
      expect(byKey[key].grid).toEqual(records.grid);
    expect(byKey["settings.inventory"].tables).toEqual({ "settings.locations": { columns: [] } });
    expect(byKey["settings.inventory"].fieldBoxes).toEqual(records.fieldBoxes);
    expect(byKey["settings.imports"].tables).toEqual({ "settings.import-log": { columns: [] } });
    expect(byKey["settings.lists"].tables).toEqual({});
    expect(byKey["settings.lists"].fieldBoxes).toEqual({});
    expect(result.notes.map((row) => row.source)).toEqual(["settings.company:note-9", "settings.lists:note-1"]);
  });

  it("does nothing without a saved Records layout", async () => {
    const rows = await client.begin(async (tx) => {
      await tx.unsafe("create schema flow626_empty");
      await tx.unsafe("set local search_path to flow626_empty");
      await tx.unsafe(`create table ui_layout (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), created_by uuid, updated_by uuid, archived_at timestamptz,
        page_key text not null unique, layout jsonb not null)`);
      await tx.unsafe(`create table notes_docs (id uuid primary key default gen_random_uuid(), updated_at timestamptz not null default now(), source text unique)`);
      for (const statement of statements) await tx.unsafe(statement);
      const result = await tx.unsafe(`select page_key from ui_layout`);
      await tx.unsafe("drop schema flow626_empty cascade");
      return result;
    });
    expect(rows).toHaveLength(0);
  });
});


it("carries the drink card and its heading to Kitchen without moving inventory cards", async () => {
  const sql = readFileSync(new URL("../../../drizzle/0220_package_layout.sql", import.meta.url), "utf8");
  const drinks = { ...block("drink-packages", 0, 1, 1, 1), hidden: true };
  const inventory = block("locations", 0, 0, 1, 1);
  const title = { "settings.drink-packages.title": { hidden: true } };
  await client.begin(async (tx) => {
    await tx.unsafe("create temporary table ui_layout (page_key text primary key, layout jsonb, created_by uuid, updated_by uuid) on commit drop");
    const doc = { ...records, blocks: [inventory, drinks], headers: title };
    await tx`insert into ui_layout (page_key, layout) values ('settings.inventory', ${tx.json(doc)})`;
    for (const statement of sql.split("--> statement-breakpoint")) await tx.unsafe(statement);
    const [kitchen] = await tx`select layout from ui_layout where page_key = 'kitchen.packages'`;
    expect(kitchen.layout).toEqual({ version: records.version, grid: records.grid, blocks: [drinks], headers: title });
    const [settings] = await tx`select layout from ui_layout where page_key = 'settings.inventory'`;
    expect(settings.layout.blocks).toEqual([inventory]);
  });
});
