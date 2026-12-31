import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { beoEditorSections } from "../../shared/beo-document";
import type { BeoContent } from "../../shared/beo";
import { layoutText, type Layout } from "../../shared/doc-layout";
import { plainText } from "../../shared/doc-model";
import { forWord, prepare, renderPdf } from "../../shared/doc-pdf";
import { baseBeoContent } from "../../shared/document-template";
import { buildProposalModel, type RenderInput } from "../../shared/proposal-model";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { sampleBeo, sampleBeoContent } from "../../src/features/documents/render/sample-beo";
import { drawnLines, find, overlap, pageText } from "../fixtures/documents/drawn-lines";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

// The BEO in color, drawn from a full invented event: which sections print, where
// they stand and what they say.

const ID = "00000000-0000-4000-8000-0000000000be";
const template = { id: ID, templateId: ID, number: 1, content: baseBeoContent() };
const beoOf = (change: (content: BeoContent) => void = () => {}, input: (input: RenderInput) => void = () => {}) => {
  const content = sampleBeoContent();
  change(content);
  const made = { ...sampleBeo(template, content), salesperson: { name: "Sam Sample", title: "Event Designer", phone: "(202) 555-0100", email: "sam@example.com" }, marks: { of: "document" } } as RenderInput;
  input(made);
  return made;
};
const draw = async (input: RenderInput) => (await prepare(buildProposalModel(input), nodeFonts)).layout;
const place = (layout: Layout, id: string) => {
  const box = layout.sections.find((one) => one.id === id);
  if (!box) throw new Error(`The ${id} section isn't on the pages.`);
  return { ...box, page: box.page + 1 };
};
const pagesOf = (layout: Layout) => Object.fromEntries(layout.sections.map((one) => [one.id, one.page + 1] as const).reverse());

