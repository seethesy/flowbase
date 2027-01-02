import { addedKey, amountText, baseLines, eventStyle, holdsTag, isAdded, kitchenBeo, quantityText, sameAmount, type KitchenBeo, type KitchenBeoLine } from "./kitchen-beo";
import type { KitchenAddedDish, KitchenAmount, KitchenBeoChanges, KitchenLineChange, KitchenTagChange } from "./kitchen-beo-changes";
import { kitchenDisplayLabels, type KitchenDisplay } from "./kitchen-menu";
import type { KitchenEventMenu } from "./kitchen-overview";
import { richTextPlain } from "./rich-text-plain";

// Changing a Kitchen BEO by hand: each function gives the kitchen's changes after
// one change of the form. Typing the event's own value back takes the change
// away, so the line follows the event again.

type Menu = Pick<KitchenEventMenu, "dishes" | "drinks" | "eventNotes" | "kitchenNotes" | "restrictions">;

const without = <V>(record: Record<string, V>, key: string): Record<string, V> =>
  Object.fromEntries(Object.entries(record).filter(([each]) => each !== key));
// `record` with `value` under `key`, or without the key when nothing is in it.
function put<V extends object>(record: Record<string, V>, key: string, value: V): Record<string, V> {
  const rest = without(record, key);
  const kept = Object.fromEntries(Object.entries(value).filter(([, each]) => each !== undefined && !(Array.isArray(each) && !each.length))) as V;
  return Object.keys(kept).length ? { ...rest, [key]: kept } : rest;
}
const change = <V, E>(value: V, event: E, equal: boolean) => (equal ? undefined : { value, event });
const added = (changes: KitchenBeoChanges, key: string) => changes.added.find((dish) => addedKey(dish.id) === key);
const setAdded = (changes: KitchenBeoChanges, key: string, values: Partial<KitchenAddedDish>): KitchenBeoChanges =>
  ({ ...changes, added: changes.added.map((dish) => (addedKey(dish.id) === key ? { ...dish, ...values } : dish)) });

export type LineValues = { name?: string; amount?: Partial<KitchenAmount>; notes?: string; course?: string; hidden?: boolean };
export function setLine(menu: Menu, changes: KitchenBeoChanges, key: string, values: LineValues): KitchenBeoChanges {
  const own = baseLines(menu, changes).find((line) => line.key === key);
  if (!own) return changes;
  const now = changes.lines[key] ?? {};
  const amount = values.amount && { ...now.amount?.value ?? own.amount, ...values.amount };
  if (isAdded(key)) return setAdded(changes, key, {
    ...(values.name !== undefined && { name: values.name }), ...(amount && { amount }),
    ...(values.notes !== undefined && { notes: values.notes }), ...(values.course !== undefined && { course: values.course }),
  });
  const next: KitchenLineChange = {
    ...now,
    ...(values.name !== undefined && { name: change(values.name, own.name, values.name === own.name) }),
    ...(amount && { amount: change(amount, own.amount, sameAmount(amount, own.amount)) }),
    ...(values.notes !== undefined && { notes: change(values.notes, own.notes, values.notes === own.notes) }),
    ...(values.course !== undefined && { course: change(values.course, own.course, values.course === own.course) }),
    ...(values.hidden !== undefined && { hidden: values.hidden || undefined }),
  };
  return { ...changes, lines: put(changes.lines, key, next) };
}

// A tag put on a dish or taken off it. One of the recipe's own is kept as taken
// off; one added here just goes.
export function setTag(menu: Menu, changes: KitchenBeoChanges, key: string, tag: KitchenTagChange, on: boolean): KitchenBeoChanges {
  const own = baseLines(menu, changes).find((line) => line.key === key);
  if (!own) return changes;
  const now = added(changes, key) ?? changes.lines[key] ?? {};
  const others = <T extends KitchenTagChange>(tags: readonly T[] = []) => tags.filter((each) => each.tone !== tag.tone || !holdsTag([each.label], tag.label));
  const recipes = holdsTag(tag.tone === "allergy" ? own.allergens : own.dietaryTags, tag.label);
  const next = {
    addedTags: [...others(now.addedTags), ...(on && !recipes ? [{ tone: tag.tone, label: tag.label }] : [])],
    removedTags: [...others(now.removedTags), ...(!on && recipes ? [{ tone: tag.tone, label: tag.label, by: "" }] : [])],
  };
  return isAdded(key) ? setAdded(changes, key, next) : { ...changes, lines: put(changes.lines, key, { ...changes.lines[key], ...next }) };
}
export const isOwnTag = (menu: Menu, changes: KitchenBeoChanges, key: string, tag: KitchenTagChange) => {
  const own = baseLines(menu, changes).find((line) => line.key === key);
  return Boolean(own && holdsTag(tag.tone === "allergy" ? own.allergens : own.dietaryTags, tag.label));
};

