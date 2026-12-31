import { and, asc, eq, inArray, isNotNull, isNull, ne, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Actor } from "../../../shared/access";
import { kitRequirements, scalesWithGuests } from "../../../shared/inventory-requirements";
import { editsPullList, managesPullList } from "../../../shared/policy";
import {
  describeRegeneration,
  planRegeneration,
  type RegenRow,
  type RegeneratePreview,
} from "../../../shared/planning";
import {
  pullListFlags,
  pullListKeys,
  pullListLabels,
  pullListOf,
  pullSuggestions,
  samePullValue,
  pullValueLabel,
  pullValueSummary,
  type PullLine,
  type PullLineInput,
  type PullLineUpdate,
  type PullLineValue,
  type PullList,
  type PullListKey,
  type PullPullersInput,
  type PullScheduleInput,
  type PullStatus,
  type PullSubitemInput,
} from "../../../shared/pull-list";
import type { ProposalLine } from "../../../shared/proposal-mapping";
import { businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { writeAudit, writeAuditMany } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import {
  events,
  allInventoryItems,
  barInventoryItems,
  masterInventoryItems,
  inventoryLocations,
  proposalMappings,
  proposals,
  proposalVersions,
  pullListGroups,
  pullListLines,
  pullListPullers,
  pullLists,
  reservationConflicts,
  users,
} from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { findVisibleEvent } from "./events";
import { replaceRequirements, requestEventRecompute } from "../inventory/allocations";
import { clearPlanningStale } from "./planning-stale";
import { loadCatalog } from "../inventory/catalog";
import { eventTabsOf, lockTabs, pullLineKept, removedTabsOf, requireTab } from "./event-tabs";
import { groupBy, indexBy } from "../core/paging";
import { endOfList, generatedPlace, groupsInOrder, lastPlace, type ListPart } from "./pull-list-places";
import { drinkAndAssociatedPullLines, eachEventPicksItem, masterRowsByItem, type GeneratedPullLine } from "./pull-sources";
import { decidingFirst, eventOfProposalSql, leadNotLost, proposalsOfEvents } from "../sales/proposal-lead";

// The inventory pull list. Generated from the event's mapped proposal
// when planning starts, editable by hand, and rebuilt on request with a preview of
// what would change (shared/planning.ts planRegeneration).

type LineRow = typeof pullListLines.$inferSelect;
type GroupRow = typeof pullListGroups.$inferSelect;
// Who added a line by hand.
const creators = alias(users, "pull_line_creators");

export async function syncSupplyRequirements(tx: DbLike, actor: Actor | null, eventId: string) {
  // A kit's supplies, pulled with their kit, don't count.
  const kitParts = new Set(
    (await generatedPullLines(tx, eventId, await eventGuests(tx, eventId)))
      .filter((entry) => entry.kitPart)
      .map((entry) => entry.sourceKey),
  );
  const rows = await tx.select({ itemId: pullListLines.itemId, quantity: pullListLines.quantity, sourceKey: pullListLines.sourceKey })
    .from(pullListLines)
    .innerJoin(pullLists, eq(pullLists.id, pullListLines.pullListId))
    .innerJoin(allInventoryItems, eq(allInventoryItems.id, pullListLines.itemId))
    // Supplies count on the Bar and Misc lists.
    .where(and(eq(pullLists.eventId, eventId), ne(pullListLines.list, "rental"),
      eq(allInventoryItems.subtype, "supply"), isNull(pullListLines.archivedAt), pullLineKept));
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.itemId === null || row.quantity === null || (row.sourceKey !== null && kitParts.has(row.sourceKey))) continue;
    totals.set(row.itemId, Math.round(((totals.get(row.itemId) ?? 0) + row.quantity) * 10_000) / 10_000);
  }
  await replaceRequirements(tx, actor, eventId, "supply", [...totals].map(([itemId, quantity]) => ({ itemId, quantity, basis: "fixed" })));
  await requestEventRecompute(tx, eventId);
}

// The proposal whose mapping feeds the event: of the event's lead's proposals
// (while it isn't Lost) whose mapping matches their current version, the
// deciding one. null when there is none.
async function eventProposalSource(db: DbLike, eventId: string) {
  const rows = await db
    .select({
      data: proposalMappings.data,
      mappedVersionId: proposalMappings.versionId,
      currentVersionId: proposals.currentVersionId,
    })
    .from(proposals)
    .innerJoin(proposalMappings, eq(proposalMappings.proposalId, proposals.id))
    .where(
      and(
        proposalsOfEvents([eventId]),
        isNull(proposals.archivedAt),
        leadNotLost,
      ),
    )
    .orderBy(...decidingFirst);
  return rows.find((row) => row.mappedVersionId === row.currentVersionId) ?? null;
}

export async function eventProposalLines(
  db: DbLike,
  eventId: string,
): Promise<ProposalLine[] | null> {
  return (await eventProposalSource(db, eventId))?.data.lines ?? null;
}

