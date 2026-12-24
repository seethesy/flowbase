import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Actor } from "../../shared/access";
import type { BeoView } from "../../shared/beo";
import { beoDocument, beoEditorSections, beoSectionList, ownBeoDocument, withEventRecords, withOwnText } from "../../shared/beo-document";
import { plainText, type DocBlock, type DocModel } from "../../shared/doc-model";
import { renderPdf } from "../../shared/doc-pdf";
import type { TemplateBlock } from "../../shared/document-template";
import type { EventTimeline } from "../../shared/event-timeline";
import { buildProposalModel } from "../../shared/proposal-model";
import { structuredDocumentSchema, type StructuredDocument } from "../../shared/structured-document";
import type { StructuredBeo } from "../../shared/structured-beo";
import { projectBeo } from "../../worker/policy";
import { beoView, emptyBeoView } from "../fixtures/beo/beo-view";
import { BEO_TEMPLATE, olderBeo, picture, PICTURE } from "../fixtures/beo/older-beo";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

// A BEO that was imported, or made from its event, as one structured document:
// what every output is drawn from.
const blocks = BEO_TEMPLATE.content.blocks as TemplateBlock[];
const photos = new Map([[PICTURE.plan, picture("Patio plan")], [PICTURE.dock, picture("Dock with ramp")]]);
const drawn = (beo: StructuredBeo, document = beo.context.document): DocModel => buildProposalModel({
  template: BEO_TEMPLATE, document, values: document.values, title: beo.context.eventTitle, guestCount: beo.context.guestCount, images: { photos },
});
const imagesIn = (list: DocBlock[]): number => list.reduce((count, block) => count + (
  block.kind === "table" ? block.rows.reduce((sum, row) => sum + row.cells.reduce((inner, cell) => inner + imagesIn(cell.blocks), 0), 0)
    : block.kind === "paragraph" ? block.content.filter((part) => part.kind === "image").length : 0), 0);

const everything = [
  "Sample Harbor Reunion", "EVENT SUMMARY", "Testwood Family", "12 Example Lane", "64 guests", "Reunion · Full service · Plated", "Truck 2", "food, drinks",
  "3:00 PM–5:00 PM", "10:00 PM–11:00 PM", "Crew arrives: 3:00 PM", "Servings: 70", "Dress code: All black", "Salesperson: Sam Sample",
  "Pat Example (Host)", "Cam Example (Planner)", "Vic Example (Venue manager)",
  "MENU", "Food leaves the kitchen at 4:00 PM.", "Mains", "Sample chicken × 64 - Sauce on the side, *GF, **nut allergy",
  "DRINKS", "Bar", "Mock lemonade × TBD",
  "STAFF", "Robin Sample", "Alex Sample", "Serve dinner", "Server 1 - OPEN", "Chef 1 - Jo Sample",
  "TIMELINE", "5:00 PM–6:00 PM", "Cocktail hour", "Bar · Patio · Ice first",
  "RUN OF SHOW", "7:00 PM", "Toast", "Host", "Mic ready",
  "LAYOUT", "Patio", "Tables in rows", "Load-in: Back door", "Parking: Lot B", "Patio plan",
  "SETUP / DECOR", "Linens on all tables", "Loading dock", "Ramp down", "Dock with ramp",
  "CLEANUP CHECKLIST", "Kitchen", "Wipe counters",
  "INVENTORY PULL LISTS", "Warehouse", "Chafing dish",
  "ADDITIONAL NOTES", "Bring extra ice",
];

