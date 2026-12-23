import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  deletedRowsField,
  eventTabs,
  isPullTab,
  pullTabs,
  tabField,
  type EventTab,
  type EventTabState,
  type PullTab,
} from "../../../shared/event-tabs";
import { can, editsPullList } from "../../../shared/policy";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import {
  beos,
  closeoutLines,
  eventDrinks,
  events,
  kitchenMenuLineAssignees,
  kitchenMenuLines,
  kitchenMenus,
  pullListLines,
  pullListPullers,
  pullLists,
} from "../../db/schema";
import { emitDomainEvent } from "../../jobs/queue";
import { forbidden } from "../../hono";
import { findBeo } from "../beo/beo";
import { requestBeoPdf } from "../beo/beo-documents";
import { requestEventRecompute } from "../inventory/allocations";
import { syncKitchenRequirements } from "../kitchen/kitchen-menu";
import { savedValue, syncDrinkRequirements } from "./drinks";
import { eventTabsOf, removedTabsOf } from "./event-tabs";
import { findVisibleEvent, lockVisibleEvent } from "./events";
import { syncSupplyRequirements } from "./pull-list";

// Adding and removing the Menu and Pull List cards' tabs, and deleting a removed
// tab's rows once the event is Finished.

// Food and Drinks change with the event; the pull lists with the people who
// edit them.
const editsTab = (actor: Actor, tab: EventTab) => (isPullTab(tab) ? editsPullList(actor) : can(actor, "events.write"));

// How many rows each tab holds, whether or not the event has the tab.
async function tabRows(db: DbLike, eventId: string): Promise<Record<EventTab, number>> {
  const [[food], drinks, pulls] = await Promise.all([
    db.select({ rows: count() }).from(kitchenMenuLines)
      .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
      .where(and(eq(kitchenMenus.eventId, eventId), isNull(kitchenMenus.archivedAt), isNull(kitchenMenuLines.archivedAt))),
    savedValue(db, eventId),
    db.select({ list: pullListLines.list, rows: count() }).from(pullListLines)
      .innerJoin(pullLists, eq(pullLists.id, pullListLines.pullListId))
      .where(and(eq(pullLists.eventId, eventId), isNull(pullLists.archivedAt), isNull(pullListLines.archivedAt)))
      .groupBy(pullListLines.list),
  ]);
  const pulled = new Map(pulls.map((row) => [row.list, row.rows]));
  return {
    food: food.rows,
    drinks: drinks.packages.length + drinks.custom.length + drinks.extras.length,
    ...(Object.fromEntries(pullTabs.map((tab) => [tab, pulled.get(tab) ?? 0])) as Record<PullTab, number>),
  };
}

// The event's tabs as this viewer sees them. How many rows a tab holds, removed
// ones included, is only told to the people who can remove it.
export async function eventTabStates(db: DbLike, actor: Actor, eventId: string): Promise<EventTabState[]> {
  const [tabs, rows] = await Promise.all([eventTabsOf(db, [eventId]), tabRows(db, eventId)]);
  return eventTabs.map((tab) => {
    const canEdit = editsTab(actor, tab);
    return { tab, on: tabs.get(eventId)![tab], rows: canEdit ? rows[tab] : 0, canEdit };
  });
}

// What an event needs from stock follows the tabs it has.
async function syncTab(tx: DbLike, actor: Actor | null, eventId: string, tab: EventTab) {
  if (tab === "food") return syncKitchenRequirements(tx, actor, eventId);
  if (isPullTab(tab)) return syncSupplyRequirements(tx, actor, eventId);
  const [event] = await tx.select().from(events).where(eq(events.id, eventId));
  await syncDrinkRequirements(tx, actor, event);
  await requestEventRecompute(tx, eventId);
}

// Food and Drinks are on the event's BEO, so its PDF is made again with or
// without them, whatever the BEO was built from.
async function redrawBeo(tx: DbLike, eventId: string) {
  const beo = await findBeo(tx, eventId);
  if (beo) await requestBeoPdf(tx, beo.id);
}

