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

// What hiding only the former Leads heading, or only Sales, comes to under one
// Sales heading.
const leadsPages = ["sales.beos", "sales.contracts", "sales.leads", "sales.payment", "sales.proposals"];
const salesPages = ["sales.analytics", "sales.invoices", "sales.network", "sales.overview", "sales.past-events", "sales.pipeline", "sales.pricing", "sales.time-tracking"];

// Every Sales tab a role had hidden stays hidden through the moves to a Leads
// heading and back under Sales, all run in one upgrade.
it("keeps each role's hidden Sales tabs hidden through every later move", async () => {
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
    kitchen_lead: ["sales.leads", "sales.network"],
    part_time_staff: ["sales.network"],
    sales_manager: ["sales.time-tracking"],
    salesperson: ["sales.analytics", "sales.proposals"],
    // The whole Sales heading was hidden, and still is.
    staff: ["sales", "sales.time-tracking"],
    technical: ["sales.beos"],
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
    "sales_manager", "salesperson", "software_engineer", "staff", "technical"]);
  // Only the Leads heading, or only Sales, was hidden: its pages are, one by one.
  expect(hidden.staff).toEqual([...marketing, ...leadsPages]);
  expect(hidden.marketing).toEqual([...marketing, ...salesPages]);
  for (const role of ["admin", "event_host", "kitchen_staff", "salesperson", "software_engineer"]) expect(hidden[role], role).toEqual(marketing);
}, 30_000);

// The Software Engineer role arrives with Admin's sidebar and calendar default.
// A role an Admin had made under the same key keeps its people, levels and
// sidebar under a key of its own, in the saved lists of roles too.
it("adds Software Engineer beside a custom role that had its key, changing nobody's access", async () => {
  const { hidden, read } = await upgradeFrom("_flow_1015_software_engineer_role", async (client) => {
    await client`insert into roles (id, key, label, based_on, sort_order) values
      ('0fab1015-0000-4000-8000-000000000001', 'software_engineer', 'Software engineer', 'technical', 40)`;
    await client`insert into users (email, name, role, mobile, status) values
      ('mine@upgrade.example', 'Synthetic Person', 'software_engineer', '2025550100', 'active'),
      ('admin@upgrade.example', 'Synthetic Admin', 'admin', '2025550101', 'active')`;
    await client`insert into role_permissions (role, area, level) values ('software_engineer', 'leads', 'none')`;
    await client`insert into role_nav_hidden (role, hidden) values ('software_engineer', '["kitchen"]'::jsonb), ('admin', '["marketing.seo"]'::jsonb)
      on conflict (role) do update set hidden = excluded.hidden`;
    await client`insert into calendar_views (role, filter) values ('admin', '{"view":"week"}'::jsonb)`;
    await client`insert into ui_layout (page_key, layout) values
      ('dashboard.home', '{"version":3,"blocks":[{"id":"events","visibleTo":["admin","software_engineer"]},{"id":"tasks","visibleTo":["staff"]}]}'::jsonb)`;
  }, async (client) => ({
    roles: await client`select key, label, built_in, based_on, sort_order from roles where key like 'software_engineer%' order by sort_order`,
    people: await client`select email, role from users order by email`,
    levels: await client`select role, area, level from role_permissions where role like 'software_engineer%'`,
    views: await client`select role, filter from calendar_views where role = 'software_engineer'`,
    layout: await client`select layout->'blocks'->0->'visibleTo' as first, layout->'blocks'->1->'visibleTo' as second from ui_layout where page_key = 'dashboard.home'`,
  }));
  const own = "software_engineer_0fab1015";
  expect(read!.roles.map((row) => ({ ...row }))).toEqual([
    { key: own, label: "Software engineer", built_in: false, based_on: "technical", sort_order: 40 },
    { key: "software_engineer", label: "Software Engineer", built_in: true, based_on: "admin", sort_order: 41 },
  ]);
  expect(read!.people.map((row) => row.role)).toEqual(["admin", own]);
  expect(read!.levels.map((row) => ({ ...row }))).toEqual([{ role: own, area: "leads", level: "none" }]);
  expect(hidden[own]).toEqual(["kitchen"]);
  expect(hidden.software_engineer).toEqual(hidden.admin);
  expect(read!.views.map((row) => ({ ...row }))).toEqual([{ role: "software_engineer", filter: { view: "week" } }]);
  expect(read!.layout.map((row) => ({ ...row }))).toEqual([{ first: ["admin", own], second: ["staff"] }]);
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
  expect(hidden.staff).toEqual(["marketing.content", ...salesPages]);
  expect(hidden.marketing).toEqual([]);
}, 30_000);

