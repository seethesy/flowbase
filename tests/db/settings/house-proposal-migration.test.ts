import { expect, it } from "vitest";
import { baseProposalContent, rich, templateContentSchema, type TemplateBlock, type TemplateContent } from "../../../shared/document-template";
import { insertTemplate, readAll, upgradeFrom } from "../../fixtures/documents/template-upgrade";
import { legacyProposalContent } from "../../fixtures/proposals/structured-sample";

// The house layout reaches an existing workspace as a draft of its Base default
// proposal only: the live version, a draft with unpublished changes and
// personal copies are left alone.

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

it("the Base default proposal gets the house layout as a draft; version 2 stays live and unchanged; a personal copy is untouched", async () => {
  const { templates, versions } = await upgradeFrom(TAG, async (client) => {
    await insertTemplate(client, "proposal", { id: ids.base, name: "Base default proposal", isDefault: true, draft: liveV2 }, [
      { id: ids.v1, number: 1, content: oldStarter },
      { id: ids.v2, number: 2, content: liveV2 },
    ]);
    // A personal copy named like the base template: not a company template.
    await insertTemplate(client, "proposal", { id: ids.copy, name: "Base default proposal", isDefault: false, ownerId: ids.owner, sourceId: ids.base, draft: liveV2 }, [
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
    await insertTemplate(client, "proposal", { id: ids.base, name: "Base default proposal", isDefault: true, draft: pending }, [
      { id: ids.v1, number: 1, content: oldStarter },
      { id: ids.v2, number: 2, content: liveV2 },
    ]);
  }, readAll);
  expect(templates[ids.base].draft).toEqual(pending);
  expect(templates[ids.base].live_version_id).toBe(ids.v2);
  expect(versions[ids.v2].content).toEqual(liveV2);
}, 60_000);