// Adds a tab to the event or removes it, inside the caller's transaction with
// the event locked. A removed tab keeps its rows. Setting what the event already
// has records nothing.
export async function changeTab(tx: DbLike, actor: Actor, eventId: string, tab: EventTab, on: boolean) {
  const before = (await eventTabsOf(tx, [eventId])).get(eventId)![tab];
  await tx.update(events).set({
    cardTabs: sql`${events.cardTabs} || ${JSON.stringify({ [tab]: on })}::jsonb`,
    updatedBy: actor.userId,
    // A tab isn't one of the fields the page's Edit saves, so an edit already
    // open keeps the version it started from.
    updatedAt: sql`${events.updatedAt}`,
  }).where(eq(events.id, eventId));
  if (before === on) return;
  await syncTab(tx, actor, eventId, tab);
  if (!isPullTab(tab)) await redrawBeo(tx, eventId);
  await writeAudit(tx, actor, {
    entityType: "event", entityId: eventId, action: "update",
    before: { [tabField(tab)]: before }, after: { [tabField(tab)]: on },
  });
  await emitDomainEvent(tx, { name: "event.updated", entityId: eventId });
}

export async function setEventTab(db: Db, actor: Actor, eventId: string, tab: EventTab, on: boolean): Promise<EventTabState[]> {
  await findVisibleEvent(db, actor, eventId);
  if (!editsTab(actor, tab)) throw forbidden();
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    await changeTab(tx, actor, eventId, tab, on);
  });
  return eventTabStates(db, actor, eventId);
}

// A BEO built from a proposal has its own copy of the menu and the drinks. It goes
// with a removed tab's rows, so the tab starts empty there too if it is added back.
async function clearBeoCopy(tx: DbLike, eventId: string, removed: ReadonlySet<EventTab>) {
  const beo = await findBeo(tx, eventId, true);
  if (!beo?.document?.beo) return;
  const document = {
    ...beo.document,
    ...(removed.has("food") && {
      catering: { ...beo.document.catering, menuItems: [], customItems: [] }, beo: { ...beo.document.beo, kitchenNotes: {} },
    }),
    ...(removed.has("drinks") && { drinks: [] }),
  };
  await tx.update(beos).set({ document }).where(eq(beos.id, beo.id));
}

// The event became Finished: the rows of its removed tabs are deleted for good.
// Call it inside the transaction that changes the status. Safe to repeat; the
// rows of a tab the event has are never touched.
export async function deleteRemovedTabRows(tx: DbLike, actor: Actor | null, eventId: string) {
  const removed = await removedTabsOf(tx, eventId);
  if (!removed.size) return;
  const audit = (after: Record<string, unknown>) => writeAudit(tx, actor, {
    entityType: "event", entityId: eventId, action: "update",
    before: Object.fromEntries(Object.keys(after).map((key) => [key, null])), after,
  });

  await clearBeoCopy(tx, eventId, removed);

  if (removed.has("food")) {
    const lines = await tx.select({ id: kitchenMenuLines.id, archivedAt: kitchenMenuLines.archivedAt }).from(kitchenMenuLines)
      .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId)).where(eq(kitchenMenus.eventId, eventId));
    if (lines.length) {
      const ids = lines.map((line) => line.id);
      await tx.delete(kitchenMenuLineAssignees).where(inArray(kitchenMenuLineAssignees.lineId, ids));
      await tx.delete(kitchenMenuLines).where(inArray(kitchenMenuLines.id, ids));
      await audit({ [deletedRowsField("food")]: lines.filter((line) => !line.archivedAt).length, deletedDishIds: ids });
    }
  }

  if (removed.has("drinks")) {
    const { drinks } = await tabRows(tx, eventId);
    await tx.delete(eventDrinks).where(eq(eventDrinks.eventId, eventId));
    if (drinks) await audit({ [deletedRowsField("drinks")]: drinks });
  }

  const lists = pullTabs.filter((tab) => removed.has(tab));
  if (!lists.length) return;
  const lines = await tx.select({ id: pullListLines.id, list: pullListLines.list, archivedAt: pullListLines.archivedAt }).from(pullListLines)
    .innerJoin(pullLists, eq(pullLists.id, pullListLines.pullListId))
    .where(and(eq(pullLists.eventId, eventId), inArray(pullListLines.list, lists)));
  if (lines.length) {
    const ids = lines.map((line) => line.id);
    await tx.delete(closeoutLines).where(inArray(closeoutLines.pullLineId, ids));
    await tx.delete(pullListLines).where(inArray(pullListLines.id, ids));
    await audit(Object.fromEntries(lists.flatMap((tab) => {
      const rows = lines.filter((line) => line.list === tab && !line.archivedAt).length;
      return rows ? [[deletedRowsField(tab), rows]] : [];
    })));
  }
  await tx.delete(pullListPullers).where(and(
    inArray(pullListPullers.list, lists),
    inArray(pullListPullers.pullListId, tx.select({ id: pullLists.id }).from(pullLists).where(eq(pullLists.eventId, eventId))),
  ));
}
