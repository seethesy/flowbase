import { z } from "zod";
import { id, localDate, text, timestamp } from "./schema-primitives";

// The inventory pull list. Each event has three pull
// lists, each a tab of the Pull List card with its own pullers: Rental, Bar and Misc. The list
// a line is on replaces the old groups (Kitchen equipment, Decor, Supplies,
// custom groups), which are gone.
export const pullListKeys = ["rental", "bar", "misc"] as const;
export const pullListKeySchema = z.enum(pullListKeys);
export type PullListKey = z.infer<typeof pullListKeySchema>;
export const pullListLabels: Record<PullListKey, string> = {
  rental: "Rental Pull List",
  bar: "Bar Pull List",
  misc: "Misc Pull List",
};
// What each list's add row offers: Rental and Misc pick from Master Inventory;
// Bar from Bar Inventory and Master Inventory. A typed name works on any list.
export const pullListSources: Record<PullListKey, readonly ("master" | "bar")[]> = {
  rental: ["master"],
  bar: ["bar", "master"],
  misc: ["master"],
};

// migration and generation: Kitchen equipment and custom groups go to
// Rental, Decor and Supplies to Misc.
export const legacyGroupList = (group: string): PullListKey =>
  group === "decor" || group === "supplies" ? "misc" : "rental";

export const pullStatuses = ["to_pull", "pulled", "loaded", "returned"] as const;
export const pullStatusSchema = z.enum(pullStatuses);
export type PullStatus = z.infer<typeof pullStatusSchema>;
export const pullStatusLabels: Record<PullStatus, string> = {
  to_pull: "To Pull",
  pulled: "Pulled",
  loaded: "Loaded",
  returned: "Returned",
};

// Generated lines from the proposal. Rental items go to Rental,
// except decor, which goes to Misc with supplies and other consumables.
export function pullListOf(item: { kind: string; subtype: string | null }): PullListKey {
  if (item.kind === "consumable") return "misc";
  return item.subtype === "decor" ? "misc" : "rental";
}

// A quantity of null is "TBD" (the sample BEO's "#_" and "MUCHO"): flagged until
// a number is entered.
const quantitySchema = z.number().finite().min(0).max(1_000_000).nullable();

// A line is an item from the current Inventory List (picked from the
// list) or, for something not in it, a free-text name. A typed-name
// line is "not linked" and carries a warning on the card.
export const pullLineInputSchema = z
  .object({
    list: pullListKeySchema,
    itemId: id.nullable().default(null),
    // A line for something not in the Inventory List.
    name: text(200).default(""),
    sectionId: id.nullable().default(null),
    quantity: quantitySchema.default(null),
    notes: text(1000).default(""),
    // Where it is unloaded on site.
    unload: text(100).default(""),
    // Goes out the day before.
    setupDay: z.boolean().default(false),
  })
  .refine((line) => line.itemId !== null || line.name.trim() !== "", {
    message: "Pick an item or enter a name.",
    path: ["itemId"],
  });
export type PullLineInput = z.input<typeof pullLineInputSchema>;

// A list's sections (its groups; an item's storage location is its sectionId).
// These are the names Add Section offers on every event. A name of the event's
// own is on its list alone and never joins them. A name is used once in a list.
export const pullGroupNames = ["Bar", "Buffet", "Decor", "Transport", "Rentals", "3rd Party", "Kitchen", "Misc"] as const;
export const PULL_GROUP_NAME_MAX = 80;
const groupName = text(PULL_GROUP_NAME_MAX).min(1, "Enter a name.");
export const samePullGroupName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const pullGroupTaken = (name: string) => `This list already has a section named ${name}.`;
export const pullGroupInputSchema = z.object({ list: pullListKeySchema, name: groupName }).strict();
export type PullGroupInput = z.infer<typeof pullGroupInputSchema>;
export const pullGroupUpdateSchema = z.object({ name: groupName }).strict();
// Where a section or a line goes: before another of them, or last. A line also
// goes into one of its list's sections, or (null) among the lines without one.
export const pullGroupMoveSchema = z.object({ before: id.nullable() }).strict();
export const pullLineMoveSchema = z.object({ groupId: id.nullable(), before: id.nullable() }).strict();
export type PullLineMove = z.infer<typeof pullLineMoveSchema>;

