import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { marketingTabsHiddenByDefault } from "../../../shared/nav-visibility";

type Sql = ReturnType<typeof postgres>;

// Upgrades a new database to just before the migration whose tag ends with
// `tagEnd`, runs `seed` there, then applies every later migration and returns
// each role's list, and what `read` reads then.
async function upgradeFrom<T = undefined>(tagEnd: string, seed: (client: Sql) => Promise<unknown>, read?: (client: Sql) => Promise<T>) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `nav_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-nav-"));
  let client: Sql | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1 });
    const db = drizzle(client);
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const move = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith(tagEnd));
    expect(move).toBeGreaterThan(0);
    const before = journal.entries.slice(0, move);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });
    await seed(client);
    await migrate(db, { migrationsFolder: "drizzle" });
    const rows = await client<{ role: string; hidden: string[] }[]>`select role, hidden from role_nav_hidden order by role`;
    const hidden: Record<string, string[]> = Object.fromEntries(rows.map((row) => [row.role, row.hidden]));
    return { hidden, read: read ? await read(client) : undefined };
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}

// Sales › Leads and Sales › Proposals moved to the new Leads
// heading, and each role keeps what the Admin hid. Later moves
// run in the same upgrade.
it("moves each role's hidden Sales tabs to the Leads heading", async () => {
  const { hidden } = await upgradeFrom("_flow_328_leads_heading_visibility", (client) => client`insert into role_nav_hidden (role, hidden) values
      ('salesperson', '["sales.proposals", "sales.sales-tracker"]'::jsonb),
      ('staff', '["reports", "sales"]'::jsonb),
      ('kitchen_lead', '["sales.leads", "sales.venues"]'::jsonb),
      ('technical', '["events.beos"]'::jsonb),
      ('sales_manager', '["reports.time-tracking", "reports.operational-reports"]'::jsonb),
      ('part_time_staff', '["reports.time-tracking", "sales.clients"]'::jsonb)`);
  // The Marketing keys (checked below) are left out here.
  const moved = Object.fromEntries(Object.entries(hidden)
    .map(([role, keys]) => [role, keys.filter((key) => !marketingTabsHiddenByDefault.includes(key))])
    .filter(([, keys]) => keys.length));
  expect(moved).toEqual({
    // Clients and Venues became Network, the Sales tracker Analytics.
    kitchen_lead: ["leads.overview", "sales.network"],
    part_time_staff: ["sales.network"],
    sales_manager: ["sales.time-tracking"],
    salesperson: ["leads.proposals", "sales.analytics"],
    // The whole Sales heading was hidden, so the new Leads heading is too.
    staff: ["leads", "sales", "sales.time-tracking"],
    technical: ["leads.beos"],
  });
}, 30_000);

// The Marketing tabs that hold only notes start hidden for every
// role, built-in or custom, with or without a list; nothing a role hid is lost.
it("hides the empty Marketing tabs for every role", async () => {
  const { hidden } = await upgradeFrom("_flow_752_marketing_tabs_hidden", async (client) => {
    await client`insert into roles (key, label, based_on) values ('event_host', 'Event host', 'staff')`;
    await client`insert into role_nav_hidden (role, hidden) values
      ('staff', '["leads", "marketing.seo"]'::jsonb),
      ('marketing', '["sales"]'::jsonb)`;
  });
  const marketing = [...marketingTabsHiddenByDefault].sort();
  // A later migration took Movies and Other Events off every list.
  expect(marketing).toEqual(["marketing.seo", "marketing.socials", "marketing.website"]);
  expect(Object.keys(hidden).sort()).toEqual(["admin", "event_host", "kitchen_lead", "kitchen_staff", "marketing", "part_time_staff",
    "sales_manager", "salesperson", "staff", "technical"]);
  expect(hidden.staff).toEqual(["leads", ...marketing]);
  expect(hidden.marketing).toEqual([...marketing, "sales"]);
  for (const role of ["admin", "event_host", "kitchen_staff", "salesperson"]) expect(hidden[role], role).toEqual(marketing);
}, 30_000);

// Movies and Other Events become one Events tab. Both Notes texts move
// into the Events note, Movies first, each under a line naming its tab; the old
// keys leave every role's list (Events starts visible) and Photos becomes
// Content. An earlier migration already gave every role a list.
it("moves the Movies and Other Events notes into Events and renames the tabs", async () => {
  const { hidden, read } = await upgradeFrom("_flow_779_area_note_keys", async (client) => {
    await client`insert into area_notes (key, body, updated_at) values
      ('marketing.other-events', 'Pop-up brunch in March.', '2026-12-02T10:00:00Z'),
      ('marketing.movies', 'Friday movie nights: Home Alone.', '2026-12-01T10:00:00Z'),
      ('marketing.seo', 'Refresh keywords.', '2026-12-01T10:00:00Z')`;
    await client`insert into role_nav_hidden (role, hidden) values
      ('staff', '["marketing.movies", "marketing.other-events", "marketing.photos", "sales"]'::jsonb),
      ('marketing', '["marketing.movies"]'::jsonb)
      on conflict (role) do update set hidden = excluded.hidden`;
  }, (client) => client<{ key: string; body: string }[]>`select key, body from area_notes order by key`);
  expect(read).toEqual([
    { key: "marketing.events", body: "From the Movies tab:\nFriday movie nights: Home Alone.\n\nFrom the Other Events tab:\nPop-up brunch in March." },
    { key: "marketing.seo", body: "Refresh keywords." },
  ]);
  expect(hidden.staff).toEqual(["marketing.content", "sales"]);
  expect(hidden.marketing).toEqual([]);
}, 30_000);

it("makes no Events note when the old notes are empty", async () => {
  const { read } = await upgradeFrom("_flow_779_area_note_keys", (client) =>
    client`insert into area_notes (key, body) values ('marketing.movies', '  '), ('marketing.other-events', 'Only this one.')`,
  (client) => client<{ key: string; body: string }[]>`select key, body from area_notes order by key`);
  expect(read).toEqual([{ key: "marketing.events", body: "From the Other Events tab:\nOnly this one." }]);
}, 30_000);
