import { readdirSync, readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import postgres from "postgres";

// The migration that gives a saved sidebar the Compensation heading. Its
// statements run against a scratch schema holding the three tables they touch
// (invented rows only), so the real, already-migrated tables are untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const statements = readFileSync(`drizzle/${readdirSync("drizzle").find((name) => name.endsWith("_compensation_heading.sql"))}`, "utf8")
  .split("--> statement-breakpoint").map((one) => one.trim()).filter(Boolean);
class Undo extends Error {}

type Tab = { id: string; from?: string; icon?: string; removed?: boolean; custom?: object };
type Heading = { id: string; tabs: Tab[] };
type Steps = { path: string; text: string }[];
type Saved = { groups?: Heading[]; hidden?: string[]; guide?: { path: string; steps: Steps } };
// What the migration makes of one saved sidebar, one role's hidden tabs and one guide.
async function migrated({ groups = [], hidden = [], guide = { path: "/tasks", steps: [] } }: Saved) {
  let after: Required<Saved> | undefined;
  await client.begin(async (tx) => {
    await tx.unsafe("create schema compensation_heading");
    await tx.unsafe("set local search_path to compensation_heading");
    await tx.unsafe("create table ui_layout (page_key text primary key, layout jsonb not null, updated_at timestamptz not null default now())");
    await tx.unsafe("create table role_nav_hidden (role text primary key, hidden jsonb not null, updated_at timestamptz not null default now())");
    await tx.unsafe("create table help_guides (path text not null, steps jsonb not null)");
    await tx`insert into ui_layout (page_key, layout) values ('app.navigation', ${tx.json({ version: 1, groups })})`;
    await tx`insert into role_nav_hidden (role, hidden) values ('staff', ${tx.json(hidden)})`;
    await tx`insert into help_guides (path, steps) values (${guide.path}, ${tx.json(guide.steps)})`;
    for (const statement of statements) await tx.unsafe(statement);
    const [layout] = await tx<{ groups: Heading[] }[]>`select layout->'groups' as groups from ui_layout`;
    const [role] = await tx<{ hidden: string[] }[]>`select hidden from role_nav_hidden`;
    const [help] = await tx<{ path: string; steps: Steps }[]>`select path, steps from help_guides`;
    after = { groups: layout.groups, hidden: role.hidden, guide: { path: help.path, steps: help.steps } };
    throw new Undo();
  }).catch((error: unknown) => { if (!(error instanceof Undo)) throw error; });
  return after!;
}

const others: Heading[] = [{ id: "sales", tabs: [{ id: "leads" }] }, { id: "inventory", tabs: [{ id: "items" }] }];
const own: Tab[] = [{ id: "hours" }, { id: "earnings" }, { id: "staff-hours" }];

it("puts Compensation right after Staffing, with Payroll as it was saved", async () => {
  const payroll = { id: "payroll", icon: "wallet", removed: true };
  const { groups } = await migrated({ groups: [others[0], { id: "staffing", tabs: [{ id: "schedule" }, payroll, { id: "sops" }] }, others[1]] });
  expect(groups).toEqual([others[0], { id: "staffing", tabs: [{ id: "schedule" }, { id: "sops" }] }, { id: "compensation", tabs: [...own, payroll] }, others[1]]);
});

it("leaves a Payroll an Admin moved where it is, and other headings' tabs alone", async () => {
  const link = { id: "payroll", custom: { url: "https://example.com" } };
  const { groups } = await migrated({ groups: [{ id: "sales", tabs: [{ id: "payroll", from: "staffing" }, link] }, { id: "staffing", tabs: [] }] });
  expect(groups).toEqual([{ id: "sales", tabs: [{ id: "payroll", from: "compensation" }, link] }, { id: "staffing", tabs: [] }, { id: "compensation", tabs: own }]);
});

it("changes nothing on a sidebar that has the heading already, or none saved", async () => {
  const groups: Heading[] = [{ id: "staffing", tabs: [{ id: "payroll" }] }, { id: "compensation", tabs: [{ id: "earnings" }] }];
  expect((await migrated({ groups })).groups).toEqual(groups);
  expect((await migrated({ groups: others })).groups).toEqual(others);
});

it("keeps Payroll hidden from the roles it was hidden from, and points its help guides at the new address", async () => {
  const after = await migrated({
    hidden: ["staffing.sops", "staffing.payroll"],
    guide: { path: "/staffing/payroll", steps: [{ path: "/staffing/payroll", text: "Open Payroll" }, { path: "/staff", text: "Pick a person" }] },
  });
  expect(after.hidden).toEqual(["staffing.sops", "compensation.payroll"]);
  expect(after.guide).toEqual({ path: "/compensation/payroll", steps: [{ path: "/compensation/payroll", text: "Open Payroll" }, { path: "/staff", text: "Pick a person" }] });
  expect((await migrated({ hidden: ["sales.leads"] })).hidden).toEqual(["sales.leads"]);
});
