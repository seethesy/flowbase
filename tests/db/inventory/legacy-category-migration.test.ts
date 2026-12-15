import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Migration 0164 makes an item's old free-text category its
// Category where it has none or only its list's catch-all (Ingredient, Supply,
// Services), adding the Category when missing. Bar items and items with a real
// Category keep theirs. Synthetic rows only.
it("turns a legacy category into the item's Category", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `legacy_category_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-legacy-category-"));
  let client: ReturnType<typeof postgres> | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1 });
    const db = drizzle(client);
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const at = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_flow_728_legacy_category"));
    expect(at).toBeGreaterThan(0);
    const before = journal.entries.slice(0, at);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const categoryId = async (kind: string, name: string) =>
      (await client!<{ id: string }[]>`select id from inventory_categories where kind = ${kind} and name = ${name} and archived_at is null`)[0].id;
    const ingredient = await categoryId("ingredient", "Ingredient");
    const supply = await categoryId("supply", "Supply");
    const linen = await categoryId("rental", "Linen");
    const [dairy] = await client<{ id: string }[]>`insert into inventory_categories (kind, name) values ('ingredient', 'Dairy') returning id`;
    const [catchAllType] = await client<{ id: string }[]>`insert into inventory_types (category_id, name) values (${ingredient}, 'Synthetic type') returning id`;

    const ids = {
      sauce: "d7280000-0000-4000-8000-000000000001",
      sauce2: "d7280000-0000-4000-8000-000000000002",
      dairy: "d7280000-0000-4000-8000-000000000003",
      blank: "d7280000-0000-4000-8000-000000000004",
      chosen: "d7280000-0000-4000-8000-000000000005",
      none: "d7280000-0000-4000-8000-000000000006",
      supply: "d7280000-0000-4000-8000-000000000007",
      rental: "d7280000-0000-4000-8000-000000000008",
      bar: "d7280000-0000-4000-8000-000000000009",
    };
    await client`insert into kitchen_ingredients (id, kind, subtype, name, category, category_id, type_id) values
      (${ids.sauce}, 'consumable', 'ingredient', 'Synthetic aioli', 'Sauce', ${ingredient}, ${catchAllType.id}),
      (${ids.sauce2}, 'consumable', 'ingredient', 'Synthetic pesto', ' Sauce ', ${ingredient}, null),
      (${ids.dairy}, 'consumable', 'ingredient', 'Synthetic cream', 'dairy', null, null),
      (${ids.blank}, 'consumable', 'ingredient', 'Synthetic salt', '', ${ingredient}, null),
      (${ids.chosen}, 'consumable', 'ingredient', 'Synthetic butter', 'Fats', ${dairy.id}, null)`;
    await client`insert into master_inventory_items (id, kind, subtype, name, item, category, category_id) values
      (${ids.none}, 'rental', 'linen', 'Synthetic runner', 'Synthetic runner', 'Table runners', null),
      (${ids.supply}, 'consumable', 'supply', 'Synthetic foil', 'Synthetic foil', 'Wraps', ${supply}),
      (${ids.rental}, 'rental', 'linen', 'Synthetic napkin', 'Synthetic napkin', 'Napkins', ${linen})`;
    const bar = await categoryId("bar", "Bar");
    await client`insert into bar_inventory_items (id, kind, subtype, name, category, category_id) values
      (${ids.bar}, 'consumable', 'bar', 'Synthetic gin', 'Liquor', ${bar})`;

    await migrate(db, { migrationsFolder: "drizzle" });

    const rows = await client<{ id: string; category: string; kind: string | null; name: string | null; type_id: string | null }[]>`
      select item.id, item.category, c.kind, c.name, item.type_id
      from all_inventory_items item left join inventory_categories c on c.id = item.category_id`;
    const of = (id: string) => rows.find((row) => row.id === id)!;
    // A catch-all Category gives way to the legacy one, added once for both
    // spellings; its Type went with the old Category.
    expect(of(ids.sauce)).toMatchObject({ kind: "ingredient", name: "Sauce", type_id: null, category: "Sauce" });
    expect(of(ids.sauce2)).toMatchObject({ kind: "ingredient", name: "Sauce" });
    // No Category: the existing one of that name, whatever its case.
    expect(of(ids.dairy)).toMatchObject({ kind: "ingredient", name: "Dairy" });
    // Nothing to copy, or a Category already chosen: unchanged.
    expect(of(ids.blank)).toMatchObject({ kind: "ingredient", name: "Ingredient" });
    expect(of(ids.chosen)).toMatchObject({ kind: "ingredient", name: "Dairy", category: "Fats" });
    // Master items: by their classification kind.
    expect(of(ids.none)).toMatchObject({ kind: "rental", name: "Table runners" });
    expect(of(ids.supply)).toMatchObject({ kind: "supply", name: "Wraps" });
    expect(of(ids.rental)).toMatchObject({ kind: "rental", name: "Linen" });
    // Bar keeps its Bar category text and its Category.
    expect(of(ids.bar)).toMatchObject({ kind: "bar", name: "Bar", category: "Liquor" });
    const sauces = await client`select id from inventory_categories where kind = 'ingredient' and lower(name) = 'sauce'`;
    expect(sauces).toHaveLength(1);
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
