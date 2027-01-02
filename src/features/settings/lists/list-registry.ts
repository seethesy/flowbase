import { listKeys, listLabels, type ListKey } from "../../../../shared/settings";
import { companySettingsLink } from "../../../../shared/settings-tabs";

// Company settings › Setup › Lists: which section each list sits in, the extra words
// its search finds it by, and where its values are offered or shown. A new list
// is one entry here beside its key in shared/settings.ts: the types, and
// tests/settings/list-registry.test.ts, refuse a list without one.

// The Skills list has categories and tables of its own, so it isn't one of
// `listKeys`; it is picked like the others.
export type ListChoice = ListKey | "skills";
export const listChoices: readonly ListChoice[] = [...listKeys, "skills"];
export const listName = (choice: ListChoice) => (choice === "skills" ? "Skills" : listLabels[choice]);
export const isListChoice = (value: string | null): value is ListChoice =>
  value !== null && (listChoices as readonly string[]).includes(value);

// The picker's sections in order, each with its chips' text and fill tokens.
export const listSections = [
  { id: "staffing", name: "Staffing", text: "--success", fill: "--tone-success-bg" },
  { id: "sales-events", name: "Sales and Events", text: "--info", fill: "--tone-info-bg" },
  { id: "kitchen", name: "Kitchen", text: "--warning", fill: "--tone-warning-bg" },
  { id: "inventory", name: "Inventory", text: "--tone-neutral-fg", fill: "--tone-neutral-bg" },
  { id: "marketing", name: "Marketing", text: "--guide-badge-fg", fill: "--guide-badge-bg" },
] as const;
export type ListSection = (typeof listSections)[number];

// Where a list's values are offered or shown, and the page that holds it. A
// place on a record (the event page) opens the page that lists those records.
export const listPlaces = {
  "staff-profile": { name: "Staff Profile", to: "/staff" },
  "staff-filters": { name: "Staff Directory Filters", to: "/staff" },
  "event-staffing": { name: "Event Staffing", to: "/staffing/schedule" },
  "event-timeline": { name: "Event Timeline", to: "/events/overview" },
  "event-page": { name: "Event Page", to: "/events/overview" },
  "event-financials": { name: "Event Financials", to: "/events/overview" },
  "task-templates": { name: "Task Templates", to: "/tasks/templates" },
  "suggested-tasks": { name: "Suggested Tasks", to: companySettingsLink("events", "automatic-tasks") },
  "lead-form": { name: "Lead Form", to: "/leads" },
  "lead-page": { name: "Lead Page", to: "/leads" },
  "lead-filters": { name: "Lead Filters", to: "/leads" },
  proposals: { name: "Proposals", to: "/proposals" },
  "sales-reports": { name: "Sales Reports", to: "/sales/analytics" },
  analytics: { name: "Analytics", to: "/analytics/sales" },
  beos: { name: "BEOs", to: "/events/beos" },
  "recipe-form": { name: "Recipe Form", to: "/recipes" },
  "menu-item-form": { name: "Menu Item Form", to: "/recipes" },
  "recipe-filters": { name: "Recipe Filters", to: "/recipes" },
  "client-recipe-book": { name: "Client Recipe Book", to: "/recipes/client" },
  "ingredient-filters": { name: "Ingredient Filters", to: "/kitchen/ingredients" },
  "ratio-defaults": { name: "Ratio Defaults", to: companySettingsLink("inventory") },
} as const satisfies Record<string, { name: string; to: string }>;
export type ListPlaceId = keyof typeof listPlaces;

export type ListEntry = {
  section: ListSection["id"];
  // Words people may look for the list by, besides its name and section.
  words: string;
  // Empty: no screen offers or shows the values.
  usedIn: readonly ListPlaceId[];
};

