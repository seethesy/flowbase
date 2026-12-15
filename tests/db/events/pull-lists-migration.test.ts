import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Pull list groups become lists (Kitchen equipment and custom groups
// to Rental, Decor and Supplies to Misc) and the single puller becomes a Rental
// puller. Bar plan item lines become items just for the event on its
// Drinks card; tier lines are dropped. Synthetic rows only.
it("moves pull list groups to lists, the puller to Rental, and bar plan items to the Drinks card", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `pull_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-pull-"));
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
    const move = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_flow_483_489_event_cards_drinks_pull_lists"));
    expect(move).toBeGreaterThan(0);
    const before = journal.entries.slice(0, move);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const ids = {
      user: "d4890000-0000-4000-8000-000000000001",
      event: "d4890000-0000-4000-8000-000000000002",
      list: "d4890000-0000-4000-8000-000000000003",
      vodka: "d4890000-0000-4000-8000-000000000004",
      lime: "d4890000-0000-4000-8000-000000000005",
      custom: "d4890000-0000-4000-8000-000000000006",
    };
    await client`insert into users (id, email, role, mobile, name) values (${ids.user}, 'puller@upgrade.example', 'staff', '555-0100', 'Synthetic puller')`;
    await client`insert into events (id, title, starts_at, guest_count, servings_count) values (${ids.event}, 'Synthetic gala', now(), 50, 40)`;
    await client`insert into pull_lists (id, event_id, puller_id) values (${ids.list}, ${ids.event}, ${ids.user})`;
    await client`insert into pull_list_lines (pull_list_id, line_group, name) values
      (${ids.list}, 'kitchen_equipment', 'Synthetic chafer'),
      (${ids.list}, ${ids.custom}, 'Synthetic linen'),
      (${ids.list}, 'decor', 'Synthetic vase'),
      (${ids.list}, 'supplies', 'Synthetic napkin')`;
    await client`insert into bar_inventory_items (id, kind, subtype, name) values
      (${ids.vodka}, 'consumable', 'bar', 'Synthetic vodka'), (${ids.lime}, 'consumable', 'bar', 'Synthetic limes')`;
    await client`insert into event_requirements (event_id, item_id, basis, quantity, source) values
      (${ids.event}, ${ids.vodka}, 'fixed', 6, 'bar'), (${ids.event}, ${ids.lime}, 'per_guest', 0.25, 'bar')`;
    await client`insert into event_bar_tiers (event_id, category, tier, quantity) values (${ids.event}, 'Liquor', 'rail', 12)`;

    await migrate(db, { migrationsFolder: "drizzle" });

    const lines = await client<{ name: string; line_group: string }[]>`select name, line_group from pull_list_lines order by name`;
    expect(lines.map((line) => [line.name, line.line_group])).toEqual([
      ["Synthetic chafer", "rental"],
      ["Synthetic linen", "rental"],
      ["Synthetic napkin", "misc"],
      ["Synthetic vase", "misc"],
    ]);
    expect(await client`select pull_list_id, list, user_id from pull_list_pullers`).toEqual([
      { pull_list_id: ids.list, list: "rental", user_id: ids.user },
    ]);
    // Per guest worked out for the servings (40 × 0.25 = 10), whole units.
    const [drinks] = await client<{ value: { packages: unknown[]; extras: { itemId: string; quantity: number }[] } }[]>`select value from event_drinks`;
    expect(drinks.value.packages).toEqual([]);
    expect([...drinks.value.extras].sort((a, b) => a.itemId.localeCompare(b.itemId))).toEqual([
      { itemId: ids.vodka, quantity: 6 },
      { itemId: ids.lime, quantity: 10 },
    ].sort((a, b) => a.itemId.localeCompare(b.itemId)));
    const needs = await client<{ item_id: string; basis: string; quantity: string }[]>`select item_id, basis, quantity from event_requirements where archived_at is null order by item_id`;
    expect(needs.every((row) => row.basis === "fixed")).toBe(true);
    expect((await client`select id from event_bar_tiers where archived_at is null`).length).toBe(0);
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
