import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { beoFields, diffBeoFields, snapshotOfFields } from "../../shared/beo";
import { beoDocument, beoEditorSections, ownBeoDocument, withEventRecords } from "../../shared/beo-document";
import { layoutDocument, type BoxItem, type IconItem, type LayoutItem, type TextItem } from "../../shared/doc-layout";
import { plainText, type DocModel } from "../../shared/doc-model";
import { prepare, renderPdf } from "../../shared/doc-pdf";
import type { TemplateBlock } from "../../shared/document-template";
import { noGuestRestrictions, type GuestRestrictions } from "../../shared/guest-restrictions";
import { buildProposalModel } from "../../shared/proposal-model";
import { beoPartsSchema, structuredDocumentSchema, type StructuredDocument } from "../../shared/structured-document";
import { projectBeo } from "../../shared/policy";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { beoView } from "../fixtures/beo/beo-view";
import { BEO_TEMPLATE, olderBeo } from "../fixtures/beo/older-beo";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

// The guest restrictions block at the top of every BEO, however it was made and
// wherever it is read. Invented values only.
const tagged: GuestRestrictions = {
  allergies: ["Peanuts", "Milk"], dietary: ["Vegan"], detail: "One guest reacts to peanut dust", noneReported: null, updatedAt: "2026-12-14T15:00:00.000Z",
};
const none: GuestRestrictions = { ...noGuestRestrictions, noneReported: { by: "Sam Sample", at: "2026-12-14T15:00:00.000Z" }, updatedAt: "2026-12-14T15:00:00.000Z" };

const documentWith = (guestRestrictions: GuestRestrictions | null) => olderBeo(beoView({ content: { guestRestrictions } })).context.document;
const drawn = (document: StructuredDocument): DocModel =>
  buildProposalModel({ template: BEO_TEMPLATE, document, values: document.values, title: "", guestCount: 64, images: {} });
const headings = (model: DocModel) => model.body.flatMap((one) => (one.kind === "paragraph" && one.heading === 2 ? [plainText([one])] : []));
const laidOut = async (model: DocModel) => layoutDocument(model, (await prepare(model, nodeFonts)).fonts.metrics);
const wordsOf = (items: readonly LayoutItem[]) => items.filter((one): one is TextItem => one.kind === "text").map((one) => one.text);

// Built from a proposal: its menu and staff are the proposal's, its restrictions the event's.
const fromProposal = (guestRestrictions: GuestRestrictions) => beoDocument({
  template: BEO_TEMPLATE,
  stored: structuredDocumentSchema.parse({
    documentType: "beo", templateId: BEO_TEMPLATE.templateId, templateVersionId: BEO_TEMPLATE.id, templateVersion: 1,
    catering: { perGuestCents: null, menuItems: [{ id: "m1", recipeId: null, name: "Synthetic soup", group: "Starters" }], customItems: [] },
    beo: beoPartsSchema.parse({ builtFrom: { proposalId: BEO_TEMPLATE.id, versionId: BEO_TEMPLATE.id, versionNumber: 1 } }),
  }),
  content: beoView({ content: { guestRestrictions } }).content, areaPhotos: [], values: { eventTitle: "Sample Harbor Reunion" }, timeline: [],
});