// The version number of each event's proposal ("From proposal vN"), by event id;
// an event with no such proposal is left out.
export async function eventsProposalVersions(db: DbLike, eventIds: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (!eventIds.length) return result;
  const rows = await db
    .select({ eventId: eventOfProposalSql, number: proposalVersions.number })
    .from(proposals)
    .innerJoin(proposalMappings, and(eq(proposalMappings.proposalId, proposals.id), eq(proposalMappings.versionId, proposals.currentVersionId)))
    .innerJoin(proposalVersions, eq(proposalVersions.id, proposalMappings.versionId))
    .where(and(proposalsOfEvents(eventIds), isNull(proposals.archivedAt), leadNotLost))
    .orderBy(...decidingFirst);
  const seen = new Set<string>();
  for (const { eventId, number } of rows) {
    if (!eventId || seen.has(eventId)) continue;
    seen.add(eventId);
    if (number !== null) result.set(eventId, number);
  }
  return result;
}

// eventProposalLines for many events in one query, by event id.
export async function eventsProposalLines(
  db: DbLike,
  eventIds: string[],
): Promise<Map<string, ProposalLine[]>> {
  const result = new Map<string, ProposalLine[]>();
  if (!eventIds.length) return result;
  const rows = await db
    .select({
      eventId: eventOfProposalSql,
      data: proposalMappings.data,
      mappedVersionId: proposalMappings.versionId,
      currentVersionId: proposals.currentVersionId,
    })
    .from(proposals)
    .innerJoin(proposalMappings, eq(proposalMappings.proposalId, proposals.id))
    .where(
      and(
        proposalsOfEvents(eventIds),
        isNull(proposals.archivedAt),
        leadNotLost,
      ),
    )
    .orderBy(...decidingFirst);
  for (const row of rows)
    if (row.eventId && !result.has(row.eventId) && row.mappedVersionId === row.currentVersionId)
      result.set(row.eventId, row.data.lines);
  return result;
}

// A proposal line not in the catalog: decor and supplies go to Misc,
// everything else (rentals, kitchen equipment) to Rental.
const untrackedList = (kind: ProposalLine["kind"]): PullListKey =>
  kind === "decor" || kind === "supply" ? "misc" : "rental";

// What the proposal says to pull, one entry per proposal line (or per item a kit or
// service expands to). A line with no quantity is TBD, and its items are listed
// once with no count so someone fills it in.
export async function generatedPullLines(
  db: DbLike,
  eventId: string,
  guests: number,
): Promise<{ sourceKey: string; value: PullLineValue; kitPart?: boolean }[]> {
  return (await generatedPull(db, eventId, guests)).lines;
}

// The proposal's lines, then the drinks and associated items, with
// what was left out (an archived associated Item) for Generate's preview.
async function generatedPull(db: DbLike, eventId: string, guests: number) {
  const proposal = await proposalPullLines(db, eventId, guests);
  const extras = await drinkAndAssociatedPullLines(db, eventId, guests);
  return { lines: [...proposal, ...extras.lines], skipped: extras.skipped };
}

async function proposalPullLines(
  db: DbLike,
  eventId: string,
  guests: number,
): Promise<GeneratedPullLine[]> {
  const lines = (await eventProposalLines(db, eventId)) ?? [];
  // Drinks reach the Bar Pull List from the Drinks tab,
  // never from the proposal's Drinks lines.
  const pulled = lines.filter((line) => line.kind !== "menu" && line.kind !== "drink");
  const tracked = pulled.filter((line) => line.catalogId && !line.notTracked);
  const catalog = await loadCatalog(
    db,
    tracked.map((line) => line.catalogId!),
  );
  const items = [...catalog.values()];
  const out: { sourceKey: string; value: PullLineValue; kitPart?: boolean }[] = [];
  const base = (line: ProposalLine) => ({
    barItemId: null,
    sectionId: null,
    notes: line.notes,
    setupDay: false,
  });
  for (const line of pulled) {
    const key = `line:${line.id}`;
    if (!line.catalogId || line.notTracked) {
      // Services without a catalog match have nothing to pull.
      if (line.kind === "service") continue;
      out.push({
        sourceKey: key,
        value: {
          list: untrackedList(line.kind),
          itemId: null,
          name: line.name,
          quantity: line.quantity,
          ...base(line),
        },
      });
      continue;
    }
    const item = catalog.get(line.catalogId);
    if (!item) continue;
    const plannedQuantity = scalesWithGuests(item) && item.ratioBasis === "per_guest" &&
      item.ratioQuantity !== null
      ? Math.round((line.quantity ?? 1) * item.ratioQuantity * guests * 10_000) / 10_000
      : line.quantity;
    if (plannedQuantity === null) {
      out.push({
        sourceKey: key,
        value: {
          list: pullListOf(item),
          itemId: item.id,
          name: item.name,
          quantity: null,
          ...base(line),
        },
      });
      continue;
    }
    let needs: { itemId: string; quantity: number; kitId: string | null }[];
    try {
      needs = kitRequirements(item.id, plannedQuantity, items, guests);
    } catch {
      // A retired item or a kit loop: keep the line as the proposal wrote it so
      // someone sorts it out by hand.
      out.push({
        sourceKey: key,
        value: {
          list: pullListOf(item),
          itemId: item.id,
          name: item.name,
          quantity: plannedQuantity,
          ...base(line),
        },
      });
      continue;
    }
    for (const need of needs) {
      const needed = catalog.get(need.itemId);
      if (!needed) continue;
      const direct = need.itemId === item.id;
      // A kit's parts are pulled with the kit, so they go on its list (Misc
      // for a decor kit) and the BEO.
      const kit = need.kitId ? catalog.get(need.kitId) : undefined;
      const nested = need.kitId !== null && need.kitId !== item.id;
      out.push({
        sourceKey: direct ? key : nested ? `${key}:${need.kitId}:${need.itemId}` : `${key}:${need.itemId}`,
        kitPart: kit !== undefined,
        value: {
          list: pullListOf(kit ?? needed),
          itemId: needed.id,
          name: needed.name,
          quantity: need.quantity,
          ...base(line),
        },
      });
    }
  }
  return out;
}

