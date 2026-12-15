import { fieldDef, fieldRegistry, type SourceKey } from "./fields";
import type { CardConfig } from "./layout";
import { id } from "./schema-primitives";

// Which record a Fields organizer shows. On a page that
// isn't its source's record page (a dashboard, a list), a Fields organizer over
// a main list has no record of its own, so its "Which record" says whose:
// - People pick one (the default): each viewer picks one with the record
//   picker, which searches the source's own list as the viewer, so it lists
//   only records the viewer may see; the organizer then loads that record's
//   detail.
// - Always the same one: the record the Admin picked (`card.record`), loaded
//   as each viewer, so a viewer who may not see it is told so.
// retired the old "Show a record picker" switch (`card.picker`,
// still read and ignored): an organizer saved without it shows the picker
// too, so nobody sees an arbitrary first row. On its source's own record page
// the organizer shows that page's record.
//
// Every source with records of its own can be picked from, named here as one
// record. Working Staff (who is on shift now) and the Settings sources have no
// record list, so they offer no picker.
export const recordPickerNouns: Partial<Record<SourceKey, string>> = {
  events: "an event",
  leads: "a lead",
  clients: "a client",
  proposals: "a proposal",
  tasks: "a task",
  sops: "an SOP",
  recipes: "a recipe",
  inventory: "an item",
  staff: "a staff member",
  venues: "a venue",
  vendors: "a vendor",
  documents: "a document",
};

type PickerCard = Pick<CardConfig, "source" | "display"> & { record?: string; organizer?: CardConfig["organizer"] };

// The source a Fields organizer could pick a record from: a main list shown as
// boxes, of a source with records. Null for anything else.
export function pickerSource(card: PickerCard): SourceKey | null {
  // A Card or Note organizer shows content, not a record.
  if (card.organizer || card.source.type !== "list" || card.display.type !== "boxes") return null;
  return recordPickerNouns[card.source.list] ? card.source.list : null;
}

// Whether the Content tab offers "Which record": not on the source's own
// record page, where the organizer shows that page's record.
export function recordPickerOffered(card: PickerCard, recordSource: SourceKey | null): boolean {
  const source = pickerSource(card);
  return source !== null && source !== recordSource;
}

// People pick one, unless the Admin chose Always the same one.
export type RecordMode = "pick" | "fixed";
export const recordModeOf = (card: PickerCard): RecordMode => (card.record ? "fixed" : "pick");

// The source a viewer picks from on this page, or null when the organizer
// shows no picker.
export const recordPickerShown = (card: PickerCard, recordSource: SourceKey | null): SourceKey | null =>
  recordPickerOffered(card, recordSource) && recordModeOf(card) === "pick" ? pickerSource(card) : null;

// The record an Always the same one organizer shows, or null.
export const recordFixed = (card: PickerCard, recordSource: SourceKey | null): { source: SourceKey; id: string } | null =>
  recordPickerOffered(card, recordSource) && card.record ? { source: pickerSource(card)!, id: card.record } : null;

// Whether the organizer sits on its source's own record page, and so shows
// that page's record.
export function recordOwnPage(card: PickerCard, recordSource: SourceKey | null): boolean {
  const source = pickerSource(card);
  return source !== null && source === recordSource;
}

// The search behind the picker: up to `take` records whose name contains the
// typed text, by name, with only the name field.
export const PICKER_ROWS = 20;
export function recordPickerSearchPath(source: SourceKey, text: string): string {
  const def = fieldRegistry[source];
  const params = new URLSearchParams({ fields: def.titleField, take: String(PICKER_ROWS) });
  const query = text.trim();
  if (query) params.set("where", JSON.stringify([{ field: def.titleField, op: "contains", value: query.slice(0, 200) }]));
  if (fieldDef(source, def.titleField)?.sortable) params.set("orderBy", `${def.titleField}:asc`);
  return `${def.listPath}?${params}`;
}

// While an Admin edits an organizer whose viewers pick, and hasn't
// picked one, it shows the source's first record by name as an example.
export function recordExamplePath(source: SourceKey, fields: readonly string[]): string {
  const def = fieldRegistry[source];
  const params = new URLSearchParams({ fields: [...new Set([...fields, def.titleField])].join(","), take: "1" });
  if (fieldDef(source, def.titleField)?.sortable) params.set("orderBy", `${def.titleField}:asc`);
  return `${def.listPath}?${params}`;
}

// The picked record's detail, with the organizer's fields and its name.
export function recordPickerDetailPath(source: SourceKey, id: string, fields: readonly string[]): string {
  const def = fieldRegistry[source];
  const params = new URLSearchParams({ fields: [...new Set([...fields, def.titleField])].join(",") });
  return `${def.detailPath(id)}?${params}`;
}

// The viewer's last pick, per person, page and organizer, on this device.
export const recordPickKey = (userId: string, pageKey: string, cardId: string) => `flowbase.record-pick.${userId}.${pageKey}.${cardId}`;
export const isRecordId = (value: unknown): value is string => id.safeParse(value).success;
