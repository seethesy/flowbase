import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// Migration 0166 copies saved Company, Staff and Collector
// health layouts to their new sub-tab pages and takes the moved cards off the
// old page. Its statements run against a scratch schema holding a synthetic
// ui_layout table, so the real, already-migrated table is untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0166_flow_745_748_settings_sub_tabs.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);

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
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema flow745_migration");
      await tx.unsafe("set local search_path to flow745_migration");
      await tx.unsafe(`create table ui_layout (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(), created_by uuid, updated_by uuid, archived_at timestamptz,
        page_key text not null unique, layout jsonb not null)`);
      const json = (doc: unknown) => `'${JSON.stringify(doc).replace(/'/g, "''")}'::jsonb`;
      // A saved Roles page already exists: it is left as it is.
      await tx.unsafe(`insert into ui_layout (page_key, layout) values ('settings.company', ${json(company)}),
        ('settings.staff', ${json(staff)}), ('settings.roles', '{"version":8,"blocks":[]}'::jsonb)`);
      for (const statement of statements) await tx.unsafe(statement);
      const layouts = await tx.unsafe(`select page_key, layout from ui_layout order by page_key`);
      await tx.unsafe("drop schema flow745_migration cascade");
      return layouts;
    });
    const byKey = Object.fromEntries(result.map((row) => [row.page_key as string, row.layout as Record<string, unknown>]));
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
});