it("makes no Events note when the old notes are empty", async () => {
  const { read } = await upgradeFrom("_flow_779_area_note_keys", (client) =>
    client`insert into area_notes (key, body) values ('marketing.movies', '  '), ('marketing.other-events', 'Only this one.')`,
  (client) => client<{ key: string; body: string }[]>`select key, body from area_notes order by key`);
  expect(read).toEqual([{ key: "marketing.events", body: "From the Other Events tab:\nOnly this one." }]);
}, 30_000);

// The Leads heading joins Sales. The arrangement an Admin saved comes along: a
// renamed tab, a hidden one, icons, and tabs of their own under either heading.
const removal = { at: "2026-12-01T06:00:00.000Z", by: "admin" };
const arrangement = {
  version: 1,
  groups: [
    { id: "dashboard", tabs: [{ id: "overview" }, { id: "tasks" }] },
    { id: "leads", icon: "star", tabs: [
      { id: "proposals", icon: "receipt" },
      { id: "overview" },
      { id: "run-sheets", custom: true, name: "Run sheets" },
      { id: "payment", removed: removal },
      { id: "production", from: "events" },
      { id: "beos" },
    ] },
    { id: "events", tabs: [{ id: "overview" }, { id: "contracts", from: "leads" }, { id: "pricing", from: "sales" }] },
    { id: "sales", icon: "wallet", tabs: [
      { id: "time-tracking" },
      { id: "overview" },
      { id: "run-sheets", custom: true, name: "Sales run sheets" },
      { id: "pipeline" },
    ] },
  ],
};
const json = (value: unknown) => `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
it("brings the saved arrangement, own pages and hidden tabs of Leads under Sales", async () => {
  const { hidden, read } = await upgradeFrom("_flow_989_sales_heading", async (client) => {
    // Inline, so each document is stored as an object. Synthetic data only.
    await client.unsafe(`insert into ui_layout (page_key, layout) values
      ('app.navigation', ${json(arrangement)}),
      ('custom.leads.run-sheets', ${json({ version: 8, blocks: [] })}),
      ('custom.sales.run-sheets', ${json({ version: 8, blocks: [{ kind: "button", id: "b1", link: { page: "/leads/p/run-sheets" } }] })})
      on conflict (page_key) do update set layout = excluded.layout`);
    await client`insert into ui_copy (key, text) values ('nav.proposals', 'Quotes'), ('nav.leads', 'Enquiries'), ('page-header.custom.leads.run-sheets.title', 'Run sheets')`;
    await client.unsafe(`insert into notes_docs (title, content, source) values ('Loading notes', '{"type":"doc"}'::jsonb, 'custom.leads.run-sheets:note-1')`);
    await client`insert into help_guides (title, area, path) values ('Read a run sheet', 'Leads', '/leads/p/run-sheets')`;
    await client`insert into role_nav_hidden (role, hidden) values
      ('staff', '["leads.overview", "leads.run-sheets", "sales.run-sheets"]'::jsonb),
      ('marketing', '["leads"]'::jsonb),
      ('salesperson', '["leads", "sales"]'::jsonb),
      ('technical', '["events.beos"]'::jsonb)
      on conflict (role) do update set hidden = excluded.hidden`;
  }, async (client) => ({
    layouts: Object.fromEntries((await client<{ page_key: string; layout: unknown }[]>`select page_key, layout from ui_layout where page_key = 'app.navigation' or page_key like 'custom.%'`)
      .map((row) => [row.page_key, row.layout])),
    copy: (await client<{ key: string; text: string }[]>`select key, text from ui_copy where key like 'nav.%' or key like 'page-header.custom.%' order by key`).map((row) => `${row.key}: ${row.text}`),
    notes: (await client<{ source: string }[]>`select source from notes_docs where source like 'custom.%'`).map((row) => row.source),
    guides: (await client<{ path: string }[]>`select path from help_guides where path like '%/p/%'`).map((row) => row.path),
  }));
  expect(read!.layouts["app.navigation"]).toEqual({
    version: 1,
    groups: [
      arrangement.groups[0],
      // Where Leads was: the five in order, then what the Admin added.
      { id: "sales", icon: "wallet", tabs: [
        { id: "pipeline" },
        { id: "leads", icon: "star" },
        { id: "proposals", icon: "receipt" },
        { id: "invoices" },
        { id: "time-tracking" },
        { id: "run-sheets-2", custom: true, name: "Run sheets" },
        { id: "payment", removed: removal },
        { id: "production", from: "events" },
        { id: "run-sheets", custom: true, name: "Sales run sheets" },
      ] },
      { id: "events", tabs: [{ id: "overview" }, { id: "contracts", from: "sales" }, { id: "pricing", from: "sales" }] },
    ],
  });
  // Sales already had a Run sheets page, so the one from Leads gets a number.
  expect(Object.keys(read!.layouts).sort()).toEqual(["app.navigation", "custom.sales.run-sheets", "custom.sales.run-sheets-2"]);
  expect(JSON.stringify(read!.layouts["custom.sales.run-sheets"])).toContain('"page":"/sales/p/run-sheets-2"');
  // A renamed built-in tab keeps its name.
  expect(read!.copy).toEqual(["nav.leads: Enquiries", "nav.proposals: Quotes", "page-header.custom.sales.run-sheets-2.title: Run sheets"]);
  expect(read!.notes).toEqual(["custom.sales.run-sheets-2:note-1"]);
  expect(read!.guides).toEqual(["/sales/p/run-sheets-2"]);
  expect(hidden.staff).toEqual(["sales.leads", "sales.run-sheets", "sales.run-sheets-2"]);
  // The tabs the hidden Leads heading held, and none that sat under Sales.
  expect(hidden.marketing).toEqual(["events.production", "sales.beos", "sales.leads", "sales.payment", "sales.proposals", "sales.run-sheets-2"]);
  expect(hidden.salesperson).toEqual(["sales"]);
  expect(hidden.technical).toEqual(["events.beos"]);
}, 30_000);

it("adds no arrangement where none was saved", async () => {
  const { read } = await upgradeFrom("_flow_989_sales_heading", async () => undefined,
    (client) => client`select 1 from ui_layout where page_key = 'app.navigation'`);
  expect(read).toHaveLength(0);
}, 30_000);

// Connections and App analytics left Company settings for Developer, which no
// role's list and no arrangement names. A layout saved for either page stays.
it("takes Connections and App analytics off every list and out of the arrangement", async () => {
  const analytics = { version: 8, blocks: [{ kind: "text", id: "how-to-read", text: "Synthetic note" }] };
  const { hidden, read } = await upgradeFrom("_flow_1016_developer_tabs", async (client) => {
    await client.unsafe(`insert into ui_layout (page_key, layout) values
      ('app.navigation', ${json({ version: 1, groups: [
        { id: "company-settings", tabs: [{ id: "history" }, { id: "connections", icon: "star" }, { id: "company" }, { id: "app-analytics" },
          // Tabs of the Admin's own that only share the names.
          { id: "connections-list", custom: true, name: "Connections list" }] },
        { id: "team-tools", custom: true, name: "Team tools", tabs: [{ id: "connections", from: "company-settings" }, { id: "tasks", from: "dashboard" }] },
        { id: "upkeep", custom: true, name: "Upkeep", tabs: [{ id: "app-analytics", from: "company-settings" }] },
      ] })}),
      ('settings.analytics', ${json(analytics)})
      on conflict (page_key) do update set layout = excluded.layout`);
    await client`insert into role_nav_hidden (role, hidden) values
      ('admin', '["company-settings.app-analytics", "company-settings.connections", "marketing.seo"]'::jsonb),
      ('technical', '["company-settings"]'::jsonb),
      ('software_engineer', '["company-settings.connections"]'::jsonb)
      on conflict (role) do update set hidden = excluded.hidden`;
  }, async (client) => Object.fromEntries((await client<{ page_key: string; layout: unknown }[]>`
    select page_key, layout from ui_layout where page_key in ('app.navigation', 'settings.analytics')`).map((row) => [row.page_key, row.layout])));
  expect(hidden.admin).toEqual(["marketing.seo"]);
  expect(hidden.technical).toEqual(["company-settings"]);
  expect(hidden.software_engineer).toEqual([]);
  expect(read!["app.navigation"]).toEqual({ version: 1, groups: [
    { id: "company-settings", tabs: [{ id: "history" }, { id: "company" }, { id: "connections-list", custom: true, name: "Connections list" }] },
    // A heading left with no tab goes: one needs a tab.
    { id: "team-tools", custom: true, name: "Team tools", tabs: [{ id: "tasks", from: "dashboard" }] },
  ] });
  expect(read!["settings.analytics"]).toEqual(analytics);
});

// A saved arrangement would otherwise show a heading it doesn't name last.
it("puts Analytics before Company settings in a saved arrangement", async () => {
  const groups = [{ id: "sales", tabs: [{ id: "leads" }] }, { id: "company-settings", tabs: [] }, { id: "ours", custom: true, name: "Ours", tabs: [] }];
  const { read } = await upgradeFrom("_flow_1102_analytics",
    (client) => client.unsafe(`insert into ui_layout (page_key, layout) values ('app.navigation', ${json({ version: 1, groups })})`),
    (client) => client<{ layout: { groups: unknown[] } }[]>`select layout from ui_layout where page_key = 'app.navigation'`);
  expect(read![0].layout.groups).toEqual([groups[0], { id: "analytics", tabs: [] }, groups[1], groups[2]]);
}, 30_000);

// Inventory's photos became a card on its page. Each keeps the gallery it was
// uploaded to, who added it, its date and its caption, and Bar Inventory starts empty.
it("leaves every photo in Inventory's gallery as its Photos tab goes, and Bar Inventory's empty", async () => {
  const uploader = "0fab0944-0000-4000-8000-000000000001";
  const photos = (client: Sql) => client<Record<string, unknown>[]>`
    select id, "group", caption, photo_date, created_by, created_at, updated_at, variants from attachments order by file_name`;
  let before: Record<string, unknown>[] = [];
  const { hidden, read } = await upgradeFrom("_inventory_photos_card", async (client) => {
    await client`insert into users (id, email, name, role, mobile, status) values (${uploader}, 'photos@upgrade.example', 'Synthetic Person', 'staff', '2025550102', 'active')`;
    await client.unsafe(`insert into attachments (record_type, record_id, "group", file_name, caption, photo_date, doc_type, status, created_by, created_at, variants) values
      ('document', gen_random_uuid(), 'inventory', 'a.jpg', 'Back shelf', '2026-11-02', 'photo', 'ready', '${uploader}', '2026-11-03T15:00:00Z', ${json([{ name: "display", key: "synthetic/a.jpg", contentType: "image/jpeg", size: 10 }])}),
      ('document', gen_random_uuid(), 'inventory', 'b.jpg', '', null, 'photo', 'ready', '${uploader}', '2026-11-04T15:00:00Z', ${json([])}),
      ('document', gen_random_uuid(), 'kitchen', 'c.jpg', 'Walk-in', null, 'photo', 'ready', '${uploader}', '2026-11-05T15:00:00Z', ${json([])})`);
    before = [...await photos(client)];
    await client.unsafe(`insert into ui_layout (page_key, layout) values ('app.navigation', ${json({ version: 1, groups: [
      { id: "inventory", tabs: [{ id: "inventory" }, { id: "photos", icon: "star" }, { id: "bar" }] },
      { id: "kitchen", tabs: [{ id: "photos" }] },
      { id: "pictures", custom: true, name: "Pictures", tabs: [{ id: "photos", from: "inventory" }] },
    ] })}) on conflict (page_key) do update set layout = excluded.layout`);
    await client`insert into role_nav_hidden (role, hidden) values ('staff', '["inventory.bar", "inventory.photos", "kitchen.photos"]'::jsonb)
      on conflict (role) do update set hidden = excluded.hidden`;
    await client.unsafe(`insert into dashboard_layouts (user_id, layout) values ('${uploader}', ${json({ columns: [["events", "inventory.photos/gallery"], ["kitchen.photos/gallery"]], hidden: [] })})`);
  }, async (client) => ({
    photos: [...await photos(client)],
    nav: (await client<{ layout: unknown }[]>`select layout from ui_layout where page_key = 'app.navigation'`)[0].layout,
    dashboard: (await client<{ layout: unknown }[]>`select layout from dashboard_layouts`)[0].layout,
  }));
  expect(read!.photos).toHaveLength(3);
  expect(read!.photos).toEqual(before);
  expect(read!.photos.map((photo) => photo.group)).toEqual(["inventory", "inventory", "kitchen"]);
  expect(hidden.staff).toEqual(["inventory.bar", "kitchen.photos"]);
  expect(read!.nav).toEqual({ version: 1, groups: [{ id: "inventory", tabs: [{ id: "inventory" }, { id: "bar" }] }, { id: "kitchen", tabs: [{ id: "photos" }] }] });
  expect(read!.dashboard).toEqual({ columns: [["events", "inventory.list/photos"], ["kitchen.photos/gallery"]], hidden: [] });
}, 30_000);