// In the picker's order.
export const listRegistry: Record<ListChoice, ListEntry> = {
  staff_position: { section: "staffing", words: "roles jobs crew shifts server bartender",
    usedIn: ["staff-profile", "staff-filters", "event-staffing", "event-timeline", "task-templates", "proposals"] },
  skills: { section: "staffing", words: "abilities training certified certifications",
    usedIn: ["staff-profile", "staff-filters", "event-staffing"] },
  dress_code: { section: "staffing", words: "uniform clothes attire outfit",
    usedIn: ["event-page", "beos"] },
  event_type: { section: "sales-events", words: "wedding corporate private party occasion",
    usedIn: ["lead-form", "event-page", "proposals", "suggested-tasks", "sales-reports"] },
  service_type: { section: "sales-events", words: "full service drop-off delivery",
    usedIn: ["event-page", "beos"] },
  food_service_style: { section: "sales-events", words: "buffet plated stationed stations",
    usedIn: ["lead-page", "event-page", "beos"] },
  lead_source: { section: "sales-events", words: "referral website phone inquiry channel",
    usedIn: ["lead-form", "lead-page", "lead-filters", "sales-reports"] },
  lost_reason: { section: "sales-events", words: "lost leads why competitor price declined",
    usedIn: ["lead-page", "analytics"] },
  cost_category: { section: "sales-events", words: "expenses spending financials",
    usedIn: ["event-financials"] },
  recipe_category: { section: "kitchen", words: "menu dishes courses",
    usedIn: ["recipe-form", "menu-item-form", "recipe-filters", "client-recipe-book"] },
  allergen: { section: "kitchen", words: "allergy allergies nuts gluten dairy shellfish",
    usedIn: ["recipe-form", "recipe-filters", "client-recipe-book", "event-page", "beos"] },
  dietary_tag: { section: "kitchen", words: "diet vegan vegetarian kosher halal",
    usedIn: ["recipe-form", "recipe-filters", "client-recipe-book", "event-page", "beos"] },
  ingredient_category: { section: "kitchen", words: "food produce meat pantry",
    usedIn: ["ingredient-filters", "ratio-defaults"] },
  kitchen_equipment_category: { section: "kitchen", words: "ovens pans tools appliances",
    usedIn: ["ratio-defaults"] },
  rental_category: { section: "inventory", words: "tables chairs linens glassware",
    usedIn: ["ratio-defaults"] },
  decor_category: { section: "inventory", words: "decorations flowers centerpieces",
    usedIn: ["ratio-defaults"] },
  supply_category: { section: "inventory", words: "disposables paper cleaning",
    usedIn: ["ratio-defaults"] },
  vehicle: { section: "inventory", words: "trucks vans cars transport",
    usedIn: [] },
  photo_tag: { section: "marketing", words: "pictures images content labels",
    usedIn: [] },
};

export const sectionOf = (choice: ListChoice): ListSection =>
  listSections.find((section) => section.id === listRegistry[choice].section)!;

// The lists of `choices` with no known section, or no Used In entry that names
// known places.
export function listsMissing(choices: readonly string[], registry: Record<string, ListEntry | undefined> = listRegistry): string[] {
  return choices.filter((choice) => {
    const entry = registry[choice];
    return !entry || !listSections.some((section) => section.id === entry.section)
      || !Array.isArray(entry.usedIn) || entry.usedIn.some((place) => !(place in listPlaces));
  });
}

// The sections with the lists a search leaves: every typed word is found in the
// list's name, its section or its extra words. Sections left empty are out.
export function searchLists(query: string): { section: ListSection; lists: ListChoice[] }[] {
  const typed = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lists = Object.keys(listRegistry) as ListChoice[];
  return listSections.flatMap((section) => {
    const found = lists.filter((choice) => {
      if (listRegistry[choice].section !== section.id) return false;
      const words = `${listName(choice)} ${section.name} ${listRegistry[choice].words}`.toLowerCase();
      return typed.every((word) => words.includes(word));
    });
    return found.length ? [{ section, lists: found }] : [];
  });
}
