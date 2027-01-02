import { describe, expect, it } from "vitest";
import { amountText, dishQuantity, kitchenBeo, placeOf, quantityText } from "../../shared/kitchen-beo";
import { noGuestRestrictions } from "../../shared/guest-restrictions";
import type { KitchenEventDish, KitchenEventMenu } from "../../shared/kitchen-overview";

// What the Kitchen BEO's page and printout draw, worked out from the event's
// dishes. Invented data only.
const uuid = (n: number) => `62200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dish = (n: number, over: Partial<KitchenEventDish> = {}): KitchenEventDish => ({
  id: uuid(n), recipeId: uuid(100 + n), name: `Synthetic dish ${n}`, course: "Dinner", category: "Mains", display: "",
  allergens: [], dietaryTags: [], servings: 120, notes: "", beoNote: "", ...over,
});
const menu = (dishes: KitchenEventDish[], over: Partial<KitchenEventMenu> = {}) =>
  ({ dishes, drinks: [], eventNotes: null, kitchenNotes: [], restrictions: noGuestRestrictions, ...over });

describe("the Kitchen BEO's courses", () => {
  it("fills the tags of allergens a guest is allergic to, first, and outlines the others", () => {
    const beo = kitchenBeo(menu([
      dish(1, { allergens: ["Wheat", "Tree Nuts"], dietaryTags: ["Vegan"] }),
      dish(2, { allergens: ["Milk"] }),
    ], { restrictions: { ...noGuestRestrictions, allergies: ["tree nuts", "Shellfish"], dietary: ["Milk"] } }));
    const tags = beo.courses[0].lines.map((line) => line.tags.map((tag) => [tag.label, tag.tone, tag.warning]));
    expect(tags).toEqual([
      [["Tree Nuts", "allergy", true], ["Wheat", "allergy", false], ["Vegan", "dietary", false]],
      [["Milk", "allergy", false]],
    ]);
  });

  it("counts a dish with pieces per guest in pieces and any other in servings", () => {
    const pieces = (typed: number | null, recommended: number | null) => ({ perGuest: 2, typed, recommended });
    expect(dishQuantity(dish(1, { pieces: pieces(null, 1240) }))).toEqual({ quantity: "1,240", unit: "pieces" });
    expect(dishQuantity(dish(1, { pieces: pieces(1, 240) }))).toEqual({ quantity: "1", unit: "pieces" });
    expect(dishQuantity(dish(1, { pieces: pieces(null, null) }))).toEqual({ quantity: "2", unit: "per guest" });
    expect(dishQuantity(dish(1))).toEqual({ quantity: "120", unit: "servings" });
    expect(dishQuantity(dish(1, { servings: null }))).toEqual({ quantity: "", unit: "servings" });
    // One of something is said in the singular.
    const [course] = kitchenBeo(menu([dish(1, { pieces: pieces(1, 240) }), dish(2, { servings: 1 }), dish(3), dish(4, { servings: null })])).courses;
    expect(course.lines.map((line) => [line.quantity, line.unit])).toEqual([["1", "piece"], ["1", "serving"], ["120", "servings"], ["TBD", ""]]);
  });

  it("reads a typed number with or without its comma as the same", () => {
    expect(["1240", "1,240", " 12.50 ", "2 to 3", ""].map(quantityText)).toEqual(["1,240", "1,240", "12.5", "2 to 3", ""]);
    expect(amountText({ quantity: "1240", unit: "pieces" })).toBe("1,240 pieces");
    expect(amountText({ quantity: "", unit: "pieces" })).toBe("");
  });

  it("says TBD for a dish with no number only beside dishes with one", () => {
    const quantities = (dishes: KitchenEventDish[]) => kitchenBeo(menu(dishes)).courses.flatMap((course) => course.lines.map((line) => line.quantity));
    expect(quantities([dish(1), dish(2, { servings: null, course: "Dessert" })])).toEqual(["120", "TBD"]);
    expect(quantities([dish(1, { servings: null })])).toEqual([""]);
  });

  it("gives a course the way all its dishes are served, and each dish its own when they differ", () => {
    const beo = kitchenBeo(menu([
      dish(1, { course: "Cocktail Hour", display: "passed" }), dish(2, { course: "Cocktail Hour", display: "passed" }),
      dish(3, { display: "plated" }), dish(4),
    ]));
    expect(beo.courses.map((course) => [course.name, course.style, course.lines.map((line) => line.display)])).toEqual([
      ["Cocktail Hour", "passed", ["", ""]],
      ["Dinner", "", ["plated", ""]],
    ]);
  });

  it("names a dish's category only when its course doesn't", () => {
    const [course] = kitchenBeo(menu([dish(1, { course: "Mains" }), dish(2, { course: "Mains", category: "Sides" })])).courses;
    expect(course.lines.map((line) => line.category)).toEqual(["", "Sides"]);
  });

  it("puts a menu group's kitchen note in the course of its last dish and keeps one with no dish apart", () => {
    const beo = kitchenBeo(menu([dish(1, { course: "Cocktail Hour", category: "Starters" }), dish(2)], { kitchenNotes: [
      { group: "Appetizers", note: "Fire at 6", recipeIds: [uuid(101)] },
      { group: "mains", note: "Warm plates", recipeIds: [] },
      { group: "Late night", note: "Ask the captain", recipeIds: [] },
      { group: "", note: "Nut-free kitchen", recipeIds: [] },
    ] }));
    expect(beo.courses.map((course) => course.notes.map((note) => note.note))).toEqual([["Fire at 6"], ["Warm plates"]]);
    expect(beo.groupNotes.map((note) => note.note)).toEqual(["Ask the captain", "Nut-free kitchen"]);
  });

  it("has no course for an event with no dishes", () => {
    expect(kitchenBeo(menu([]))).toEqual({ courses: [], groupNotes: [], drinks: [], notes: { doc: null, text: "", edited: false, event: null } });
  });
});

it("says the venue and its address once", () => {
  expect(placeOf({ venue: "Synthetic hall", address: "100 Garden Way" })).toEqual(["Synthetic hall", "100 Garden Way"]);
  expect(placeOf({ venue: "100 Garden Way", address: "100 Garden Way " })).toEqual(["100 Garden Way"]);
  expect(placeOf({ venue: null, address: "" })).toEqual([]);
});
