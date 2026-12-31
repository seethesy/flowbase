import { expect, it } from "vitest";
import { baseBeoContent, plainBeoContent, rich, templateContentSchema, type TemplateBlock, type TemplateContent } from "../../../shared/document-template";
import { insertTemplate, readAll, upgradeFrom } from "../../fixtures/documents/template-upgrade";

// The color BEO reaches an existing workspace as a draft of its Base default BEO
// only: the live version, a draft with unpublished changes and personal copies
// are left alone.

const TAG = "_flow_1057_beo_template_draft";
const ids = {
  base: "57000000-0000-4000-8000-000000000001",
  live: "57000000-0000-4000-8000-000000000002",
  copy: "57000000-0000-4000-8000-000000000003",
  copyVersion: "57000000-0000-4000-8000-000000000004",
  owner: "57000000-0000-4000-8000-000000000005",
  logo: "57000000-0000-4000-8000-000000000006",
};
const NAME = "Base default BEO";
const own = (id: string, name: string) => ({ id, kind: "locked", name, content: rich.doc(rich.p("For {guestCount} guests")) }) as TemplateBlock;

// A company template an Admin changed: a logo, wider margins, a note above the
// first section, one after Food with a page break, and one named like a new section.
const starter = plainBeoContent();
const live: TemplateContent = templateContentSchema.parse({
  style: {
    ...starter.style, accent: "#333333", margins: { top: 0.6, side: 0.8, bottom: 0.6 },
    logo: { attachmentId: ids.logo, fileName: "placeholder-logo.png" },
  },
  blocks: [
    own("top-note", "Read first"), ...starter.blocks.slice(0, 2), own("food-note", "Food note"), { id: "break-1", kind: "page_break" },
    ...starter.blocks.slice(2), own("layout", "Room notes"),
  ],
});

it("the Base default BEO gets the color layout as a draft; the live version and a personal copy are untouched", async () => {
  const { templates, versions } = await upgradeFrom(TAG, async (client) => {
    await insertTemplate(client, "beo", { id: ids.base, name: NAME, isDefault: true, draft: live }, [{ id: ids.live, number: 1, content: live }]);
    await insertTemplate(client, "beo", { id: ids.copy, name: NAME, isDefault: false, ownerId: ids.owner, sourceId: ids.base, draft: live }, [{ id: ids.copyVersion, number: 1, content: live }]);
  }, readAll);

  // BEOs print from the live version, as before.
  expect(templates[ids.base].live_version_id).toBe(ids.live);
  expect(versions[ids.live].content).toEqual(live);

  // The new layout and colors with the template's own logo, fonts and margins. An
  // added block above the first section stays there; the others follow Photos.
  const base = baseBeoContent();
  expect(templateContentSchema.parse(templates[ids.base].draft)).toEqual({
    layout: base.layout,
    style: { ...base.style, bodyFont: live.style.bodyFont, headingFont: live.style.headingFont, margins: live.style.margins, logo: live.style.logo },
    blocks: base.blocks.flatMap((block) => {
      if (block.id === "header") return [block, own("top-note", "Read first")];
      if (block.id === "photos") return [block, own("food-note", "Food note"), { ...own("layout", "Room notes"), id: "layout-added" }];
      return [block];
    }),
  });

  expect(templates[ids.copy].draft).toEqual(live);
  expect(versions[ids.copyVersion].content).toEqual(live);
}, 60_000);

it("a Base default BEO whose draft has unpublished changes keeps that draft", async () => {
  const pending: TemplateContent = { ...live, style: { ...live.style, accent: "#444444" } };
  const { templates } = await upgradeFrom(TAG, async (client) => {
    await insertTemplate(client, "beo", { id: ids.base, name: NAME, isDefault: true, draft: pending }, [{ id: ids.live, number: 1, content: live }]);
  }, readAll);
  expect(templates[ids.base].draft).toEqual(pending);
}, 60_000);