describe("the base BEO", () => {
  it("prints its sections in place: food and drinks beside the schedule and the staff, then the pull list and the layout, then the setup and the photos", async () => {
    const layout = await draw(beoOf());
    expect(layout.pages).toHaveLength(3);
    expect(pagesOf(layout)).toEqual({ summary: 1, menu: 1, timeline: 1, drinks: 1, staff: 1, "pull-list": 2, layout: 2, setup: 3, photos: 3 });
    const [summary, food, schedule, drinks, staff, pulls, floor, setup, photos] = ["summary", "menu", "timeline", "drinks", "staff", "pull-list", "layout", "setup", "photos"].map((id) => place(layout, id));
    expect([schedule.y, staff.y]).toEqual([food.y, drinks.y]);
    expect(food.y).toBeGreaterThan(summary.y);
    expect(drinks.y).toBeGreaterThan(food.y);
    expect(schedule.x).toBeCloseTo(staff.x);
    expect(floor.y).toBeGreaterThan(pulls.y);
    expect(photos.y).toBeGreaterThan(setup.y);
    expect(overlap(drawnLines(layout))).toBeNull();
  });

  it("has the twelve rows of the event summary, the second column in line with the sections beside others", async () => {
    const layout = await draw(beoOf());
    const lines = drawnLines(layout).filter((line) => line.page === 1);
    const labels = (names: string[]) => names.map((name) => find(lines, name));
    const left = labels(["Date", "Address", "Guests", "Event Type", "Components", "Transportation"]);
    const right = labels(["Client", "Contact", "Food Ready By", "Set Up", "Event", "Breakdown"]);
    for (const column of [left, right]) {
      expect(new Set(column.map((line) => line.x)).size).toBe(1);
      expect(column.map((line) => line.y)).toEqual(column.map((line) => line.y).sort((a, b) => a - b));
    }
    expect(right[0].x).toBeCloseTo(place(layout, "timeline").x);
    for (const value of ["(202) 555-0145", "1:45 PM", "Box Truck 1 & Van 2", "6:00 PM – 10:00 PM"]) find(lines, value);
  });

  it("shows the client's phone, their email without one, and no contact to someone who may not see it", async () => {
    const text = async (change: Record<string, string>) => pageText(await draw(beoOf(undefined, (input) => { input.values = { ...input.values, ...change }; })), 1);
    expect(await text({})).not.toContain("olivia@example.com");
    expect(await text({ phone: "" })).toMatch(/Contact\nolivia@example\.com/);
    expect(await text({ phone: "", email: "" })).not.toContain("Contact");
  });

  it("reads TBD without a time the food is ready", async () => {
    const lines = drawnLines(await draw(beoOf((content) => { content.foodSetup.leavesKitchenTime = null; })));
    const label = find(lines, "Food Ready By");
    expect(lines.find((line) => line.page === 1 && line.x > label.x && Math.abs(line.y - label.y) < 0.5)?.text).toBe("TBD");
  });

  it("says when an event has no drinks", async () => {
    for (const change of [(content: BeoContent) => { content.drinks!.shown = false; }, (content: BeoContent) => { content.drinks!.packages = []; content.drinks!.others = []; }]) {
      const layout = await draw(beoOf(change));
      const box = place(layout, "drinks");
      expect(drawnLines(layout).filter((line) => line.page === box.page && line.x >= box.x && line.x < box.x + box.w && line.y > box.y && line.y < box.y + box.h).map((line) => line.text)).toEqual(["DRINKS", "No Drinks Added"]);
    }
  });

  it("moves the staff and then the schedule to page 2 when page 1 is too full, with the pull list under them", async () => {
    const layout = await draw(beoOf((content) => {
      const [shift] = content.staff.shifts;
      shift.slots = Array.from({ length: 20 }, (_, index) => ({ ...shift.slots[0], id: `57000000-0000-4000-8000-${String(index).padStart(12, "0")}`, label: `Server ${index + 1}` }));
    }, ({ document }) => {
      const [row] = document.beo!.timeline;
      document.beo!.timeline = Array.from({ length: 21 }, (_, index) => ({ ...row, id: `71000000-0000-4000-8000-${String(index).padStart(12, "0")}`, what: `Moment ${index + 1}` }));
    }));
    expect(pagesOf(layout)).toMatchObject({ summary: 1, menu: 1, drinks: 1, timeline: 2, staff: 2, "pull-list": 2 });
    expect(place(layout, "timeline").y).toBe(place(layout, "staff").y);
    expect(place(layout, "drinks").y).toBe(place(layout, "menu").y);
    expect(place(layout, "pull-list").y).toBeGreaterThan(place(layout, "staff").y);
  });

  it("starts the layout on the next page whole when the pull list leaves no room for it", async () => {
    const layout = await draw(beoOf((content) => {
      const [first] = content.pullTables[0].sections;
      first.lines = Array.from({ length: 16 }, (_, index) => ({ ...first.lines[0], id: `11000000-0000-4000-8000-${String(index).padStart(12, "0")}` }));
    }));
    expect(place(layout, "pull-list").page).toBe(2);
    expect(layout.sections.filter((one) => one.id === "layout").map((one) => one.page + 1)).toEqual([3]);
  });

  it("has the band with the booking manager and the footer on every page", async () => {
    const layout = await draw(beoOf());
    for (const { number, items } of layout.pages) {
      const text = pageText(layout, number);
      for (const words of ["Your Company Name", "Booking Manager", "Sam Sample", "(202) 555-0100", "sam@example.com", `Page ${number} of 3`, "BEO · Harbor Lights Gala"]) expect(text).toContain(words);
      expect(items[0]).toMatchObject({ kind: "rect", x: 0, y: 0, w: 612 });
    }
    // Nobody has the event yet.
    expect(pageText(await draw(beoOf(undefined, (input) => { delete input.salesperson; input.values = { ...input.values, salesperson: "" }; })), 1)).not.toContain("Booking Manager");
  });

  it("marks a key moment with a filled dot and a highlight, and prints what happens after the event under the schedule", async () => {
    const layout = await draw(beoOf());
    const items = layout.pages[0].items;
    const texts = items.flatMap((item) => (item.kind === "text" ? [item] : []));
    const [toast, band] = ["Toast", "Band Starts"].map((name) => texts.find((item) => item.text === name)!);
    const highlighted = (one: { x: number; y: number }) => items.some((item) => item.kind === "rect" && Math.abs(item.x - one.x) < 3 && item.y < one.y && item.y + item.h > one.y);
    expect([highlighted(toast), highlighted(band)]).toEqual([true, false]);
    // The mark on the line of the schedule, beside each.
    const dot = (one: { x: number; y: number }) => items.flatMap((item) => (item.kind === "box" && item.w < 6 && item.x < one.x && Math.abs(item.y + item.h / 2 - one.y) < 5 ? [item.fill] : []));
    expect([dot(toast), dot(band)]).toEqual([["2f6f55"], ["ffffff"]]);
    expect(find(drawnLines(layout), /^Post Event: Jordan and Sam unload the truck/).y).toBeGreaterThan(find(drawnLines(layout), "Full Cleanup, Load the Truck").y);
  });

  it("ends with what the summary has no row for, and leaves it out when there is none", async () => {
    const layout = await draw(beoOf((content) => {
      Object.assign(content.summary, { arrivalTime: "14:30", dressCode: "Black tie" });
      content.event.venueContacts = [{ name: "Vic Example", role: "manager", phone: "", email: "" }];
    }));
    expect(place(layout, "details")).toMatchObject({ page: 3 });
    expect(pageText(layout, 3)).toContain("MORE EVENT DETAILS\nCrew Arrives\n2:30 PM\nDress Code\nBlack tie\nVenue Contact\nVic Example (manager)");
  });

  it("reads OPEN for a position with nobody in it", async () => {
    const lines = drawnLines(await draw(beoOf()));
    expect(lines.filter((line) => line.text === "OPEN")).toHaveLength(2);
    expect(lines.filter((line) => line.text === "Chef 1").map((line) => line.y)).toContain(lines.filter((line) => line.text === "OPEN")[1].y);
  });
});

