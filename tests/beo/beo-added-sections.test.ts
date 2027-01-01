import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { addFromPullList, type BeoContent, type RentalDivisionRow, type RentalLine, type RunOfShowRow } from "../../shared/beo";
import { beoOptional, beoSectionOn, startingOptional, withBeoOptional } from "../../shared/beo-document";
import { plainText } from "../../shared/doc-model";
import { forWord, renderPdf } from "../../shared/doc-pdf";
import { baseBeoContent, type TemplateContent } from "../../shared/document-template";
import { buildProposalModel, documentSections, layoutToChange, type RenderInput } from "../../shared/proposal-model";
import { inOrder, placeOf, withPlace } from "../../shared/section-layout";
import { sectionOfCard, withAdded, withRemoved } from "../../src/features/beo/section-places";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { sampleBeo } from "../../src/features/documents/render/sample-beo";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

// Run of the Show and the Rental Division List: on a BEO once its template or
// someone puts them there, and drawn the same in every file.

const ID = "00000000-0000-4000-8000-0000000000be";
const beoFrom = (content: TemplateContent = baseBeoContent()): RenderInput => sampleBeo({ id: ID, templateId: ID, number: 1, content });
const inBlack = (): TemplateContent => { const base = baseBeoContent(); return { ...base, style: { ...base.style, colors: undefined } }; };
const cue = (time: string | null, words: string): RunOfShowRow => ({ id: words, time, cue: words, owner: "Captain", notes: "" });
const line = (item: string, by: Partial<RentalLine> = {}): RentalLine => ({ id: item, kind: "line", item, quantity: "12", company: false, client: false, venue: false, notes: "", pullLineId: null, ...by });
const withBoth = (input: RenderInput, runOfShow: RunOfShowRow[], rentals: RentalDivisionRow[]): RenderInput =>
  ({ ...input, document: withBeoOptional(input.document, { runOfShow: { enabled: true, rows: runOfShow }, rentalDivision: { enabled: true, rows: rentals } }) });
const words = (input: RenderInput) => plainText(buildProposalModel(input).body);
const order = (input: RenderInput) => inOrder(documentSections(input).filter((one) => !one.header && !one.pageBreak), layoutToChange(input).order).map((one) => one.id);

const show = [cue(null, "First Dance"), cue("18:00", "Welcome"), cue("19:30", "Toasts")];
const rentals = [{ id: "h", kind: "heading" as const, item: "Tables" }, line("Round Riser", { client: true, venue: true }), line("Heaters")];

describe("what a new BEO starts with", () => {
  it("is neither section from the base template", () => {
    expect(startingOptional(baseBeoContent().blocks)).toEqual({ runOfShow: { enabled: false, rows: [] }, rentalDivision: { enabled: false, rows: [] } });
    const text = words(beoFrom());
    expect(text).not.toMatch(/run of the show|rental division/i);
  });

  it("is what its template has, with the template's lines", () => {
    const base = baseBeoContent();
    const starting = startingOptional([...base.blocks, { id: "run", kind: "event", part: "run_of_show", heading: "Program", rows: [cue(null, "Processional")] }]);
    expect(starting.runOfShow).toMatchObject({ enabled: true, rows: [{ time: null, cue: "Processional" }] });
    expect(starting.runOfShow.rows[0].id).not.toBe("Processional");
    expect(starting.rentalDivision.enabled).toBe(false);
  });
});

describe.each([["in color", baseBeoContent()], ["in black and white", inBlack()]])("printed %s", (_, content) => {
  it("puts the lines without a time last, and says who brings each item or that it is Not Decided", () => {
    const text = words(withBoth(beoFrom(content), show, rentals));
    const at = (part: string) => { const found = text.toLowerCase().indexOf(part.toLowerCase()); if (found < 0) throw new Error(`"${part}" isn't printed:\n${text}`); return found; };
    expect([at("Welcome"), at("Toasts"), at("Time to Be Set"), at("First Dance")].every((one, index, all) => !index || one > all[index - 1])).toBe(true);
    const row = (item: string) => text.split("\n").find((one) => one.includes(item))!;
    expect(row("Round Riser").match(/\[x\]/g)).toHaveLength(2);
    expect(row("Round Riser")).not.toContain("Not Decided");
    expect(row("Heaters")).toContain("Not Decided");
    expect(at("\nTables")).toBeLessThan(at("Round Riser"));
  });

  it("prints nothing of either while it has no lines", () => {
    expect(words(withBoth(beoFrom(content), [], [{ id: "h", kind: "heading", item: "Tables" }]))).toBe(words(beoFrom(content)));
  });
});