const toValue = (row: LineRow): PullLineValue => ({
  list: row.list as PullListKey,
  itemId: row.itemId,
  barItemId: row.barItemId,
  name: row.name,
  sectionId: row.sectionId,
  quantity: row.quantity,
  notes: row.notes,
  setupDay: row.setupDay,
});

async function eventGuests(db: DbLike, eventId: string) {
  const [event] = await db
    .select({ guests: events.guestCount, servings: events.servingsCount })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) throw notFound("Event");
  return event.servings ?? event.guests ?? 0;
}

// Generated lines (they have a source key) with their state and what the event's
// menu, drinks and proposal say to pull now, for the planner. A removed list
// takes no part: its lines stay as they are, and nothing new goes on it.
async function planInputs(db: DbLike, eventId: string, listId: string | null, generated: GeneratedPullLine[]) {
  const [rows, removed] = await Promise.all([
    listId === null ? [] : db.select().from(pullListLines)
      .where(and(eq(pullListLines.pullListId, listId), isNotNull(pullListLines.sourceKey))),
    removedTabsOf(db, eventId),
  ]);
  const hidden = new Set(rows.filter((row) => removed.has(row.list as PullListKey)).map((row) => row.sourceKey!));
  // A line moved by hand off a list that was removed since stays where it is.
  const left = new Set(generated.filter((line) => removed.has(line.value.list)).map((line) => line.sourceKey));
  return {
    existing: rows.filter((row) => !hidden.has(row.sourceKey!) && !left.has(row.sourceKey!)).map(
      (row): RegenRow<PullLineValue> => ({
        id: row.id,
        sourceKey: row.sourceKey!,
        edited: row.edited,
        removed: row.archivedAt !== null,
        value: toValue(row),
      }),
    ),
    generated: generated.filter((line) => !hidden.has(line.sourceKey) && !left.has(line.sourceKey)),
  };
}

type RegenMode = { discardEdits: boolean; restoreRemoved?: boolean };

async function planFor(db: DbLike, eventId: string, mode: RegenMode) {
  const guests = await eventGuests(db, eventId);
  const generated = await generatedPull(db, eventId, guests);
  const [list] = await db.select().from(pullLists).where(eq(pullLists.eventId, eventId));
  const inputs = await planInputs(db, eventId, list?.id ?? null, generated.lines);
  return {
    plan: planRegeneration(inputs.existing, inputs.generated, samePullValue, mode.discardEdits, mode.restoreRemoved),
    skipped: generated.skipped,
  };
}

// What regenerating would do, in words.
export async function previewPullRegeneration(
  db: Db,
  actor: Actor,
  eventId: string,
  mode: RegenMode,
): Promise<RegeneratePreview> {
  requireEdit(actor);
  await findVisibleEvent(db, actor, eventId);
  const { plan, skipped } = await planFor(db, eventId, mode);
  return { ...describeRegeneration(plan, pullValueLabel, pullValueSummary), skipped };
}

// The event's pull list, made when it has none and held until the caller's
// transaction ends, so changes to its order wait for each other. Take it before
// locking any of its lines.
export async function ensureList(tx: DbLike, actor: Actor | null, eventId: string) {
  const by = actor?.userId ?? null;
  await tx
    .insert(pullLists)
    .values({ eventId, createdBy: by, updatedBy: by })
    .onConflictDoNothing({ target: pullLists.eventId });
  const [list] = await tx.select().from(pullLists).where(eq(pullLists.eventId, eventId)).for("update");
  return list;
}

export const lineSnapshot = (row: LineRow) => ({
  name: row.name,
  list: row.list,
  itemId: row.itemId ?? row.barItemId,
  quantity: row.quantity,
  notes: row.notes,
  setupDay: row.setupDay,
  status: row.status,
  removed: row.archivedAt !== null,
});