export const pullLineUpdateSchema = z
  .object({
    // Move to list. The line has no section there.
    list: pullListKeySchema,
    sectionId: id.nullable(),
    quantity: quantitySchema,
    notes: text(1000),
    unload: text(100),
    setupDay: z.boolean(),
  })
  .partial()
  .strict();
export type PullLineUpdate = z.infer<typeof pullLineUpdateSchema>;

export const pullLineStatusInputSchema = z.object({ status: pullStatusSchema });
// The Subitem picked for an "Each event picks" line.
export const pullSubitemInputSchema = z.object({ itemId: id }).strict();
export type PullSubitemInput = z.infer<typeof pullSubitemInputSchema>;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");
export const pullScheduleInputSchema = z
  .object({
    // New York date and time to start pulling (one for the event).
    date: localDate.nullable(),
    time: time.nullable(),
  })
  .refine((value) => (value.date === null) === (value.time === null), {
    message: "Enter both a date and a time, or neither.",
    path: ["time"],
  });
export type PullScheduleInput = z.infer<typeof pullScheduleInputSchema>;
// One list's pullers, replaced as a set (Admin).
export const pullPullersInputSchema = z
  .object({ list: pullListKeySchema, userIds: z.array(id).max(30).refine((ids) => new Set(ids).size === ids.length, "List each puller once.") })
  .strict();
export type PullPullersInput = z.infer<typeof pullPullersInputSchema>;

export const pullSuggestions = ["order", "sub_rent", "substitute"] as const;
export const pullSuggestionLabels: Record<(typeof pullSuggestions)[number], string> = {
  order: "Order More",
  sub_rent: "Sub-Rent From a Vendor",
  substitute: "Substitute Another Item",
};

export const pullLineSchema = z.object({
  id,
  truckId: id.nullable(),
  list: pullListKeySchema,
  itemId: id.nullable(),
  name: z.string(),
  // Where the item is stored.
  sectionId: id.nullable(),
  sectionName: z.string().nullable(),
  // The section of the list it is in, and its place there (pullSections).
  groupId: id.nullable().default(null),
  position: z.number().int().default(0),
  // null is TBD.
  quantity: z.number().nullable(),
  tbd: z.boolean(),
  notes: z.string(),
  unload: z.string(),
  status: pullStatusSchema,
  setupDay: z.boolean(),
  // Built from the proposal rather than added by hand.
  generated: z.boolean(),
  // Changed by hand since it was generated.
  edited: z.boolean(),
  // Who added a line by hand (shown on its Added tag); null for a
  // generated line.
  addedBy: z.string().nullable().default(null),
  // Who moved it to its current status, and when.
  statusBy: z.string().nullable(),
  statusAt: timestamp.nullable(),
  // The viewer may remove it (the Admin, the Sales Manager and the
  // Salesperson remove any line).
  canRemove: z.boolean(),
  // An associated Item set to "Each event picks": its Subitems to
  // pick from (the Admin, in the line's ⋯ menu). Unpicked while itemId is null.
  subitemChoices: z.array(z.object({ id, name: z.string() })).nullable().default(null),
  // The event can't get this much of the item (an open conflict), with the ways out.
  shortfall: z.number().nullable(),
  suggestions: z.array(z.enum(pullSuggestions)),
});
export type PullLine = z.infer<typeof pullLineSchema>;
export const pullGroupSchema = z.object({ id, name: z.string() });
export type PullGroup = z.infer<typeof pullGroupSchema>;