it("has the same rows in the PDF and the Word file", async () => {
  const model = buildProposalModel(withBoth(beoFrom(), show, rentals));
  const pdf = await pdfjs.getDocument({ data: (await renderPdf(model, nodeFonts, "Example CRM")).bytes, verbosity: 0 }).promise;
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, index) => (await (await pdf.getPage(index + 1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ")));
  const word = plainText((await readDocx(await writeDocxBytes(await forWord(model, nodeFonts)))).model.body);
  const inPdf = pages.join(" ");
  for (const text of ["Welcome", "Toasts", "time to be set", "First Dance", "Round Riser", "Heaters", "Not Decided"]) {
    expect(inPdf.replace(/\s+/g, " ").toLowerCase(), text).toContain(text.toLowerCase());
    expect(word.toLowerCase(), text).toContain(text.toLowerCase());
  }
});

describe("Add From Pull List", () => {
  const list = (names: [id: string, name: string, quantity: number | null][], key: "rental" | "bar" = "rental"): BeoContent["pullTables"] => [{ list: key, sections: [{ id: null, name: null,
    lines: names.map(([id, name, quantity]) => ({ id, name, quantity, tbd: quantity === null, unload: "", pulled: false, loaded: false })) }] }];
  const [A, B, C] = ["a", "b", "c"].map((letter) => `00000000-0000-4000-8000-00000000000${letter}`);

  it("adds each of the event's rentals once, the company bringing it, and later only the new ones", () => {
    const first = addFromPullList([line("chafing dish ")], list([[A, "Chafing Dish", 4], [B, "Gold Chair", 120]]));
    expect(first.slice(1)).toEqual([expect.objectContaining({ item: "Gold Chair", quantity: "120", company: true, client: false, venue: false, pullLineId: B })]);
    // Renamed here, it is still the same line of the pull list.
    const renamed = first.map((row) => (row.kind === "line" && row.pullLineId === B ? { ...row, item: "Chair" } : row));
    const second = addFromPullList(renamed, list([[A, "Chafing Dish", 4], [B, "Gold Chair", 130], [C, "Linen", null]]));
    expect(second.slice(2)).toEqual([expect.objectContaining({ item: "Linen", quantity: "", pullLineId: C })]);
    expect(addFromPullList(second, list([[A, "Chafing Dish", 4], [B, "Gold Chair", 130], [C, "Linen", null]]))).toHaveLength(3);
  });

  it("takes nothing from the event's other lists", () => {
    expect(addFromPullList([], list([[A, "Beer Tub", 2]], "bar"))).toEqual([]);
  });
});

describe("a section's place", () => {
  it("is after the section someone is at, past the one beside it", () => {
    const input = beoFrom();
    const beside = withAdded(input, "run_of_show", "menu");
    expect(order({ ...input, document: beside.document }).slice(1, 5)).toEqual(["summary", "menu", "timeline", beside.id]);
    expect(beoSectionOn(beside.document, "run_of_show")).toBe(true);
    const last = withAdded({ ...input, document: beside.document }, "custom", beside.id);
    expect(order({ ...input, document: last.document }).slice(4, 6)).toEqual([beside.id, last.id]);
    expect(last.document.customSections.at(-1)).toMatchObject({ title: "New Section" });
  });

  it("is after the template's own when someone is at none, and leaves the layout to the template", () => {
    const input = beoFrom();
    const { document, id } = withAdded(input, "rental_division", null);
    expect(document.layout).toBeNull();
    expect(order({ ...input, document }).at(-1)).toBe(id);
  });

  it("goes with the section when it is taken out, and the page it started is started by the next one", () => {
    const input = beoFrom();
    const { document, id } = withAdded(input, "run_of_show", "staff");
    const filled = withBoth({ ...input, document }, show, rentals);
    const started = { ...filled, document: { ...filled.document, layout: withPlace(filled.document.layout!, id, { newPage: "on" }) } };
    const next = order(started)[order(started).indexOf(id) + 1];
    const without = withRemoved(started, id);
    expect(order({ ...input, document: without })).not.toContain(id);
    expect(placeOf(without.layout, next).newPage).not.toBe("off");
    // What was typed stays with the BEO until it is saved.
    expect(beoOptional(without)!.runOfShow).toEqual({ enabled: false, rows: show });
  });

  it("is told by the card someone works in", () => {
    const input = beoFrom();
    const custom = withAdded(input, "custom", null);
    const at = { ...input, document: custom.document };
    expect([sectionOfCard(at, "beo-menu"), sectionOfCard(at, `custom-${custom.document.customSections.at(-1)!.id}`), sectionOfCard(at, "beo-restrictions-x"), sectionOfCard(at, null)])
      .toEqual(["menu", custom.id, null, null]);
  });
});
