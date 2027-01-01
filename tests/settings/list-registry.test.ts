// @vitest-environment node
import { describe, expect, it } from "vitest";
import { listKeys } from "../../shared/settings";
import { matchNavigation } from "../../src/app/navigation";
import {
  isListChoice,
  listChoices,
  listName,
  listPlaces,
  listRegistry,
  listsMissing,
  searchLists,
} from "../../src/features/settings/lists/list-registry";

// Company settings › Setup › Lists' registry: every list has a section and a Used In
// entry, and the picker's search finds lists by name, section and extra words.
const found = (query: string) => searchLists(query).map(({ section, lists }) => [section.name, lists.map(listName)]);

describe("the lists registry", () => {
  it("gives every list a section and a Used In entry", () => {
    expect(listChoices).toEqual([...listKeys, "skills"]);
    expect(listsMissing(listChoices)).toEqual([]);
    expect(Object.keys(listRegistry).sort()).toEqual([...listChoices].sort());
  });

  it("reports a list added without a section, without Used In or with an unknown place", () => {
    const registry = {
      no_section: { words: "", usedIn: [] },
      no_used_in: { section: "kitchen", words: "" },
      unknown_place: { section: "kitchen", words: "", usedIn: ["nowhere"] },
      fine: { section: "kitchen", words: "", usedIn: [] },
    } as unknown as Record<string, (typeof listRegistry)["skills"]>;
    expect(listsMissing(["not_listed", ...Object.keys(registry)], registry)).toEqual(["not_listed", "no_section", "no_used_in", "unknown_place"]);
  });

  it("sends every Used In place to a page of the app", () => {
    for (const [id, { to }] of Object.entries(listPlaces)) expect(matchNavigation(to.split("?")[0]), id).not.toBeNull();
    const used = new Set(Object.values(listRegistry).flatMap((entry) => entry.usedIn));
    expect(Object.keys(listPlaces).filter((id) => !used.has(id as keyof typeof listPlaces))).toEqual([]);
  });

  it("names where Event Types are used, and nothing for Vehicles", () => {
    expect(listRegistry.event_type.usedIn.map((id) => listPlaces[id].name)).toEqual(["Lead Form", "Event Page", "Proposals", "Suggested Tasks", "Sales Reports"]);
    expect(listRegistry.skills.usedIn.map((id) => listPlaces[id].name)).toEqual(["Staff Profile", "Staff Directory Filters", "Event Staffing"]);
    expect(listRegistry.vehicle.usedIn).toEqual([]);
  });

  it("reads a list from an address", () => {
    expect(isListChoice("skills")).toBe(true);
    expect(isListChoice("event_type")).toBe(true);
    expect(isListChoice("nope")).toBe(false);
    expect(isListChoice(null)).toBe(false);
  });
});

describe("the picker's search", () => {
  it("lists the five sections in order without a search", () => {
    expect(found("")).toEqual([
      ["Staffing", ["Staff Positions", "Skills", "Dress Code Presets"]],
      ["Sales and Events", ["Event Types", "Service Types", "Food Service Styles", "Lead Sources", "Lost Reasons", "Cost Categories"]],
      ["Kitchen", ["Recipe Categories", "Allergens", "Dietary Tags", "Ingredient Categories", "Kitchen Equipment Categories"]],
      ["Inventory", ["Rental Categories", "Decor Categories", "Supply Categories", "Vehicles"]],
      ["Marketing", ["Photo Tags"]],
    ]);
  });

  it("matches a list's name, section and extra words, and hides empty sections", () => {
    expect(found("allerg")).toEqual([["Kitchen", ["Allergens"]]]);
    expect(found("allergy nuts gluten")).toEqual([["Kitchen", ["Allergens"]]]);
    expect(found("trucks vans")).toEqual([["Inventory", ["Vehicles"]]]);
    expect(found("MARKETING")).toEqual([["Marketing", ["Photo Tags"]]]);
    expect(found("zzz")).toEqual([]);
  });
});
