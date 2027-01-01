import { describe, expect, it } from "vitest";
import { TIME_TO_BE_SET, type RunOfShowRow } from "../../shared/beo";
import { beoOptional, beoSectionOn, startingOptional, withBeoOptional, withOwnText } from "../../shared/beo-document";
import { withBeoTemplate } from "../../shared/beo-template-switch";
import { plainText } from "../../shared/doc-model";
import { baseBeoContent, plainBeoContent, rich, weddingBeoContent, type PublishedTemplate, type TemplateContent } from "../../shared/document-template";
import { buildProposalModel, documentSections, layoutToChange, type RenderInput } from "../../shared/proposal-model";
import { inOrder, withLines, withPlace } from "../../shared/section-layout";
import { sampleBeo } from "../../src/features/documents/render/sample-beo";

// A BEO changed to another template and back: the template's sections and places
// come, and nothing anyone typed goes.

const templateOf = (id: string, name: string, content: TemplateContent): PublishedTemplate =>
  ({ id: `00000000-0000-4000-8000-0000000000${id}`, templateId: `00000000-0000-4000-8000-0000000001${id}`, name, documentType: "beo", number: 2, content });
const base = templateOf("ba", "Base default BEO", baseBeoContent());
const wedding = templateOf("ed", "Wedding BEO", weddingBeoContent());
const plain = templateOf("f0", "In Black and White", plainBeoContent());

const beoOn = (template: PublishedTemplate): RenderInput => {
  const input = sampleBeo({ id: template.id, templateId: template.templateId, number: template.number, content: template.content });
  return { ...input, document: withBeoOptional(input.document, startingOptional(template.content.blocks)) };
};
const change = (input: RenderInput, template: PublishedTemplate) => {
  const made = withBeoTemplate(input, template);
  return { ...made, input: { ...input, template: { content: template.content }, document: made.document } };
};
const words = (input: RenderInput) => plainText(buildProposalModel(input).body);
const order = (input: RenderInput) => inOrder(documentSections(input).filter((one) => !one.header && !one.pageBreak), layoutToChange(input).order).map((one) => one.name);
const cues = (input: RenderInput) => beoOptional(input.document)!.runOfShow.rows.map((row) => row.cue);
const program = ["Guests Seated", "Processional", "Ceremony", "Photos of the Couple", "Cocktail Hour", "Grand Entrance", "First Dance", "Toasts", "Dinner Served", "Parent Dances", "Cake Cutting", "Open Dancing", "Last Song", "Send-Off"];
const inOptional = (input: RenderInput, rows: RunOfShowRow[]): RenderInput => ({ ...input, document: withBeoOptional(input.document, { runOfShow: { enabled: true, rows } }) });

// Everything a person can type on a BEO.
function typed(input: RenderInput): RenderInput {
  const own = withOwnText(input.document, { setupDetails: "Invented: arch by the pond", additionalNotes: "Invented: quiet after ten", transportationNotes: "Invented: two vans" });
  const document = {
    ...own,
    customSections: [{ id: "parking", title: "Parking", content: rich.doc(rich.p("Invented: use the lower lot")), lines: [] }],
    beo: { ...own.beo!, components: "Invented components", postEvent: "Invented: leave the linens", servings: { "dish:one": "77 pieces" }, lineNotes: { "dish:one": "Invented: no nuts" }, kitchenNotes: { Mains: "Invented: fire late" } },
    layout: withLines(withPlace(layoutToChange({ ...input, document: own }), "drinks", { width: "full" }), ["summary:title"], { bold: true, color: "#aa0000" }),
  };
  return { ...input, document };
}

describe("the wedding template", () => {
  it("is the base one with the program on page 2 over the Pull List, and the Rental Division List under it", () => {
    const input = beoOn(wedding);
    expect(cues(input)).toEqual(program);
    expect(order(input).join()).toContain("Staff,Run of the Show,Pull List,Rental Division List,");
    const without = (content: TemplateContent) => content.blocks.filter((block) => !["run-of-show", "rental-division"].includes(block.id));
    expect(without(wedding.content)).toEqual(base.content.blocks);
    expect(wedding.content.style).toEqual(base.content.style);
    expect(words(input)).toMatch(new RegExp(`${TIME_TO_BE_SET}[^]*Guests Seated[^]*Send-Off`, "i"));
  });
});

