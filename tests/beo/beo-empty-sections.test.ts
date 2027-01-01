import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { BeoContent, BeoView } from "../../shared/beo";
import { beoEditorSections, beoPrintedSections, hasContent } from "../../shared/beo-document";
import { layoutDocument } from "../../shared/doc-layout";
import { plainText, type DocModel } from "../../shared/doc-model";
import { prepare, renderPdf } from "../../shared/doc-pdf";
import { rich, templateContentSchema, type TemplateBlock } from "../../shared/document-template";
import { buildProposalModel } from "../../shared/proposal-model";
import { beoLineKey } from "../../shared/structured-beo";
import { beoPartsSchema, structuredDocumentSchema, type BeoParts, type StructuredDocument } from "../../shared/structured-document";
import { projectBeo } from "../../worker/policy";
import { beoRenderInputWith } from "../../src/features/beo/beo-document";
import { BEO_IDS, beoView, emptyBeoView } from "../fixtures/beo/beo-view";
import { BEO_TEMPLATE, olderBeo, picture, PICTURE } from "../fixtures/beo/older-beo";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

// A section with nothing in it isn't on the BEO at all: not its heading, not the
// room it took, not a page of its own. Invented values only.
const base = BEO_TEMPLATE.content.blocks as TemplateBlock[];
const photos = new Map([[PICTURE.plan, picture("Patio plan")], [PICTURE.dock, picture("Dock with ramp")], ["p1", picture("Terrace")]]);
const pageBreak = (id: string): TemplateBlock => ({ id, kind: "page_break" });
const block = (one: Record<string, unknown>) => templateContentSchema.parse({ blocks: [one] }).blocks[0] as TemplateBlock;

function drawn(document: StructuredDocument, blocks: TemplateBlock[] = base): DocModel {
  return buildProposalModel({
    template: { content: { ...BEO_TEMPLATE.content, blocks } }, document, values: document.values, title: document.values.eventTitle ?? "", guestCount: null, images: { photos },
  });
}
const headings = (model: DocModel) => model.body.flatMap((one) => (one.kind === "paragraph" && one.heading === 2 ? [plainText([one])] : []));
const pagesOf = async (model: DocModel) => layoutDocument(model, (await prepare(model, nodeFonts)).fonts.metrics).pages.length;
const documentOf = (view: BeoView) => olderBeo(view).context.document;
const header = ["Sample Harbor Reunion", "Saturday, May 8, 2027 · 5:00 PM – 10:00 PM"];
const lines = (model: DocModel) => plainText(model.body).split("\n").filter(Boolean);

const noStaff: BeoContent["staff"] = { productionLead: null, assistantLeads: [], openSlots: 0, shifts: [] };
const oneShift: BeoContent["staff"] = { ...noStaff, shifts: [{ kind: "event_day", kindLabel: "Event day", date: "2027-05-08", startTime: "15:00", endTime: "23:00", activities: "",
  slots: [{ id: BEO_IDS.counters, label: "Server 1", department: "FOH", assignee: null, open: true }] }] };

// The same for a BEO a proposal gave its menu, drinks, staff and setup.
const built = (change: Partial<Omit<StructuredDocument, "beo">> = {}, beo: Partial<BeoParts> = {}): StructuredDocument => structuredDocumentSchema.parse({
  documentType: "beo", templateId: BEO_TEMPLATE.templateId, templateVersionId: BEO_TEMPLATE.id, templateVersion: 1,
  values: { eventTitle: header[0], date: "Saturday, May 8, 2027", time: "5:00 PM – 10:00 PM" },
  beo: beoPartsSchema.parse({ builtFrom: { proposalId: BEO_TEMPLATE.id, versionId: BEO_TEMPLATE.id, versionNumber: 1 }, ...beo }),
  ...change,
});