describe("servings on the page", () => {
  it("keeps a dish's note and tags beside its name when they fit, else the note under it, clear of its servings", async () => {
    const lines = drawnLines(await draw(beoOf()));
    const servings = (name: RegExp) => { const line = find(lines, name); return { line, end: lines.find((one) => one.page === line.page && one.x > line.right && one.x < 360 && Math.abs(one.y - line.y) < 0.5)! }; };
    const short = servings(/^Mushroom Tartlet · heat lamp/);
    expect(short.end.text).toBe("120");
    const long = servings(/^Herbed Farro Salad/);
    expect(long.end.text).toBe("80");
    expect(find(lines, "dressing and nuts on the side").y).toBeGreaterThan(long.line.y);
    // 0.3 in is 21.6 points.
    for (const { line, end } of [short, long, servings(/^Braised Short Rib/)]) expect(end.x - line.right).toBeGreaterThanOrEqual(21.6);
  });

  it("prints what a package comes to, and what someone typed in its place", async () => {
    const input = beoOf();
    const [pack] = input.document.beo!.content!.drinks!.packages;
    const [dish] = input.document.beo!.content!.foodSetup.courses[0].lines;
    expect(pageText(await draw(input), 1)).toMatch(/960 servings/);
    input.document.beo!.servings = { [`package:${pack.id}`]: "2 kegs", [`menu:${dish.id}`]: "240 pieces" };
    const text = pageText(await draw(input), 1);
    expect(text).not.toContain("960 servings");
    expect(text).toContain("2 kegs");
    expect(text).toContain("240 pieces");
  });
});

