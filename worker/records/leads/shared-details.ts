import { and, eq, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { LeadContactChange } from "../../../shared/core-records";
import type { LeadAccess } from "../../../shared/event-hub";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { leads, type events } from "../../db/schema";
import { ApiError } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can, leadScope } from "../../policy";
import { phoneDigits } from "../core/sync";
import { auditLead, leadSnapshot } from "./lead-audit";
import { leadTitle, type LeadRow } from "./lead-columns";
import { visibleLeads } from "./leads";

// The details a lead and its event hold together. A save of either writes what
// it changed to the other in the same transaction, both or neither, with a row
// in the other's history. Only what the save changed is written, so anything
// changed on the other record since stays. A record the person can't open is
// left as it is; one they can open but not change refuses the save, so nobody
// writes a detail through one record that they may not write through the other.
type EventRow = typeof events.$inferSelect;
export type SharedDetails = {
  title: string;
  clientId: string | null;
  pocContactId: string | null;
  // "YYYY-MM-DD", null for none yet; "HH:mm" times.
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  venueId: string | null;
  address: string;
  guestCount: number | null;
  eventType: string;
  foodServiceStyle: string;
};

type LeadDetails = Pick<LeadRow, "eventName" | "name" | "clientId" | "pocContactId" | "eventDate" | "startTime" | "endTime" | "venueId" | "location" | "guestCount" | "eventType" | "foodServiceStyle">;
// The name is the lead's as one name is shown, so an event always has one.
export const sharedOfLead = (lead: LeadDetails): SharedDetails => ({
  title: leadTitle(lead.eventName, lead.name),
  clientId: lead.clientId,
  pocContactId: lead.pocContactId,
  date: lead.eventDate,
  startTime: lead.startTime,
  endTime: lead.endTime,
  venueId: lead.venueId,
  address: lead.location,
  guestCount: lead.guestCount,
  eventType: lead.eventType,
  foodServiceStyle: lead.foodServiceStyle,
});

type EventDetails = Pick<EventRow, "title" | "clientId" | "pocContactId" | "startsAt" | "endsAt" | "dateTbd" | "venueId" | "address" | "guestCount" | "eventType" | "foodServiceStyle">;
export const sharedOfEvent = (event: EventDetails): SharedDetails => {
  const start = utcToBusinessTime(event.startsAt);
  return {
    title: event.title,
    clientId: event.clientId,
    pocContactId: event.pocContactId,
    date: event.dateTbd ? null : start.date,
    startTime: start.time,
    endTime: event.endsAt ? utcToBusinessTime(event.endsAt).time : null,
    venueId: event.venueId,
    address: event.address,
    guestCount: event.guestCount,
    eventType: event.eventType,
    foodServiceStyle: event.foodServiceStyle,
  };
};

// What a save changed. A client and its point of contact go together: one is
// never written without the other.
export function sharedChanges(before: SharedDetails, after: SharedDetails): Partial<SharedDetails> {
  const changed = (Object.keys(after) as (keyof SharedDetails)[]).filter((key) => before[key] !== after[key]);
  const keys = new Set(changed);
  if (keys.has("clientId") || keys.has("pocContactId")) keys.add("clientId").add("pocContactId");
  return Object.fromEntries([...keys].map((key) => [key, after[key]]));
}

// An internal event has no client and a type a lead can't have.
const withoutClient = <D extends Partial<SharedDetails>>(changes: D): D => {
  const rest = { ...changes };
  delete rest.clientId;
  delete rest.pocContactId;
  delete rest.eventType;
  return rest;
};

// What the event takes of a lead's changes: a date or start time cleared on the
// lead (its end time goes with it) leaves the event's.
export function changesForEvent(before: SharedDetails, after: SharedDetails, event: { internal: boolean }): Partial<Omit<SharedDetails, "date" | "startTime">> & { date?: string; startTime?: string } {
  const { date, startTime, endTime, ...rest } = sharedChanges(before, after);
  const same: typeof rest = event.internal ? withoutClient(rest) : rest;
  return {
    ...same,
    ...(date && { date }),
    ...(startTime && { startTime }),
    ...(endTime !== undefined && after.startTime && { endTime }),
  };
}

