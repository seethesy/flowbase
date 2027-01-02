import { describe, expect, it } from "vitest";
import { addedKey, kitchenBeo, type KitchenBeoLine } from "../../shared/kitchen-beo";
import { kitchenBeoChangesSchema, kitchenBeoInputSchema, noKitchenChanges, type KitchenBeoChanges } from "../../shared/kitchen-beo-changes";
import {
  addDish, addDrink, cleanChanges, courseRow, kitchenBeoHistory, removeDish, removeDrink, resetCourse, resetDrink, resetLine, setCourse, setDrink, setLine, setNotes, setOrder, setTag, signRemovals,
} from "../../shared/kitchen-beo-edits";
import { noGuestRestrictions } from "../../shared/guest-restrictions";
import type { KitchenEventDish, KitchenEventMenu } from "../../shared/kitchen-overview";
import { paragraphsDoc, richTextPlain } from "../../shared/rich-text-plain";

// What the kitchen changes on a Kitchen BEO by hand, laid over the page made from
// the event. Invented data only.
const uuid = (n: number) => `62300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dish = (n: number, over: Partial<KitchenEventDish> = {}): KitchenEventDish => ({
  id: uuid(n), recipeId: uuid(100 + n), name: `Dish ${n}`, course: "Mains", category: "Mains", display: "", allergens: [], dietaryTags: [],
  servings: 240, pieces: null, notes: "", beoNote: "", ...over,
});
type Menu = Pick<KitchenEventMenu, "dishes" | "drinks" | "eventNotes" | "kitchenNotes" | "restrictions">;
const menu = (over: Partial<Menu> = {}): Menu => ({
  dishes: [dish(1), dish(2), dish(3, { course: "Dessert", category: "Desserts" })],
  drinks: [{ key: "soft:bar:cola", name: "Cola", amount: "24 cans", beoNote: "" }], eventNotes: paragraphsDoc("Use the side door"), kitchenNotes: [],
  restrictions: { ...noGuestRestrictions, allergies: ["Tree Nuts"] }, ...over,
});
const event = menu();
const lineOf = (changes: KitchenBeoChanges, n: number | string, from = event): KitchenBeoLine | undefined =>
  kitchenBeo(from, { changes }).courses.flatMap((course) => course.lines).find((line) => line.key === (typeof n === "number" ? uuid(n) : n));
const inCourses = (changes: KitchenBeoChanges, from = event, editing = false) =>
  kitchenBeo(from, { changes, editing }).courses.map((course) => [course.key, course.lines.map((line) => line.name)]);
const typed = setLine(event, noKitchenChanges, uuid(1), { amount: { quantity: "260" } });

describe("a dish the kitchen changed", () => {
  it("has the kitchen's quantity and is marked, and the rest follows the event", () => {
    expect(lineOf(typed, 1)).toMatchObject({ quantity: "260", unit: "servings", name: "Dish 1", edited: true, event: [] });
    expect(lineOf(typed, 2)).toMatchObject({ quantity: "240", edited: false });
  });

  it("is the event's again after Reset, and when the event's value is typed back", () => {
    expect(resetLine(typed, uuid(1))).toEqual(noKitchenChanges);
    expect(lineOf(resetLine(typed, uuid(1)), 1)).toMatchObject({ quantity: "240", edited: false });
    expect(setLine(event, typed, uuid(1), { amount: { quantity: "240" } })).toEqual(noKitchenChanges);
  });

  it("keeps the kitchen's value and shows the event's new one beside it, while an untouched dish follows the event", () => {
    const later = menu({ dishes: event.dishes.map((each) => ({ ...each, servings: 300 })) });
    expect(lineOf(typed, 1, later)).toMatchObject({ quantity: "260", edited: true, event: ["300 servings"] });
    expect(lineOf(typed, 2, later)).toMatchObject({ quantity: "300", edited: false, event: [] });
    // The event came to what the kitchen said: nothing is changed any more.
    expect(lineOf(typed, 1, menu({ dishes: [dish(1, { servings: 260 })] }))).toMatchObject({ quantity: "260", edited: false, event: [] });
    // The quantity keeps what it counted when the event counts otherwise.
    const pieces = menu({ dishes: [dish(1, { pieces: { perGuest: 2, typed: null, recommended: 480 } })] });
    expect(lineOf(typed, 1, pieces)).toMatchObject({ quantity: "260", unit: "servings", event: ["480 pieces"] });
  });

  it("can have its unit, name and kitchen note changed, each on its own", () => {
    const changes = setLine(event, setLine(event, setLine(event, noKitchenChanges, uuid(1), { amount: { unit: "trays" } }), uuid(1), { name: "Short Rib" }), uuid(1), { notes: "Sauce apart" });
    expect(lineOf(changes, 1)).toMatchObject({ quantity: "240", unit: "trays", name: "Short Rib", notes: "Sauce apart", edited: true });
    const later = menu({ dishes: [dish(1, { name: "Braised Dish 1", notes: "" })] });
    expect(lineOf(changes, 1, later)).toMatchObject({ name: "Short Rib", event: ["Braised Dish 1"] });
    expect(lineOf(changes, 1, menu({ dishes: [dish(1, { notes: "Serve hot" })] }))?.event).toEqual(["Serve hot"]);
  });

  it("leaves with its dish, and a dish added to the menu appears", () => {
    const later = menu({ dishes: [dish(2), dish(4)] });
    expect(inCourses(typed, later)).toEqual([["Mains", ["Dish 2", "Dish 4"]]]);
    expect(cleanChanges(later, typed)).toEqual(noKitchenChanges);
  });

  it("is left out when it is hidden, and is still in the form", () => {
    const hidden = setLine(event, noKitchenChanges, uuid(1), { hidden: true });
    expect(inCourses(hidden)).toEqual([["Mains", ["Dish 2"]], ["Dessert", ["Dish 3"]]]);
    const [mains] = kitchenBeo(event, { changes: hidden, editing: true }).courses;
    expect(mains.lines.map((line) => [line.name, line.hidden])).toEqual([["Dish 1", true], ["Dish 2", false]]);
    expect(setLine(event, hidden, uuid(1), { hidden: false })).toEqual(noKitchenChanges);
  });
});

describe("the tags of a dish", () => {
  const nuts = menu({ dishes: [dish(1, { allergens: ["Milk", "Tree Nuts"], dietaryTags: ["Vegetarian"] })] });
  const milk = { tone: "allergy", label: "Milk" } as const;
  const labels = (changes: KitchenBeoChanges, from = nuts) => lineOf(changes, 1, from)?.tags.map((tag) => [tag.label, tag.warning]);

  it("take one the kitchen adds, which warns when a guest is allergic to it", () => {
    const changes = setTag(event, noKitchenChanges, uuid(1), { tone: "allergy", label: "Tree Nuts" }, true);
    expect(labels(changes, event)).toEqual([["Tree Nuts", true]]);
    expect(lineOf(changes, 1)?.edited).toBe(true);
    // Taken off again, nothing is changed and nobody is named.
    expect(setTag(event, changes, uuid(1), { tone: "allergy", label: "Tree Nuts" }, false)).toEqual(noKitchenChanges);
  });

  it("say who took one of the recipe's allergens off, and keep following the recipe", () => {
    const removed = signRemovals(noKitchenChanges, setTag(nuts, noKitchenChanges, uuid(1), milk, false), "Casey Cook");
    expect(labels(removed)).toEqual([["Tree Nuts", true], ["Vegetarian", false]]);
    expect(lineOf(removed, 1, nuts)).toMatchObject({ edited: true, removedAllergens: [{ label: "Milk", by: "Casey Cook" }] });
    // A later save by someone else doesn't take their name.
    expect(signRemovals(removed, removed, "Robin Roast")).toEqual(removed);
    // An allergen the recipe gains later shows; once it has no milk, nobody took any off.
    const later = (allergens: string[]) => menu({ dishes: [dish(1, { allergens })] });
    expect(labels(removed, later(["Milk", "Eggs"]))).toEqual([["Eggs", false]]);
    expect(lineOf(removed, 1, later(["Eggs"]))).toMatchObject({ edited: false, removedAllergens: [] });
    // Put back.
    expect(setTag(nuts, removed, uuid(1), milk, true)).toEqual(noKitchenChanges);
  });

  it("name nobody for a dietary tag taken off", () => {
    const changes = setTag(nuts, noKitchenChanges, uuid(1), { tone: "dietary", label: "Vegetarian" }, false);
    expect(lineOf(changes, 1, nuts)).toMatchObject({ edited: true, removedAllergens: [] });
  });
});

describe("the order of the page", () => {
  const ids = [courseRow("Dessert"), uuid(3), courseRow("Mains"), uuid(1), uuid(2)];
  it("is the event's until the kitchen changes it", () => {
    expect(inCourses(noKitchenChanges)).toEqual([["Mains", ["Dish 1", "Dish 2"]], ["Dessert", ["Dish 3"]]]);
  });

  it("can have the dishes of a course in another order, which marks none of them", () => {
    const changes = setOrder(event, noKitchenChanges, [courseRow("Mains"), uuid(2), uuid(1), courseRow("Dessert"), uuid(3)], uuid(2));
    expect(inCourses(changes)).toEqual([["Mains", ["Dish 2", "Dish 1"]], ["Dessert", ["Dish 3"]]]);
    expect(lineOf(changes, 2)?.edited).toBe(false);
    // A dish the event adds goes after them.
    expect(inCourses(changes, menu({ dishes: [dish(1), dish(2), dish(4)] }))).toEqual([["Mains", ["Dish 2", "Dish 1", "Dish 4"]]]);
  });

  it("moves a dish to another course, and a course with no dish left out of the page", () => {
    const changes = setOrder(event, noKitchenChanges, [courseRow("Mains"), uuid(1), uuid(3), uuid(2), courseRow("Dessert")], uuid(3));
    expect(inCourses(changes)).toEqual([["Mains", ["Dish 1", "Dish 3", "Dish 2"]]]);
    expect(inCourses(changes, event, true)).toEqual([["Mains", ["Dish 1", "Dish 3", "Dish 2"]], ["Dessert", []]]);
    expect(lineOf(changes, 3)).toMatchObject({ edited: true, category: "Desserts" });
    expect(lineOf(resetLine(changes, uuid(3)), 3)?.edited).toBe(false);
    expect(inCourses(resetLine(changes, uuid(3)))).toEqual([["Mains", ["Dish 1", "Dish 2"]], ["Dessert", ["Dish 3"]]]);
  });

  it("moves a course with its dishes, and takes what is put above every course into the first", () => {
    expect(inCourses(setOrder(event, noKitchenChanges, ids, courseRow("Dessert"))).map(([key]) => key)).toEqual(["Dessert", "Mains"]);
    const above = setOrder(event, noKitchenChanges, [uuid(3), courseRow("Mains"), uuid(1), uuid(2), courseRow("Dessert")], uuid(3));
    expect(inCourses(above)).toEqual([["Mains", ["Dish 3", "Dish 1", "Dish 2"]]]);
  });

  it("keeps no order that is the event's own", () => {
    const back = setOrder(event, noKitchenChanges, [courseRow("Mains"), uuid(1), uuid(2), courseRow("Dessert"), uuid(3)], uuid(1));
    expect(cleanChanges(event, back)).toEqual(noKitchenChanges);
    expect(cleanChanges(event, setOrder(event, noKitchenChanges, [courseRow("Mains"), uuid(1), uuid(2), courseRow("Dessert"), uuid(3)], courseRow("Mains")))).toEqual(noKitchenChanges);
  });
});

describe("a course's heading", () => {
  const plated = menu({ dishes: [dish(1, { display: "plated" }), dish(2, { display: "plated" })] });
  it("takes a name, a time and a way of serving, which is its dishes' too", () => {
    const changes = setCourse(plated, setCourse(plated, setCourse(plated, noKitchenChanges, "Mains", { name: "Dinner" }), "Mains", { time: "18:30" }), "Mains", { style: "buffet" });
    const [course] = kitchenBeo(plated, { changes }).courses;
    expect(course).toMatchObject({ key: "Mains", name: "Dinner", time: "18:30", style: "buffet", edited: true, event: [] });
    expect(course.lines.map((line) => line.display)).toEqual(["", ""]);
    const later = menu({ dishes: [dish(1, { display: "stationed" })] });
    expect(kitchenBeo(later, { changes }).courses[0]).toMatchObject({ style: "buffet", event: ["Stationed"] });
    expect(resetCourse(changes, "Mains")).toEqual(noKitchenChanges);
  });

  it("isn't marked for a time alone, which no event has", () => {
    const changes = setCourse(event, noKitchenChanges, "Mains", { time: "18:30" });
    expect(kitchenBeo(event, { changes }).courses[0]).toMatchObject({ time: "18:30", edited: false, changed: true });
    expect(setCourse(event, changes, "Mains", { time: null })).toEqual(noKitchenChanges);
  });
});

describe("what is on the Kitchen BEO only", () => {
  const added = addDish(noKitchenChanges, { id: uuid(50), course: "Dessert", recipeId: uuid(150), name: "Nut Tart", allergens: ["Tree Nuts"], amount: { quantity: "", unit: "pieces" } });
  const key = addedKey(uuid(50));
  it("is a dish at the end of its course, marked Added, with the recipe's tags", () => {
    expect(inCourses(added)).toEqual([["Mains", ["Dish 1", "Dish 2"]], ["Dessert", ["Dish 3", "Nut Tart"]]]);
    expect(lineOf(added, key)).toMatchObject({ added: true, edited: false, recipeId: uuid(150), quantity: "TBD", tags: [{ label: "Tree Nuts", warning: true }] });
    const changed = setLine(event, setLine(event, added, key, { amount: { quantity: "80" } }), key, { name: "Walnut Tart", notes: "Warm" });
    expect(lineOf(changed, key)).toMatchObject({ name: "Walnut Tart", quantity: "80", unit: "pieces", notes: "Warm", added: true, edited: false });
    const moved = setOrder(event, changed, [courseRow("Mains"), key, uuid(1), uuid(2), courseRow("Dessert"), uuid(3)], key);
    expect(inCourses(moved)).toEqual([["Mains", ["Walnut Tart", "Dish 1", "Dish 2"]], ["Dessert", ["Dish 3"]]]);
    expect(removeDish(added, key)).toEqual(noKitchenChanges);
  });

  it("leaves the event as it is", () => {
    const before = structuredClone(event);
    kitchenBeo(event, { changes: added });
    expect(event).toEqual(before);
    expect(cleanChanges(event, added)).toEqual(added);
  });

  it("is a drink beside the event's, whose name and quantity can change", () => {
    const cola = "soft:bar:cola";
    const changes = setDrink(event, addDrink(noKitchenChanges, { id: uuid(60), name: "Mint Tea" }), cola, { amount: "36 cans" });
    expect(kitchenBeo(event, { changes }).drinks.map((drink) => [drink.name, drink.amount, drink.edited, drink.added])).toEqual([["Cola", "36 cans", true, false], ["Mint Tea", "", false, true]]);
    expect(kitchenBeo(menu({ drinks: [{ ...event.drinks[0], amount: "48 cans" }] }), { changes }).drinks[0].event).toEqual(["48 cans"]);
    expect(kitchenBeo(event, { changes: setDrink(event, changes, cola, { hidden: true }) }).drinks.map((drink) => drink.name)).toEqual(["Mint Tea"]);
    expect(removeDrink(resetDrink(changes, cola), addedKey(uuid(60)))).toEqual(noKitchenChanges);
    expect(cleanChanges(menu({ drinks: [] }), changes).drinks).toEqual({});
  });
});

describe("the notes", () => {
  it("can be written over, and show what the event says when it changes", () => {
    const changes = setNotes(event, noKitchenChanges, "Use the loading dock\nRing twice");
    const { notes } = kitchenBeo(event, { changes });
    expect([richTextPlain(notes.doc), notes.edited, notes.event]).toEqual(["Use the loading dock\nRing twice", true, null]);
    expect(kitchenBeo(menu({ eventNotes: paragraphsDoc("Use the front door") }), { changes }).notes.event).toBe("Use the front door");
    expect(setNotes(event, changes, "Use the side door")).toEqual(noKitchenChanges);
    expect(kitchenBeo(event, { changes: setNotes(event, noKitchenChanges, "") }).notes.doc).toBeNull();
  });
});

describe("the history of a save", () => {
  it("says each changed value by the dish it is of", () => {
    let after = setLine(event, typed, uuid(2), { name: "Short Rib", hidden: true });
    after = setCourse(event, setOrder(event, after, [courseRow("Dessert"), uuid(3), courseRow("Mains"), uuid(1), uuid(2)], courseRow("Dessert")), "Mains", { time: "18:30", style: "plated" });
    after = addDish(after, { id: uuid(50), course: "Mains", recipeId: null, name: "Nut Tart" });
    expect(kitchenBeoHistory(event, noKitchenChanges, after)).toEqual({
      "amount:Dish 1": { before: "240 servings", after: "260 servings" },
      "name:Dish 2": { before: "Dish 2", after: "Short Rib" },
      "hidden:Dish 2": { before: false, after: true },
      "courseTime:Mains": { before: null, after: "18:30" },
      "courseStyle:Mains": { before: null, after: "Plated" },
      "courseOrder:": { before: null, after: true },
      "added:Nut Tart": { before: null, after: true },
    });
    expect(kitchenBeoHistory(event, typed, typed)).toEqual({});
    expect(kitchenBeoHistory(event, typed, noKitchenChanges)).toEqual({ "amount:Dish 1": { before: "260 servings", after: "240 servings" } });
  });

  it("says a course's new name once, and a move to another course by its dish", () => {
    const renamed = setCourse(event, noKitchenChanges, "Mains", { name: "Dinner" });
    expect(kitchenBeoHistory(event, noKitchenChanges, renamed)).toEqual({ "courseName:Mains": { before: "Mains", after: "Dinner" } });
    const moved = setLine(event, renamed, uuid(3), { course: "Mains" });
    expect(kitchenBeoHistory(event, renamed, moved)).toEqual({ "course:Dish 3": { before: "Dessert", after: "Dinner" } });
  });

  it("keeps two dishes of one name apart", () => {
    const twice = menu({ dishes: [dish(1, { name: "Slider" }), dish(2, { name: "Slider" })] });
    const changes = setLine(twice, setLine(twice, noKitchenChanges, uuid(1), { notes: "No onion" }), uuid(2), { notes: "No cheese" });
    expect(kitchenBeoHistory(twice, noKitchenChanges, changes)).toEqual({
      "kitchenNote:Slider": { before: null, after: "No onion" }, "kitchenNote:Slider (2)": { before: null, after: "No cheese" },
    });
  });
});

it("reads stored changes back as they were and refuses a dish with no name", () => {
  const changes = addDish(typed, { id: uuid(50), course: "Mains", recipeId: null, name: "Nut Tart" });
  expect(kitchenBeoChangesSchema.parse(JSON.parse(JSON.stringify(changes)))).toEqual(changes);
  expect(kitchenBeoInputSchema.safeParse({ changes: setLine(event, typed, uuid(2), { name: " " }), loadedAt: null }).error?.issues[0].message).toBe("Enter a name for every dish.");
});