export type GenerationSummary = { added: number; changed: number; removed: number; kept: number };

// Builds or rebuilds the list from the proposal inside the caller's transaction.
// Safe to repeat: lines match on their source key, so a second run changes nothing.
// Edited or removed lines stay as they are unless discardEdits is set;
// restoreRemoved brings removed ones back and keeps edits.
export async function generatePullList(
  tx: DbLike,
  actor: Actor | null,
  eventId: string,
  discardEdits = false,
  restoreRemoved = false,
): Promise<GenerationSummary> {
  const list = await ensureList(tx, actor, eventId);
  const guests = await eventGuests(tx, eventId);
  const inputs = await planInputs(tx, eventId, list.id, await generatedPullLines(tx, eventId, guests));
  const plan = planRegeneration(
    inputs.existing,
    inputs.generated,
    samePullValue,
    discardEdits,
    restoreRemoved,
  );
  const by = actor?.userId ?? null;
  const now = new Date();
  const audits: Parameters<typeof writeAuditMany>[2] = [];

  // A line Generate adds or brings back has no section; one it keeps stays where
  // it is, unless it goes back to another list.
  const places = new Map(await Promise.all(pullListKeys.map(async (key) =>
    [key, await generatedPlace(tx, { pullListId: list.id, list: key })] as const)));
  const addedRows = plan.add.length ? await tx.insert(pullListLines)
    .values(plan.add.map((line) => ({ pullListId: list.id, ...line.value, ...places.get(line.value.list)!,
      sourceKey: line.sourceKey, createdBy: by, updatedBy: by }))).returning() : [];
  for (const row of addedRows) {
    audits.push({
      entityType: "pull_list_line",
      entityId: row.id,
      action: "create",
      before: null,
      after: lineSnapshot(row),
    });
  }
  for (const line of plan.update) {
    const [before] = await tx.select().from(pullListLines).where(eq(pullListLines.id, line.id));
    const [row] = await tx
      .update(pullListLines)
      .set({
        ...line.value,
        ...((line.restore || line.before.list !== line.value.list) && places.get(line.value.list)!),
        archivedAt: null, edited: false, updatedBy: by,
      })
      .where(eq(pullListLines.id, line.id))
      .returning();
    audits.push({
      entityType: "pull_list_line",
      entityId: row.id,
      action: "update",
      before: lineSnapshot(before),
      after: lineSnapshot(row),
    });
  }
  if (plan.remove.length) {
    const ids = plan.remove.map((line) => line.id);
    const beforeRows = await tx.select().from(pullListLines).where(inArray(pullListLines.id, ids));
    const beforeById = new Map(beforeRows.map((row) => [row.id, row]));
    // Free all source keys in one statement for future regeneration.
    const removedRows = await tx.update(pullListLines)
      .set({ archivedAt: now, sourceKey: null, updatedBy: by })
      .where(inArray(pullListLines.id, ids)).returning();
    for (const row of removedRows) {
    const before = beforeById.get(row.id)!;
    audits.push({
      entityType: "pull_list_line",
      entityId: row.id,
      action: "archive",
      before: lineSnapshot(before),
      after: lineSnapshot(row),
    });
    }
  }
  await writeAuditMany(tx, actor, audits);
  await tx.update(pullLists).set({ generatedAt: now, updatedBy: by }).where(eq(pullLists.id, list.id));
  await syncSupplyRequirements(tx, actor, eventId);
  return {
    added: plan.add.length,
    changed: plan.update.length,
    removed: plan.remove.length,
    kept: plan.kept.length,
  };
}

export async function regeneratePullList(
  db: Db,
  actor: Actor,
  eventId: string,
  mode: RegenMode,
) {
  requireEdit(actor);
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await lockTabs(tx, eventId);
    await generatePullList(tx, actor, eventId, mode.discardEdits, mode.restoreRemoved);
    await clearPlanningStale(tx, eventId, "pull_list");
  });
  return getPullList(db, actor, eventId);
}

// --- Reading --------------------------------------------------------------------