describe("what counts as content", () => {
  it.each(["", "  ", "Not set", "NOT SET.", "none", " None. ", "TBD", "tbd.", "N/A", "—", "None\nTBD", null, undefined])("%j isn't", (value) => {
    expect(hasContent(value)).toBe(false);
  });
  it.each(["No nuts", "None left", "TBD: ask the host", "0", "None\nRing the bell"])("%j is", (value) => {
    expect(hasContent(value)).toBe(true);
  });
});

describe("a BEO with no staff, timeline or equipment", () => {
  it("prints none of those headings, and the rest in order", () => {
    const document = documentOf(beoView({ content: { staff: noStaff, timeline: [], pullLists: [], pullTables: [], setupCleanup: { ...beoView().content.setupCleanup, setupDetails: "", areas: [] } } }));
    expect(headings(drawn(document))).toEqual(["EVENT SUMMARY", "MENU FOR 64 GUESTS", "DRINKS", "RUN OF THE SHOW", "LAYOUT", "CLEANUP CHECKLIST", "ADDITIONAL NOTES"]);
  });

  it("does the same built from a proposal", () => {
    const document = built({ catering: { perGuestCents: null, menuItems: [{ id: "m1", recipeId: null, name: "Synthetic soup", group: "Starters" }], customItems: [] } });
    expect(headings(drawn(document))).toEqual(["MENU"]);
  });

  it("leaves out the Menu and Drinks whose tab was removed from the event, whatever the BEO was built from", () => {
    const fromProposal = built({
      catering: { perGuestCents: null, menuItems: [{ id: "m1", recipeId: null, name: "Synthetic soup", group: "Starters" }], customItems: [] },
      drinks: [{ id: "d1", name: "Synthetic bar", alcoholic: true, lines: ["Synthetic cider"], lineRefs: [], priceCents: 0, packageId: null, custom: false, pricing: null, barHours: 0 }],
    }, { kitchenNotes: { Starters: "Synthetic note" } });
    expect(headings(drawn(fromProposal))).toEqual(["MENU", "DRINKS"]);
    for (const document of [fromProposal, documentOf(beoView())]) {
      const without = (leftOut: BeoParts["leftOut"]): StructuredDocument => ({ ...document, beo: { ...document.beo!, leftOut } });
      const some = headings(drawn(without(["drinks"])));
      expect(some).not.toContain("DRINKS");
      expect(some.some((one) => one.startsWith("MENU"))).toBe(true);
      const none = drawn(without(["menu", "drinks"]));
      expect(headings(none).filter((one) => /^(MENU|DRINKS)/.test(one))).toEqual([]);
      expect(plainText(none.body)).not.toMatch(/Synthetic (soup|cider|note)/);
      // Its editor has no card for them either.
      expect(beoEditorSections(base, without(["menu", "drinks"])).map((one) => one.key).filter((key) => key === "menu" || key === "drinks")).toEqual([]);
    }
  });

  it("leaves out an area with neither notes nor pictures, and a checklist with no lines", () => {
    const { layout, setupCleanup } = beoView().content;
    const document = documentOf(beoView({ content: {
      layout: { areas: layout.areas.map((area) => ({ ...area, notes: "" })), loadInNotes: "", parkingNotes: "" },
      setupCleanup: { ...setupCleanup, setupDetails: "", areas: setupCleanup.areas.map((area) => ({ ...area, notes: "" })), cleanup: [{ section: "Kitchen", items: [] }] },
    } }));
    expect(headings(drawn(document))).toEqual(expect.arrayContaining(["LAYOUT", "SETUP / DECOR"]));
    const without = headings(drawn({ ...document, beo: { ...document.beo!, areaPhotos: [] } }));
    for (const heading of ["LAYOUT", "SETUP / DECOR", "CLEANUP CHECKLIST"]) expect(without).not.toContain(heading);
  });
});

