import { describe, expect, it } from "vitest";
import { roles, type Actor, type EmploymentType } from "../../shared/access";
import {
  beoFields,
  beoSections,
  isDrinkCourse,
  staffLine,
  timeRange,
  diffBeoFields,
  snapshotOfFields,
  type BeoContent,
} from "../../shared/beo";
import { projectBeo } from "../../shared/policy";

// The BEO's pure parts: field flattening and diffing, and the one
// projection every surface uses.
const content: BeoContent = {
  header: { title: "Banquet event order", eventId: "e0000000-0000-4000-8000-000000000001", eventDate: "2026-11-14" },
  event: {
    title: "Fall gala",
    client: "Juniper & Co.",
    pointOfContact: { name: "Pat", role: "primary poc", phone: "2025550100", email: "pat@juniper.example" },
    venue: "The Atrium",
    address: "1 Main St",
    venueContacts: [{ name: "Vic", role: "manager", phone: "2025550111", email: "vic@atrium.example" }],
    clientContacts: [{ name: "Pat", role: "primary poc", phone: "2025550100", email: "pat@juniper.example" }],
    contactHidden: false,
  },
  summary: {
    date: "2026-11-14",
    startTime: "18:00",
    endTime: "23:00",
    arrivalTime: null,
    eventType: "Gala",
    serviceType: "",
    foodServiceStyle: "",
    guestCount: 80,
    servings: null,
    dressCode: "Black tie",
    salesperson: "Sam",
    components: "",
    transportation: [],
    setupStart: null,
    setupEnd: null,
    breakdownStart: null,
    breakdownEnd: null,
  },
  foodSetup: {
    leavesKitchenTime: null,
    courses: [
      {
        course: "Mains",
        lines: [{ id: "00000000-0000-4000-8000-000000000301", recipeId: null, name: "Short rib", quantity: null, tbd: true, allergens: ["dairy"], dietaryTags: [], notes: "" }],
      },
    ],
    allergens: ["dairy"],
    dietaryTags: [],
    tbdCount: 1,
  },
  staff: {
    productionLead: null,
    assistantLeads: [],
    shifts: [
      {
        kind: "event_day",
        kindLabel: "Event day",
        date: "2026-11-14",
        startTime: "16:00",
        endTime: "23:30",
        activities: "",
        slots: [{ id: "00000000-0000-4000-8000-000000000302", label: "Server", department: "service", assignee: null, open: true }],
      },
    ],
    openSlots: 1,
  },
  timeline: [{ date: "2026-11-14", isEventDay: true, shifts: [], entries: [] }],
  equipment: { groups: [], tbdCount: 0 },
  runOfShow: { enabled: false, rows: [] },
  rentalDivision: { enabled: false, rows: [] },
  layout: { areas: [], loadInNotes: "", parkingNotes: "" },
  setupCleanup: { transportationNotes: "", setupDetails: "", areas: [], cleanup: [] },
  notes: { additionalNotes: "" },
  guestRestrictions: null,
  pullLists: [],
  pullTables: [],
  drinks: null,
};
const actor = (role: Actor["role"], employmentType: EmploymentType): Actor => ({
  userId: "a0000000-0000-4000-8000-000000000001",
  role,
  employmentType,
});

describe("BEO sections", () => {
  it("lists the ten sections in order", () => {
    expect(beoSections).toEqual([
      "header",
      "event",
      "summary",
      "food_setup",
      "staff",
      "timeline",
      "equipment",
      "layout",
      "setup_cleanup",
      "notes",
    ]);
  });

  it("has no price, cost or payment field anywhere in the data", () => {
    expect(JSON.stringify(content)).not.toMatch(/price|cost|payment|amount/i);
    expect(beoFields(content).map((field) => field.key).join(" ")).not.toMatch(/price|cost|payment/i);
  });

  it("marks open staff slots and TBD quantities in the fields", () => {
    const fields = Object.fromEntries(beoFields(content).map((field) => [field.key, field.value]));
    expect(fields.staff_roster).toContain("Server: OPEN");
    expect(fields.menu).toContain("Short rib × TBD");
  });
});

