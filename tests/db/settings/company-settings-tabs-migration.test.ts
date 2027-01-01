import { readdirSync, readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import postgres from "postgres";

// The migration that gives a saved sidebar Company settings' four tabs. Its
// statements run against a scratch schema holding the four tables they touch
// (invented rows only), so the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(`drizzle/${readdirSync("drizzle").find((name) => name.endsWith("_company_settings_tabs.sql"))}`, "utf8")
  .split("--> statement-breakpoint").map((one) => one.trim()).filter(Boolean);
class Undo extends Error {}

type Tab = { id: string; from?: string; icon?: string; name?: string; removed?: object; custom?: true };
type Heading = { id: string; custom?: true; name?: string; tabs: Tab[] };
type Level = [role: string, area: string, level: string];
type Saved = { groups?: Heading[]; hidden?: Record<string, string[]>; levels?: Level[]; guides?: string[] };
// What the migration makes of one saved sidebar, the roles' hidden tabs and the guides' pages.
async function migrated({ groups = [], hidden = {}, levels = [], guides = [] }: Saved) {
  let after: { groups: Heading[]; hidden: Record<string, string[]>; guides: string[] } | undefined;
  await client.begin(async (tx) => {
    await tx.unsafe("create schema company_settings_tabs");
    await tx.unsafe("set local search_path to company_settings_tabs");
    await tx.unsafe("create table ui_layout (page_key text primary key, layout jsonb not null, updated_at timestamptz not null default now())");
    await tx.unsafe("create table role_nav_hidden (role text primary key, hidden jsonb not null, updated_at timestamptz not null default now())");
    await tx.unsafe("create table role_permissions (role text not null, area text not null, level text not null, archived_at timestamptz)");
    await tx.unsafe("create table help_guides (at serial, path text not null, updated_at timestamptz not null default now())");
    await tx`insert into ui_layout (page_key, layout) values ('app.navigation', ${tx.json({ version: 1, groups })})`;
    for (const [role, keys] of Object.entries(hidden)) await tx`insert into role_nav_hidden (role, hidden) values (${role}, ${tx.json(keys)})`;
    for (const [role, area, level] of levels) await tx`insert into role_permissions (role, area, level) values (${role}, ${area}, ${level})`;
    for (const path of guides) await tx`insert into help_guides (path) values (${path})`;
    for (const statement of statements) await tx.unsafe(statement);
    const [layout] = await tx<{ groups: Heading[] }[]>`select layout->'groups' as groups from ui_layout`;
    const roles = await tx<{ role: string; hidden: string[] }[]>`select role, hidden from role_nav_hidden`;
    const help = await tx<{ path: string }[]>`select path from help_guides order by at`;
    after = { groups: layout.groups, hidden: Object.fromEntries(roles.map((row) => [row.role, row.hidden])), guides: help.map((row) => row.path) };
    throw new Undo();
  }).catch((error: unknown) => { if (!(error instanceof Undo)) throw error; });
  return after!;
}
const gone = { at: "2026-12-01T00:00:00.000Z", by: "Admin" };

it("hides a tab from a role only when every page of it the role can open was hidden", async () => {
  const pages = ["lists", "events", "inventory", "compensation", "company", "templates"].map((tab) => `company-settings.${tab}`);
  const { hidden } = await migrated({
    levels: [["office", "settings_users", "write"], ["payer", "staff_pay", "read"], ["manager", "settings_users", "none"]],
    hidden: {
      admin: ["company-settings.lists", "company-settings.imports", "sales.leads"],
      software_engineer: pages,
      // Writes settings and has no Staff Pay, so Compensation isn't theirs to lose.
      office: ["company-settings.lists", "company-settings.events", "company-settings.inventory", "company-settings.company"],
      payer: ["company-settings.compensation"],
      // Templates is the only page of Company these two open.
      manager: ["company-settings.templates"],
      salesperson: ["company-settings.company"],
      staff: ["sales.leads"],
    },
  });
  expect(hidden).toEqual({
    admin: ["sales.leads"],
    software_engineer: ["company-settings.company", "company-settings.setup"],
    office: ["company-settings.setup"],
    payer: ["company-settings.setup"],
    manager: ["company-settings.company"],
    salesperson: [],
    staff: ["sales.leads"],
  });
});

it("puts Setup where Lists was, and takes the other moved tabs off the sidebar with a heading left empty", async () => {
  const { groups } = await migrated({ groups: [
    { id: "sales", tabs: [{ id: "leads" }, { id: "lists", from: "company-settings", icon: "star", removed: gone }] },
    { id: "tools", custom: true, name: "Tools", tabs: [{ id: "imports", from: "company-settings" }] },
    { id: "company-settings", tabs: [{ id: "company", removed: gone }, { id: "events" }, { id: "mine", custom: true, name: "Mine" }, { id: "history" }, { id: "navigation" }] },
    // Another heading's tab of the same name.
    { id: "inventory", tabs: [{ id: "inventory" }] },
  ] });
  expect(groups).toEqual([
    { id: "sales", tabs: [{ id: "leads" }, { id: "setup", from: "company-settings", icon: "star" }] },
    { id: "company-settings", tabs: [{ id: "company" }, { id: "mine", custom: true, name: "Mine" }, { id: "history" }] },
    { id: "inventory", tabs: [{ id: "inventory" }] },
  ]);
});

it("keeps Setup and Company removed when every page of theirs was", async () => {
  const all = ["company", "templates", "lists", "events", "inventory", "compensation"];
  const { groups } = await migrated({ groups: [{ id: "company-settings", tabs: [...all.map((id) => ({ id, removed: gone })), { id: "staff" }] }] });
  expect(groups).toEqual([{ id: "company-settings", tabs: [{ id: "company", removed: gone }, { id: "setup", removed: gone }, { id: "staff" }] }]);
});

it("changes nothing on a sidebar arranged without Company settings", async () => {
  const groups: Heading[] = [{ id: "sales", tabs: [{ id: "leads" }] }, { id: "blank", custom: true, name: "Blank", tabs: [] }];
  expect((await migrated({ groups })).groups).toEqual(groups);
  expect((await migrated({})).groups).toEqual([]);
});

it("points a help guide at the page's new address", async () => {
  expect((await migrated({ guides: ["/company-settings/lists", "/company-settings/imports", "/company-settings/staff", "/leads"] })).guides)
    .toEqual(["/company-settings/setup?tab=lists", "/developer/imports", "/company-settings/staff", "/leads"]);
});
