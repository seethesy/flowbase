import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Every record says how it started. Upgrading sorts the records saved as
// "manual": one that New lead made keeps it, every other one becomes Added in
// app. The rows are the single pipeline's, so the upgrade stops right after
// the migration that sorts them. Synthetic rows only.
const BACKFILL = "_event_origin_backfill";
const id = (n: number) => `d8100000-0000-4000-8000-${String(n).padStart(12, "0")}`;

it("makes a manual record that New lead did not make Added in app and keeps a New lead manual", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `origin_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-origin-"));
  let client: ReturnType<typeof postgres> | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1, onnotice: () => undefined });
    const db = drizzle(client);
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const backfill = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith(BACKFILL));
    expect(backfill).toBeGreaterThan(0);
    const until = journal.entries.slice(0, backfill + 1);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: until.slice(0, backfill) }));
    for (const entry of until) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    const ids = { newLead: id(1), oldEvent: id(2), oneOffImport: id(3), beoImport: id(4), collected: id(5) };
    await client`insert into events (id, title, starts_at, channel) values
      (${ids.newLead}, 'Caller', now(), 'manual'),
      (${ids.oldEvent}, 'Old event', now(), 'manual'),
      (${ids.oneOffImport}, 'Written by a one-off import', now(), 'manual'),
      (${ids.beoImport}, 'From a BEO file', now(), 'import'),
      (${ids.collected}, 'From the website form', now(), 'collector')`;
    // New lead logs its record as a lead; New event logs an event. A one-off
    // import wrote no history at all.
    await client`insert into audit_log (entity_type, entity_id, action, changes) values
      ('lead', ${ids.newLead}, 'create', '{}'::jsonb),
      ('event', ${ids.oldEvent}, 'create', '{}'::jsonb),
      ('lead', ${ids.oldEvent}, 'update', '{}'::jsonb)`;

    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: until }));
    await migrate(db, { migrationsFolder: folder });

    const rows = await client<{ id: string; channel: string }[]>`select id, channel from events`;
    expect(Object.fromEntries(rows.map((row) => [row.id, row.channel]))).toEqual({
      [ids.newLead]: "manual",
      [ids.oldEvent]: "app",
      [ids.oneOffImport]: "app",
      [ids.beoImport]: "import",
      [ids.collected]: "collector",
    });
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
