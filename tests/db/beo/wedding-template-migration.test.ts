import { expect, it } from "vitest";
import { baseBeoContent, plainBeoContent, templateContentSchema, weddingBeoContent, type TemplateContent } from "../../../shared/document-template";
import { insertTemplate, upgradeFrom, type Sql } from "../../fixtures/documents/template-upgrade";

// The Wedding BEO reaches an existing workspace published, made from its own default
// BEO template. No BEO and no other template changes.

const TAG = "_flow_1213_beo_templates";
const id = (n: number) => `f1213100-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [base, live, other, otherLive, event, beo] = [1, 2, 3, 4, 5, 6].map(id);

const read = async (client: Sql) => ({
  weddings: await client`select document_templates.id, is_default, draft, event_type_ids, number, content from document_templates
    inner join document_template_versions on document_template_versions.id = live_version_id where name = 'Wedding BEO'`,
  others: await client`select id, live_version_id, event_type_ids from document_templates where name <> 'Wedding BEO' and document_type = 'beo' order by id`,
  beos: await client`select id, template_id, document from beos`,
  types: await client`select id from list_values where list_key = 'event_type' and label = 'Wedding'`,
});
const seed = (draft: TemplateContent, published: TemplateContent, more?: (client: Sql) => Promise<unknown>) => async (client: Sql) => {
  await insertTemplate(client, "beo", { id: base, name: "Base default BEO", isDefault: true, draft }, [{ id: live, number: 1, content: published }]);
  await insertTemplate(client, "beo", { id: other, name: "Lunch BEO", isDefault: false, draft }, [{ id: otherLive, number: 1, content: published }]);
  await client`insert into events (id, title, event_type, starts_at) values (${event}, 'Synthetic wedding', 'Wedding', now() + interval '9 days')`;
  await client`insert into beos (id, event_id) values (${beo}, ${event})`;
  await more?.(client);
};

it("is made from the draft in color while the live version is in black, for the Wedding type; the rest stays", async () => {
  const { weddings, others, beos, types } = await upgradeFrom(TAG, seed(baseBeoContent(), plainBeoContent()), read);
  expect(weddings).toHaveLength(1);
  expect(weddings[0]).toMatchObject({ is_default: false, number: 1, event_type_ids: [types[0].id] });
  expect(templateContentSchema.parse(weddings[0].content)).toEqual(weddingBeoContent());
  expect(weddings[0].draft).toEqual(weddings[0].content);
  expect(others.map((one) => [one.id, one.live_version_id, one.event_type_ids])).toEqual([[base, live, []], [other, otherLive, []]]);
  expect([...beos]).toEqual([{ id: beo, template_id: null, document: null }]);
}, 60_000);

it("keeps what the workspace changed on its default, and has no event type where there is no Wedding", async () => {
  const content = baseBeoContent();
  const own = templateContentSchema.parse({ ...content, style: { ...content.style, accent: "#224466" }, blocks: content.blocks.filter((block) => block.id !== "pull-list"), layout: undefined });
  const { weddings } = await upgradeFrom(TAG, seed(baseBeoContent(), own, (client) => client`update list_values set label = 'Celebration' where list_key = 'event_type' and label = 'Wedding'`), read);
  const made = templateContentSchema.parse(weddings[0].content);
  expect(weddings[0].event_type_ids).toEqual([]);
  expect(made.style).toEqual(own.style);
  expect(made.blocks.slice(0, -2)).toEqual(own.blocks);
  expect(made.blocks.slice(-2).map((block) => block.id)).toEqual(["run-of-show", "rental-division"]);
}, 60_000);