// The lines the where clause picks, as the card shows them: where the item is
// stored, who checked it, who added it, the shortfall on the event and an "Each
// event picks" line's Subitems, by event id and in order of name. Archived lines
// are left out.
async function pullLinesOf(db: DbLike, actor: Actor, where: SQL): Promise<Map<string, PullLine[]>> {
  const rows = await db
    .select({ eventId: pullLists.eventId, line: pullListLines, section: inventoryLocations.name, by: users.name, addedBy: creators.name })
    .from(pullListLines)
    .innerJoin(pullLists, eq(pullLists.id, pullListLines.pullListId))
    .leftJoin(inventoryLocations, eq(inventoryLocations.id, pullListLines.sectionId))
    .leftJoin(users, eq(users.id, pullListLines.statusBy))
    .leftJoin(creators, eq(creators.id, pullListLines.createdBy))
    .where(and(where, isNull(pullListLines.archivedAt)))
    .orderBy(asc(pullListLines.name), asc(pullListLines.createdAt));
  const itemIds = rows.flatMap(({ line }) => (line.itemId ? [line.itemId] : []));
  // An "Each event picks" line's Subitems to pick from.
  const pickItems = [...new Set(rows.flatMap(({ line }) => eachEventPicksItem(line.sourceKey) ?? []))];
  const [conflicts, choices] = await Promise.all([
    itemIds.length
      ? db
        .select({ eventId: reservationConflicts.eventId, itemId: reservationConflicts.itemId, shortfall: reservationConflicts.shortfall })
        .from(reservationConflicts)
        .where(
          and(
            inArray(reservationConflicts.eventId, [...new Set(rows.map((row) => row.eventId))]),
            inArray(reservationConflicts.itemId, itemIds),
            ne(reservationConflicts.state, "resolved"),
            isNull(reservationConflicts.archivedAt),
          ),
        )
      : [],
    masterRowsByItem(db, pickItems),
  ]);
  const short = new Map<string, number>();
  const shortKey = (eventId: string, itemId: string) => `${eventId}:${itemId}`;
  for (const row of conflicts) {
    const key = shortKey(row.eventId, row.itemId);
    short.set(key, (short.get(key) ?? 0) + row.shortfall);
  }
  const view = ({ eventId, line, section, by, addedBy }: (typeof rows)[number]): PullLine => {
    const shortfall = line.itemId ? (short.get(shortKey(eventId, line.itemId)) ?? 0) : 0;
    return {
      id: line.id,
      truckId: line.truckId,
      list: line.list as PullListKey,
      itemId: line.itemId ?? line.barItemId,
      name: line.name,
      sectionId: line.sectionId,
      sectionName: section,
      groupId: line.groupId,
      position: line.position,
      quantity: line.quantity,
      tbd: line.quantity === null,
      notes: line.notes,
      unload: line.unload,
      status: line.status,
      setupDay: line.setupDay,
      generated: line.sourceKey !== null,
      edited: line.edited,
      addedBy: line.sourceKey === null ? (addedBy ?? null) : null,
      statusBy: by,
      statusAt: line.statusAt?.toISOString() ?? null,
      canRemove: mayRemoveLine(actor),
      subitemChoices: eachEventPicksItem(line.sourceKey) === null ? null
        : (choices.get(eachEventPicksItem(line.sourceKey)!) ?? []).map(({ id, name }) => ({ id, name })),
      shortfall: shortfall > 0 ? shortfall : null,
      suggestions: shortfall > 0 ? [...pullSuggestions] : [],
    };
  };
  return new Map([...groupBy(rows, (row) => row.eventId)].map(([eventId, own]) => [eventId, own.map(view)]));
}

// One line as the card shows it, the answer to a line's edit or check
// (the client puts it into the list it has, see withPullLine).
async function getPullLine(db: DbLike, actor: Actor, eventId: string, lineId: string): Promise<PullLine> {
  const [line] = (await pullLinesOf(db, actor, eq(pullListLines.id, lineId))).get(eventId) ?? [];
  if (!line) throw notFound("Pull list line");
  return line;
}

export async function getPullList(db: Db, actor: Actor, eventId: string): Promise<PullList> {
  await findVisibleEvent(db, actor, eventId);
  return (await pullListsOf(db, actor, [eventId])).get(eventId)!;
}