export const resetLine = (changes: KitchenBeoChanges, key: string): KitchenBeoChanges => ({ ...changes, lines: without(changes.lines, key) });
export const resetCourse = (changes: KitchenBeoChanges, key: string): KitchenBeoChanges => ({ ...changes, courses: without(changes.courses, key) });
export const resetDrink = (changes: KitchenBeoChanges, key: string): KitchenBeoChanges => ({ ...changes, drinks: without(changes.drinks, key) });

// A dish at the end of a course: from the recipe book, or a name someone typed.
export const addDish = (changes: KitchenBeoChanges, dish: Pick<KitchenAddedDish, "id" | "course" | "recipeId" | "name"> & Partial<KitchenAddedDish>): KitchenBeoChanges =>
  ({ ...changes, added: [...changes.added, { amount: { quantity: "", unit: "servings" }, notes: "", allergens: [], dietaryTags: [], ...dish }] });
export const removeDish = (changes: KitchenBeoChanges, key: string): KitchenBeoChanges => ({ ...changes, added: changes.added.filter((dish) => addedKey(dish.id) !== key) });

export type CourseValues = { name?: string; time?: string | null; style?: KitchenDisplay };
export function setCourse(menu: Menu, changes: KitchenBeoChanges, key: string, values: CourseValues): KitchenBeoChanges {
  const style = eventStyle(baseLines(menu), key);
  return { ...changes, courses: put(changes.courses, key, {
    ...changes.courses[key],
    ...(values.name !== undefined && { name: change(values.name, key, values.name === key) }),
    ...(values.time !== undefined && { time: values.time ?? undefined }),
    ...(values.style !== undefined && { style: change(values.style, style, values.style === style) }),
  }) };
}

// The list of the form is the courses' headings with their dishes under them.
// `ids` is its new order, in which the row `id` moved: a heading took its dishes
// along, a dish is now under the nearest heading above it.
const COURSE = "course:";
export const courseRow = (key: string) => `${COURSE}${key}`;
export function setOrder(menu: Menu, changes: KitchenBeoChanges, ids: readonly string[], id: string): KitchenBeoChanges {
  const headings = ids.filter((each) => each.startsWith(COURSE));
  if (id.startsWith(COURSE)) return { ...changes, courseOrder: headings.map((each) => each.slice(COURSE.length)) };
  const above = ids.slice(0, ids.indexOf(id)).filter((each) => each.startsWith(COURSE)).at(-1) ?? headings[0];
  if (above === undefined) return changes;
  const course = above.slice(COURSE.length);
  const from = ids.indexOf(above);
  const under = ids.slice(from + 1);
  const next = under.findIndex((each) => each.startsWith(COURSE));
  // What stands above every heading goes under the first.
  const order = [...(above === headings[0] ? ids.slice(0, from) : []), ...(next < 0 ? under : under.slice(0, next))];
  return { ...setLine(menu, changes, id, { course }), lineOrder: { ...changes.lineOrder, [course]: order } };
}

export function setDrink(menu: Menu, changes: KitchenBeoChanges, key: string, values: { name?: string; amount?: string; hidden?: boolean }): KitchenBeoChanges {
  if (isAdded(key)) return { ...changes, addedDrinks: changes.addedDrinks.map((drink) => (addedKey(drink.id) === key
    ? { ...drink, ...(values.name !== undefined && { name: values.name }), ...(values.amount !== undefined && { amount: values.amount }) } : drink)) };
  const own = menu.drinks.find((drink, index) => (drink.key || String(index)) === key);
  if (!own) return changes;
  return { ...changes, drinks: put(changes.drinks, key, {
    ...changes.drinks[key],
    ...(values.name !== undefined && { name: change(values.name, own.name, values.name === own.name) }),
    ...(values.amount !== undefined && { amount: change(values.amount, own.amount, values.amount === own.amount) }),
    ...(values.hidden !== undefined && { hidden: values.hidden || undefined }),
  }) };
}
export const addDrink = (changes: KitchenBeoChanges, drink: { id: string; name: string }): KitchenBeoChanges => ({ ...changes, addedDrinks: [...changes.addedDrinks, { amount: "", ...drink }] });
export const removeDrink = (changes: KitchenBeoChanges, key: string): KitchenBeoChanges => ({ ...changes, addedDrinks: changes.addedDrinks.filter((drink) => addedKey(drink.id) !== key) });

