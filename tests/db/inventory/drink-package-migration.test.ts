import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// Migration 0128 gives existing drink packages a type and keeps
// their per-guest price. Its statements run against a scratch schema holding
// the tables as they were before it (synthetic rows only), so the real,
// already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(new URL("../../../drizzle/0128_flow_514_drink_package_pricing.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);

describe("drink package migration", () => {
  it("keeps each per-guest price and marks a package alcoholic when a line is an alcohol item", async () => {
    const wine = "51400000-0000-4000-8000-000000000001";
    const soda = "51400000-0000-4000-8000-000000000002";
    const rows = await client.begin(async (tx) => {
      await tx.unsafe("create schema flow514_migration");
      await tx.unsafe("set local search_path to flow514_migration");
      await tx.unsafe(`create table bar_inventory_items (id uuid primary key, category text not null default '')`);
      await tx.unsafe(`create table drink_packages (id uuid primary key, name text not null, lines jsonb not null default '[]', price_per_guest_cents integer)`);
      await tx.unsafe(`insert into bar_inventory_items values ('${wine}', 'Wine'), ('${soda}', 'Soft drinks')`);
      await tx.unsafe(`insert into drink_packages values
        ('51400000-0000-4000-8000-0000000000a1', 'Synthetic house wine', '[{"itemId":"${soda}"},{"itemId":"${wine}"}]', 1200),
        ('51400000-0000-4000-8000-0000000000a2', 'Synthetic mocktails', '[{"itemId":"${soda}"}]', null),
        ('51400000-0000-4000-8000-0000000000a3', 'Synthetic empty', '[]', 500)`);
      for (const statement of statements) await tx.unsafe(statement);
      const result = await tx.unsafe(`select name, type, pricing from drink_packages order by name`);
      await tx.unsafe("drop schema flow514_migration cascade");
      return result;
    });
    expect(rows.map((row) => ({ ...row }))).toEqual([
      { name: "Synthetic empty", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: 500 } },
      { name: "Synthetic house wine", type: "alcoholic", pricing: { mode: "per_guest", priceCents: 1200 } },
      { name: "Synthetic mocktails", type: "non_alcoholic", pricing: { mode: "per_guest", priceCents: null } },
    ]);
  });
});
