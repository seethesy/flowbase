import type { JSONContent } from "@tiptap/core";
import type { GuestRestrictions } from "./guest-restrictions";
import { kitchenUnitText, noKitchenChanges, type KitchenAmount, type KitchenBeoChanges, type KitchenLineChange, type KitchenTagChange } from "./kitchen-beo-changes";
import { kitchenDisplayLabels, type KitchenDisplay } from "./kitchen-menu";
import type { KitchenEventDish, KitchenEventMenu } from "./kitchen-overview";
import { paragraphsDoc, richTextPlain } from "./rich-text-plain";

// An event's Kitchen BEO as its page and its printout draw it: the event's
// dishes in courses, each with its quantity, its notes and its tags, then its
// drinks and its notes, with what the kitchen changed by hand laid over them.
// Nothing else of the app reads those changes.

export type KitchenBeoTag = {
  tone: "allergy" | "dietary";
  label: string;
  // An allergen one of the event's guests is allergic to.
  warning: boolean;
};
// What the kitchen's changes say about a dish or a drink.
type KitchenBeoMarks = {
  // A value differs from the event's.
  edited: boolean;
  // It is on this Kitchen BEO only.
  added: boolean;
  // Left out of the page and the printout; the form still has it.
  hidden: boolean;
  // What the event says now, for each changed value the event changed since.
  event: string[];
};
export type KitchenBeoLine = KitchenBeoMarks & {
  key: string;
  // The recipe or menu item it links to; null for a dish typed here.
  recipeId: string | null;
  name: string;
  amount: KitchenAmount;
  // The amount as it is shown: "240" and "pieces". "TBD" for a dish with no number
  // beside dishes with one; empty when no dish has one.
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
  // The recipe's allergens somebody took off, and who.
  removedAllergens: { label: string; by: string }[];
};
export type KitchenBeoNote = { group: string; note: string };
export type KitchenBeoCourse = {
  // The name the event's menu gives it.
  key: string;
  name: string;
  // "HH:MM"; null for none.
  time: string | null;
  // How the course is served.
  style: KitchenDisplay;
  // Its name or how it is served differs from the event's.
  edited: boolean;
  // Anything of its heading is the kitchen's, its time too, which no event has.
  changed: boolean;
  event: string[];
  lines: KitchenBeoLine[];
  // The kitchen notes of the BEO's menu groups whose last dish is in this course.
  notes: KitchenBeoNote[];
};
export type KitchenBeoDrink = KitchenBeoMarks & { key: string; name: string; amount: string; beoNote: string };
export type KitchenBeo = {
  courses: KitchenBeoCourse[];
  // The kitchen notes of groups with no dish here.
  groupNotes: KitchenBeoNote[];
  drinks: KitchenBeoDrink[];
  // The Notes card; `doc` is null when there are none.
  notes: { doc: JSONContent | null; text: string; edited: boolean; event: string | null };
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

const numberText = (count: number) => count.toLocaleString("en-US", { maximumFractionDigits: 2 });

// A dish's number and what it counts: its pieces when it has pieces per guest,
// else its servings. No quantity while the menu says none.
export function dishQuantity(dish: Pick<KitchenEventDish, "pieces" | "servings">): KitchenAmount {
  if (dish.pieces) {
    const count = dish.pieces.typed ?? dish.pieces.recommended;
    return count === null ? { quantity: String(dish.pieces.perGuest), unit: "per guest" } : { quantity: numberText(count), unit: "pieces" };
  }
  return { quantity: dish.servings === null ? "" : numberText(dish.servings), unit: "servings" };
}
// "1240" and "1,240" are one quantity; anything else is as it is typed.
export const quantityText = (typed: string): string => {
  const plain = typed.trim().replaceAll(",", "");
  return /^\d{1,12}(\.\d+)?$/.test(plain) ? numberText(Number(plain)) : typed.trim();
};
export const sameAmount = (a: KitchenAmount, b: KitchenAmount) => a.unit === b.unit && quantityText(a.quantity) === quantityText(b.quantity);
// "300 servings", "300", or "" for none.
export const amountText = ({ quantity, unit }: KitchenAmount) => (quantity ? [quantityText(quantity), kitchenUnitText(quantityText(quantity), unit)].filter(Boolean).join(" ") : "");

// A dish as the event has it, before the kitchen's changes; one added here as its
// recipe has it.
export type KitchenBaseLine = {
  key: string;
  recipeId: string | null;
  name: string;
  amount: KitchenAmount;
  notes: string;
  beoNote: string;
  category: string;
  display: KitchenDisplay;
  course: string;
  allergens: readonly string[];
  dietaryTags: readonly string[];
};
const ADDED = "added:";
export const addedKey = (id: string) => `${ADDED}${id}`;
export const isAdded = (key: string) => key.startsWith(ADDED);
export function baseLines(menu: Pick<KitchenEventMenu, "dishes">, changes: Pick<KitchenBeoChanges, "added"> = noKitchenChanges): KitchenBaseLine[] {
  return [
    ...menu.dishes.map((dish): KitchenBaseLine => ({
      key: dish.id, recipeId: dish.recipeId, name: dish.name, amount: dishQuantity(dish), notes: dish.notes.trim(), beoNote: dish.beoNote.trim(),
      category: dish.category, display: dish.display, course: dish.course, allergens: dish.allergens, dietaryTags: dish.dietaryTags,
    })),
    ...changes.added.map((dish): KitchenBaseLine => ({
      key: addedKey(dish.id), recipeId: dish.recipeId, name: dish.name, amount: dish.amount, notes: dish.notes, beoNote: "",
      category: "", display: "", course: dish.course, allergens: dish.allergens, dietaryTags: dish.dietaryTags,
    })),
  ];
}
// The one way the event's dishes in a course are served; "" when they differ or
// none says.
export function eventStyle(lines: readonly KitchenBaseLine[], course: string): KitchenDisplay {
  const [first, ...others] = lines.filter((line) => line.course === course && !isAdded(line.key));
  return first && others.every((line) => line.display === first.display) ? first.display : "";
}

// The value to show: the kitchen's while it differs from the event's. `event` is
// the event's, when it isn't what it was when the kitchen changed it.
const NONE = "—";
function laid<V>(change: { value: V; event: unknown } | undefined, now: V, equal: (a: V, b: V) => boolean, say: (value: V) => string) {
  if (!change || equal(change.value, now)) return { value: now, edited: false, event: [] as string[] };
  return { value: change.value, edited: true, event: equal(change.event as V, now) ? [] : [say(now) || NONE] };
}
const equalText = (a: string, b: string) => a === b;
const asText = (value: string) => value;

export const holdsTag = (labels: readonly string[], label: string) => labels.some((each) => same(each, label));
// A dish's labels of one tone, with the kitchen's added and without the removed.
function labelsOf(own: readonly string[], tone: KitchenTagChange["tone"], change: { addedTags?: readonly KitchenTagChange[]; removedTags?: readonly KitchenTagChange[] }) {
  const of = (tags: readonly KitchenTagChange[] = []) => tags.filter((tag) => tag.tone === tone).map((tag) => tag.label);
  const added = of(change.addedTags).filter((label) => !holdsTag(own, label));
  const removed = of(change.removedTags).filter((label) => holdsTag(own, label));
  return { labels: [...own.filter((label) => !holdsTag(removed, label)), ...added], edited: added.length + removed.length > 0 };
}

// The event's Kitchen BEO with the kitchen's changes over it. `editing` is the
// form's: it has the hidden lines and the courses with no dish left, and keeps an
// amount as it is typed.
export function kitchenBeo(
  menu: Pick<KitchenEventMenu, "dishes" | "drinks" | "kitchenNotes" | "restrictions" | "eventNotes"> & { edits?: Pick<KitchenEventMenu["edits"], "changes"> },
  { changes = menu.edits?.changes ?? noKitchenChanges, editing = false }: { changes?: KitchenBeoChanges; editing?: boolean } = {},
): KitchenBeo {
  const base = baseLines(menu, changes);
  const placed = base.map((dish) => {
    const added = changes.added.find((each) => addedKey(each.id) === dish.key);
    const change: KitchenLineChange = added ? { addedTags: added.addedTags, removedTags: added.removedTags } : changes.lines[dish.key] ?? {};
    const amount = laid(change.amount, dish.amount, sameAmount, amountText);
    const name = laid(change.name, dish.name, equalText, asText);
    const notes = laid(change.notes, dish.notes, equalText, asText);
    const course = laid(change.course, dish.course, equalText, asText);
    const allergens = labelsOf(dish.allergens, "allergy", change);
    const dietary = labelsOf(dish.dietaryTags, "dietary", change);
    return {
      dish,
      course: course.value,
      line: {
        key: dish.key, recipeId: dish.recipeId, name: name.value, amount: amount.value, quantity: quantityText(amount.value.quantity),
        unit: amount.value.quantity ? kitchenUnitText(quantityText(amount.value.quantity), amount.value.unit) : "",
        notes: notes.value, beoNote: dish.beoNote, category: dish.category, display: dish.display,
        tags: dishTags(allergens.labels, dietary.labels, menu.restrictions),
        removedAllergens: (change.removedTags ?? []).filter((tag) => tag.tone === "allergy" && holdsTag(dish.allergens, tag.label)).map(({ label, by }) => ({ label, by })),
        edited: !added && [amount, name, notes, course, allergens, dietary].some((each) => each.edited),
        added: Boolean(added),
        hidden: Boolean(change.hidden),
        event: [...amount.event, ...name.event, ...notes.event, ...course.event],
      } satisfies KitchenBeoLine,
    };
  });
  const shown = placed.filter(({ line }) => editing || !line.hidden);
  const counted = shown.some(({ line }) => line.quantity);

  const own = [...new Set(menu.dishes.map((dish) => dish.course))];
  const keys = [...new Set([...own, ...shown.map(({ course }) => course)])];
  const inOrder = [...changes.courseOrder.filter((key) => keys.includes(key)), ...keys.filter((key) => !changes.courseOrder.includes(key))];
  const courses = inOrder.flatMap((key): KitchenBeoCourse[] => {
    const change = changes.courses[key] ?? {};
    const order = changes.lineOrder[key] ?? [];
    const rank = (line: KitchenBeoLine) => (order.includes(line.key) ? order.indexOf(line.key) : order.length);
    const here = shown.filter(({ course }) => course === key).sort((a, b) => rank(a.line) - rank(b.line));
    if (!here.length && !editing) return [];
    const style = laid<KitchenDisplay>(change.style, eventStyle(base, key), equalText, (value) => (value ? kitchenDisplayLabels[value] : ""));
    const name = laid(change.name, key, equalText, asText);
    return [{
      key,
      name: name.value,
      time: change.time ?? null,
      style: style.value,
      edited: name.edited || style.edited,
      changed: name.edited || style.edited || Boolean(change.time),
      event: style.event,
      lines: here.map(({ line }) => ({
        ...line,
        quantity: line.quantity || (counted ? "TBD" : ""),
        category: same(line.category, key) ? "" : line.category,
        // A way of serving the kitchen gave the course is its dishes' too.
        display: style.edited || line.display === style.value ? "" : line.display,
      })),
      notes: [],
    }];
  });

  // Each menu group's kitchen note goes to the course of the group's last dish.
  const groupNotes: KitchenBeoNote[] = [];
  for (const { group, note, recipeIds } of menu.kitchenNotes) {
    const last = group ? placed.filter(({ dish }) => !isAdded(dish.key)
      && (recipeIds.includes(dish.recipeId ?? "") || same(dish.category, group) || same(dish.course, group))).at(-1) : undefined;
    (courses.find((course) => course.key === last?.course)?.notes ?? groupNotes).push({ group, note });
  }

  const drinks = [
    ...menu.drinks.map((drink, index): KitchenBeoDrink => {
      const key = drink.key || String(index);
      const change = changes.drinks[key] ?? {};
      const name = laid(change.name, drink.name, equalText, asText);
      const amount = laid(change.amount, drink.amount, equalText, asText);
      return { key, name: name.value, amount: amount.value, beoNote: drink.beoNote, edited: name.edited || amount.edited, added: false, hidden: Boolean(change.hidden), event: [...amount.event, ...name.event] };
    }),
    ...changes.addedDrinks.map((drink): KitchenBeoDrink => ({ key: addedKey(drink.id), name: drink.name, amount: drink.amount, beoNote: "", edited: false, added: true, hidden: false, event: [] })),
  ].filter((drink) => editing || !drink.hidden);

  const text = richTextPlain(menu.eventNotes);
  const notes = laid(changes.notes ?? undefined, text, equalText, asText);
  return {
    courses,
    groupNotes,
    drinks,
    notes: {
      doc: notes.edited ? paragraphsDoc(notes.value) : text ? menu.eventNotes : null,
      text: notes.value, edited: notes.edited, event: notes.event[0] ?? null,
    },
  };
}

// "The Glasshouse", "100 Garden Way": the venue and its address, said once.
export const placeOf = (menu: Pick<KitchenEventMenu, "venue" | "address">): string[] =>
  [menu.venue ?? "", menu.address].map((part) => part.trim()).filter((part, index, all) => part && all.indexOf(part) === index);