export function setNotes(menu: Menu, changes: KitchenBeoChanges, value: string): KitchenBeoChanges {
  const own = richTextPlain(menu.eventNotes);
  return { ...changes, notes: change(value, own, value === own) ?? null };
}

// What is worth keeping: nothing of a dish or a drink that left the event, no
// value that is the event's own, and no order that is the order anyway. What is
// left is what the page shows.
export function cleanChanges(menu: Menu, changes: KitchenBeoChanges): KitchenBeoChanges {
  const lines = baseLines(menu, changes);
  const own = new Map(lines.map((line) => [line.key, line]));
  const kept: Record<string, KitchenLineChange> = {};
  for (const [key, line] of Object.entries(changes.lines)) {
    const now = own.get(key);
    if (!now || isAdded(key)) continue;
    const amount = line.amount && { ...line.amount, value: { ...line.amount.value, quantity: quantityText(line.amount.value.quantity) } };
    Object.assign(kept, put({}, key, {
      amount: amount && sameAmount(amount.value, now.amount) ? undefined : amount,
      name: line.name?.value === now.name ? undefined : line.name,
      notes: line.notes?.value === now.notes ? undefined : line.notes,
      course: line.course?.value === now.course ? undefined : line.course,
      hidden: line.hidden,
      addedTags: line.addedTags?.filter((tag) => !holdsTag(tag.tone === "allergy" ? now.allergens : now.dietaryTags, tag.label)),
      removedTags: line.removedTags?.filter((tag) => holdsTag(tag.tone === "allergy" ? now.allergens : now.dietaryTags, tag.label)),
    }));
  }
  const drinkOf = new Map(menu.drinks.map((drink, index) => [drink.key || String(index), drink]));
  const drinks: KitchenBeoChanges["drinks"] = {};
  for (const [key, drink] of Object.entries(changes.drinks)) {
    const now = drinkOf.get(key);
    if (now) Object.assign(drinks, put({}, key, {
      name: drink.name?.value === now.name ? undefined : drink.name,
      amount: drink.amount?.value === now.amount ? undefined : drink.amount,
      hidden: drink.hidden,
    }));
  }
  const plainly = { ...changes, lines: kept, drinks, courseOrder: [], lineOrder: {} };
  const plain = kitchenBeo(menu, { changes: plainly, editing: true }).courses;
  const keys = plain.map((course) => course.key);
  const courses: KitchenBeoChanges["courses"] = {};
  for (const [key, course] of Object.entries(changes.courses)) {
    if (!keys.includes(key)) continue;
    Object.assign(courses, put({}, key, {
      name: course.name?.value === key ? undefined : course.name,
      time: course.time,
      style: course.style?.value === eventStyle(lines, key) ? undefined : course.style,
    }));
  }
  const courseOrder = changes.courseOrder.filter((key) => keys.includes(key));
  const lineOrder: KitchenBeoChanges["lineOrder"] = {};
  for (const course of plain) {
    const here = course.lines.map((line) => line.key);
    const order = (changes.lineOrder[course.key] ?? []).filter((key) => here.includes(key));
    if (order.some((key, index) => key !== here[index])) lineOrder[course.key] = order;
  }
  const notes = changes.notes && changes.notes.value !== richTextPlain(menu.eventNotes) ? changes.notes : null;
  return { ...plainly, courses, courseOrder: courseOrder.some((key, index) => key !== keys[index]) ? courseOrder : [], lineOrder, notes };
}

// Who took each tag off: the one saved before, or `name` for one taken off now.
export function signRemovals(before: KitchenBeoChanges, after: KitchenBeoChanges, name: string): KitchenBeoChanges {
  const sign = (was: KitchenLineChange["removedTags"], now: KitchenLineChange["removedTags"]) =>
    now?.map((tag) => ({ ...tag, by: was?.find((each) => each.tone === tag.tone && holdsTag([each.label], tag.label))?.by || name }));
  const signed = <T extends Pick<KitchenLineChange, "removedTags">>(was: Pick<KitchenLineChange, "removedTags"> | undefined, now: T): T =>
    (now.removedTags ? { ...now, removedTags: sign(was?.removedTags, now.removedTags) } : now);
  return {
    ...after,
    lines: Object.fromEntries(Object.entries(after.lines).map(([key, line]) => [key, signed(before.lines[key], line)])),
    added: after.added.map((dish) => signed(before.added.find((each) => each.id === dish.id), dish)),
  };
}

