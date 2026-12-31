import { beoViewSchema, type BeoContent, type BeoView } from "../../../shared/beo";

// An event's BEO with something in every section. Invented values only.
export const BEO_IDS = {
  event: "e0000000-0000-4000-8000-000000000402",
  beo: "b0000000-0000-4000-8000-000000000402",
  patio: "a0000000-0000-4000-8000-000000000402",
  dock: "a0000000-0000-4000-8000-000000000403",
  counters: "c0000000-0000-4000-8000-000000000402",
  dish: "d0000000-0000-4000-8000-000000000402",
};

const content = {
  header: { title: "BEO", eventId: BEO_IDS.event, eventDate: "Saturday, May 8, 2027" },
  event: {
    title: "Sample Harbor Reunion", client: "Testwood Family", venue: "Sample Hall", address: "12 Example Lane",
    pointOfContact: { name: "Pat Example", role: "Host", phone: "5550100", email: "pat@example.test" },
    venueContacts: [{ name: "Vic Example", role: "Venue Manager", phone: "5550101", email: "vic@example.test" }],
    clientContacts: [{ name: "Cam Example", role: "Planner", phone: "5550102", email: "cam@example.test" }],
    contactHidden: false,
  },
  summary: {
    date: "2027-05-08", startTime: "17:00", endTime: "22:00", arrivalTime: "15:00", eventType: "Reunion",
    serviceType: "Full service", foodServiceStyle: "Plated", guestCount: 64, servings: 70, dressCode: "All black",
    salesperson: "Sam Sample", components: "food, drinks", transportation: ["Truck 2"], setupStart: "15:00", setupEnd: "17:00",
    breakdownStart: "22:00", breakdownEnd: "23:00",
  },
  foodSetup: {
    leavesKitchenTime: "16:00",
    courses: [
      { course: "Mains", lines: [{ name: "Sample chicken", quantity: 64, tbd: false, allergens: ["nut"], dietaryTags: ["GF"], notes: "Sauce on the side" }] },
      { course: "Bar", lines: [{ name: "Mock lemonade", quantity: null, tbd: true, allergens: [], dietaryTags: [], notes: "" }] },
    ],
    allergens: ["nut"], dietaryTags: ["GF"], tbdCount: 1,
  },
  staff: {
    productionLead: "Robin Sample", assistantLeads: ["Alex Sample"], openSlots: 1,
    shifts: [{ kind: "event", kindLabel: "Event", date: "2027-05-08", startTime: "15:00", endTime: "23:00", activities: "Serve dinner",
      slots: [{ label: "Server 1", department: "FOH", assignee: null, open: true }, { label: "Chef 1", department: "BOH", assignee: "Jo Sample", open: false }] }],
  },
  timeline: [{ date: "2027-05-08", isEventDay: true, shifts: [],
    entries: [{ startTime: "17:00", endTime: "18:00", activity: "Cocktail hour", who: "Bar", where: "Patio" }] }],
  equipment: { groups: [], tbdCount: 0 },
  runOfShow: { enabled: true, rows: [{ id: "run-1", time: "19:00", cue: "Toast", owner: "Host", notes: "Mic ready" }] },
  layout: { areas: [{ id: BEO_IDS.patio, name: "Patio", notes: "Tables in rows", hasScene: true }], loadInNotes: "Back door", parkingNotes: "Lot B" },
  setupCleanup: {
    transportationNotes: "Load Friday", setupDetails: "Linens on all tables",
    areas: [{ id: BEO_IDS.dock, name: "Loading dock", notes: "Ramp down", hasScene: false }],
    cleanup: [{ section: "Kitchen", items: [{ id: BEO_IDS.counters, label: "Wipe counters", checkedAt: null, checkedBy: null }] }],
  },
  notes: { additionalNotes: "Bring extra ice" },
  drinks: null,
  pullLists: [{ location: "Warehouse", lines: [{ name: "Chafing dish", quantity: 4, tbd: false, left: true, unload: "Kitchen" }] }],
  pullTables: [{ list: "rental", sections: [{ id: null, name: null,
    lines: [{ id: BEO_IDS.dish, name: "Chafing dish", quantity: 4, tbd: false, unload: "Kitchen", pulled: true, loaded: true }] }] }],
};

export function beoView(change: Partial<Omit<BeoView, "content">> & { content?: Partial<BeoContent> } = {}): BeoView {
  return beoViewSchema.parse({
    eventId: BEO_IDS.event, exists: true, id: BEO_IDS.beo, changes: [], canEdit: true, canCheckOff: true,
    source: null,
    ...change, content: { ...content, ...change.content },
  });
}

// The same event with nothing planned yet: a day, a start and a name.
export const emptyBeoView = () => beoView({ content: {
  event: { ...content.event, client: "", venue: "", address: "", pointOfContact: null, venueContacts: [], clientContacts: [] },
  summary: {
    date: "2027-05-08", startTime: "17:00", endTime: null, arrivalTime: null, eventType: "", serviceType: "", foodServiceStyle: "",
    guestCount: null, servings: null, dressCode: "", salesperson: null, components: "", transportation: [],
    setupStart: null, setupEnd: null, breakdownStart: null, breakdownEnd: null,
  },
  foodSetup: { leavesKitchenTime: null, courses: [], allergens: [], dietaryTags: [], tbdCount: 0 },
  staff: { productionLead: null, assistantLeads: [], openSlots: 0, shifts: [] },
  timeline: [],
  runOfShow: { enabled: false, rows: [] },
  rentalDivision: { enabled: false, rows: [] },
  layout: { areas: [], loadInNotes: "", parkingNotes: "" },
  setupCleanup: { transportationNotes: "", setupDetails: "", areas: [], cleanup: [] },
  notes: { additionalNotes: "" },
  pullLists: [],
  pullTables: [],
} });
