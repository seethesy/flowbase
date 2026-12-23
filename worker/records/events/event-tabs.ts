import { and, eq, inArray, isNull, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { eventTabLabels, type EventTab } from "../../../shared/event-tabs";
import type { DbLike } from "../../db/client";
import { eventDrinks, events, proposals, proposalVersions, pullListLines } from "../../db/schema";
import { ApiError } from "../../hono";
import { indexBy } from "../core/paging";
import { eventOfProposalSql, proposalsOfEvents } from "../sales/proposal-lead";

// Which of the Menu and Pull List cards' tabs an event has. Everything that
// reads an event's food, drinks or pull lines leaves out a removed tab's rows
// with one of these conditions.

// The event (its id) hasn't had this tab removed.
export const tabKept = (eventId: AnyColumn | SQL, tab: EventTab): SQL =>
  sql`coalesce((select (tab_event.card_tabs->>'${sql.raw(tab)}')::boolean from events tab_event where tab_event.id = ${eventId}), true)`;

// The pull line's list hasn't been removed from its event.
export const pullLineKept: SQL = sql`coalesce((select (tab_event.card_tabs->>${pullListLines.list})::boolean from pull_lists tab_list
  join events tab_event on tab_event.id = tab_list.event_id where tab_list.id = ${pullListLines.pullListId}), true)`;

export type EventTabsOn = Record<EventTab, boolean>;

// The tabs each of these events has.
export async function eventTabsOf(db: DbLike, eventIds: string[]): Promise<Map<string, EventTabsOn>> {
  if (!eventIds.length) return new Map();
  const rows = await db.select({ id: events.id, tabs: events.cardTabs }).from(events).where(inArray(events.id, eventIds));
  const byEvent = new Map(rows.map((row) => [row.id, row.tabs]));
  // Drinks with no choice of its own follows the active proposal and the
  // event's saved drinks.
  const open = eventIds.filter((id) => byEvent.get(id)?.drinks === undefined);
  const [active, saved] = open.length ? await Promise.all([
    db.select({ eventId: eventOfProposalSql, document: proposalVersions.document }).from(proposals)
      .innerJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
      .where(and(proposalsOfEvents(open), eq(proposals.active, true), isNull(proposals.archivedAt))),
    db.select({ eventId: eventDrinks.eventId, value: eventDrinks.value }).from(eventDrinks).where(inArray(eventDrinks.eventId, open)),
  ]) : [[], []];
  const activeByEvent = indexBy(active, (row) => row.eventId);
  const savedByEvent = indexBy(saved, (row) => row.eventId);
  return new Map(eventIds.map((id) => {
    const tabs = byEvent.get(id) ?? {};
    const value = savedByEvent.get(id)?.value;
    const hasDrinks = Boolean(activeByEvent.get(id)?.document?.drinks.length
      || value?.packages.length || value?.custom?.length || value?.extras.length);
    return [id, {
      food: tabs.food ?? true,
      drinks: tabs.drinks ?? hasDrinks,
      rental: tabs.rental ?? true,
      bar: tabs.bar ?? true,
      misc: tabs.misc ?? true,
    }];
  }));
}

// The tabs someone removed from the event.
export async function removedTabsOf(db: DbLike, eventId: string): Promise<Set<EventTab>> {
  const [row] = await db.select({ tabs: events.cardTabs }).from(events).where(eq(events.id, eventId));
  return new Set((Object.entries(row?.tabs ?? {}) as [EventTab, boolean][]).filter(([, on]) => !on).map(([tab]) => tab));
}

// Holds the event's tabs as they are until the caller's transaction ends: adding
// or removing one waits for it. Call it before locking any of the tab's rows,
// the order in which a status change takes them.
export async function lockTabs(tx: DbLike, eventId: string) {
  await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for("no key update");
}

// Nothing is written on a removed tab, where nobody would see it. Inside the
// transaction that writes the row, so the tab can't go in between.
export async function requireTab(tx: DbLike, eventId: string, tab: EventTab) {
  await lockTabs(tx, eventId);
  if ((await removedTabsOf(tx, eventId)).has(tab))
    throw new ApiError(409, "TAB_REMOVED", `This event has no ${eventTabLabels[tab]} tab. Add it on the event page first.`);
}
