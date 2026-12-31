import { expect, it } from "vitest";
import { baseBeoContent, templateContentSchema, type TemplateContent } from "../../../shared/document-template";
import { insertTemplate, readAll, upgradeFrom, type Sql } from "../../fixtures/documents/template-upgrade";

// A BEO's Run of the Show was on by itself from a number of guests, or by hand. It
// becomes a section a BEO has or doesn't have, and every BEO that showed it still does.

const TAG = "_flow_1206_beo_sections_data";
const id = (kind: number, n: number) => `f1206000-0000-4000-8000-${String(kind).padStart(4, "0")}${String(n).padStart(8, "0")}`;

type Case = { name: string; mode: "auto" | "on" | "off"; guests: number | null; document?: unknown; shows: boolean };
const cases: Case[] = [
  { name: "by itself, at the number of guests", mode: "auto", guests: 120, shows: true },
  { name: "by itself, under it", mode: "auto", guests: 119, shows: false },
  { name: "by itself, without a count", mode: "auto", guests: null, shows: false },
  { name: "by hand, for a small event", mode: "on", guests: 20, shows: true },
  { name: "off by hand, for a big one", mode: "off", guests: 400, shows: false },
  { name: "with a saved document that shows the event's records", mode: "auto", guests: 400, document: { beo: { fromEvent: true } }, shows: true },
  { name: "with a proposal's document, which never showed it", mode: "on", guests: 400, document: { beo: { fromEvent: false } }, shows: false },
];
const beoOf = (n: number) => id(2, n);

async function seedBeos(client: Sql) {
  await client`insert into settings (key, value) values ('defaults', '{"runOfShowGuestThreshold": 120, "rentalBufferDaysBefore": 2}'::jsonb)
    on conflict (key) do update set value = excluded.value`;
  for (const [n, one] of cases.entries()) {
    await client`insert into events (id, title, guest_count, starts_at) values (${id(1, n)}, ${`Synthetic event ${n}`}, ${one.guests}, now() + interval '9 days')`;
    await client`insert into beos (id, event_id, run_of_show_mode, document, snapshot)
      values (${beoOf(n)}, ${id(1, n)}, ${one.mode}, ${one.document ? JSON.stringify(one.document) : null}::text::jsonb, '{"run_of_show": "18:00 Toasts", "guest_count": "40"}'::jsonb)`;
    await client`insert into beo_run_of_show (beo_id, event_id, time, cue, sort_order) values (${beoOf(n)}, ${id(1, n)}, '18:00', 'Toasts', 0)`;
  }
}

it("keeps the Run of the Show on every BEO that showed it, off the others, and every typed line", async () => {
  const after = await upgradeFrom(TAG, seedBeos, async (client) => ({
    beos: await client`select id, run_of_show_mode, snapshot, rental_division from beos`,
    lines: await client`select beo_id, cue from beo_run_of_show`,
    defaults: (await client`select value from settings where key = 'defaults'`)[0].value,
  }));
  for (const [n, one] of cases.entries()) {
    const beo = after.beos.find((row) => row.id === beoOf(n));
    expect(beo, one.name).toMatchObject({ run_of_show_mode: one.shows ? "on" : "off", rental_division: null });
    // The change log compares with what is shown.
    expect(beo?.snapshot, one.name).toEqual({ run_of_show: one.shows ? "18:00 Toasts" : "", guest_count: "40" });
  }
  expect(after.lines).toHaveLength(cases.length);
  expect(after.defaults).toEqual({ rentalBufferDaysBefore: 2 });
}, 60_000);

it("takes the section out of the templates, since a new BEO would start with it, in a next version of a live one", async () => {
  const without = baseBeoContent();
  const at = without.blocks.findIndex((block) => block.id === "photos");
  const show = { id: "run-of-show", kind: "event", part: "run_of_show", heading: "Run of Show" };
  const withShow: TemplateContent = templateContentSchema.parse({ ...without, blocks: [...without.blocks.slice(0, at), show, ...without.blocks.slice(at)] });
  const [used, old, live, other, otherLive] = [1, 2, 3, 4, 5].map((n) => id(3, n));
  const { templates, versions } = await upgradeFrom(TAG, async (client) => {
    await insertTemplate(client, "beo", { id: used, name: "Garden Party BEO", isDefault: true, draft: withShow }, [{ id: old, number: 1, content: without }, { id: live, number: 2, content: withShow }]);
    await insertTemplate(client, "beo", { id: other, name: "Lunch BEO", isDefault: false, draft: without }, [{ id: otherLive, number: 1, content: without }]);
  }, readAll);

  const next = versions[templates[used].live_version_id!];
  expect(next).toMatchObject({ template_id: used, number: 3 });
  expect(templateContentSchema.parse(next.content)).toEqual(without);
  expect(templateContentSchema.parse(templates[used].draft)).toEqual(without);
  // BEOs made with a published version keep it.
  expect(templateContentSchema.parse(versions[live].content)).toEqual(withShow);
  expect(versions[old].content).toEqual(without);
  expect(templates[other].live_version_id).toBe(otherLive);
}, 60_000);