// Of a lead's changes, what the event has nothing of yet: the rest stays as the
// event has it. The date and times of an event with no date yet are a stand-in,
// and its name one while the lead's was (`before`).
export function blanksOnly<C extends Partial<SharedDetails>>(changes: C, before: SharedDetails, event: EventDetails): Partial<C> {
  const has = sharedOfEvent(event);
  const blank = (key: string) => key === "title" ? has.title === before.title
    : key === "date" || key === "startTime" || key === "endTime" ? event.dateTbd
    : key === "pocContactId" ? has.clientId === null
    : has[key as keyof SharedDetails] === null || has[key as keyof SharedDetails] === "";
  return Object.fromEntries(Object.entries(changes).filter(([key]) => blank(key))) as Partial<C>;
}

// What the lead takes of its event's changes, as its own columns. A lead with
// no start time yet takes the event's with a new end time.
export function changesForLead(before: SharedDetails, after: SharedDetails, event: { internal: boolean }, lead: Pick<LeadRow, "startTime">): Partial<LeadDetails> {
  const changes = sharedChanges(before, after);
  const { title, date, startTime, address, ...same }: Partial<SharedDetails> = event.internal ? withoutClient(changes) : changes;
  const start = startTime ?? (same.endTime && !lead.startTime ? after.startTime : undefined);
  return {
    ...same,
    ...(title !== undefined && { eventName: title }),
    ...(date !== undefined && { eventDate: date }),
    ...(start !== undefined && { startTime: start }),
    ...(address !== undefined && { location: address }),
  };
}

// What the person may do with an event's lead: change it, only open it
// ("refused": a change to what the two share is refused), or neither. A deleted
// lead is no lead.
export async function leadAccess(db: DbLike, actor: Actor, leadId: string): Promise<LeadAccess> {
  if (!can(actor, "leads.read") || leadScope(actor) === "none") return "none";
  const [lead] = await db.select({ id: leads.id }).from(leads)
    .where(and(eq(leads.id, leadId), isNull(leads.archivedAt), visibleLeads(actor)));
  if (!lead) return "none";
  return can(actor, "leads.update") ? "change" : "refused";
}

// An event's save reaches its lead: the shared details it changed, and who
// inquired when the event has no client record (`contact`). The caller has both
// rows locked, the lead first. `made`: the event is being made from the lead, so
// whoever moved the lead is changing it already.
export async function writeEventToLead(tx: DbLike, actor: Actor, leadId: string, prior: EventRow, event: EventRow,
  { contact, made = false }: { contact?: LeadContactChange; made?: boolean } = {}) {
  const access = made ? "change" : await leadAccess(tx, actor, leadId);
  if (access === "none") {
    if (contact) throw new ApiError(403, "FORBIDDEN", "The event wasn't saved: you can't change its lead.");
    return;
  }
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
  const { was, ...typed } = contact ?? {};
  if (was && (["name", "phone", "email"] as const).some((key) => was[key] !== undefined && was[key] !== lead[key]))
    throw new ApiError(409, STALE_CODE, "This event's lead changed since you opened it. Load the current version and make your changes again.");
  const wanted: Partial<LeadRow> = { ...changesForLead(sharedOfEvent(prior), sharedOfEvent(event), event, lead), ...typed };
  // A lead called by the person's name keeps the event's name when that changes.
  if (typed.name !== undefined && !lead.eventName.trim()) wanted.eventName = event.title;
  const changes = Object.fromEntries((Object.keys(wanted) as (keyof LeadRow)[]).filter((key) => wanted[key] !== lead[key]).map((key) => [key, wanted[key]])) as Partial<LeadRow>;
  if (!Object.keys(changes).length) return;
  if (access === "refused")
    throw new ApiError(403, "FORBIDDEN", "The event wasn't saved: its lead has the same details, and you can't change that lead.");
  const before = await leadSnapshot(tx, leadId);
  await tx.update(leads)
    .set({ ...changes, ...(changes.phone !== undefined && { phoneDigits: phoneDigits(changes.phone) }), updatedBy: actor.userId })
    .where(eq(leads.id, leadId));
  await auditLead(tx, actor, leadId, before);
  await emitDomainEvent(tx, { name: "lead.updated", entityId: leadId });
}
