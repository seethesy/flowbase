import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { seededEmailTemplates } from "../../../shared/email-templates";

// The starter Clients emails sign off with the Your fields, and "Proposal sent"
// says the proposal is attached: each migration rewrites a seeded row only
// while it is still exactly as seeded.

type Sql = ReturnType<typeof postgres>;
const seed = (key: string) => seededEmailTemplates.find((one) => one.key === key)!;
// The body as seeded while the proposal went out as a link.
const linkedBody = (key: string) => JSON.parse(JSON.stringify(seed(key).body).replaceAll("is attached.", "is ready: {{proposal_link}}"));
// The body as seeded before the Your fields: the event's salesperson signed off.
const oldBody = (key: string) => JSON.parse(JSON.stringify(linkedBody(key))
  .replaceAll("{{your_name}}", "{{salesperson_name}}")
  .replaceAll("{{your_email}}", "{{salesperson_email}}")
  .replaceAll("{{your_phone}}", "{{salesperson_phone}}"));

async function upgradeFrom(tagEnd: string, before: (client: Sql) => Promise<unknown>, read: (client: Sql) => Promise<Record<string, unknown>>) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `email_seed_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-email-seed-"));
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
    const at = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith(tagEnd));
    expect(at).toBeGreaterThan(0);
    const earlier = journal.entries.slice(0, at);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: earlier }));
    for (const entry of earlier) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });
    await before(client);
    await migrate(db, { migrationsFolder: "drizzle" });
    return await read(client);
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}

it("unedited seeded templates sign off with the Your fields; edited ones are unchanged", async () => {
  const edited = { ...oldBody("deposit-reminder"), content: [...oldBody("deposit-reminder").content, { type: "paragraph", content: [{ type: "text", text: "P.S. Thank you!" }] }] };
  const rows = await upgradeFrom("_flow_817_your_fields_seeds", async (client) => {
    const insert = (key: string, name: string, subject: string, body: unknown) =>
      client`insert into email_templates (name, audience, subject, body, shared, seed_key) values (${name}, 'clients', ${subject}, ${JSON.stringify(body)}::jsonb, true, ${key})`;
    await insert("follow-up-after-inquiry", seed("follow-up-after-inquiry").name, seed("follow-up-after-inquiry").subject, oldBody("follow-up-after-inquiry"));
    await insert("proposal-sent", seed("proposal-sent").name, seed("proposal-sent").subject, oldBody("proposal-sent"));
    // Edited after seeding: its body changed.
    await insert("deposit-reminder", seed("deposit-reminder").name, seed("deposit-reminder").subject, edited);
  }, async (client) => {
    const found = await client<{ seed_key: string; body: unknown }[]>`select seed_key, body from email_templates`;
    return Object.fromEntries(found.map((row) => [row.seed_key, row.body]));
  });
  expect(rows["follow-up-after-inquiry"]).toEqual(seed("follow-up-after-inquiry").body);
  expect(rows["proposal-sent"]).toEqual(seed("proposal-sent").body);
  expect(JSON.stringify(rows["proposal-sent"])).toContain("{{your_email}} · {{your_phone}}");
  expect(rows["deposit-reminder"]).toEqual(edited);
}, 60_000);

it("an unedited Proposal sent says the proposal is attached; an edited one is unchanged", async () => {
  const insert = (client: Sql, key: string, body: unknown) =>
    client`insert into email_templates (name, audience, subject, body, shared, seed_key) values (${seed("proposal-sent").name}, 'clients', ${seed("proposal-sent").subject}, ${JSON.stringify(body)}::jsonb, true, ${key})`;
  const read = async (client: Sql) => {
    const found = await client<{ seed_key: string; body: unknown }[]>`select seed_key, body from email_templates`;
    return Object.fromEntries(found.map((row) => [row.seed_key, row.body]));
  };
  const unedited = await upgradeFrom("_client_emails", (client) => insert(client, "proposal-sent", linkedBody("proposal-sent")), read);
  expect(unedited["proposal-sent"]).toEqual(seed("proposal-sent").body);
  expect(JSON.stringify(unedited["proposal-sent"])).not.toContain("proposal_link");
  const body = linkedBody("proposal-sent");
  const edited = { ...body, content: [...body.content, { type: "paragraph", content: [{ type: "text", text: "P.S. Thank you!" }] }] };
  const kept = await upgradeFrom("_client_emails", (client) => insert(client, "proposal-sent", edited), read);
  expect(kept["proposal-sent"]).toEqual(edited);
}, 60_000);