// The pull lists of events the caller has already checked the actor may open,
// by event id, in a fixed number of queries.
export async function pullListsOf(db: DbLike, actor: Actor, eventIds: string[]): Promise<Map<string, PullList>> {
  if (!eventIds.length) return new Map();
  const manage = managesPullList(actor);
  const edit = editsPullList(actor);
  const access = { manage, edit, add: edit, check: true };
  const [listRows, tabsByEvent] = await Promise.all([
    db.select().from(pullLists).where(inArray(pullLists.eventId, eventIds)),
    eventTabsOf(db, eventIds),
  ]);
  const listIds = listRows.map((row) => row.id);
  const [linesByEvent, allPullers, allGroups] = listIds.length ? await Promise.all([
    pullLinesOf(db, actor, inArray(pullListLines.pullListId, listIds)),
    db
      .select({ pullListId: pullListPullers.pullListId, list: pullListPullers.list, id: users.id, name: users.name })
      .from(pullListPullers)
      .innerJoin(users, eq(users.id, pullListPullers.userId))
      .where(inArray(pullListPullers.pullListId, listIds))
      .orderBy(asc(users.name)),
    db.select().from(pullListGroups).where(inArray(pullListGroups.pullListId, listIds)).orderBy(...groupsInOrder),
  ]) : [new Map<string, PullLine[]>(), [], []];
  const listByEvent = indexBy(listRows, (row) => row.eventId);
  const pullersByList = groupBy(allPullers, (row) => row.pullListId);
  const groupsByList = groupBy(allGroups, (row) => row.pullListId);
  return new Map(eventIds.map((eventId) => [eventId, listView(eventId)]));

  function listView(eventId: string): PullList {
    const list = listByEvent.get(eventId);
    const tabs = tabsByEvent.get(eventId)!;
    const listsOf = (lines: PullLine[], pullers: { list: string; id: string; name: string }[], groups: GroupRow[]) =>
      pullListKeys.map((key) => ({
        list: key,
        label: pullListLabels[key],
        hidden: !tabs[key],
        pullers: pullers.filter((puller) => puller.list === key).map(({ id, name }) => ({ id, name })),
        // A removed list keeps its sections and lines, but nothing reads them.
        groups: tabs[key] ? groups.filter((group) => group.list === key).map(({ id, name }) => ({ id, name })) : [],
        lines: tabs[key] ? lines.filter((line) => line.list === key) : [],
      }));
    if (!list)
      return {
        eventId,
        exists: false,
        scheduledAt: null,
        scheduledDate: null,
        scheduledTime: null,
        missingSchedule: true,
        tbdCount: 0,
        generatedAt: null,
        // With no list yet nobody pulls, so a non-Admin sees none.
        // The Sales Manager and Salesperson see every list too.
        lists: edit ? listsOf([], [], []) : [],
        can: access,
      };

    const lines = linesByEvent.get(eventId) ?? [];
    const pullers = pullersByList.get(list.id) ?? [];
    // Anyone else sees only the lists they pull (editors see all).
    const lists = listsOf(lines, pullers, groupsByList.get(list.id) ?? []).filter((each) => edit || each.pullers.some((puller) => puller.id === actor.userId));
    const scheduled = list.scheduledAt ? utcToBusinessTime(list.scheduledAt) : null;
    return {
      eventId,
      exists: true,
      scheduledAt: list.scheduledAt?.toISOString() ?? null,
      scheduledDate: scheduled?.date ?? null,
      scheduledTime: scheduled?.time ?? null,
      // A shown list with lines (and Rental always) needs a puller.
      ...pullListFlags(list.scheduledAt, lists),
      generatedAt: list.generatedAt?.toISOString() ?? null,
      lists,
      can: access,
    };
  }
}

// --- Editing --------------------------------------------------------------------

// The Admin's tools (schedule, pullers, line details).
function requireManage(actor: Actor) {
  if (!managesPullList(actor)) throw new ApiError(403, "FORBIDDEN", "You don't have access to this.");
}

// Adding and removing lines, changing the sections and regenerating.
export function requireEdit(actor: Actor) {
  if (!editsPullList(actor)) throw new ApiError(403, "FORBIDDEN", "You don't have access to this.");
}

// Anyone else works only on the lists they pull (pullers);
// the Admin, Sales Manager and Salesperson on every list.
async function requirePuller(tx: DbLike, actor: Actor, eventId: string, list: PullListKey) {
  if (editsPullList(actor)) return;
  const [row] = await tx
    .select({ userId: pullListPullers.userId })
    .from(pullListPullers)
    .innerJoin(pullLists, eq(pullLists.id, pullListPullers.pullListId))
    .where(and(eq(pullLists.eventId, eventId), eq(pullListPullers.list, list), eq(pullListPullers.userId, actor.userId)));
  if (!row) throw new ApiError(403, "FORBIDDEN", "You don't have access to this.");
}

// The Admin, Sales Manager and Salesperson remove any line (a removed
// generated line comes back on Generate); nobody else removes lines.
const mayRemoveLine = (actor: Actor) => editsPullList(actor);


export async function findLine(tx: DbLike, eventId: string, lineId: string) {
  const [row] = await tx
    .select({ line: pullListLines })
    .from(pullListLines)
    .innerJoin(pullLists, eq(pullLists.id, pullListLines.pullListId))
    .where(
      and(
        eq(pullListLines.id, lineId),
        pullLineKept,
        eq(pullLists.eventId, eventId),
        isNull(pullListLines.archivedAt),
      ),
    )
    .for("update", { of: pullListLines });
  if (!row) throw notFound("Pull list line");
  return row.line;
}

async function assertSection(tx: DbLike, sectionId: string | null) {
  if (!sectionId) return;
  const [row] = await tx
    .select({ id: inventoryLocations.id })
    .from(inventoryLocations)
    .where(and(eq(inventoryLocations.id, sectionId), isNull(inventoryLocations.archivedAt)));
  if (!row) throw new ApiError(400, "INVALID_REQUEST", "Choose a section that exists.");
}

