import { describe, expect, it } from "vitest";
import { beoPartLabels, beoParts, shownBeoParts, type BeoView } from "../../shared/beo";
import { beoDocModel } from "../../src/features/beo/beo-docx";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { plainText, type DocImage } from "../../src/features/documents/export/doc-model";
import { LOGO_PNG } from "../fixtures/proposals/synthetic-proposal-template";

// The BEO as Word has every section of the print view, in its
// order, from the same data. Invented values only.
const AREA = "a0000000-0000-4000-8000-000000000402";
const photo: DocImage = { kind: "image", data: LOGO_PNG, type: "png", width: 2, height: 1, alt: "Patio plan" };
const view = {
  eventId: "e0000000-0000-4000-8000-000000000402",
  exists: true,
  id: "b0000000-0000-4000-8000-000000000402",
  status: "approved",
  approvedAt: null,
  approvedBy: null,
  changedFields: [],
  changes: [],
  keyFields: [],
  canEdit: true,
  canApprove: false,
  canRequestApproval: false,
  canCheckOff: true,
  source: null,
  content: {
    header: { title: "BEO", eventId: "e0000000-0000-4000-8000-000000000402", eventDate: "Saturday, May 8, 2027" },
    event: {
      title: "Sample Harbor Reunion", client: "Testwood Family", venue: "Sample Hall", address: "12 Example Lane",
      pointOfContact: { name: "Pat Example", role: "Host", phone: "5550100", email: "pat@example.test" },
      venueContacts: [], clientContacts: [], contactHidden: false,
    },
    summary: {
      date: "05/08/2027", startTime: "17:00", endTime: "22:00", arrivalTime: "15:00", eventType: "Reunion",
      serviceType: "Full service", foodServiceStyle: "Plated", guestCount: 64, servings: null, dressCode: "All black",
      salesperson: null, components: "food, drinks", transportation: ["Truck 2"], setupStart: "15:00", setupEnd: "17:00",
      breakdownStart: "22:00", breakdownEnd: "23:00",
    },
    foodSetup: {
      leavesKitchenTime: "16:00",
      courses: [
        { course: "Mains", lines: [{ name: "Sample chicken", quantity: 64, tbd: false, allergens: ["nut"], dietaryTags: ["GF"], notes: "" }] },
        { course: "Bar", lines: [{ name: "Mock lemonade", quantity: null, tbd: true, allergens: [], dietaryTags: [], notes: "" }] },
      ],
      allergens: [], dietaryTags: [], tbdCount: 1,
    },
    staff: {
      productionLead: "Robin Sample", assistantLeads: [], openSlots: 1,
      shifts: [{ kind: "event", kindLabel: "Event", date: "05/08/2027", startTime: "15:00", endTime: "23:00", activities: "Serve",
        slots: [{ label: "Server 1", department: "FOH", assignee: null, open: true }] }],
    },
    timeline: [{ date: "05/08/2027", isEventDay: true, shifts: [],
      entries: [{ startTime: "17:00", endTime: "18:00", activity: "Cocktail hour", who: "Bar", where: "Patio" }] }],
    equipment: { groups: [], tbdCount: 0 },
    runOfShow: { mode: "manual", enabled: true, threshold: 100, rows: [{ time: "19:00", cue: "Toast", owner: "Host", notes: "" }] },
    layout: { areas: [{ id: AREA, name: "Patio", notes: "Tables in rows", hasScene: true }], loadInNotes: "Back door", parkingNotes: "" },
    setupCleanup: { transportationNotes: "", setupDetails: "Linens on all tables", areas: [],
      cleanup: [{ section: "Kitchen", items: [{ id: "c0000000-0000-4000-8000-000000000402", label: "Wipe counters", checkedAt: null, checkedBy: null }] }] },
    notes: { additionalNotes: "Bring extra ice" },
    pullLists: [{ location: "Warehouse", lines: [{ name: "Chafing dish", quantity: 4, tbd: false, left: true, unload: "Kitchen" }] }],
  },
} as unknown as BeoView;