describe("a BEO with something in every section", () => {
  const beo = olderBeo(beoView());

  it("prints every section, line, note and photo", async () => {
    const model = drawn(beo);
    const text = plainText(model.body);
    for (const expected of everything) expect(text).toContain(expected);
    expect(imagesIn(model.body)).toBe(2);
    expect(text).not.toMatch(/\$\d/);

    const { bytes } = await renderPdf(model, nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    let printed = "";
    for (let number = 1; number <= pdf.numPages; number++)
      printed += (await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
    const squash = (value: string) => value.replace(/\s+/g, "");
    for (const expected of everything) expect(squash(printed)).toContain(squash(expected));
  });

  it("has a card in the editor for every section it prints", () => {
    const { document } = beo.context;
    const cards = beoEditorSections(blocks, document).map((section) => section.key);
    expect(cards).toEqual(["summary", "menu", "drinks", "staff", "setup", "cleanup", "timeline", "run_of_show", "layout", "pull_lists", "photos", "custom", "notes"]);
    expect(beoSectionList(blocks, document).map((entry) => entry.key).filter((key) => !cards.includes(key as (typeof cards)[number]))).toEqual([]);
  });

  it("prints the same before and after its first save, which keeps only what is its own", () => {
    const kept = ownBeoDocument(beo.context.document);
    expect(kept.beo).toMatchObject({ fromEvent: true, content: null, timeline: [], areaPhotos: [], components: "", transportation: "" });
    expect(JSON.stringify(kept)).not.toMatch(/Sample chicken|Bring extra ice|5550100|pat@example/);
    // Stored as JSON, and read again.
    const again = olderBeo(beoView(), { stored: structuredDocumentSchema.parse(JSON.parse(JSON.stringify(kept))) });
    expect(drawn(again)).toEqual(drawn(beo));
    expect(ownBeoDocument(again.context.document)).toEqual(kept);
  });

  it("keeps the schedule of the proposal it was also built from until the event has a timeline", () => {
    const schedule = [{ id: "p1", time: "7pm", what: "Doors open", who: "" }];
    const builtFrom = { proposalId: BEO_TEMPLATE.id, versionId: BEO_TEMPLATE.id, versionNumber: 1 };
    const { document } = beo.context;
    const kept = ownBeoDocument({ ...document, beo: { ...document.beo!, builtFrom, timeline: schedule } });
    const read = (timeline: EventTimeline["days"]) => beoDocument({ template: BEO_TEMPLATE, stored: kept, content: beoView().content, areaPhotos: [], values: {}, timeline }).beo;
    expect(read([])).toMatchObject({ fromEvent: true, timeline: schedule, content: { notes: { additionalNotes: expect.stringContaining("Bring extra ice") } } });
    const entry = { id: "e1", kind: "event", date: "2027-05-08", startTime: "18:00", endTime: "19:00", activity: "Dinner", who: null, where: "", notes: "", source: null };
    expect(read([{ date: "2027-05-08", isEventDay: true, entries: [entry] }] as unknown as EventTimeline["days"])?.timeline.map((row) => row.what)).toEqual(["Dinner"]);
  });

  it("prints a section its template leaves out, and its timeline once when the summary carries it", () => {
    const { document } = beo.context;
    const summary: TemplateBlock = { id: "all", kind: "fields", name: "Event summary", fields: ["clientName"], groupBreaks: [], schedule: true };
    const text = plainText(buildProposalModel({
      template: { content: { ...BEO_TEMPLATE.content, blocks: [summary] } }, document, values: document.values, title: "", guestCount: 64, images: { photos },
    }).body);
    for (const expected of ["Sample chicken", "Mock lemonade", "Chef 1 - Jo Sample", "Toast", "Linens on all tables", "Bring extra ice"]) expect(text).toContain(expected);
    expect(text.split("Cocktail hour")).toHaveLength(2);
  });
});

describe("a BEO with almost nothing in it", () => {
  it("prints its event's name and day, and has the cards to fill in", () => {
    const beo = olderBeo(emptyBeoView());
    expect(plainText(drawn(beo).body)).toBe("Sample Harbor Reunion\nSaturday, May 8, 2027 · 5:00 PM – 10:00 PM");
    expect(beoEditorSections(blocks, beo.context.document).map((section) => section.key))
      .toEqual(expect.arrayContaining(["summary", "timeline", "run_of_show", "layout", "setup", "cleanup", "custom", "notes"]));
    expect(drawn(olderBeo(emptyBeoView(), { stored: ownBeoDocument(beo.context.document) }))).toEqual(drawn(beo));
  });
});

describe("contact details", () => {
  const printed = (view: BeoView, seesContacts: boolean) => {
    const beo = olderBeo(view, { seesContacts });
    return JSON.stringify(buildProposalModel({ template: BEO_TEMPLATE, document: beo.context.document, values: beo.context.values, title: "", guestCount: 64 }));
  };
  const seen = (actor: Actor) => { const view = beoView(); return { ...view, content: projectBeo(actor, view.content) }; };

  it("are on what someone who may see them prints, and never on anyone else's", () => {
    const manager = printed(seen({ userId: "u", role: "sales_manager", employmentType: "full_time" }), true);
    expect(manager).toContain("pat@example.test");
    const helper = printed(seen({ userId: "u", role: "part_time_staff", employmentType: "part_time" }), false);
    expect(helper).toContain("Pat Example (Host)");
    expect(helper).not.toMatch(/@example\.test|555-?010\d/);
  });
});

describe("the event's records changing while the BEO is open", () => {
  it("come in beside what was typed, which stays", () => {
    const { document } = olderBeo(beoView()).context;
    const typed: StructuredDocument = {
      ...withOwnText(document, { additionalNotes: "Typed here", setupEnd: "17:30" }),
      customSections: [{ id: "c1", title: "Sample parking", content: { type: "doc", content: [] }, lines: [] }],
    };
    const base = beoView();
    const latest = olderBeo(beoView({ content: { summary: { ...base.content.summary, guestCount: 80, transportation: [] } } })).context.document;
    const next = withEventRecords(typed, latest);
    expect(next.values.guestCount).toBe("80");
    expect(next.beo?.content?.summary).toMatchObject({ guestCount: 80, setupStart: "15:00", setupEnd: "17:30" });
    expect(next.beo?.content?.notes.additionalNotes).toBe("Typed here");
    expect(next.customSections.map((section) => section.title)).toEqual(["Sample parking"]);
    // No truck any more: the BEO's own transportation notes are what prints.
    expect(next.beo?.transportation).toBe("Load Friday");
  });
});

describe("a printed copy", () => {
  it("says when it was made, at the foot of every page", async () => {
    const beo = olderBeo(beoView());
    const input = { template: BEO_TEMPLATE, document: beo.context.document, values: beo.context.values, title: "", guestCount: 64, images: { photos } };
    const { bytes } = await renderPdf(buildProposalModel({ ...input, printedAt: "May 1, 2027, 9:00 AM" }), nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    expect(pdf.numPages).toBeGreaterThan(1);
    for (let number = 1; number <= pdf.numPages; number++) {
      const items = (await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
      expect(items).toContain("Printed at May 1, 2027, 9:00 AM");
    }
    expect(buildProposalModel(input).footer).toEqual([]);
  });
});