// A current Inventory List item (the master list) or, on the Bar
// Pull List, a Bar Inventory item; archived or missing items and
// services can't be put on a pull list.
async function currentItem(tx: DbLike, itemId: string, list: PullListKey) {
  const [item] = await tx
    .select({ name: masterInventoryItems.name })
    .from(masterInventoryItems)
    .where(and(
      eq(masterInventoryItems.id, itemId),
      isNull(masterInventoryItems.archivedAt),
      ne(masterInventoryItems.kind, "service"),
    ));
  if (item) return { name: item.name, itemId, barItemId: null };
  if (list === "bar") {
    const [bar] = await tx
      .select({ name: barInventoryItems.name })
      .from(barInventoryItems)
      .where(and(eq(barInventoryItems.id, itemId), isNull(barInventoryItems.archivedAt)));
    if (bar) return { name: bar.name, itemId: null, barItemId: itemId };
  }
  throw new ApiError(
    400,
    "INVALID_REQUEST",
    list === "bar" ? "Choose an item from Bar Inventory or the Inventory List." : "Choose an item from the current Inventory List.",
  );
}

export async function addPullLine(
  db: Db,
  actor: Actor,
  eventId: string,
  input: PullLineInput,
) {
  // The Admin, Sales Manager and Salesperson add a line through the add
  // row (quantity, item, notes) of a list's card; the line's other details are the Admin's.
  requireEdit(actor);
  if (!managesPullList(actor) && (input.sectionId || input.unload?.trim() || input.setupDay))
    throw new ApiError(403, "FORBIDDEN", "You don't have access to this.");
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await requirePuller(tx, actor, eventId, input.list);
    await requireTab(tx, eventId, input.list);
    // An item from the current Inventory List, or a free-text name.
    const item = input.itemId
      ? await currentItem(tx, input.itemId, input.list)
      : { name: (input.name ?? "").trim(), itemId: null, barItemId: null };
    await assertSection(tx, input.sectionId ?? null);
    const list = await ensureList(tx, actor, eventId);
    const part: ListPart = { pullListId: list.id, list: input.list };
    const [row] = await tx
      .insert(pullListLines)
      .values({
        ...part,
        ...(await endOfList(tx, part)),
        itemId: item.itemId,
        barItemId: item.barItemId,
        name: item.name,
        sectionId: input.sectionId ?? null,
        quantity: input.quantity ?? null,
        notes: input.notes ?? "",
        unload: input.unload ?? "",
        setupDay: input.setupDay ?? false,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "pull_list_line",
      entityId: row.id,
      action: "create",
      before: null,
      after: lineSnapshot(row),
    });
    await syncSupplyRequirements(tx, actor, eventId);
  });
  return getPullList(db, actor, eventId);
}

export async function updatePullLine(
  db: Db,
  actor: Actor,
  eventId: string,
  lineId: string,
  input: PullLineUpdate,
) {
  requireManage(actor);
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    if (input.list !== undefined) await lockTabs(tx, eventId);
    const before = await findLine(tx, eventId, lineId);
    if (input.sectionId !== undefined) await assertSection(tx, input.sectionId);
    if (input.list !== undefined && input.list !== before.list) await requireTab(tx, eventId, input.list);
    // Move to list. A Bar Inventory item belongs on the Bar Pull List.
    if (input.list !== undefined && input.list !== "bar" && before.barItemId !== null)
      throw new ApiError(400, "INVALID_REQUEST", "A Bar Inventory item stays on the Bar Pull List.");
    // The sections are the old list's own: on the new one it is the last line
    // without a section.
    const place = input.list !== undefined && input.list !== before.list
      ? { groupId: null, position: ((await lastPlace(tx, { pullListId: before.pullListId, list: input.list }, null)) ?? -1) + 1 } : {};
    const [row] = await tx
      .update(pullListLines)
      .set({ ...input, ...place, edited: before.sourceKey !== null ? true : before.edited, updatedBy: actor.userId })
      .where(eq(pullListLines.id, lineId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "pull_list_line",
      entityId: lineId,
      action: "update",
      before: lineSnapshot(before),
      after: lineSnapshot(row),
    });
    // Only the quantity and the list change what the event's supplies
    // need; notes, section, unload and setup day don't.
    if (affectsSupplies(input)) await syncSupplyRequirements(tx, actor, eventId);
  });
  // The changed line, not the whole list.
  return getPullLine(db, actor, eventId, lineId);
}

// Does this line edit change the event's supply requirements?
export const affectsSupplies = (input: PullLineUpdate) =>
  input.quantity !== undefined || input.list !== undefined;

// Removing keeps the row (archived): the automatic generation leaves a removed
// generated line out, and Generate (restoreRemoved) brings it back.
// The audit log records who removed it.
export async function removePullLine(db: Db, actor: Actor, eventId: string, lineId: string) {
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    const before = await findLine(tx, eventId, lineId);
    await requirePuller(tx, actor, eventId, before.list as PullListKey);
    if (!mayRemoveLine(actor)) throw new ApiError(403, "FORBIDDEN", "You don't have access to this.");
    const [row] = await tx
      .update(pullListLines)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(eq(pullListLines.id, lineId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "pull_list_line",
      entityId: lineId,
      action: "archive",
      before: lineSnapshot(before),
      after: lineSnapshot(row),
    });
    await syncSupplyRequirements(tx, actor, eventId);
  });
  return getPullList(db, actor, eventId);
}