export const pullListSchema = z.object({
  eventId: id,
  // false until planning (or a manual line) has created the list.
  exists: z.boolean(),
  scheduledAt: timestamp.nullable(),
  scheduledDate: localDate.nullable(),
  scheduledTime: time.nullable(),
  // The date or time is missing, or a shown list has no puller.
  missingSchedule: z.boolean(),
  tbdCount: z.number().int(),
  generatedAt: timestamp.nullable(),
  // Rental, Bar and Misc, in that order, each with its pullers and
  // lines. A list whose tab is removed from the event is still listed, with
  // hidden and without its lines.
  lists: z.array(
    z.object({
      list: pullListKeySchema,
      label: z.string(),
      // Left off the event page, its printout and the BEO (its tab is removed).
      hidden: z.boolean(),
      pullers: z.array(z.object({ id, name: z.string() })),
      // Its sections, in order.
      groups: z.array(pullGroupSchema).default([]),
      // By name; pullSections puts them in their sections and places.
      lines: z.array(pullLineSchema),
    }),
  ),
  // What the viewer may do. manage: the Admin's tools (pullers, schedule, line
  // details, quantity and notes). edit: add and remove lines, change the
  // sections and regenerate (Admin, Sales Manager, Salesperson); add is the same. check:
  // anyone who can see the list.
  can: z.object({ manage: z.boolean(), edit: z.boolean(), add: z.boolean(), check: z.boolean() }),
});
export type PullList = z.infer<typeof pullListSchema>;

// A list as it reads: the lines without a section first (id and name null, also
// when there are none), then each section with its lines. Lines in the same place
// stay in the order they came in, which is by name.
export type PullSection<L> = { id: string | null; name: string | null; lines: L[] };
export function pullSections<L extends { groupId: string | null; position: number }>(list: { groups: readonly PullGroup[]; lines: readonly L[] }): PullSection<L>[] {
  const known = new Set(list.groups.map((group) => group.id));
  const linesOf = (groupId: string | null) => list.lines
    .filter((line) => (line.groupId !== null && known.has(line.groupId) ? line.groupId : null) === groupId)
    .sort((a, b) => a.position - b.position);
  return [{ id: null, name: null, lines: linesOf(null) }, ...list.groups.map(({ id, name }) => ({ id, name, lines: linesOf(id) }))];
}

// `item` among the others in order: before the one named, or last.
export function placedBefore<T extends { id: string }>(others: readonly T[], item: T, before: string | null): T[] {
  const at = before === null ? -1 : others.findIndex((each) => each.id === before);
  return at < 0 ? [...others, item] : [...others.slice(0, at), item, ...others.slice(at)];
}

// The list with one line moved, one section taken away with its lines kept, or
// the sections changed (renamed, in another order), shown at once while the save
// is under way.
const inOrder = (list: PullList["lists"][number], groupId: string | null, lines: readonly PullLine[]) => {
  const places = new Map(lines.map((line, position) => [line.id, position]));
  return list.lines.map((line) => (places.has(line.id) ? { ...line, groupId, position: places.get(line.id)! } : line));
};
export const withPullLineMoved = (data: PullList, lineId: string, { groupId, before }: PullLineMove): PullList => ({
  ...data,
  lists: data.lists.map((each) => {
    const line = each.lines.find((entry) => entry.id === lineId);
    if (!line) return each;
    const others = pullSections(each).find((section) => section.id === groupId)?.lines.filter((entry) => entry !== line) ?? [];
    return { ...each, lines: inOrder(each, groupId, placedBefore(others, line, before)) };
  }),
});
export const withPullGroups = (data: PullList, groupId: string, change: (groups: PullGroup[]) => PullGroup[]): PullList => ({
  ...data,
  lists: data.lists.map((each) => (each.groups.some((group) => group.id === groupId) ? { ...each, groups: change(each.groups) } : each)),
});
export const withoutPullGroup = (data: PullList, groupId: string): PullList => ({
  ...data,
  lists: data.lists.map((each) => {
    const sections = pullSections(each);
    const own = sections.find((section) => section.id === groupId);
    if (!own) return each;
    return { ...each, groups: each.groups.filter((group) => group.id !== groupId), lines: inOrder(each, null, [...sections[0].lines, ...own.lines]) };
  }),
});

// The list-wide flags its lines decide: a missing date, time or puller on a shown
// list with lines (Rental always), and the lines with no
// quantity yet. Worked out the same way by the API and by the browser when it
// puts one changed line into the list it shows.
export function pullListFlags(
  scheduledAt: string | Date | null,
  lists: { list: PullListKey; hidden: boolean; pullers: unknown[]; lines: { tbd: boolean }[] }[],
) {
  return {
    missingSchedule:
      scheduledAt === null ||
      lists.some((each) => !each.hidden && !each.pullers.length && (each.list === "rental" || each.lines.length > 0)),
    tbdCount: lists.reduce((sum, each) => sum + each.lines.filter((line) => line.tbd).length, 0),
  };
}