describe("change tracking", () => {
  it("names only the fields whose value changed", () => {
    const before = snapshotOfFields(beoFields(content));
    const after = beoFields({ ...content, summary: { ...content.summary, dressCode: "Cocktail" } });
    expect(diffBeoFields(before, after)).toEqual([
      { key: "dress_code", label: "Dress code", section: "summary", from: "Black tie", to: "Cocktail" },
    ]);
  });

  it("keeps contact phones and emails out of the fields", () => {
    const text = beoFields(content).map((field) => field.value).join("|");
    expect(text).not.toContain("2025550100");
    expect(text).not.toContain("@");
  });

});

describe("projectBeo", () => {
  // Everyone but Part-time Staff; employment type no longer matters.
  const seesContacts = (role: Actor["role"]) => role !== "part_time_staff";
  const cases = roles.flatMap((role) =>
    (["full_time", "part_time"] as const).map(
      (employmentType) => [role, employmentType, seesContacts(role)] as const,
    ),
  );

  it.each(cases)("%s (%s): phones and emails only for FT+ (%s)", (role, employmentType, sees) => {
    const view = projectBeo(actor(role, employmentType), content);
    const contacts = [
      view.event.pointOfContact!,
      ...view.event.venueContacts,
      ...view.event.clientContacts,
    ];
    for (const contact of contacts) {
      expect(contact.name).not.toBe("");
      expect(contact.role).not.toBe("");
      expect(Boolean(contact.phone)).toBe(sees);
      expect(Boolean(contact.email)).toBe(sees);
    }
    expect(view.event.contactHidden).toBe(!sees);
    // No role ever sees pricing: the projection has nothing priced to show.
    expect(JSON.stringify(view)).not.toMatch(/price|cost|payment|amount/i);
    // The ten sections stay whole for everyone.
    expect(Object.keys(view)).toEqual(Object.keys(content));
  });
});

// The team's sample BEO layout.
describe("BEO layout", () => {
  it("prints drink courses under Drinks", () => {
    for (const course of ["Drinks", "Bar", "Cocktail hour drinks", "Mocktails", "Beer & wine"]) expect(isDrinkCourse(course), course).toBe(true);
    for (const course of ["Dinner - Buffet", "Dessert", "Cocktail Hour Apps"]) expect(isDrinkCourse(course), course).toBe(false);
  });

  it("tracks Components and the Set Up and Breakdown times, empty until filled", () => {
    const fields = beoFields(content);
    expect(fields.find((field) => field.key === "components")?.value).toBe("");
    expect(diffBeoFields({}, fields).map((change) => change.key)).not.toContain("components");
    const filled = beoFields({ ...content, summary: { ...content.summary, components: "food", setupStart: "15:00", setupEnd: "17:00" } });
    expect(filled.find((field) => field.key === "setup_time")?.value).toBe("15:00–17:00");
    expect(timeRange("15:00", null)).toBe("");
    expect(staffLine({ label: "Server 1", assignee: null })).toBe("Server 1 - OPEN");
  });

  it("passes the pull lists through the role projection", () => {
    const pullLists = [{ location: "Warehouse", lines: [{ name: "Chafers", quantity: 4, tbd: false, left: true, unload: "buffet" }] }];
    const part: Actor = { userId: "c0000000-0000-4000-8000-000000000001", role: "part_time_staff" };
    const pullTables: BeoContent["pullTables"] = [{ list: "rental", sections: [{ id: null, name: null, lines: [
      { id: "e0000000-0000-4000-8000-000000000001", name: "Chafers", quantity: 4, tbd: false, unload: "buffet", pulled: true, loaded: true },
    ] }] }];
    expect(projectBeo(part, { ...content, pullLists, pullTables })).toMatchObject({ pullLists, pullTables });
  });
});