describe("the guest restrictions on a BEO", () => {
  it("come first, under the header, on a BEO of the event's and on one built from a proposal", () => {
    for (const document of [documentWith(tagged), fromProposal(tagged)]) {
      const model = drawn(document);
      expect(headings(model)[0]).toBe("GUEST RESTRICTIONS");
      const text = plainText(model.body);
      for (const expected of ["ALLERGIES", "Peanuts  Milk", "DIETARY", "Vegan", "One guest reacts to peanut dust"]) expect(text).toContain(expected);
    }
  });

  it("say so when nobody has reviewed them, and when the client reported none", () => {
    const unread = plainText(drawn(documentWith(noGuestRestrictions)).body);
    expect(unread).toContain("Guest restrictions not reviewed");
    expect(unread).toContain("Nobody has entered allergies or dietary needs for this event.");
    const confirmed = plainText(drawn(documentWith(none)).body);
    expect(confirmed).toContain("No guest restrictions reported");
    expect(confirmed).toContain("Confirmed by Sam Sample, Dec 14.");
    expect(confirmed).not.toContain("ALLERGIES");
  });

  it("read None under a column with no tags", () => {
    expect(plainText(drawn(documentWith({ ...tagged, dietary: [] })).body)).toMatch(/DIETARY\s*\n\s*None/);
  });

  it("leave a copy saved before BEOs had them as it was", () => {
    expect(headings(drawn(documentWith(null)))[0]).toBe("EVENT SUMMARY");
  });

  it("never say how many guests", () => {
    const table = drawn(documentWith(tagged)).body.find((one) => one.kind === "table" && one.frame)!;
    expect(plainText([table])).not.toMatch(/\d/);
  });

  it("are kept whole on one page: every tag an outlined shape with its picture and its word", async () => {
    const many = Array.from({ length: 24 }, (_, index) => `Synthetic allergen ${String.fromCharCode(65 + index)}`);
    const model = drawn(documentWith({ ...tagged, allergies: many }));
    const { pages } = await laidOut(model);
    const holding = pages.filter((page) => page.items.some((one) => one.kind === "icon"));
    expect(holding).toHaveLength(1);
    const { items } = holding[0];
    expect(wordsOf(items)).toEqual(expect.arrayContaining([...many, "Vegan", "GUEST RESTRICTIONS"]));
    const [frame, ...tags] = items.filter((one): one is BoxItem => one.kind === "box");
    expect(tags).toHaveLength(many.length + 1);
    // One picture for each tag and one for each column's heading.
    expect(items.filter((one): one is IconItem => one.kind === "icon")).toHaveLength(tags.length + 2);
    for (const tag of tags) {
      expect(tag.x).toBeGreaterThan(frame.x);
      expect(tag.x + tag.w).toBeLessThan(frame.x + frame.w);
      expect(tag.y + tag.h).toBeLessThan(frame.y + frame.h);
      // Dark on light, so it reads without colour.
      expect(parseInt(tag.color.slice(0, 2), 16)).toBeLessThan(0x80);
      expect(parseInt(tag.fill.slice(0, 2), 16)).toBeGreaterThan(0xd0);
    }
    const overlap = tags.some((one, index) => tags.slice(index + 1).some((other) =>
      one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h && other.y < one.y + one.h));
    expect(overlap).toBe(false);
  });

  it("keep the whole name of a tag wider than its column", async () => {
    const long = "Synthetic allergen with a name that goes on well past the width of one column of the block";
    const { pages } = await laidOut(drawn(documentWith({ ...tagged, allergies: [long] })));
    expect(wordsOf(pages[0].items).join("")).toContain(long);
  });

  it("are in the PDF's own text", async () => {
    for (const [value, expected] of [[tagged, ["ALLERGIES", "Peanuts", "Milk", "Vegan"]], [noGuestRestrictions, ["Guest restrictions not reviewed"]]] as const) {
      const { bytes } = await renderPdf(drawn(documentWith(value)), nodeFonts, "Example CRM");
      const pdf = await pdfjs.getDocument({ data: Uint8Array.from(bytes) }).promise;
      const text = (await (await pdf.getPage(1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ");
      for (const one of expected) expect(text).toContain(one);
    }
  });

  it("are words in the Word file", async () => {
    const { model } = await readDocx(await writeDocxBytes(drawn(documentWith(tagged))));
    const text = plainText(model.body);
    for (const one of ["ALLERGIES", "Peanuts", "Milk", "DIETARY", "Vegan", "One guest reacts to peanut dust"]) expect(text).toContain(one);
  });

  it("are the event's: never kept with the BEO's own document, and taken from the latest read in an open editor", () => {
    const document = documentWith(tagged);
    expect(ownBeoDocument(document).beo!.restrictions).toBeNull();
    expect(ownBeoDocument(document).beo!.content).toBeNull();
    expect(withEventRecords(document, documentWith(none)).beo!.restrictions).toEqual(none);
    const [first] = beoEditorSections(BEO_TEMPLATE.content.blocks as TemplateBlock[], document);
    expect(first).toMatchObject({ key: "restrictions", prints: true });
  });

  it("are shown to every role that may open the BEO", () => {
    const { content } = beoView({ content: { guestRestrictions: tagged } });
    const partTime = { id: "u", role: "employee", employmentType: "part_time" } as unknown as Parameters<typeof projectBeo>[0];
    expect(projectBeo(partTime, content, { seesContacts: false }).guestRestrictions).toEqual(tagged);
  });
});

describe("the BEO's change log", () => {
  const fields = (value: GuestRestrictions | null) => beoFields(beoView({ content: { guestRestrictions: value } }).content);

  it("says what the restrictions were and became", () => {
    const [change, ...others] = diffBeoFields(snapshotOfFields(fields(noGuestRestrictions)), fields(tagged));
    expect(change).toEqual({ key: "guest_restrictions", label: "Guest restrictions", section: "event", from: "",
      to: "Allergies: Peanuts, Milk · Dietary: Vegan · One guest reacts to peanut dust" });
    expect(others).toEqual([]);
    expect(diffBeoFields(snapshotOfFields(fields(tagged)), fields(none))[0].to).toBe("No guest restrictions reported");
  });

  it("logs nothing for a BEO from before it had them", () => {
    const before = snapshotOfFields(fields(null));
    delete before.guest_restrictions;
    expect(diffBeoFields(before, fields(noGuestRestrictions))).toEqual([]);
  });
});
