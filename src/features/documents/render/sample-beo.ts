import type { BeoContent } from "../../../../shared/beo";
import { beoContentSchema } from "../../../../shared/beo";
import { beoDocument, startingOptional, type BeoOptional } from "../../../../shared/beo-document";
import type { DocImage } from "../../../../shared/doc-model";
import type { PublishedTemplate } from "../../../../shared/document-template";
import type { EventTimeline } from "../../../../shared/event-timeline";
import type { RenderInput } from "../../../../shared/proposal-model";
import { formatBusinessDate } from "../../../../shared/time";

// The invented event a BEO template is previewed with: one of everything a BEO
// prints. No real client, venue or photo.

const uuid = (kind: string, index: number) => `${kind.padEnd(8, "0")}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const DATE = "2026-11-14";

// A picture of one light color, for the places a photo goes.
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mN49vQVAAVfAq8/r4QPAAAAAElFTkSuQmCC";
const picture = (width: number, height: number, alt: string): DocImage =>
  ({ kind: "image", type: "png", data: Uint8Array.from(atob(PIXEL), (char) => char.charCodeAt(0)), width, height, alt });

type Dish = [name: string, quantity: number | null, notes?: string, dietary?: string[], allergens?: string[]];
const course = (name: string, from: number, dishes: Dish[]) => ({
  course: name, lines: dishes.map(([dish, quantity, notes = "", dietaryTags = [], allergens = []], index) =>
    ({ id: uuid("d15c", from + index), recipeId: null, name: dish, quantity, tbd: quantity === null, allergens, dietaryTags, notes })),
});
const drinks = (...items: [name: string, note: string][]) => items.map(([name, note], index) => ({ ref: `custom:${index}`, name, note, quantity: null, unit: "", backupFor: null }));

type Pulled = [name: string, quantity: number, unload: string];
let line = 0;
const section = (name: string | null, ...lines: Pulled[]) => ({
  id: name && uuid("5ec7", line), name,
  lines: lines.map(([item, quantity, unload]) => ({ id: uuid("11fe", (line += 1)), name: item, quantity, tbd: false, unload, pulled: false, loaded: false })),
});

const entries: [start: string, end: string, what: string, who: string, notes?: string][] = [
  ["13:00", "14:00", "Kitchen Prep Starts", "Chef 1"], ["14:00", "14:30", "Team Leaves the Warehouse", "Drivers"], ["14:30", "16:30", "Team Arrives, Load In", "All staff", "Unload, then set stations and bars"],
  ["16:30", "17:15", "Bars and Stations Set", ""], ["17:15", "17:45", "Staff Meal and Briefing", ""], ["17:45", "18:00", "Reception Ready", ""], ["18:00", "19:15", "Guests Arrive", "", "Passed appetizers"],
  ["19:15", "20:00", "Toast", "", "Quiet on the floor"], ["20:00", "21:15", "Band Starts", ""], ["21:15", "22:00", "Dessert and Coffee", "", "Cut and pass the cake"], ["22:00", "23:30", "Full Cleanup, Load the Truck", "All staff"],
];
const keyMoments = ["Bars and Stations Set", "Reception Ready", "Toast", "Dessert and Coffee"];

export const sampleBeoContent = (): BeoContent => {
  line = 0;
  const area = (index: number, name: string, ...notes: string[]) => ({ id: uuid("a4ea", index), name, notes: notes.join("\n"), hasScene: false });
  return beoContentSchema.parse({
    header: { title: "Banquet event order", eventId: uuid("e", 1), eventDate: DATE },
    event: {
      title: "Harbor Lights Gala", client: "Juniper Example Co.", pointOfContact: { name: "Olivia Sample", role: "", phone: "", email: "" },
      venue: "The Sample Glasshouse", address: "100 Example Way, Washington, DC", venueContacts: [], clientContacts: [], contactHidden: false,
    },
    summary: {
      date: DATE, startTime: "18:00", endTime: "22:00", arrivalTime: null, eventType: "Gala", serviceType: "Full Service", foodServiceStyle: "Stations", guestCount: 120, servings: null, dressCode: "",
      salesperson: "Sam Sample", components: "Food, Drinks, Staffing, Rentals", transportation: ["Box Truck 1", "Van 2"], setupStart: "14:00", setupEnd: "18:00", breakdownStart: "22:00", breakdownEnd: "23:30",
    },
    foodSetup: {
      leavesKitchenTime: "13:45",
      courses: [
        course("Cocktail Hour", 1, [["Whipped Feta Crostini", 240], ["Smoked Salmon Blini", 240], ["Mushroom Tartlet", 120, "heat lamp", ["Vegetarian"]], ["Charcuterie Board", 4, "wood board"]]),
        course("Dinner Stations", 11, [
          ["Braised Short Rib", 120, "chafing, carved to order, horseradish cream on the side", ["Gluten Free"]], ["Roasted Squash Tart", 40, "chafing", ["Vegan"]], ["Charred Broccolini", 120, "chafing"],
          ["Herbed Farro Salad", 80, "dressing and nuts on the side", ["Vegetarian", "Dairy Free", "Egg Free"], ["Nut"]],
        ]),
        course("Dessert", 21, [["Olive Oil Cake", 90, "cake cutting"], ["Chocolate Pot de Creme", 60, "", ["Gluten Free"]]]),
      ],
      allergens: ["Nut"], dietaryTags: [], tbdCount: 0,
    },
    staff: {
      productionLead: "Jordan Sample", assistantLeads: [], openSlots: 2,
      shifts: [{
        kind: "event_day", kindLabel: "Event day", date: DATE, startTime: "14:00", endTime: "23:30", activities: "",
        slots: ([["Server 1", "Sam Rivera"], ["Server 2", "Dana Example"], ["Bartender 1", "Mo Sample"], ["Bartender 2", null], ["Chef 1", null]] as [string, string | null][])
          .map(([label, assignee], index) => ({ id: uuid("570f", index), label, department: "service", assignee, open: assignee === null })),
      }],
    },
    timeline: [], equipment: { groups: [], tbdCount: 0 },
    runOfShow: { enabled: false, rows: [] },
    layout: { areas: [area(1, "Main Floor", "12 rounds of 10, numbers facing the dance floor", "Stations along the east wall, main bar by the entrance", "Kitchen through the west service door")], loadInNotes: "", parkingNotes: "" },
    setupCleanup: {
      transportationNotes: "", setupDetails: "",
      areas: [
        area(2, "Centerpieces", "12 reception tables, 1 each", "- Round mirror in the middle", "- Bud vases, 3 floating candles", "- Table number facing the dance floor"),
        area(3, "Welcome Table", "- Farm table with a white runner", "- Guest book and card box", "- Welcome sign on the easel"),
      ],
      cleanup: [],
    },
    notes: { additionalNotes: "" },
    guestRestrictions: { allergies: ["Tree Nuts"], dietary: ["Vegetarian", "Gluten Free"], detail: "", noneReported: null, updatedAt: null },
    drinks: {
      shown: true,
      packages: [
        { id: uuid("dace", 1), name: "Signature Cocktail Bar", servings: { perGuest: 2, hours: 4, guests: 120 }, items: drinks(["Harbor Spritz", "gin, elderflower, lemon. Garnish: lemon wheel"], ["Smoked Old Fashioned", "bourbon, bitters. Garnish: orange peel"], ["Beer", "lager and a pale ale"]) },
        { id: uuid("dace", 2), name: "Coffee and Tea Service", servings: { perGuest: 1, hours: null, guests: 120 }, items: drinks(["Coffee, Decaf and Tea", "with dessert"]) },
      ],
      others: [{ id: uuid("dace", 3), name: "Sparkling Water", quantity: 240, unit: "cans" }],
    },
    pullTables: [
      { list: "rental", sections: [section(null, ["Chiavari Chair, Gold", 120, "floor"], ["Round Table, 60 in", 12, "floor"]), section("Decor", ["Ivory Linen, 120 in", 14, "floor"], ["Linen Napkin, Ivory", 130, "floor"]), section("Buffet", ["Chafing Dish, 8 qt", 6, "stations"], ["Heat Lamp", 2, "stations"])] },
      { list: "bar", sections: [section(null, ["Bourbon, 750 ml", 6, "main bar"], ["Lemons", 40, "main bar"]), section("Rentals", ["Coupe Glass", 150, "main bar"], ["Portable Bar, 6 ft", 2, "main bar"])] },
      { list: "misc", sections: [section("Transport", ["Hand Truck", 2, "dock"])] },
    ],
  });
};

export const SAMPLE_BEO_VALUES: Record<string, string> = {
  eventTitle: "Harbor Lights Gala", clientName: "Juniper Example Co.", phone: "(202) 555-0145", email: "olivia@example.com", location: "The Sample Glasshouse", guestCount: "120",
  date: formatBusinessDate(DATE), startTime: "6:00 PM", endTime: "10:00 PM", time: "6:00 PM – 10:00 PM", duration: "4 hours", eventType: "Gala", salesperson: "Sam Sample",
};

const timeline = (): EventTimeline["days"] => [{
  date: DATE, isEventDay: true, shifts: [],
  entries: entries.map(([startTime, endTime, activity, who, notes = ""], index) => ({
    id: uuid("71fe", index), kind: "event", date: DATE, startTime, endTime, startsAt: `${DATE}T12:00:00.000Z`, endsAt: `${DATE}T13:00:00.000Z`, activity, who: { type: "role", label: who }, where: "", notes, fromProposal: false,
  })),
}] as unknown as EventTimeline["days"];

// The sections a BEO can have, as one made from this template has them, with lines to show.
const showRows: [time: string, cue: string, owner: string, notes?: string][] = [["17:30", "Guests Seated", "Captain"], ["18:00", "Welcome From the Host", "Host", "Microphone ready"], ["19:15", "Toast", "Servers", "Glasses filled"]];
const rentalRows: [item: string, quantity: string, by: { company?: boolean; client?: boolean; venue?: boolean }, notes?: string][] = [
  ["Chiavari Chair, Gold", "120", { company: true }], ["Round Table, 60 in", "12", { venue: true }], ["Guest Book", "1", { client: true }, "With the card box"], ["Heaters", "4", {}],
];
const sampleOptional = (template: Pick<PublishedTemplate, "content">): BeoOptional => {
  const { runOfShow, rentalDivision } = startingOptional(template.content.blocks);
  return {
    runOfShow: { ...runOfShow, rows: !runOfShow.enabled || runOfShow.rows.length ? runOfShow.rows : showRows.map(([time, cue, owner, notes = ""], index) => ({ id: uuid("5409", index), time, cue, owner, notes })) },
    rentalDivision: { ...rentalDivision, rows: !rentalDivision.enabled ? [] : rentalRows.map(([item, quantity, by, notes = ""], index) => ({ id: uuid("4e47", index), kind: "line", item, quantity, company: false, client: false, venue: false, ...by, notes, pullLineId: null })) },
  };
};

export function sampleBeo(template: Pick<PublishedTemplate, "id" | "templateId" | "number" | "content">, content: BeoContent = { ...sampleBeoContent(), ...sampleOptional(template) }): RenderInput {
  const areas = [...content.layout.areas, ...content.setupCleanup.areas];
  const document = beoDocument({
    template, stored: null, content, values: SAMPLE_BEO_VALUES, timeline: timeline(),
    areaPhotos: areas.map((area, index) => ({ id: area.id, areaId: area.id, group: index < content.layout.areas.length ? "image" : "reference", attachmentId: area.id, caption: "" })),
  });
  document.photos = ["Loading Dock", "Kitchen", "Stations Area"].map((caption, index) => ({ id: uuid("f070", index), attachmentId: uuid("f070", index), caption }));
  document.beo!.keyMoments = document.beo!.timeline.filter((row) => keyMoments.includes(row.what)).map((row) => row.id);
  document.beo!.postEvent = "Jordan and Sam unload the truck. Rack, wash and put away.";
  return {
    template, document, values: SAMPLE_BEO_VALUES, title: SAMPLE_BEO_VALUES.eventTitle, guestCount: 120, company: "Your Company Name",
    images: { photos: new Map([...areas.map((area, index) => [area.id, picture(index < content.layout.areas.length ? 560 : 260, index < content.layout.areas.length ? 310 : 150, area.name)] as const), ...document.photos.map((photo) => [photo.id, picture(400, 170, photo.caption)] as const)]) },
  };
}