describe("BEO as Word", () => {
  const model = beoDocModel(view, {
    printedAt: "May 1, 2027 9:00 AM",
    company: { name: "Sample Catering Co.", website: "sample-catering.example", logo: null },
    photos: { [AREA]: { annotated: [photo] } },
  });

  it("has every print section in order, with the BEO's data", () => {
    const headings = model.body.filter((block) => block.kind === "paragraph" && block.heading === 2).map((block) => plainText([block]));
    expect(headings).toEqual(beoParts.filter((part) => part !== "header").map((part) => beoPartLabels[part].toUpperCase()));
    const all = plainText(model.body);
    for (const expected of [
      "BEO Sample Harbor Reunion", "Testwood Family", "Sample Hall · 12 Example Lane", "64", "Truck 2",
      "Sample chicken × 64 - *GF, **nut allergy", "Mock lemonade", "Captain: Robin Sample", "Server 1 - OPEN",
      "Cocktail hour", "Toast", "Patio", "Load-in: Back door", "Linens on all tables", "☐ Wipe counters",
      "Inventory - Warehouse", "Chafing dish", "Bring extra ice", "Pat Example (Host)",
    ]) expect(all).toContain(expected);
    // Drinks are the bar course, not the menu.
    const drinksAt = all.indexOf("DRINKS");
    expect(all.indexOf("Mock lemonade")).toBeGreaterThan(drinksAt);
    expect(plainText(model.footer)).toBe("BEO status: Approved · Printed at May 1, 2027 9:00 AM");
    expect(plainText(model.header)).toContain("Sample Catering Co.");
    // The company header is page 1's only, as in the print view.
    expect(model.headerFirstPageOnly).toBe(true);
  });

  it("hides contact details from staff who may not see them", () => {
    const hidden = beoDocModel({ ...view, content: { ...view.content, event: { ...view.content.event, contactHidden: true } } }, {
      printedAt: "", company: { name: "Sample Catering Co." },
    });
    expect(plainText(hidden.body)).not.toContain("pat@example.test");
    expect(plainText(hidden.body)).toContain("Your role can't see phone numbers and emails.");
  });

  it("writes a .docx that opens with every section, tables and the layout photo", async () => {
    const { model: reopened } = await readDocx(await writeDocxBytes(model));
    const text = plainText(reopened.body);
    for (const part of beoParts.filter((part) => part !== "header")) expect(text).toContain(beoPartLabels[part].toUpperCase());
    expect(reopened.body.filter((block) => block.kind === "table").length).toBeGreaterThanOrEqual(4);
    expect(reopened.body.some((block) => block.kind === "paragraph" && block.content.some((part) => part.kind === "image"))).toBe(true);
    expect(plainText(reopened.footer)).toContain("BEO status: Approved");
  });
});

// The Drinks card in use replaces the drink courses; hidden on the
// event, the BEO leaves Drinks out.
describe("BEO Drinks section", () => {
  const drinks = {
    shown: true,
    packages: [{ name: "Premium Open Bar", items: [
      { name: "Synthetic house red", quantity: 18, unit: "bottle", backupFor: null },
      { name: "Synthetic cava", quantity: 7, unit: "each", backupFor: "Synthetic prosecco" },
    ] }],
    others: [{ name: "Synthetic limes", quantity: 12, unit: "each" }],
  };
  const model = (shown: boolean) => beoDocModel({ ...view, content: { ...view.content, drinks: { ...drinks, shown } } }, {
    printedAt: "", company: { name: "Sample Catering Co." },
  });

  it("lists each package with its items and quantities, naming a backup in use, then other drinks", () => {
    const all = plainText(model(true).body);
    const at = all.indexOf("DRINKS");
    expect(all.indexOf("Premium Open Bar")).toBeGreaterThan(at);
    for (const expected of ["Synthetic house red × 18 bottle", "Synthetic cava × 7 (backup for Synthetic prosecco)", "Other drinks", "Synthetic limes × 12"])
      expect(all).toContain(expected);
    // The bar course is no longer listed under Drinks.
    expect(all).not.toContain("Mock lemonade");
  });

  it("leaves Drinks out when it is hidden on the event", () => {
    const hidden = model(false);
    const headings = hidden.body.filter((block) => block.kind === "paragraph" && block.heading === 2).map((block) => plainText([block]));
    expect(headings).not.toContain("DRINKS");
    expect(plainText(hidden.body)).not.toContain("Premium Open Bar");
    expect(shownBeoParts({ drinks: null })).toEqual(beoParts);
    expect(shownBeoParts({ drinks: { ...drinks, shown: false } })).not.toContain("drinks");
  });
});
