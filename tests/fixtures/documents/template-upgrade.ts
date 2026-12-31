import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { DocumentType, TemplateContent } from "../../../shared/document-template";

// A database of its own at the state before one migration, filled by the test,
// then brought up to date: what an existing workspace's templates become.

export type Sql = ReturnType<typeof postgres>;
type Row = { id: string; draft: unknown; live_version_id: string | null };
type Version = { id: string; template_id: string; number: number; content: unknown };

export async function upgradeFrom<T>(tagEnd: string, before: (client: Sql) => Promise<unknown>, read: (client: Sql) => Promise<T>) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-upgrade-"));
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

const json = (value: unknown) => JSON.stringify(value);

export async function insertTemplate(client: Sql, documentType: DocumentType, template: { id: string; name: string; isDefault: boolean; ownerId?: string; sourceId?: string; draft: TemplateContent }, versions: { id: string; number: number; content: TemplateContent }[]) {
  await client`insert into document_templates (id, name, document_type, is_default, draft, owner_id, source_template_id)
    values (${template.id}, ${template.name}, ${documentType}, ${template.isDefault}, ${json(template.draft)}::jsonb, ${template.ownerId ?? null}, ${template.sourceId ?? null})`;
  for (const version of versions)
    await client`insert into document_template_versions (id, template_id, number, content) values (${version.id}, ${template.id}, ${version.number}, ${json(version.content)}::jsonb)`;
  await client`update document_templates set live_version_id = ${versions.at(-1)!.id} where id = ${template.id}`;
}

export const readAll = async (client: Sql) => ({
  templates: Object.fromEntries((await client<Row[]>`select id, draft, live_version_id from document_templates`).map((row) => [row.id, row])),
  versions: Object.fromEntries((await client<Version[]>`select id, template_id, number, content from document_template_versions`).map((row) => [row.id, row])),
});
