import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import postgres from "postgres";

// The migration that gives the starter guides the names their buttons and
// cards now carry. Its statements run against a scratch schema holding a
// help_guides table seeded by the starter guides migration itself, so the
// real, already-migrated table is untouched.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1, onnotice: () => undefined });
afterAll(async () => { await client.end(); });

const sql = (file: string) => readFileSync(new URL(`../../../drizzle/${file}`, import.meta.url), "utf8");
const statements = sql("0251_flow_1003_starter_guide_labels.sql")
  .split("--> statement-breakpoint")
  .map((one) => one.trim())
  .filter(Boolean);
const textPath = "{0,content,content,0,content,0,text}";

describe("the starter guides name buttons and cards as the screens do", () => {
  it("rewrites a step that still reads as seeded and leaves an edited guide, another guide and the guide's version alone", async () => {
    const result = await client.begin(async (tx) => {
      await tx.unsafe("create schema starter_guide_labels_migration");
      await tx.unsafe("set local search_path to starter_guide_labels_migration");
      await tx.unsafe(`create table help_guides (id serial primary key, title text not null, area text not null, path text not null,
        sort_order integer not null default 0, published boolean not null default false, steps jsonb not null default '[]'::jsonb,
        version integer not null default 1, updated_at timestamptz not null default '2026-01-05T12:00:00Z')`);
      await tx.unsafe(sql("0171_flow_800_starter_guides.sql"));
      // An Admin rewrote the order list guide's step, and added a step to the availability guide.
      await tx.unsafe(`update help_guides set version = 2, steps = jsonb_set(steps, '${textPath}', '"Press New order list, then pick a vendor."') where title = 'Count stock and make an order list'`);
      await tx.unsafe(`update help_guides set version = 2, steps = steps || '[{"title": "Save", "content": {"type": "doc", "content": []}, "screenshotId": null, "target": null}]'::jsonb where title = 'Set my availability'`);
      // A guide of the Admin's own that happens to name the button the old way.
      await tx.unsafe(`insert into help_guides (title, area, path, steps) values ('Synthetic guide', 'Leads', '/leads',
        '[{"title": "Step", "content": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Press New lead."}]}]}, "screenshotId": null, "target": null}]'::jsonb)`);
      for (const statement of statements) await tx.unsafe(statement);
      const first = await tx.unsafe(`select title, steps #>> '${textPath}' as text, jsonb_array_length(steps) as steps, version, updated_at from help_guides order by id`);
      // Running it again changes nothing.
      for (const statement of statements) await tx.unsafe(statement);
      const again = await tx.unsafe(`select steps #>> '${textPath}' as text from help_guides order by id`);
      await tx.unsafe("drop schema starter_guide_labels_migration cascade");
      return { first, again };
    });
    expect(result.first.map((row) => [row.title, row.text])).toEqual([
      ["Add a lead and send a proposal", "Press New Lead and fill in the client, the date and how many guests. Then start the proposal from the lead's page."],
      ["Build a BEO from an event", "Press New BEO and pick the event it belongs to."],
      ["Count stock and make an order list", "Press New order list, then pick a vendor."],
      ["Plan an event's kitchen menu", "Pick an upcoming event to open its kitchen menu."],
      ["Set my availability", "Use My Availability to set your usual week and the days you can't work."],
      ["Synthetic guide", "Press New lead."],
    ]);
    // The added step stays, and the rewrite is not an edit of the guide.
    expect(result.first.map((row) => [row.steps, row.version])).toEqual([[1, 1], [1, 1], [1, 2], [1, 1], [2, 2], [1, 1]]);
    for (const row of result.first) expect(new Date(row.updated_at).toISOString()).toBe("2026-01-05T12:00:00.000Z");
    expect(result.again.map((row) => row.text)).toEqual(result.first.map((row) => row.text));
  });
});
