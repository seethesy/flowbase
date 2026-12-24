import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { baseProposalContent, rich, templateContentSchema, type TemplateBlock, type TemplateContent } from "../../../shared/document-template";
import { legacyProposalContent } from "../../fixtures/proposals/structured-sample";

// The house layout reaches an existing workspace as a draft of its Base default
// proposal only: the live version, a draft with unpublished changes and
// personal copies are left alone.

type Sql = ReturnType<typeof postgres>;
type Row = { id: string; draft: unknown; live_version_id: string | null };
type Version = { id: string; template_id: string; number: number; content: unknown };

async function upgradeFrom<T>(tagEnd: string, before: (client: Sql) => Promise<unknown>, read: (client: Sql) => Promise<T>) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `house_proposal_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-house-proposal-"));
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

const TAG = "_flow_836_house_proposal_draft";
const ids = {
  base: "36000000-0000-4000-8000-000000000001",
  v1: "36000000-0000-4000-8000-000000000002",
  v2: "36000000-0000-4000-8000-000000000003",
  copy: "36000000-0000-4000-8000-000000000004",
  copyVersion: "36000000-0000-4000-8000-000000000005",
  owner: "36000000-0000-4000-8000-000000000006",
  logo: "36000000-0000-4000-8000-000000000007",
};
const logo = { attachmentId: ids.logo, fileName: "placeholder-logo.png" };
const json = (value: unknown) => JSON.stringify(value);
const aboutText = "We cater dinners for twelve and parties for three hundred.";
const addedBlock = { id: "guests-note", kind: "locked", name: "Guests note", content: rich.doc(rich.p("For {guestCount} guests")) } as TemplateBlock;

// Version 2 as production has it: the old starter with an uploaded logo, plus an
// Admin's own About wording and a block they added.
const oldStarter = legacyProposalContent();
const liveV2: TemplateContent = {
  style: { ...oldStarter.style, logo },
  blocks: [
    ...oldStarter.blocks.map((block) => (block.id === "about" && block.kind === "locked" ? { ...block, content: rich.doc(rich.p(aboutText)) } : block)),
    addedBlock,
  ],
};

async function insertTemplate(client: Sql, template: { id: string; name: string; isDefault: boolean; ownerId?: string; sourceId?: string; draft: TemplateContent }, versions: { id: string; number: number; content: TemplateContent }[]) {
  await client`insert into document_templates (id, name, document_type, is_default, draft, owner_id, source_template_id)
    values (${template.id}, ${template.name}, 'proposal', ${template.isDefault}, ${json(template.draft)}::jsonb, ${template.ownerId ?? null}, ${template.sourceId ?? null})`;
  for (const version of versions)
    await client`insert into document_template_versions (id, template_id, number, content) values (${version.id}, ${template.id}, ${version.number}, ${json(version.content)}::jsonb)`;
  await client`update document_templates set live_version_id = ${versions.at(-1)!.id} where id = ${template.id}`;
}

const readAll = async (client: Sql) => ({
  templates: Object.fromEntries((await client<Row[]>`select id, draft, live_version_id from document_templates`).map((row) => [row.id, row])),
  versions: Object.fromEntries((await client<Version[]>`select id, template_id, number, content from document_template_versions`).map((row) => [row.id, row])),
});

it("the Base default proposal gets the house layout as a draft; version 2 stays live and unchanged; a personal copy is untouched", async () => {
  const { templates, versions } = await upgradeFrom(TAG, async (client) => {
    await insertTemplate(client, { id: ids.base, name: "Base default proposal", isDefault: true, draft: liveV2 }, [
      { id: ids.v1, number: 1, content: oldStarter },
      { id: ids.v2, number: 2, content: liveV2 },
    ]);
    // A personal copy named like the base template: not a company template.
    await insertTemplate(client, { id: ids.copy, name: "Base default proposal", isDefault: false, ownerId: ids.owner, sourceId: ids.base, draft: liveV2 }, [
      { id: ids.copyVersion, number: 1, content: liveV2 },
    ]);
  }, readAll);

  // Version 2 is still live, unchanged, so proposals print as before.
  expect(templates[ids.base].live_version_id).toBe(ids.v2);
  expect(versions[ids.v2].content).toEqual(liveV2);
  expect(versions[ids.v1].content).toEqual(oldStarter);

  // The draft: the house layout, with the template's style (the same logo) and
  // the Admin's own About wording and added block (after Photos).
  const draft = templateContentSchema.parse(templates[ids.base].draft);
  const house = baseProposalContent();
  const expectedBlocks = house.blocks.flatMap((block) => {
    if (block.id === "about" && block.kind === "locked") return [{ ...block, content: rich.doc(rich.p(aboutText)) }];
    if (block.id === "photos") return [block, addedBlock];
    return [block];
  });
  expect(draft).toEqual(templateContentSchema.parse({ style: { ...liveV2.style, menuLayout: "centred" }, blocks: expectedBlocks }));
  expect(draft.style.logo).toEqual(logo);
  // Breaks after the cover, the team, the menu, the photos and the breakdown.
  expect(draft.blocks.filter((block) => block.kind === "page_break").map((block) => block.id)).toEqual(["break-cover", "break-team", "break-menu", "break-breakdown", "break-contract"]);
  expect(draft.blocks.find((block) => block.id === "contract")).toMatchObject({ signatureLines: true });

  // Personal copies are not changed.
  expect(templates[ids.copy].draft).toEqual(liveV2);
  expect(versions[ids.copyVersion].content).toEqual(liveV2);
}, 60_000);

it("a Base default proposal whose draft has unpublished changes keeps that draft", async () => {
  const pending: TemplateContent = { ...liveV2, style: { ...liveV2.style, accent: "#333333" } };
  const { templates, versions } = await upgradeFrom(TAG, async (client) => {
    await insertTemplate(client, { id: ids.base, name: "Base default proposal", isDefault: true, draft: pending }, [
      { id: ids.v1, number: 1, content: oldStarter },
      { id: ids.v2, number: 2, content: liveV2 },
    ]);
  }, readAll);
  expect(templates[ids.base].draft).toEqual(pending);
  expect(templates[ids.base].live_version_id).toBe(ids.v2);
  expect(versions[ids.v2].content).toEqual(liveV2);
}, 60_000);