describe("a BEO with every section empty", () => {
  it("prints one page with the event's name, date and time and nothing else", async () => {
    for (const document of [documentOf(emptyBeoView()), built()]) {
      expect(lines(drawn(document))).toEqual(header);
      expect(await pagesOf(drawn(document))).toBe(1);
    }
  });

  it("still does when its template starts every section on a page of its own", async () => {
    const top = block({ id: "top", kind: "locked", name: "Header", repeat: true, content: rich.doc(rich.p("Synthetic Catering")) });
    const blocks = [top, ...base.flatMap((one, index) => [one, pageBreak(`break-${index}`)])];
    const model = drawn(documentOf(emptyBeoView()), blocks);
    expect(plainText(model.header)).toContain("Synthetic Catering");
    expect(lines(model)).toEqual(header);
    expect(model.body.some((one) => one.kind === "pageBreak")).toBe(false);
    expect(await pagesOf(model)).toBe(1);
  });

  it("says no date while the event has none", () => {
    const document = documentOf(emptyBeoView());
    expect(lines(drawn({ ...document, values: { ...document.values, date: "", time: "" } }))).toEqual([header[0]]);
  });
});

describe("placeholder text", () => {
  it.each(["Not set", "none", "TBD."])("%s alone in every section leaves them all out", (word) => {
    const empty = emptyBeoView().content;
    const view = beoView({ content: {
      ...empty,
      summary: { ...empty.summary, dressCode: word, components: word, salesperson: word },
      foodSetup: { ...empty.foodSetup, courses: [{ course: "Mains", lines: [{ id: BEO_IDS.counters, recipeId: null, name: word, quantity: null, tbd: true, allergens: [], dietaryTags: [], notes: word }] },
        { course: "Bar", lines: [{ id: BEO_IDS.counters, recipeId: null, name: word, quantity: null, tbd: true, allergens: [], dietaryTags: [], notes: "" }] }] },
      staff: { ...noStaff, productionLead: word },
      runOfShow: { enabled: true, rows: [] },
      layout: { areas: [{ id: BEO_IDS.patio, name: "Lawn", notes: word, hasScene: false }], loadInNotes: word, parkingNotes: word },
      setupCleanup: { transportationNotes: word, setupDetails: word, areas: [], cleanup: [{ section: "Kitchen", items: [{ id: BEO_IDS.counters, label: word, checkedAt: null, checkedBy: null }] }] },
      notes: { additionalNotes: word },
      pullLists: [{ location: "Warehouse", lines: [{ name: word, quantity: null, tbd: true, left: false, unload: "" }] }],
    } });
    const document = documentOf(view);
    const typed = { ...document, customSections: [{ id: "c1", title: "Parking", content: rich.doc(rich.p(word)), lines: [] }], beo: { ...document.beo!, areaPhotos: [] } };
    expect(lines(drawn(typed))).toEqual(header);
  });

  it("does the same built from a proposal, where a note on a line is content", () => {
    const line = { id: "s1", position: "TBD", hourlyRateCents: 0, hours: 0, count: 1 };
    const document = built({
      catering: { perGuestCents: null, menuItems: [{ id: "m1", recipeId: null, name: "None", group: "Mains" }], customItems: [{ id: "c1", name: "Not set", priceCents: 0, details: "" }] },
      staffing: [line],
      rentals: [{ id: "r1", itemId: null, item: "TBD", details: "", category: "", unitPriceCents: 0, quantity: 2, source: "manual", generatedQuantity: null, associatedFrom: [] }],
    }, { kitchenNotes: { Mains: "None" }, timeline: [{ id: "t1", time: "", what: "TBD", who: "" }] });
    expect(lines(drawn(document))).toEqual(header);
    const noted = { ...document, beo: { ...document.beo!, lineNotes: { [beoLineKey.staff(line)]: "Ask the host how many" } } };
    expect(headings(drawn(noted))).toEqual(["STAFF"]);
  });

  it("stays beside what is filled in", () => {
    const summary = { ...emptyBeoView().content.summary, dressCode: "All black" };
    const text = plainText(drawn(documentOf(beoView({ content: { ...emptyBeoView().content, summary } }))).body);
    for (const expected of ["EVENT SUMMARY", "Dress code: All black", "Set up: TBD"]) expect(text).toContain(expected);
  });
});