// What a save changed, for the event's history: each value by what it is and the
// name of what it is of ("amount:Short Rib"), before and after in words.
export type KitchenBeoHistory = Record<string, { before: string | boolean | null; after: string | boolean | null }>;
export const kitchenBeoHistoryFields = [
  "foodReadyBy", "amount", "name", "kitchenNote", "course", "tags", "hidden", "added", "removed", "lineOrder",
  "courseName", "courseTime", "courseStyle", "courseOrder", "drinkAmount", "kitchenBeoNotes",
] as const;
type HistoryField = (typeof kitchenBeoHistoryFields)[number];
export function kitchenBeoHistory(menu: Menu, before: KitchenBeoChanges, after: KitchenBeoChanges): KitchenBeoHistory {
  const history: KitchenBeoHistory = {};
  const say = (field: HistoryField, of: string, was: string | boolean | null, now: string | boolean | null) => {
    if (was === now) return;
    // Two dishes of one name each keep their own entry.
    let key = `${field}:${of}`;
    for (let copy = 2; key in history; copy += 1) key = `${field}:${of} (${copy})`;
    history[key] = { before: was, after: now };
  };
  const view = (changes: KitchenBeoChanges): KitchenBeo => kitchenBeo(menu, { changes, editing: true });
  const [was, now] = [view(before), view(after)];
  const placedIn = (beo: KitchenBeo) => new Map(beo.courses.flatMap((course) => course.lines.map((line) => [line.key, { line, course }] as const)));
  const [lines, nextLines] = [placedIn(was), placedIn(now)];
  const tags = (line: KitchenBeoLine) => line.tags.map((tag) => tag.label).join(", ") || null;
  for (const [key, { line, course }] of nextLines) {
    const old = lines.get(key);
    if (!old) {
      say("added", line.name, null, true);
      continue;
    }
    const of = old.line.name;
    say("amount", of, amountText(old.line.amount) || null, amountText(line.amount) || null);
    say("name", of, old.line.name, line.name);
    say("kitchenNote", of, old.line.notes || null, line.notes || null);
    if (old.course.key !== course.key) say("course", of, old.course.name || null, course.name || null);
    say("tags", of, tags(old.line), tags(line));
    say("hidden", of, old.line.hidden, line.hidden);
  }
  for (const [key, { line }] of lines) if (!nextLines.has(key)) say("removed", line.name, null, true);

  for (const course of now.courses) {
    const old = was.courses.find((each) => each.key === course.key);
    if (!old) continue;
    say("courseName", old.name, old.name, course.name);
    say("courseTime", old.name, old.time, course.time);
    say("courseStyle", old.name, old.style ? kitchenDisplayLabels[old.style] : null, course.style ? kitchenDisplayLabels[course.style] : null);
    // The dishes in the course both times, in another order.
    const order = (from: KitchenBeo, others: KitchenBeo) => {
      const there = others.courses.find((each) => each.key === course.key)?.lines.map((line) => line.key) ?? [];
      return from.courses.find((each) => each.key === course.key)!.lines.map((line) => line.key).filter((key) => there.includes(key)).join();
    };
    if (order(was, now) !== order(now, was)) say("lineOrder", course.name, null, true);
  }
  const courseOrder = (from: KitchenBeo, others: KitchenBeo) => from.courses.map((course) => course.key).filter((key) => others.courses.some((course) => course.key === key)).join("\n");
  if (courseOrder(was, now) !== courseOrder(now, was)) say("courseOrder", "", null, true);

  for (const drink of now.drinks) {
    const old = was.drinks.find((each) => each.key === drink.key);
    if (!old) {
      say("added", drink.name, null, true);
      continue;
    }
    say("drinkAmount", old.name, old.amount || null, drink.amount || null);
    say("name", old.name, old.name, drink.name);
    say("hidden", old.name, old.hidden, drink.hidden);
  }
  for (const drink of was.drinks) if (!now.drinks.some((each) => each.key === drink.key)) say("removed", drink.name, null, true);
  say("kitchenBeoNotes", "", was.notes.text || null, now.notes.text || null);
  return history;
}
