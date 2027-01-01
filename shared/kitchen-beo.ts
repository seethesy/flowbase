import type { GuestRestrictions } from "./guest-restrictions";
import type { KitchenDisplay } from "./kitchen-menu";
import type { KitchenEventDish, KitchenEventMenu } from "./kitchen-overview";

// An event's Kitchen BEO as its page and its printout draw it: the event's
// dishes in courses, each with its quantity, its notes and its tags.

export type KitchenBeoTag = {
  tone: "allergy" | "dietary";
  label: string;
  // An allergen one of the event's guests is allergic to.
  warning: boolean;
};
export type KitchenBeoLine = {
  key: string;
  // The recipe or menu item it links to.
  recipeId: string;
  name: string;
  // "240" and "pieces". "TBD" for a dish with no number beside dishes with one;
  // empty when no dish has one.
  quantity: string;
  unit: string;
  notes: string;
  // Its note on the event's BEO.
  beoNote: string;
  // The recipe's category, unless the course already says it.
  category: string;
  // How it is served, on a dish that isn't served as its whole course is.
  display: KitchenDisplay;
  tags: KitchenBeoTag[];
};
export type KitchenBeoNote = { group: string; note: string };
export type KitchenBeoCourse = {
  key: string;
  name: string;
  // "HH:MM"; null for none.
  time: string | null;
  // How the course is served.
  style: KitchenDisplay;
  lines: KitchenBeoLine[];
  // The kitchen notes of the BEO's menu groups whose last dish is in this course.
  notes: KitchenBeoNote[];
};
export type KitchenBeo = {
  courses: KitchenBeoCourse[];
  // The kitchen notes of groups with no dish here.
  notes: KitchenBeoNote[];
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// An allergen's tag warns when a guest of the event is allergic to it.
export const isWarning = (restrictions: Pick<GuestRestrictions, "allergies">, allergen: string) =>
  restrictions.allergies.some((allergy) => same(allergy, allergen));

// What contains a warned allergen comes first, then the other allergens, then
// whom the dish suits.
export function dishTags(allergens: readonly string[], dietary: readonly string[], restrictions: Pick<GuestRestrictions, "allergies">): KitchenBeoTag[] {
  const allergy = allergens.map((label): KitchenBeoTag => ({ tone: "allergy", label, warning: isWarning(restrictions, label) }));
  return [
    ...allergy.filter((tag) => tag.warning),
    ...allergy.filter((tag) => !tag.warning),
    ...dietary.map((label): KitchenBeoTag => ({ tone: "dietary", label, warning: false })),
  ];
}

// A dish's number and what it counts: its pieces when it has pieces per guest,
// else its servings. Both empty while the menu says none.
export function dishQuantity(dish: Pick<KitchenEventDish, "pieces" | "servings">): { quantity: string; unit: string } {
  const counted = (count: number, one: string, many: string) => ({ quantity: count.toLocaleString("en-US", { maximumFractionDigits: 2 }), unit: count === 1 ? one : many });
  if (dish.pieces) {
    const count = dish.pieces.typed ?? dish.pieces.recommended;
    return count === null ? { quantity: String(dish.pieces.perGuest), unit: "per guest" } : counted(count, "piece", "pieces");
  }
  return dish.servings === null ? { quantity: "", unit: "" } : counted(dish.servings, "serving", "servings");
}

// The one way a course's dishes are served; "" when they differ or none says.
const commonDisplay = (dishes: readonly KitchenEventDish[]): KitchenDisplay =>
  dishes.every((dish) => dish.display === dishes[0]?.display) ? dishes[0]?.display ?? "" : "";

export function kitchenBeo(menu: Pick<KitchenEventMenu, "dishes" | "kitchenNotes" | "restrictions">): KitchenBeo {
  const { dishes, restrictions } = menu;
  const counted = dishes.some((dish) => dishQuantity(dish).quantity);
  const names = [...new Set(dishes.map((dish) => dish.course))];
  // Each menu group's kitchen note goes to the course of the group's last dish.
  const last = (note: KitchenEventMenu["kitchenNotes"][number]) =>
    note.group ? dishes.filter((dish) => note.recipeIds.includes(dish.recipeId) || same(dish.category, note.group) || same(dish.course, note.group)).at(-1) : undefined;
  const placed = menu.kitchenNotes.map((note) => ({ group: note.group, note: note.note, course: last(note)?.course }));
  const notesOf = (course: string | undefined) => placed.filter((note) => note.course === course).map(({ group, note }) => ({ group, note }));
  return {
    courses: names.map((name) => {
      const own = dishes.filter((dish) => dish.course === name);
      const style = commonDisplay(own);
      return {
        key: name,
        name,
        time: null,
        style,
        lines: own.map((dish): KitchenBeoLine => {
          const { quantity, unit } = dishQuantity(dish);
          return {
            key: dish.id,
            recipeId: dish.recipeId,
            name: dish.name,
            quantity: quantity || (counted ? "TBD" : ""),
            unit,
            notes: dish.notes.trim(),
            beoNote: dish.beoNote.trim(),
            category: same(dish.category, name) ? "" : dish.category,
            display: style ? "" : dish.display,
            tags: dishTags(dish.allergens, dish.dietaryTags, restrictions),
          };
        }),
        notes: notesOf(name),
      };
    }),
    notes: notesOf(undefined),
  };
}

// "The Glasshouse", "100 Garden Way": the venue and its address, said once.
export const placeOf = (menu: Pick<KitchenEventMenu, "venue" | "address">): string[] =>
  [menu.venue ?? "", menu.address].map((part) => part.trim()).filter((part, index, all) => part && all.indexOf(part) === index);
