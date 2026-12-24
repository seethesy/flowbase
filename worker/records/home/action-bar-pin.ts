import { and, count, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { PinnedRecord, PinRow, PinTarget } from "../../../shared/action-bar-pin";
import { leadPath } from "../../../shared/leads";
import { editsPullList } from "../../../shared/policy";
import type { DbLike } from "../../db/client";
import { actionBarPins, beos, events, kitchenMenus, leads, proposals, proposalVersions, pullListPullers, pullLists, tasks } from "../../db/schema";
import { notFound } from "../../hono";
import { can, eventScope, leadScope } from "../../policy";
import { visibleEvents } from "../events/events";
import { visibleLeads } from "../leads/leads";
import { visibleProposals } from "../sales/proposal-lead";
import { visibleTasks } from "../tasks/tasks";
import { tabKept } from "../events/event-tabs";

// The lead or event each person pinned to the action bar. Only the
// signed-in person's row is ever read or written. Not audit-logged and pings
// nobody: it changes nothing anyone else sees. A pin whose record was
// archived, or that the person can no longer open, is cleared when it is read.

type LeadRow = { id: string; name: string; eventName: string; status: string; eventId: string | null };
type EventRow = { id: string; title: string; status: string; internal: boolean; leadId: string | null };

const leadColumns = { id: leads.id, name: leads.name, eventName: leads.eventName, status: leads.status, eventId: leads.eventId };
const eventColumns = { id: events.id, title: events.title, status: events.status, internal: events.internal, leadId: events.leadId };

// A live lead the person may open, or null.
async function openLead(db: DbLike, actor: Actor, id: string | null): Promise<LeadRow | null> {
  if (!id || !can(actor, "leads.read") || leadScope(actor) === "none") return null;
  const [row] = await db.select(leadColumns).from(leads)
    .where(and(eq(leads.id, id), isNull(leads.archivedAt), visibleLeads(actor)));
  return row ?? null;
}
// A live event the person may open, or null.
async function openEvent(db: DbLike, actor: Actor, id: string | null): Promise<EventRow | null> {
  if (!id || !can(actor, "events.read") || eventScope(actor) === "none") return null;
  const [row] = await db.select(eventColumns).from(events)
    .where(and(eq(events.id, id), isNull(events.archivedAt), visibleEvents(actor)));
  return row ?? null;
}
// Whether a live event exists, seen or not (so a lead whose event the person
// can't open shows no greyed "No event yet" rows).
async function liveEventExists(db: DbLike, id: string | null): Promise<boolean> {
  if (!id) return false;
  const [row] = await db.select({ id: events.id }).from(events).where(and(eq(events.id, id), isNull(events.archivedAt)));
  return Boolean(row);
}

const row = (key: PinRow["key"], to: string | null, extra: Partial<PinRow> = {}): PinRow => ({
  key, to, missing: null, status: null, version: null, sent: null, open: null, ...extra,
});

// The Pull Lists row, for the lists the event's Pull List card shows the person:
// whoever edits pull lists has them all, before the first line is on them too,
// and anyone else the ones they pull. None of an existing list is theirs: no row.
async function pullListsRow(db: DbLike, actor: Actor, eventId: string): Promise<PinRow | null> {
  const open = row("pull_lists", `/events/${eventId}?tab=pull-list`);
  if (editsPullList(actor)) return open;
  const lists = await db.select({ puller: pullListPullers.userId }).from(pullLists)
    .leftJoin(pullListPullers, and(eq(pullListPullers.pullListId, pullLists.id), eq(pullListPullers.userId, actor.userId)))
    .where(and(eq(pullLists.eventId, eventId), isNull(pullLists.archivedAt)));
  if (!lists.length) return row("pull_lists", null, { missing: "no_pull_list" });
  return lists.some((list) => list.puller) ? open : null;
}

// The menu's rows the person may open, in order.
async function pinRows(db: DbLike, actor: Actor, lead: LeadRow | null, leadId: string | null, event: EventRow | null, eventHidden: boolean) {
  const rows: PinRow[] = [];
  const proposalIds: string[] = [];
  // A lead that has an event opens it, so the Event row stands for both.
  if (lead && !event) rows.push(row("lead", leadPath(lead.id), { status: lead.status }));
  if (leadId && can(actor, "proposals.read")) {
    const seen = await db.select({ id: proposals.id, active: proposals.active, sentAt: proposals.sentAt, version: proposalVersions.number })
      .from(proposals)
      .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
      .where(and(eq(proposals.leadId, leadId), isNull(proposals.archivedAt), visibleProposals(actor)))
      .orderBy(desc(proposals.active), desc(proposals.createdAt));
    proposalIds.push(...seen.map((each) => each.id));
    // The lead's Active proposal, else its newest.
    const current = seen[0];
    rows.push(current
      ? row("proposal", `/proposals/${current.id}`, { version: current.version ?? null, sent: Boolean(current.sentAt) })
      : row("proposal", null, { missing: "no_proposal" }));
  }
  // The event's own pages, or greyed rows while the lead has none. An event
  // the person can't open shows none of them.
  if (eventHidden) return { rows, proposalIds };
  const noEvent = { missing: "no_event" as const };
  if (can(actor, "events.read")) rows.push(event ? row("event", `/events/${event.id}`, { status: event.status }) : row("event", null, noEvent));
  if (can(actor, "beos.read")) {
    const [beo] = event
      ? await db.select({ id: beos.id }).from(beos)
        .where(and(eq(beos.eventId, event.id), isNull(beos.archivedAt))).orderBy(desc(beos.createdAt)).limit(1)
      : [];
    rows.push(!event ? row("beo", null, noEvent)
      : beo ? row("beo", `/events/${event.id}/beo/${beo.id}`)
        : row("beo", null, { missing: "no_beo" }));
  }
  if (can(actor, "tasks.read")) {
    if (!event) rows.push(row("tasks", null, noEvent));
    else {
      const [{ open }] = await db.select({ open: count() }).from(tasks)
        .where(and(eq(tasks.eventId, event.id), isNull(tasks.archivedAt), ne(tasks.status, "done"), visibleTasks(actor)));
      rows.push(row("tasks", `/events/${event.id}/operations?tab=tasks`, { open: Number(open) }));
    }
  }
  if (can(actor, "events.read")) {
    const pulls = event ? await pullListsRow(db, actor, event.id) : row("pull_lists", null, noEvent);
    if (pulls) rows.push(pulls);
    const [menu] = event ? await db.select({ id: kitchenMenus.id }).from(kitchenMenus)
      .where(and(eq(kitchenMenus.eventId, event.id), isNull(kitchenMenus.archivedAt), tabKept(kitchenMenus.eventId, "food"))) : [];
    rows.push(!event ? row("kitchen_menu", null, noEvent)
      : menu ? row("kitchen_menu", `/kitchen/events/${event.id}`) : row("kitchen_menu", null, { missing: "no_kitchen_menu" }));
  }
  return { rows, proposalIds };
}

const clearPin = (db: DbLike, actor: Actor) => db.delete(actionBarPins).where(eq(actionBarPins.userId, actor.userId));

// The person's pinned record with the rows they may open, or null with none.
export async function getPin(db: DbLike, actor: Actor): Promise<PinnedRecord | null> {
  const [saved] = await db.select({ leadId: actionBarPins.leadId, eventId: actionBarPins.eventId })
    .from(actionBarPins).where(eq(actionBarPins.userId, actor.userId));
  if (!saved) return null;
  let lead: LeadRow | null;
  let event: EventRow | null;
  let leadId: string | null;
  let eventHidden = false;
  if (saved.eventId) {
    event = await openEvent(db, actor, saved.eventId);
    if (!event) {
      await clearPin(db, actor);
      return null;
    }
    leadId = event.leadId;
    lead = await openLead(db, actor, leadId);
  } else {
    lead = await openLead(db, actor, saved.leadId);
    if (!lead) {
      await clearPin(db, actor);
      return null;
    }
    leadId = lead.id;
    event = await openEvent(db, actor, lead.eventId);
    eventHidden = !event && (await liveEventExists(db, lead.eventId));
  }
  const { rows, proposalIds } = await pinRows(db, actor, lead, leadId, event, eventHidden);
  return {
    name: saved.eventId ? event!.title : lead!.eventName.trim() || lead!.name.trim() || "Lead",
    leadId,
    eventId: event?.id ?? null,
    eventTitle: event?.title ?? null,
    internal: Boolean(event?.internal),
    proposalIds,
    rows,
  };
}

// Pins a page's record: an event, a lead, or a proposal's lead. A record
// the person can't open answers 404, like opening it would.
export async function savePin(db: DbLike, actor: Actor, target: PinTarget): Promise<PinnedRecord> {
  let pinned: { leadId: string | null; eventId: string | null };
  if (target.kind === "event") {
    const event = await openEvent(db, actor, target.id);
    if (!event) throw notFound("Event");
    pinned = { leadId: null, eventId: event.id };
  } else {
    let leadId = target.id;
    if (target.kind === "proposal") {
      const [proposal] = can(actor, "proposals.read")
        ? await db.select({ leadId: proposals.leadId }).from(proposals)
          .where(and(eq(proposals.id, target.id), isNull(proposals.archivedAt), visibleProposals(actor)))
        : [];
      if (!proposal) throw notFound("Proposal");
      leadId = proposal.leadId;
    }
    const lead = await openLead(db, actor, leadId);
    if (lead) pinned = { leadId: lead.id, eventId: null };
    else {
      // A proposal's production team may open the lead's event but not the
      // lead: that event is the pin.
      const [event] = target.kind === "proposal"
        ? await db.select({ id: events.id }).from(events).where(and(eq(events.leadId, leadId), isNull(events.archivedAt), visibleEvents(actor)))
        : [];
      if (!event) throw notFound(target.kind === "proposal" ? "Proposal" : "Lead");
      pinned = { leadId: null, eventId: event.id };
    }
  }
  await db.insert(actionBarPins)
    .values({ userId: actor.userId, ...pinned, createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoUpdate({ target: actionBarPins.userId, set: { ...pinned, updatedBy: actor.userId, updatedAt: sql`now()` } });
  const pin = await getPin(db, actor);
  if (!pin) throw notFound(target.kind === "event" ? "Event" : "Lead");
  return pin;
}

// Unpin. False when nothing was pinned.
export async function removePin(db: DbLike, actor: Actor): Promise<boolean> {
  const removed = await clearPin(db, actor).returning({ id: actionBarPins.id });
  return removed.length > 0;
}
