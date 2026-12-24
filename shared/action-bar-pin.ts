import { z } from "zod";

// The record a person pins to the action bar: one lead or event, saved
// with the person on the server, so it follows them to every device and
// nobody else sees it. A lead and the event made from it are one pin.

// What a page can pin: a lead, an event, or a proposal (which pins its lead).
export const pinTargetKinds = ["lead", "event", "proposal"] as const;
export type PinTargetKind = (typeof pinTargetKinds)[number];
export const pinTargetSchema = z.object({ kind: z.enum(pinTargetKinds), id: z.string().uuid() }).strict();
export type PinTarget = z.infer<typeof pinTargetSchema>;

// The pinned record menu's rows, in order.
export const pinRowKeys = ["lead", "proposal", "event", "beo", "tasks", "pull_lists", "kitchen_menu"] as const;
export type PinRowKey = (typeof pinRowKeys)[number];
// Why a row is greyed: the page it opens doesn't exist yet.
export const pinMissingReasons = ["no_event", "no_proposal", "no_beo", "no_pull_list", "no_kitchen_menu"] as const;
export type PinMissingReason = (typeof pinMissingReasons)[number];

export const pinRowSchema = z.object({
  key: z.enum(pinRowKeys),
  // The app path the row opens; null when the row is greyed. Tasks and Pull
  // Lists open a popup over the page instead, so theirs says where the same
  // list is on the event.
  to: z.string().nullable(),
  missing: z.enum(pinMissingReasons).nullable(),
  // The lead's or event's status.
  status: z.string().nullable(),
  // The proposal's current version number and whether it was sent.
  version: z.number().int().nullable(),
  sent: z.boolean().nullable(),
  // Open tasks on the event.
  open: z.number().int().nullable(),
});
export type PinRow = z.infer<typeof pinRowSchema>;

export const pinnedRecordSchema = z.object({
  name: z.string(),
  leadId: z.string().nullable(),
  eventId: z.string().nullable(),
  // The event's own name (a lead's pin is named by the lead).
  eventTitle: z.string().nullable(),
  // The event is internal (its type is Internal).
  internal: z.boolean(),
  // The lead's proposals the person can open, so a proposal page counts as
  // a page of the pinned record.
  proposalIds: z.array(z.string()),
  // Only the rows the person may open.
  rows: z.array(pinRowSchema),
});
export type PinnedRecord = z.infer<typeof pinnedRecordSchema>;
// GET /api/home/action-bar-pin: the pinned record, or null with none.
export const savedPinSchema = pinnedRecordSchema.nullable();

// The record a page belongs to, from its app path: a lead page, an event page
// or one of the event's pages (operations, BEO, kitchen menu), or a proposal.
// Null on any other page.
const leadPages = new Set(["contracts", "payment", "dashboard"]);
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const pagePatterns: [RegExp, PinTargetKind][] = [
  [new RegExp(`^/leads/(${uuid})(?:/|$)`, "i"), "lead"],
  [new RegExp(`^/events/(${uuid})(?:/|$)`, "i"), "event"],
  [new RegExp(`^/kitchen/events/(${uuid})(?:/|$)`, "i"), "event"],
  [new RegExp(`^/proposals/(${uuid})(?:/|$)`, "i"), "proposal"],
];
export function pageRecord(pathname: string): PinTarget | null {
  for (const [pattern, kind] of pagePatterns) {
    const match = pattern.exec(pathname);
    if (match && !(kind === "lead" && leadPages.has(match[1]))) return { kind, id: match[1].toLowerCase() };
  }
  return null;
}

// Whether a page belongs to the pinned record.
export function isPinnedPage(pin: Pick<PinnedRecord, "leadId" | "eventId" | "proposalIds">, page: PinTarget): boolean {
  if (page.kind === "lead") return page.id === pin.leadId;
  if (page.kind === "event") return page.id === pin.eventId;
  return pin.proposalIds.includes(page.id);
}

// The row for the page being viewed: the BEO and kitchen menu pages have their
// own rows; the event page is the Event row. No row opens the operations page.
export function activeRow(pin: Pick<PinnedRecord, "leadId" | "eventId" | "proposalIds">, pathname: string): PinRowKey | null {
  const page = pageRecord(pathname);
  if (!page || !isPinnedPage(pin, page)) return null;
  if (page.kind === "lead") return "lead";
  if (page.kind === "proposal") return "proposal";
  if (pathname.startsWith("/kitchen/")) return "kitchen_menu";
  const rest = pathname.split("/").slice(3);
  if (rest[0] === "beo") return "beo";
  if (rest[0] === "operations") return null;
  return "event";
}

// The bar shows a short name, cut with an ellipsis; the full name is in
// the button's label.
export const PIN_NAME_LENGTH = 18;
export function shortPinName(name: string): string {
  const trimmed = name.trim();
  return trimmed.length <= PIN_NAME_LENGTH ? trimmed : `${trimmed.slice(0, PIN_NAME_LENGTH - 1).trimEnd()}…`;
}