describe("pull lists on the page", () => {
  it("are a table for each list, with its sections in bands and what is pulled and loaded ticked", async () => {
    const input = beoOf((content) => { Object.assign(content.pullTables[0].sections[0].lines[0], { pulled: true }); Object.assign(content.pullTables[0].sections[0].lines[1], { pulled: true, loaded: true }); });
    const model = buildProposalModel(input);
    const text = plainText(model.body);
    expect(text.match(/PULLED \| LOADED \| QTY \| ITEM \| UNLOAD/g)).toHaveLength(3);
    expect(text).toContain("[x] | [ ] | 120 | Chiavari Chair, Gold | floor\n[x] | [x] | 12 | Round Table, 60 in | floor\nDECOR\n[ ] | [ ] | 14 | Ivory Linen, 120 in | floor");
    const lines = drawnLines((await prepare(model, nodeFonts)).layout);
    expect(["Rentals", "Bar", "Misc"].map((name) => find(lines, name).page)).toEqual([2, 2, 2]);
  });

  it("repeat their heading on the next page, and no band is the last line of one", async () => {
    for (let extra = 18; extra < 34; extra += 3) {
      const layout = await draw(beoOf((content) => {
        const [first] = content.pullTables[0].sections;
        first.lines = Array.from({ length: extra }, (_, index) => ({ ...first.lines[0], id: `11000000-0000-4000-8000-${String(index).padStart(12, "0")}` }));
      }));
      const lines = drawnLines(layout).filter((line) => line.y > 90 && line.y < 735);
      for (const page of new Set(layout.sections.filter((one) => one.id === "pull-list").map((one) => one.page + 1))) {
        const last = lines.filter((line) => line.page === page).sort((a, b) => b.y - a.y)[0];
        expect(["DECOR", "BUFFET", "RENTALS", "TRANSPORT", "PULLED"]).not.toContain(last.text);
        expect(lines.some((line) => line.page === page && line.text === "PULLED")).toBe(true);
      }
    }
  });

  it("never cut a word of their heading, in any of the fonts and margins", async () => {
    const wide = beoOf(undefined, (input) => {
      const style = { ...input.template.content.style, bodyFont: "Playfair Display" as const, headingFont: "Playfair Display" as const, margins: { top: 0.5, side: 1.2, bottom: 0.55 } };
      input.template = { ...input.template, content: { ...input.template.content, style } };
    });
    const lines = drawnLines(await draw(wide)).map((line) => line.text);
    for (const word of ["PULLED", "LOADED", "QTY", "UNLOAD"]) expect(lines).toContain(word);
  });
});

describe("one BEO everywhere", () => {
  it("says the same in the PDF, and in the Word file with its sections on the same pages", async () => {
    const model = buildProposalModel(beoOf());
    const { bytes, layout } = await renderPdf(model, nodeFonts, "Example CRM");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const squash = (value: string) => value.replace(/\s+/g, "");
    expect(pdf.numPages).toBe(layout.pages.length);
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const content = await (await pdf.getPage(number)).getTextContent();
      expect(squash(content.items.map((item) => ("str" in item ? item.str : "")).join(""))).toBe(squash(layoutText(layout)[number - 1].join("")));
    }
    const { model: read } = await readDocx(await writeDocxBytes(await forWord(model, nodeFonts)));
    const pages = plainText(read.body).split("\f");
    expect(pages).toHaveLength(3);
    [["EVENT SUMMARY", "FOOD", "SCHEDULE", "DRINKS", "STAFF", "960 servings"], ["PULL LIST", "LAYOUT"], ["SETUP AND DECOR LIST", "PHOTOS OF THE SPACE"]]
      .forEach((names, page) => names.forEach((name) => expect(pages[page]).toContain(name)));
  });

  it("says in the editor which sections print", async () => {
    const input = beoOf((content) => { content.drinks!.shown = false; content.guestRestrictions = { ...content.guestRestrictions!, allergies: [], dietary: [], noneReported: null }; });
    const listed = beoEditorSections(input.template.content.blocks, input.document, input.values, { inColor: true });
    const prints = Object.fromEntries(listed.map((one) => [one.key, one.prints]));
    expect(prints).toMatchObject({ summary: true, menu: true, timeline: true, drinks: true, staff: true, pull_lists: true, layout: true, setup: true, photos: true, notes: false, custom: false });
  });
});