// Anyone on the event moves a line along or checks it off on the
// card; it records who and when.
export async function setPullLineStatus(
  db: Db,
  actor: Actor,
  eventId: string,
  lineId: string,
  status: PullStatus,
) {
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    const before = await findLine(tx, eventId, lineId);
    await requirePuller(tx, actor, eventId, before.list as PullListKey);
    if (before.status === status) return;
    const [row] = await tx
      .update(pullListLines)
      .set({ status, statusBy: actor.userId, statusAt: new Date(), updatedBy: actor.userId })
      .where(eq(pullListLines.id, lineId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "pull_list_line",
      entityId: lineId,
      action: "update",
      before: lineSnapshot(before),
      after: lineSnapshot(row),
    });
  });
  // The checked line, not the whole list.
  return getPullLine(db, actor, eventId, lineId);
}

// The date and time pulling starts (New York time), one for the event. Clearing it leaves the list flagged until it is set again.
export async function setPullSchedule(
  db: Db,
  actor: Actor,
  eventId: string,
  input: PullScheduleInput,
) {
  requireManage(actor);
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    let scheduledAt: Date | null = null;
    if (input.date !== null && input.time !== null) {
      try {
        scheduledAt = businessTimeToUtc(input.date, input.time);
      } catch {
        throw new ApiError(400, "INVALID_REQUEST", "That time doesn't exist on that date.");
      }
    }
    const list = await ensureList(tx, actor, eventId);
    const [row] = await tx
      .update(pullLists)
      .set({ scheduledAt, updatedBy: actor.userId })
      .where(eq(pullLists.id, list.id))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "pull_list",
      entityId: list.id,
      action: "update",
      before: { scheduledAt: list.scheduledAt?.toISOString() ?? null },
      after: { scheduledAt: row.scheduledAt?.toISOString() ?? null },
    });
  });
  return getPullList(db, actor, eventId);
}

// One list's pullers, replaced as a set (Admin). Active team members only.
export async function setPullPullers(db: Db, actor: Actor, eventId: string, input: PullPullersInput) {
  requireManage(actor);
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    if (input.userIds.length) {
      const found = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, input.userIds), eq(users.status, "active"), isNull(users.archivedAt)));
      if (found.length !== input.userIds.length) throw new ApiError(400, "INVALID_REQUEST", "Choose active team members.");
    }
    const list = await ensureList(tx, actor, eventId);
    const before = await tx
      .select({ userId: pullListPullers.userId })
      .from(pullListPullers)
      .where(and(eq(pullListPullers.pullListId, list.id), eq(pullListPullers.list, input.list)));
    await tx.delete(pullListPullers).where(and(eq(pullListPullers.pullListId, list.id), eq(pullListPullers.list, input.list)));
    if (input.userIds.length)
      await tx
        .insert(pullListPullers)
        .values(input.userIds.map((userId) => ({ pullListId: list.id, list: input.list, userId, createdBy: actor.userId })));
    await writeAudit(tx, actor, {
      entityType: "pull_list",
      entityId: list.id,
      action: "update",
      before: { [`${input.list}Pullers`]: before.map((row) => row.userId).sort() },
      after: { [`${input.list}Pullers`]: [...input.userIds].sort() },
    });
  });
  return getPullList(db, actor, eventId);
}

// The Admin picks the Subitem for an associated Item set to "Each
// event picks". The pick is kept for the event, so later regenerations make the
// line for that Subitem; the line itself takes it now (not an edit).
export async function setPullSubitem(db: Db, actor: Actor, eventId: string, lineId: string, input: PullSubitemInput) {
  requireManage(actor);
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    const list = await ensureList(tx, actor, eventId);
    const before = await findLine(tx, eventId, lineId);
    const item = eachEventPicksItem(before.sourceKey);
    if (!item) throw new ApiError(400, "INVALID_REQUEST", "This line has no Subitem to pick.");
    const choice = ((await masterRowsByItem(tx, [item])).get(item) ?? []).find((row) => row.id === input.itemId);
    if (!choice) throw new ApiError(400, "INVALID_REQUEST", "Choose one of the Item's current Subitems.");
    await tx.update(pullLists)
      .set({ subitemPicks: { ...list.subitemPicks, [item]: choice.id }, updatedBy: actor.userId })
      .where(eq(pullLists.id, list.id));
    const [row] = await tx
      .update(pullListLines)
      .set({ itemId: choice.id, name: choice.name, updatedBy: actor.userId })
      .where(eq(pullListLines.id, lineId))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "pull_list_line",
      entityId: lineId,
      action: "update",
      before: lineSnapshot(before),
      after: lineSnapshot(row),
    });
    await syncSupplyRequirements(tx, actor, eventId);
  });
  return getPullList(db, actor, eventId);
}
