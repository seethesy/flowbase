import { afterAll, beforeAll, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import { marketing } from "./list-cpu/marketing";
import type { Portion } from "./list-cpu/portion";
import { sales } from "./list-cpu/sales";
import { salesTracker } from "./list-cpu/sales-tracker";

// With 2,000 items and 600 events seeded, the median CPU of one
// list call (one page, through the HTTP handler so JSON encoding counts) stays
// under 30 ms in CI (the Workers Free limit is 10 ms; the margin absorbs slower
// shared CI runners). Measured in Node, which runs the same V8 as workerd; CPU
// time excludes time spent waiting on Postgres.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const admin: Actor = {
  userId: "e0000000-0000-4000-8000-000000000002",
  role: "admin",
};
const app = createApp({ withDb, resolveActor: async () => admin });
const BUDGET_MS = 30;
// The lists screens load whole, in portions.
const portionSets = [sales, marketing, salesTracker];
const portions = portionSets.flatMap((set) => set.portions);
const withLimit = (path: string, limit: number) => `${path}${path.includes("?") ? "&" : "?"}limit=${limit}`;

// A Worker isolate serves many requests, so only warm calls are measured: the
// first ones pay for compiling the handler, as they do once per isolate.
async function medianCpuMs(path: string, warm = 10, runs = 21) {
  for (let i = 0; i < warm; i += 1) await (await app.request(path, {}, env)).text();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = process.cpuUsage();
    const response = await app.request(path, {}, env);
    await response.text();
    const used = process.cpuUsage(start);
    expect(response.status).toBe(200);
    samples.push((used.user + used.system) / 1000);
  }
  samples.sort((a, b) => a - b);
  return { median: samples[Math.floor(samples.length / 2)], samples };
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.execute(
    sql`truncate table attachments, communications, marketing_orders, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, stock_count_lines, stock_counts, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_rental_details, inventory_service_details, master_inventory_items, bar_inventory_items, kitchen_ingredients, ingest_receipts, jobs cascade`,
  );
  const [section] = await db.execute<{ id: string }>(
    sql`select id from inventory_locations where kind = 'storage' and archived_at is null limit 1`,
  );
  // 2,000 items: half ingredients (Kitchen Ingredients) with details and
  // stock, the rest rentals (Master inventory).
  await db.execute(sql`
    insert into kitchen_ingredients (kind, subtype, name, unit, "group", code)
    select 'consumable', 'ingredient', 'Item ' || lpad(n::text, 4, '0'), 'each', 'Group ' || (n % 20), 'C' || n
    from generate_series(2, 2000, 2) as n
  `);
  await db.execute(sql`
    insert into master_inventory_items (kind, subtype, name, unit, "group", code)
    select 'rental', 'equipment', 'Item ' || lpad(n::text, 4, '0'), 'each', 'Group ' || (n % 20), 'C' || n
    from generate_series(1, 2000, 2) as n
  `);
  await db.execute(sql`
    insert into inventory_consumable_details (item_id, purchase_unit, preferred_vendor, par_level, storage_section_id)
    select id, 'case', 'Acme Foods', 10, ${section.id} from kitchen_ingredients
  `);
  await db.execute(sql`
    insert into inventory_rental_details (item_id, price_cents)
    select id, 1500 from master_inventory_items where kind = 'rental'
  `);
  await db.execute(sql`
    insert into inventory_stock (item_id, section_id, quantity)
    select id, ${section.id}, 25 from kitchen_ingredients
  `);
  // 500 clients with a contact each, and 600 events across two years.
  await db.execute(sql`
    insert into clients (name, kind)
    select 'Client ' || lpad(n::text, 3, '0'), 'organization' from generate_series(1, 500) as n
  `);
  await db.execute(sql`
    insert into client_contacts (client_id, name, role, email)
    select id, 'Contact for ' || name, 'primary_poc', 'contact@example.com' from clients
  `);
  await db.execute(sql`
    insert into events (title, client_id, starts_at)
    select 'Event ' || n, (select id from clients order by name offset (n % 500) limit 1),
      now() - interval '365 days' + n * interval '29 hours'
    from generate_series(1, 600) as n
  `);
  for (const { seed } of portionSets) await seed(db);
}, 120_000);
// Leave no generated rows behind: other files count rows by id prefix
// (tests/db/core/seed.test.ts), and random ids can match it.
afterAll(async () => {
  await db.execute(
    sql`truncate table attachments, communications, marketing_orders, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, stock_count_lines, stock_counts, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_rental_details, inventory_service_details, master_inventory_items, bar_inventory_items, kitchen_ingredients, ingest_receipts, jobs cascade`,
  );
  await client.end();
});

const lists: [string, string][] = [
  ["inventory items", "/api/inventory/items"],
  ["ingredients", "/api/inventory/items?list=kitchen&belowPar=false"],
  ["clients", "/api/clients"],
  ["events", "/api/events"],
];

// Shared code (routing, the query builder, the driver) compiles on whichever
// list runs first; warm every list before measuring so the order doesn't matter.
beforeAll(async () => {
  for (const path of [...lists.map(([, path]) => path), ...portions.map(({ path, largest }) => withLimit(path, largest))])
    for (let i = 0; i < 5; i += 1) await (await app.request(path, {}, env)).text();
}, 120_000);

it.each(lists)("lists %s within the CPU budget", async (_name, path) => {
  const { median, samples } = await medianCpuMs(path);
  const report = `median CPU for ${path}: ${median.toFixed(2)} ms (samples: ${samples.map((ms) => ms.toFixed(1)).join(", ")})`;
  console.log(report);
  // The report names the list and its spread, so a CI annotation shows which one is slow.
  expect(median, report).toBeLessThan(BUDGET_MS);
});

// A full portion of each long list, at its largest size. One that no longer fits
// says what a smaller one takes, so its size in shared/list-pages.ts can follow.
// Making its rows is code of the list's own, which is still being compiled after
// ten calls: the list measured first took nearly twice what it took measured last.
const PORTION_WARM_CALLS = 40;
const largestFitting = async ({ path, largest }: Portion, limit: number) => {
  const taken: string[] = [];
  for (const size of [400, 300, 200, 100].filter((each) => each < largest)) {
    const { median } = await medianCpuMs(withLimit(path, size), PORTION_WARM_CALLS);
    taken.push(`${size} rows take ${median.toFixed(2)} ms`);
    if (median < limit) return `${taken.join(", ")}: ${size} fits.`;
  }
  return `${taken.join(", ")}: none fits, so it has to read less for each row.`;
};

it.each(portions)("answers a full portion of $name with room in the CPU budget", async (portion) => {
  const { name, path, largest, share = 2 / 3, counted = (rows) => rows.length } = portion;
  const rows = await (await app.request(withLimit(path, largest), {}, env)).json() as Record<string, unknown>[];
  expect(counted(rows), `${name}: the rows seeded must fill a portion`).toBe(largest);
  const { median } = await medianCpuMs(withLimit(path, largest), PORTION_WARM_CALLS);
  const limit = BUDGET_MS * share;
  const report = `${largest} rows of ${name} take ${median.toFixed(2)} ms, and ${limit} ms is the most a full portion may take.`;
  console.log(report);
  const smaller = median < limit ? "" : await largestFitting(portion, limit);
  expect(median, `${report} ${smaller}`).toBeLessThan(limit);
}, 120_000);