// The list with one line as the API answered it after an edit or a
// check: in place on its list, or moved to the list it now belongs to (by name,
// as the API orders lines). A line moved to a list the viewer isn't shown leaves.
export function withPullLine(data: PullList, line: PullLine): PullList {
  const lists = data.lists.map((each) => {
    const at = each.lines.findIndex((entry) => entry.id === line.id);
    if (each.list === line.list) {
      if (at >= 0) return { ...each, lines: each.lines.map((entry) => (entry.id === line.id ? line : entry)) };
      const lines = [...each.lines];
      const before = lines.findIndex((entry) => entry.name.localeCompare(line.name) > 0);
      lines.splice(before < 0 ? lines.length : before, 0, line);
      return { ...each, lines };
    }
    return at >= 0 ? { ...each, lines: each.lines.filter((entry) => entry.id !== line.id) } : each;
  });
  return { ...data, lists, ...pullListFlags(data.scheduledAt, lists) };
}

// The list with one line changed as the person expects (a check, a
// status), shown at once while the save is under way.
export const mapPullLine = (data: PullList, lineId: string, change: (line: PullLine) => PullLine): PullList => {
  const line = data.lists.flatMap((each) => each.lines).find((entry) => entry.id === lineId);
  return line ? withPullLine(data, change(line)) : data;
};

// What generation produces and regeneration compares (worker/records/events/pull-list.ts).
export type PullLineValue = {
  list: PullListKey;
  itemId: string | null;
  // A drink from Bar Inventory on the Bar Pull List.
  barItemId: string | null;
  name: string;
  sectionId: string | null;
  quantity: number | null;
  notes: string;
  setupDay: boolean;
};
export const samePullValue = (a: PullLineValue, b: PullLineValue) =>
  a.list === b.list &&
  a.itemId === b.itemId &&
  a.barItemId === b.barItemId &&
  a.sectionId === b.sectionId &&
  a.quantity === b.quantity &&
  a.notes === b.notes &&
  a.setupDay === b.setupDay;
// The card's check. A line at Pulled or further along shows checked;
// checking sets it to Pulled and unchecking back to To pull.
export const isPullLineChecked = (status: PullStatus) => status !== "to_pull";
export const isPullLineLoaded = (status: PullStatus) => status === "loaded" || status === "returned";
export const toggledPullStatus = (status: PullStatus): PullStatus =>
  isPullLineChecked(status) ? "to_pull" : "pulled";

// The card's search. Matches a line's item name or notes, case-
// insensitive.
export function searchPullLines<L extends { name: string; notes: string }>(lines: L[], query: string): L[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return lines;
  return lines.filter((line) => line.name.toLowerCase().includes(needle) || line.notes.toLowerCase().includes(needle));
}

// The add row's Inventory items: all of them by name with nothing typed, else
// those whose name or subtype contains what was typed, best matches first (the
// name itself, a name that starts with it, a word that does, anywhere in the
// name, then the subtype), each group by name.
export function pullItemSuggestions<I extends { name: string; subtype?: string | null }>(items: readonly I[], query: string): I[] {
  const needle = query.trim().toLowerCase();
  const rank = (item: I) => {
    const name = item.name.toLowerCase();
    if (!needle || name === needle) return 0;
    if (name.startsWith(needle)) return 1;
    if (name.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(needle))) return 2;
    if (name.includes(needle)) return 3;
    return item.subtype?.toLowerCase().includes(needle) ? 4 : -1;
  };
  return items
    .map((item) => ({ item, rank: rank(item) }))
    .filter((each) => each.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name))
    .map((each) => each.item);
}

// How a line reads on the BEO, in its list's table.
export const beoPullLine = (line: PullLine) => ({
  id: line.id,
  name: line.name,
  quantity: line.quantity,
  tbd: line.quantity === null,
  unload: line.unload,
  pulled: isPullLineChecked(line.status),
  loaded: isPullLineLoaded(line.status),
});

export const pullValueLabel = (value: PullLineValue) => value.name;
export const pullValueSummary = (value: PullLineValue) =>
  `${value.quantity === null ? "TBD" : value.quantity} × ${value.name}${value.notes ? ` (${value.notes})` : ""}`;
