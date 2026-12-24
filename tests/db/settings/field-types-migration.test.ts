import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { recordTypeFields } from "../../../shared/field-availability";
import { fieldRegistry } from "../../../shared/fields";

type Sql = ReturnType<typeof postgres>;

// Upgrades a new database to just before the migration whose tag ends with
// `tagEnd`, runs `seed` there, then applies every later migration and returns
// each record type's unavailable fields.
async function upgradeFrom(tagEnd: string, seed: (client: Sql) => Promise<unknown>) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `fields_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-fields-"));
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
    const rows = await client<{ record_type: string; unavailable: string[] }[]>`select record_type, unavailable from field_availability order by record_type`;
    return Object.fromEntries(rows.map((row) => [row.record_type, row.unavailable]));
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}

const keysOf = (type: "lead" | "event") => recordTypeFields(type, fieldRegistry).map((field) => field.key);

// The Event type's hidden fields covered leads too. Each type keeps the ones it has.
it("moves the hidden fields a lead holds to the Lead type and leaves the event's own on Event", async () => {
  const unavailable = await upgradeFrom("_lead_field_availability", (client) => client`insert into field_availability (record_type, unavailable) values
      ('event', '["budget", "dressCode", "guestCount", "message", "source"]'::jsonb),
      ('client', '["notes"]'::jsonb)`);
  // Guests is a field of both, so it stays hidden on both.
  expect(unavailable).toEqual({
    client: ["notes"],
    event: ["dressCode", "guestCount"],
    lead: ["budget", "guestCount", "message", "source"],
  });
  // Every key left is a field of its type, so the next save passes.
  for (const type of ["lead", "event"] as const)
    for (const key of unavailable[type]) expect(keysOf(type), `${type}.${key}`).toContain(key);
}, 60_000);

it("makes no Lead row when nothing was hidden", async () => {
  expect(await upgradeFrom("_lead_field_availability", async () => {})).toEqual({});
}, 60_000);