describe("a section that gets content", () => {
  it("prints between the sections that were either side of it", () => {
    const without = documentOf(beoView({ content: { staff: noStaff } }));
    const before = headings(drawn(without));
    expect(before.slice(0, 4)).toEqual(["EVENT SUMMARY", "MENU FOR 64 GUESTS", "DRINKS", "TIMELINE"]);
    const after = headings(drawn(documentOf(beoView({ content: { staff: oneShift } }))));
    expect(after).toEqual([...before.slice(0, 3), "STAFF", ...before.slice(3)]);
  });

  it("prints on a photo alone, and on a kitchen note with no dish", () => {
    const photo = built({ photos: [{ id: "p1", attachmentId: PICTURE.plan, caption: "" }] });
    expect(headings(drawn(photo))).toEqual(["PHOTOS"]);
    const note = drawn(built({}, { kitchenNotes: { "": "Nut-free kitchen" } }));
    expect(lines(note)).toEqual([...header, "MENU", "Kitchen notes: Nut-free kitchen"]);
  });

  it("prints a timeline and a custom section its template has no place for", () => {
    const document = built({ customSections: [{ id: "c1", title: "Parking", content: rich.doc(rich.p("Use the side gate.")), lines: [] }] }, { timeline: [{ id: "t1", time: "7pm", what: "Doors", who: "" }] });
    expect(headings(drawn(document, base.filter((one) => one.id === "summary")))).toEqual(["TIMELINE", "PARKING"]);
  });
});

describe("sections added to the template", () => {
  const document = documentOf(beoView());
  const parking = block({ id: "parking", kind: "fields", name: "Where", fields: ["location"], schedule: false });
  const locked = (id: string, ...content: Parameters<typeof rich.doc>) => block({ id, kind: "locked", name: id, content: rich.doc(...content) });

  it("follow the same rule: fields, locked text and custom sections with nothing in them are left out", () => {
    const added = [
      parking,
      locked("Placeholder", rich.h(2, "HOUSE RULES"), rich.p("TBD")),
      locked("Address", rich.h(2, "GETTING THERE"), rich.p("{Location}")),
      locked("Divider", rich.h(2, "KITCHEN COPY")),
    ];
    const typed = { ...document, customSections: [
      { id: "c1", title: "Empty one", content: rich.doc(rich.p("")), lines: [] },
      { id: "c2", title: "Filled one", content: rich.doc(rich.p("Use the side gate.")), lines: [] },
    ] };
    const full = headings(drawn(typed, [...base, ...added]));
    expect(full).toEqual(expect.arrayContaining(["WHERE", "GETTING THERE", "KITCHEN COPY", "FILLED ONE"]));
    for (const heading of ["HOUSE RULES", "EMPTY ONE"]) expect(full).not.toContain(heading);
    const nowhere = headings(drawn({ ...typed, values: { ...typed.values, location: "" } }, [...base, ...added]));
    expect(nowhere).toEqual(full.filter((heading) => !["WHERE", "GETTING THERE"].includes(heading)));
  });

  it("have their own fields alone: the event's details print once", () => {
    const text = plainText(drawn(document, [...base, parking]).body);
    expect(text.split("Dress code: All black")).toHaveLength(2);
    expect(text).toMatch(/WHERE\n[^\n]*Location: Sample Hall/);
  });

  it("don't show anyone a section that is empty only because its details are hidden from them", () => {
    const blocks = [...base, block({ id: "host", kind: "fields", name: "Reach the host", fields: ["phone", "email"], schedule: false }), locked("Call", rich.h(2, "CALL FIRST"), rich.p("{Phone}"))];
    const seen = (role: "sales_manager" | "part_time_staff", seesContacts: boolean) => {
      const view = beoView();
      const content = projectBeo({ userId: "u", role, employmentType: seesContacts ? "full_time" : "part_time" }, view.content);
      const own = olderBeo({ ...view, content }, { seesContacts }).context.document;
      return { printed: headings(drawn(own, blocks)), editor: beoEditorSections(blocks, own) };
    };
    expect(seen("sales_manager", true).printed).toEqual(expect.arrayContaining(["REACH THE HOST", "CALL FIRST"]));
    const helper = seen("part_time_staff", false).printed;
    for (const heading of ["REACH THE HOST", "CALL FIRST"]) expect(helper).not.toContain(heading);
  });
});