describe("a BEO changed to the wedding template", () => {
  it("has its sections, and keeps every word, serving and text style", () => {
    const before = typed(beoOn(base));
    const { input, added, removed, atEnd, replacesPlaces } = change(before, wedding);
    expect({ added, removed, atEnd, replacesPlaces }).toEqual({ added: ["Run of the Show", "Rental Division List"], removed: [], atEnd: [], replacesPlaces: true });
    expect(input.document).toMatchObject({ templateId: wedding.templateId, templateVersionId: wedding.id, templateVersion: wedding.number });
    expect(cues(input)).toEqual(program);
    expect(beoSectionOn(input.document, "rental_division")).toBe(true);
    for (const word of ["arch by the pond", "quiet after ten", "use the lower lot", "leave the linens"]) expect(words(input), word).toContain(word);
    const own = ({ document: { beo, customSections, photos } }: RenderInput) => ({ ...beo, content: { ...beo!.content, runOfShow: null, rentalDivision: null }, customSections, photos });
    expect(own(input)).toEqual(own(before));
    expect(input.document.layout?.lines).toEqual(before.document.layout?.lines);
    // The places are the template's again.
    expect(input.document.layout?.sections).toEqual(wedding.content.layout?.sections);
  });

  it("keeps a program someone wrote before", () => {
    const before = inOptional(beoOn(base), [{ id: "a", time: "18:00", cue: "Invented welcome", owner: "", notes: "" }]);
    const { input, added } = change(before, wedding);
    expect(cues(input)).toEqual(["Invented welcome"]);
    expect(added).toEqual(["Rental Division List"]);
  });
});

describe("a wedding's BEO changed to the base template", () => {
  it("drops the two sections nobody wrote in, and is the BEO it was", () => {
    const there = change(beoOn(base), wedding).input;
    const { input, removed, atEnd } = change(there, base);
    expect({ removed, atEnd }).toEqual({ removed: ["Run of the Show", "Rental Division List"], atEnd: [] });
    expect(input.document).toEqual(beoOn(base).document);
  });

  it("knows the template's lines by their words, whatever they are called in the database", () => {
    const saved = inOptional(beoOn(wedding), program.map((cue, at) => ({ id: `row-${at}`, time: null, cue, owner: "", notes: "" })));
    expect(beoSectionOn(change(saved, base).document, "run_of_show")).toBe(false);
  });

  it.each([
    ["a time", (rows: RunOfShowRow[]) => rows.map((row, at) => (at === 2 ? { ...row, time: "16:30" } : row))],
    ["a line of its own", (rows: RunOfShowRow[]) => [...rows, { id: "new", time: null, cue: "Invented sparkler exit", owner: "", notes: "" }]],
    ["a line less", (rows: RunOfShowRow[]) => rows.slice(1)],
  ])("keeps the program at the end once it has %s", (_, edit) => {
    const there = beoOn(wedding);
    const rows = edit(beoOptional(there.document)!.runOfShow.rows);
    const { input, removed, atEnd } = change(inOptional(there, rows), base);
    expect({ removed, atEnd }).toEqual({ removed: ["Rental Division List"], atEnd: ["Run of the Show"] });
    expect(beoOptional(input.document)!.runOfShow.rows).toEqual(rows);
    expect(order(input).at(-1)).toBe("Run of the Show");
  });
});

it("puts what a template has no place for at the end, also where the rest has places in between", () => {
  const written = inOptional(typed(beoOn(base)), [{ id: "a", time: "18:00", cue: "Invented welcome", owner: "", notes: "" }]);
  const { input, atEnd } = change(written, plain);
  expect(atEnd).toEqual(["Run of the Show", "Additional notes"]);
  expect(order(input).slice(-2)).toEqual(atEnd);
  for (const word of ["Invented welcome", "quiet after ten", "use the lower lot"]) expect(words(input), word).toContain(word);
});