describe("page breaks around a section that is left out", () => {
  const split = [base[0], pageBreak("b1"), base[1], base[2], pageBreak("b2"), base[3], pageBreak("b3"), base[4]];
  const keys = (document: StructuredDocument, blocks = split) => beoPrintedSections(blocks, document).map((entry) => entry.key).slice(0, 8);
  const full = documentOf(beoView());
  const bare = { runOfShow: { ...beoView().content.runOfShow, enabled: false }, layout: emptyBeoView().content.layout, setupCleanup: emptyBeoView().content.setupCleanup, pullLists: [], pullTables: [], notes: { additionalNotes: "" } };

  it("go with it, so no page is left empty and the page count shrinks", async () => {
    expect(keys(full)).toEqual(["summary", "page_break", "menu", "drinks", "page_break", "staff", "page_break", "timeline"]);
    const all = documentOf(beoView({ content: bare }));
    const noStaffAt = documentOf(beoView({ content: { ...bare, staff: noStaff } }));
    expect(keys(noStaffAt)).toEqual(["summary", "page_break", "menu", "drinks", "page_break", "timeline"]);
    expect([await pagesOf(drawn(all, split)), await pagesOf(drawn(noStaffAt, split))]).toEqual([4, 3]);
  });

  it("go at the start and the end too", () => {
    const { event, summary } = emptyBeoView().content;
    const document = documentOf(beoView({ content: { ...bare, event, summary, staff: noStaff, timeline: [] } }));
    expect(keys(document)).toEqual(["menu", "drinks"]);
  });
});

describe("the files and copies of a BEO", () => {
  it("have the sections its page has", async () => {
    const structured = olderBeo(beoView({ content: { staff: noStaff, timeline: [], pullLists: [], pullTables: [] } }));
    const page = drawn(structured.context.document);
    const copy = buildProposalModel(await beoRenderInputWith(structured, new Map()));
    expect(headings(copy)).toEqual(headings(page));
    const { bytes } = await renderPdf(page, nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    let printed = "";
    for (let number = 1; number <= pdf.numPages; number++)
      printed += (await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("\n") + "\n";
    const all = headings(drawn(documentOf(beoView())));
    const squash = (value: string) => value.replace(/\s+/g, "");
    expect(all.filter((heading) => squash(printed).includes(squash(heading)))).toEqual(headings(page));
  });
});

describe("in the editor", () => {
  it("every section is there, and the empty ones are said not to print", () => {
    const marks = (view: BeoView) => Object.fromEntries(beoEditorSections(base, documentOf(view)).map((section) => [section.key, section.prints]));
    const all = ["summary", "menu", "drinks", "staff", "setup", "cleanup", "timeline", "run_of_show", "layout", "pull_lists", "photos", "custom", "notes"];
    const empty = marks(emptyBeoView());
    // Run of the Show is there once a BEO has it.
    expect(Object.keys(empty)).toEqual(all.filter((key) => key !== "run_of_show"));
    expect(Object.values(empty).some(Boolean)).toBe(false);
    const full = marks(beoView());
    expect(Object.keys(full)).toEqual(all);
    expect(Object.keys(full).filter((key) => !full[key])).toEqual(["photos", "custom"]);
  });

  it("a block of fields left out of a summary that prints is named", () => {
    const blocks = [...base, block({ id: "where", kind: "fields", name: "Where", fields: ["location"], schedule: false })];
    const document = documentOf(beoView());
    const summary = (values: StructuredDocument["values"]) => beoEditorSections(blocks, { ...document, values })[0];
    expect(summary(document.values)).toMatchObject({ key: "summary", prints: true, leftOut: [] });
    expect(summary({ ...document.values, location: "TBD" })).toMatchObject({ prints: true, leftOut: ["Where"] });
  });
});
