import { and, asc, desc, eq, getTableColumns, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  beoFields,
  beoSectionSchema,
  diffBeoFields,
  snapshotOfFields,
  type BeoChange,
  type BeoContact,
  type BeoContent,
  type BeoFieldChange,
  type BeoNotesInput,
  type BeoView,
  type OfflineBeos,
  OFFLINE_BEO_DAYS,
} from "../../../shared/beo";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { shiftKindLabels, slotLabel, type EventRoster } from "../../../shared/event-staff";
import { timelineWhoLabel, type EventTimeline } from "../../../shared/event-timeline";
import type { FlowEvent } from "../../../shared/core-records";
import type { KitchenMenu } from "../../../shared/kitchen-menu";
import type { PullList } from "../../../shared/pull-list";
import type { Db, DbLike } from "../../db/client";
import {
  beoChanges,
  beos,
  clientContacts,
  deletions,
  eventShifts,
  events,
  eventStaffSlots,
  proposals,
  proposalVersions,
  truckAssignments,
  trucks,
  users,
  venueContacts,
  venues,
} from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can, projectBeo } from "../../policy";
import { writeAudit } from "../../audit/log";
import { businessDefaults, loadParts, noParts, partsContent, seedParts, type BeoParts } from "./beo-parts";
import { groupBy, indexBy } from "../core/paging";
import { rostersOf } from "../events/event-staff";
import { timelinesOf } from "../events/event-timeline";
import { eventChangedEffects, eventSnapshot, findVisibleEvent, getEvent, getEvents, lockVisibleEvent } from "../events/events";
import { kitchenMenusOf } from "../kitchen/kitchen-menu";
import { pullListsOf } from "../events/pull-list";
import { beoDrinksOf } from "../events/drinks";
import type { Bindings } from "../../bindings";
import { requestBeoPdf, savedBeoPdfs, setBeoPdfArchived } from "./beo-documents";

// The banquet event order (144, 148): one per event, always current. The
// content is assembled live from the event's records; the beos row keeps the
// BEO's own parts and a snapshot of the field values, and syncBeo compares the
// two to log every change.

type BeoRow = typeof beos.$inferSelect;

// Assembly reads everything, whoever asks; what a reader sees is decided once, by
// projectBeo in the policy module.
const reader = (actor: Actor): Actor => ({ ...actor, role: "admin" });
const asDb = (tx: DbLike) => tx as unknown as Db;
const roleLabel = (role: string) => role.replaceAll("_", " ");

const toContact = (row: { name: string; role: string; email: string; phone: string }): BeoContact => ({
  name: row.name,
  role: roleLabel(row.role),
  phone: row.phone,
  email: row.email,
});

export async function findBeo(tx: DbLike, eventId: string, lock = false) {
  const query = tx
    .select()
    .from(beos)
    .where(and(eq(beos.eventId, eventId), isNull(beos.archivedAt)));
  const [row] = lock ? await query.for("update") : await query;
  return row as BeoRow | undefined;
}

type StoredBeo = Pick<BeoRow, "id" | "setupDetails" | "transportationNotes" | "additionalNotes" | "runOfShowMode" | "components" | "setupStart" | "setupEnd" | "breakdownStart" | "breakdownEnd">;

// The ten sections with every contact filled in. Never read this
// to a person: pass it through projectBeo first.
export async function assembleBeo(tx: DbLike, actor: Actor, eventId: string, stored?: StoredBeo | null): Promise<BeoContent> {
  const beo = stored === undefined ? await findBeo(tx, eventId) : stored;
  const content = (await assembleBeos(tx, actor, [{ eventId, stored: beo ?? null }])).get(eventId);
  if (!content) throw notFound("Event");
  return content;
}

// assembleBeo for many events, by event id, in a fixed number of queries.
async function assembleBeos(tx: DbLike, actor: Actor, entries: { eventId: string; stored: StoredBeo | null }[]): Promise<Map<string, BeoContent>> {
  const all = reader(actor);
  const eventById = await getEvents(tx, all, entries.map((entry) => entry.eventId));
  const eventIds = [...eventById.keys()];
  if (!eventIds.length) return new Map();
  const list = [...eventById.values()];
  const idsOf = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))];
  const clientIds = idsOf(list.map((event) => event.client?.id));
  const venueIds = idsOf(list.map((event) => event.venue?.id));
  const menuEvents = await tx
    .select({ id: events.id, servingsCount: events.servingsCount, guestCount: events.guestCount, arrivesAt: events.arrivesAt, foodServiceStyle: events.foodServiceStyle })
    .from(events)
    .where(inArray(events.id, eventIds));
  const [rosters, timelines, menus, pulls, drinksByEvent] = await Promise.all([
    rostersOf(tx, all, eventIds),
    timelinesOf(tx, all, eventIds),
    kitchenMenusOf(tx, all, menuEvents),
    pullListsOf(tx, all, eventIds),
    beoDrinksOf(tx, eventIds),
  ]);
  const [truckRows, clientContactRows, venueContactRows, venueRowsFound, salespeople, partsByBeo, defaults] = await Promise.all([
    // The Event summary's Transportation is the event's trucks.
    tx.select({ eventId: truckAssignments.eventId, name: trucks.name }).from(truckAssignments)
      .innerJoin(trucks, eq(trucks.id, truckAssignments.truckId))
      .where(and(inArray(truckAssignments.eventId, eventIds), isNull(truckAssignments.archivedAt)))
      .orderBy(asc(truckAssignments.departsAt), asc(trucks.name)),
    clientIds.length
      ? tx.select().from(clientContacts)
          .where(and(inArray(clientContacts.clientId, clientIds), isNull(clientContacts.archivedAt)))
          .orderBy(asc(clientContacts.sortOrder), asc(clientContacts.createdAt))
      : [],
    venueIds.length
      ? tx.select().from(venueContacts)
          .where(and(inArray(venueContacts.venueId, venueIds), isNull(venueContacts.archivedAt)))
          .orderBy(asc(venueContacts.sortOrder), asc(venueContacts.createdAt))
      : [],
    venueIds.length ? tx.select().from(venues).where(inArray(venues.id, venueIds)) : [],
    personNames(tx, list.map((event) => event.assignedSalespersonId)),
    loadParts(tx, entries.flatMap(({ stored }) => (stored ? [stored.id] : []))),
    businessDefaults(tx),
  ]);
  const trucksByEvent = groupBy(truckRows, (row) => row.eventId);
  const contactsByClient = groupBy(clientContactRows, (row) => row.clientId);
  const contactsByVenue = groupBy(venueContactRows, (row) => row.venueId);
  const venueById = indexBy(venueRowsFound, (row) => row.id);
  return new Map(entries.flatMap(({ eventId, stored }): [string, BeoContent][] => {
    const event = eventById.get(eventId);
    if (!event) return [];
    return [[eventId, beoContent({
      event,
      found: stored,
      roster: rosters.get(eventId)!,
      timeline: timelines.get(eventId)!,
      menu: menus.get(eventId)!,
      pull: pulls.get(eventId)!,
      drinks: drinksByEvent.get(eventId) ?? null,
      truckNames: (trucksByEvent.get(eventId) ?? []).map((row) => row.name),
      clientRows: event.client ? contactsByClient.get(event.client.id) ?? [] : [],
      venueRows: event.venue ? contactsByVenue.get(event.venue.id) ?? [] : [],
      venue: event.venue ? venueById.get(event.venue.id) : undefined,
      salesperson: event.assignedSalespersonId ? salespeople.get(event.assignedSalespersonId) ?? null : null,
      parts: (stored && partsByBeo.get(stored.id)) || noParts,
      runOfShowGuestThreshold: defaults.runOfShowGuestThreshold,
    })]];
  }));
}

// One event's BEO from the records read for it.
function beoContent({ event, found, roster, timeline, menu, pull, drinks, truckNames, clientRows, venueRows, venue, salesperson, parts, runOfShowGuestThreshold }: {
  event: FlowEvent;
  found: StoredBeo | null;
  roster: EventRoster;
  timeline: EventTimeline;
  menu: KitchenMenu;
  pull: PullList;
  drinks: BeoContent["drinks"];
  truckNames: string[];
  clientRows: (typeof clientContacts.$inferSelect)[];
  venueRows: (typeof venueContacts.$inferSelect)[];
  venue: typeof venues.$inferSelect | undefined;
  salesperson: string | null;
  parts: BeoParts;
  runOfShowGuestThreshold: number;
}): BeoContent {
  const extra = partsContent(
    parts,
    found?.runOfShowMode ?? "auto",
    event.guestCount,
    runOfShowGuestThreshold,
  );
  const poc = clientRows.find((row) => row.id === event.pocContactId);
  const lines = menu.courses.flatMap((course) => course.lines);
  const unique = (values: string[]) => [...new Set(values)].sort((a, b) => a.localeCompare(b));
  // The Rental, Bar and Misc Pull Lists in order; a list hidden on
  // the event stays off the BEO.
  const shownGroups = pull.lists.filter((group) => !group.hidden);
  const equipmentGroups = shownGroups
    .map((group) => ({
      label: group.label,
      lines: group.lines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
        tbd: line.quantity === null,
        notes: line.notes,
      })),
    }))
    .filter((group) => group.lines.length > 0);
  return {
    header: { title: "Banquet event order", eventId: event.id, eventDate: event.date },
    event: {
      title: event.title,
      client: event.client?.name ?? "",
      pointOfContact: poc ? toContact(poc) : null,
      venue: event.venue?.name ?? "",
      address: event.address,
      venueContacts: venueRows.map(toContact),
      clientContacts: clientRows.map(toContact),
      contactHidden: false,
    },
    summary: {
      date: event.date,
      startTime: event.startTime,
      endTime: event.endTime,
      arrivalTime: event.arrivalTime,
      eventType: event.eventType,
      serviceType: event.serviceType,
      foodServiceStyle: event.foodServiceStyle,
      guestCount: event.guestCount,
      servings: event.servingsCount,
      dressCode: event.dressCode,
      salesperson,
      components: found?.components ?? "",
      transportation: [...new Set(truckNames)],
      setupStart: found?.setupStart ?? null,
      setupEnd: found?.setupEnd ?? null,
      breakdownStart: found?.breakdownStart ?? null,
      breakdownEnd: found?.breakdownEnd ?? null,
    },
    foodSetup: {
      leavesKitchenTime: menu.leavesKitchenTime,
      courses: menu.courses.map((course) => ({
        course: course.course,
        lines: course.lines.map((line) => ({
          name: line.name,
          quantity: line.plannedQuantity,
          tbd: line.plannedQuantity === null,
          allergens: line.allergens,
          dietaryTags: line.dietaryTags,
          notes: line.notes,
        })),
      })),
      allergens: unique(lines.flatMap((line) => line.allergens)),
      dietaryTags: unique(lines.flatMap((line) => line.dietaryTags)),
      tbdCount: lines.filter((line) => line.plannedQuantity === null).length,
    },
    staff: {
      productionLead: roster.productionLead?.name ?? null,
      assistantLeads: roster.assistantLeads.map((person) => person.name),
      shifts: roster.shifts.map((shift) => ({
        kind: shift.kind,
        kindLabel: shiftKindLabels[shift.kind],
        date: shift.date,
        startTime: shift.startTime,
        endTime: shift.endTime,
        activities: shift.activities,
        slots: shift.slots.map((slot) => ({
          label: slotLabel(slot),
          department: slot.department,
          assignee: slot.assignee?.name ?? null,
          open: slot.assignee === null,
        })),
      })),
      openSlots: roster.openSlots,
    },
    timeline: timeline.days.map((day) => ({
      date: day.date,
      isEventDay: day.isEventDay,
      // The day-before setup block: team, working hours and activities.
      shifts: roster.shifts
        .filter((shift) => shift.date === day.date && shift.kind !== "event_day")
        .map((shift) => ({
          kindLabel: shiftKindLabels[shift.kind],
          startTime: shift.startTime,
          endTime: shift.endTime,
          activities: shift.activities,
          team: shift.slots.map((slot) => slot.assignee?.name ?? `${slotLabel(slot)} (open)`),
        })),
      entries: day.entries.map((entry) => ({
        startTime: entry.startTime,
        endTime: entry.endTime,
        activity: entry.activity,
        who: timelineWhoLabel(entry.who),
        where: entry.where,
      })),
    })),
    runOfShow: extra.runOfShow,
    equipment: {
      groups: equipmentGroups,
      tbdCount: equipmentGroups.flatMap((group) => group.lines).filter((line) => line.tbd).length,
    },
    layout: {
      areas: extra.layoutAreas,
      loadInNotes: venue?.loadInNotes ?? "",
      parkingNotes: venue?.parkingNotes ?? "",
    },
    setupCleanup: {
      transportationNotes: found?.transportationNotes ?? "",
      setupDetails: found?.setupDetails ?? "",
      areas: extra.setupAreas,
      cleanup: extra.cleanup,
    },
    notes: { additionalNotes: found?.additionalNotes ?? "" },
    drinks,
    // Every pull line (supplies too), by storage location.
    pullLists: [...byLocation(shownGroups.flatMap((group) => group.lines)).entries()]
      .map(([location, lines]) => ({
        location,
        lines: lines.map((line) => ({
          name: line.name,
          quantity: line.quantity,
          tbd: line.quantity === null,
          left: line.status === "loaded" || line.status === "returned",
          unload: line.unload,
        })),
      })),
  };
}

// Pull lines by storage location, in first-seen order.
function byLocation<L extends { sectionName: string | null }>(lines: L[]) {
  const groups = new Map<string, L[]>();
  for (const line of lines) {
    const key = line.sectionName ?? "No location";
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return groups;
}

// Compares the BEO's fields with the snapshot from the last check, records what
// changed (field, old, new, who, when) and has the saved PDF made again. Called
// inside the transaction of anything that edits the BEO's own text, and after any
// other write under /api/events/<id> (worker/beo-sync.ts), so a missed check is
// caught by the next one. Does nothing when the event has no BEO.
// The answer's `changed` says whether it recorded a change.
export async function syncBeo(tx: DbLike, actor: Actor, eventId: string) {
  const beo = await findBeo(tx, eventId, true);
  if (!beo) return null;
  const fields = beoFields(await assembleBeo(tx, actor, eventId, beo));
  const changes = diffBeoFields(beo.snapshot, fields);
  if (!changes.length) return { ...beo, changed: false };
  await tx
    .update(beos)
    .set({
      snapshot: snapshotOfFields(fields),
      updatedBy: actor.userId,
    })
    .where(eq(beos.id, beo.id));
  await logBeoChanges(tx, actor, beo, changes);
  await requestBeoPdf(tx, beo.id);
  return { ...beo, changed: true };
}

// The change log's rows for one edit, one per field or part that changed.
export async function logBeoChanges(tx: DbLike, actor: Actor, beo: Pick<BeoRow, "id" | "eventId">, changes: readonly BeoFieldChange[]) {
  if (!changes.length) return;
  await tx.insert(beoChanges).values(
    changes.map((change) => ({
      beoId: beo.id,
      eventId: beo.eventId,
      fieldKey: change.key,
      fieldLabel: change.label,
      section: change.section,
      oldValue: change.from,
      newValue: change.to,
      changedBy: actor.userId,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    })),
  );
}

// The BEO's fields as they are now become the ones later edits are compared
// with, with nothing logged: how a BEO starts.
export async function startBeoLog(tx: DbLike, actor: Actor, eventId: string) {
  const beo = await findBeo(tx, eventId, true);
  if (!beo) return;
  const fields = beoFields(await assembleBeo(tx, actor, eventId, beo));
  await tx.update(beos).set({ snapshot: snapshotOfFields(fields) }).where(eq(beos.id, beo.id));
  await requestBeoPdf(tx, beo.id);
}

async function personNames(tx: DbLike, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  const rows = wanted.length
    ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted))
    : [];
  return new Map(rows.map((row) => [row.id, row.name]));
}

// The BEO as this reader may see it. 404 unless they can open the event.
export async function getBeo(db: DbLike, actor: Actor, eventId: string, env: Partial<Bindings> = {}): Promise<BeoView> {
  await findVisibleEvent(db, actor, eventId);
  return (await beoViews(db, actor, [eventId], env)).get(eventId)!;
}

const CHANGES_SHOWN = 100;

// The BEOs of events the caller has already checked the actor may open, each as
// this reader may see it, by event id, in a fixed number of queries.
async function beoViews(db: DbLike, actor: Actor, eventIds: string[], env: Partial<Bindings>): Promise<Map<string, BeoView>> {
  if (!eventIds.length) return new Map();
  const beoRows = await db.select().from(beos).where(and(inArray(beos.eventId, eventIds), isNull(beos.archivedAt)));
  const beoByEvent = indexBy(beoRows, (beo) => beo.eventId);
  const contents = await assembleBeos(db, actor, eventIds.map((eventId) => ({ eventId, stored: beoByEvent.get(eventId) ?? null })));
  // Each BEO's newest changes.
  const ranked = db
    .select({
      ...getTableColumns(beoChanges),
      rank: sql<number>`row_number() over (partition by ${beoChanges.beoId} order by ${beoChanges.createdAt} desc, ${beoChanges.id} desc)`.as("rank"),
    })
    .from(beoChanges)
    .where(and(inArray(beoChanges.beoId, beoRows.map((beo) => beo.id)), isNull(beoChanges.archivedAt)))
    .as("ranked");
  const changeRows = beoRows.length
    ? await db.select().from(ranked).where(lte(ranked.rank, CHANGES_SHOWN)).orderBy(desc(ranked.createdAt), desc(ranked.id))
    : [];
  const changesByBeo = groupBy(changeRows, (row) => row.beoId);
  const [names, sources, pdfs] = await Promise.all([
    personNames(db, changeRows.map((row) => row.changedBy)),
    beoSources(db, actor, beoRows),
    savedBeoPdfs(db, env, beoRows.map((row) => row.eventId)),
  ]);
  const person = (id: string | null) => (id ? { id, name: names.get(id) ?? "" } : null);
  const canEdit = can(actor, "events.write");
  return new Map(eventIds.map((eventId): [string, BeoView] => {
    const beo = beoByEvent.get(eventId);
    const content = contents.get(eventId);
    if (!content) throw notFound("Event");
    const changes: BeoChange[] = ((beo && changesByBeo.get(beo.id)) ?? []).map((row) => ({
      id: row.id,
      fieldKey: row.fieldKey,
      fieldLabel: row.fieldLabel,
      section: beoSectionSchema.catch("notes").parse(row.section),
      from: row.oldValue,
      to: row.newValue,
      changedBy: person(row.changedBy),
      changedAt: row.createdAt.toISOString(),
    }));
    return [eventId, {
      eventId,
      exists: Boolean(beo),
      id: beo?.id ?? null,
      content: projectBeo(actor, content),
      changes,
      canEdit,
      canCheckOff: Boolean(beo),
      source: (beo && sources.get(beo.id)) ?? null,
      // Built from a structured proposal: it opens in the structured editor.
      structured: Boolean(beo?.document),
      savedPdf: pdfs.get(eventId) ?? null,
    }];
  }));
}

// The BEO page's "From proposal: <title> v<n>" by BEO id, for readers who
// may see proposals.
async function beoSources(db: DbLike, actor: Actor, rows: BeoRow[]): Promise<Map<string, NonNullable<BeoView["source"]>>> {
  const proposalIds = [...new Set(rows.flatMap((beo) => beo.sourceProposalId ?? []))];
  if (!proposalIds.length || !can(actor, "proposals.read")) return new Map();
  const versionIds = [...new Set(rows.flatMap((beo) => beo.sourceVersionId ?? []))];
  const [titles, versions] = await Promise.all([
    db.select({ id: proposals.id, title: proposals.title }).from(proposals).where(inArray(proposals.id, proposalIds)),
    versionIds.length
      ? db.select({ id: proposalVersions.id, number: proposalVersions.number }).from(proposalVersions).where(inArray(proposalVersions.id, versionIds))
      : [],
  ]);
  const titleById = new Map(titles.map((row) => [row.id, row.title]));
  const numberById = new Map(versions.map((row) => [row.id, row.number]));
  return new Map(rows.flatMap((beo) => {
    const title = beo.sourceProposalId ? titleById.get(beo.sourceProposalId) : undefined;
    if (!beo.sourceProposalId || title === undefined) return [];
    const version = (beo.sourceVersionId && numberById.get(beo.sourceVersionId)) || null;
    return [[beo.id, { proposalId: beo.sourceProposalId, title, version }] as const];
  }));
}

// Generates the BEO. Asking again answers the BEO that is already there.
export async function createBeo(db: Db, actor: Actor, eventId: string): Promise<BeoView> {
  if (!can(actor, "events.write")) throw forbidden();
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    await ensureBeoDraft(tx, actor.userId, eventId);
  });
  return getBeo(db, actor, eventId);
}

// Used by the planning job and the explicit BEO action. A retry preserves the
// existing BEO, its edits and its log. `userId` owns the new BEO; null when no
// person stands behind it (the system booked an event that has no salesperson),
// and it is then nobody's.
export async function ensureBeoDraft(tx: DbLike, userId: string | null, eventId: string) {
  if (await findBeo(tx, eventId, true)) return false;
  // Assembly only reads, as an Admin; the id is used for nothing.
  const actor: Actor = { userId: userId ?? "00000000-0000-0000-0000-000000000000", role: "admin" };
  const [row] = await tx.insert(beos)
    .values({ eventId, snapshot: {}, createdBy: userId, updatedBy: userId })
    .returning();
  const event = await getEvent(asDb(tx), actor, eventId);
  await seedParts(tx, { userId }, row, event.areas.map((area) => area.name));
  await startBeoLog(tx, actor, eventId);
  return true;
}

// Delete from the BEOs tab archives the BEO with its saved PDF. Only one live
// BEO per event: while the event has another, the old one can be restored only
// by swapping the two (restoreBeoInstead).
export async function beoDeleteName(db: DbLike, actor: Actor, id: string) {
  const [row] = await db.select({ eventId: beos.eventId }).from(beos).where(eq(beos.id, id));
  if (!row) throw notFound("Banquet event order");
  const event = await findVisibleEvent(db, actor, row.eventId);
  return `BEO: ${event.title}`;
}

export async function setBeoArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  if (!can(actor, "events.write")) throw forbidden();
  return db.transaction(async (tx) => {
    const row = await lockBeo(tx, actor, id, !archived);
    if (!archived) {
      const current = await findBeo(tx, row.eventId, true);
      if (current)
        throw new ApiError(409, "BEO_EXISTS", "This event already has a BEO. Swap them to restore this one: the current one moves to Deleted records.", {
          current: { id: current.id, name: await beoDeleteName(tx, actor, current.id) },
        });
    }
    await archiveBeoRow(tx, actor, row, archived);
    // What changed on the event while it was deleted is logged as it returns.
    if (!archived) await syncBeo(tx, actor, row.eventId);
    return { id };
  });
}

// The BEO, and its event locked first, so two restores, imports or creations for
// one event run one after the other.
async function lockBeo(tx: DbLike, actor: Actor, id: string, archived: boolean) {
  const [found] = await tx.select({ eventId: beos.eventId }).from(beos).where(eq(beos.id, id));
  if (!found) throw notFound("Banquet event order");
  await lockVisibleEvent(tx, actor, found.eventId);
  const [row] = await tx.select().from(beos).where(eq(beos.id, id)).for("update");
  if (!row || Boolean(row.archivedAt) !== archived) throw notFound("Banquet event order");
  return row;
}

async function archiveBeoRow(tx: DbLike, actor: Actor, row: BeoRow, archived: boolean) {
  const archivedAt = archived ? new Date() : null;
  await tx.update(beos).set({ archivedAt, updatedBy: actor.userId }).where(eq(beos.id, row.id));
  await setBeoPdfArchived(tx, row, archivedAt);
  if (!archived) await requestBeoPdf(tx, row.id);
  await writeAudit(tx, actor, {
    entityType: "beo",
    entityId: row.id,
    action: archived ? "archive" : "restore",
    before: { archivedAt: row.archivedAt?.toISOString() ?? null },
    after: { archivedAt: archivedAt?.toISOString() ?? null },
  });
}

// Moves the event's current BEO to Deleted records, inside the transaction that
// puts another in its place. The caller holds the event's lock.
export async function moveBeoToDeleted(tx: DbLike, actor: Actor, row: BeoRow) {
  const name = await beoDeleteName(tx, actor, row.id);
  await archiveBeoRow(tx, actor, row, true);
  await tx.insert(deletions).values({
    entityType: "beo",
    entityId: row.id,
    name,
    deletedBy: actor.userId,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  });
  return { id: row.id, name };
}

// Restores a deleted BEO in place of the event's current one, which moves to
// Deleted records, in one step.
export async function restoreBeoInstead(db: Db, actor: Actor, id: string) {
  if (!can(actor, "events.write")) throw forbidden();
  return db.transaction(async (tx) => {
    const row = await lockBeo(tx, actor, id, true);
    const current = await findBeo(tx, row.eventId, true);
    if (current) await moveBeoToDeleted(tx, actor, current);
    await archiveBeoRow(tx, actor, row, false);
    await syncBeo(tx, actor, row.eventId);
    return { id };
  });
}

// The parts of the BEO that no other record owns yet.
export async function updateBeoNotes(
  db: Db,
  actor: Actor,
  eventId: string,
  input: BeoNotesInput,
): Promise<BeoView> {
  if (!can(actor, "events.write")) throw forbidden();
  await db.transaction(async (tx) => {
    const event = await lockVisibleEvent(tx, actor, eventId);
    const beo = await findBeo(tx, eventId, true);
    if (!beo) throw notFound("Banquet event order");
    // The guest count belongs to the Events record; the BEO reads it
    // from there, so the edit writes the record (audit-logged, planning marked
    // stale) and the BEO sync below logs it.
    if (input.guestCount !== undefined && input.guestCount !== event.guestCount) {
      const before = await eventSnapshot(tx, eventId);
      await tx.update(events).set({ guestCount: input.guestCount, updatedBy: actor.userId }).where(eq(events.id, eventId));
      await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
      await emitDomainEvent(tx, { name: "event.updated", entityId: eventId });
      await eventChangedEffects(tx, actor, eventId, "Guest count changed");
    }
    await tx
      .update(beos)
      .set({
        ...(input.setupDetails !== undefined && { setupDetails: input.setupDetails }),
        ...(input.transportationNotes !== undefined && { transportationNotes: input.transportationNotes }),
        ...(input.additionalNotes !== undefined && { additionalNotes: input.additionalNotes }),
        ...(input.components !== undefined && { components: input.components }),
        ...(input.setupStart !== undefined && { setupStart: input.setupStart }),
        ...(input.setupEnd !== undefined && { setupEnd: input.setupEnd }),
        ...(input.breakdownStart !== undefined && { breakdownStart: input.breakdownStart }),
        ...(input.breakdownEnd !== undefined && { breakdownEnd: input.breakdownEnd }),
        updatedBy: actor.userId,
      })
      .where(eq(beos.id, beo.id));
    await syncBeo(tx, actor, eventId);
  });
  return getBeo(db, actor, eventId);
}

// The BEOs of the events the actor is assigned to (production or assistant
// lead, or a staff slot) that start today or in the next `days` days, New York time.
// Each BEO is projected for the actor's role, like getBeo.
export async function offlineBeos(
  db: Db,
  actor: Actor,
  days = OFFLINE_BEO_DAYS,
  now = new Date(),
  env: Partial<Bindings> = {},
): Promise<OfflineBeos> {
  const today = utcToBusinessTime(now).date;
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .innerJoin(beos, and(eq(beos.eventId, events.id), isNull(beos.archivedAt)))
    .where(
      and(
        isNull(events.archivedAt),
        gte(events.startsAt, businessTimeToUtc(today, "00:00")),
        lt(events.startsAt, businessTimeToUtc(addLocalDays(today, days + 1), "00:00")),
        or(
          eq(events.productionLeadId, actor.userId),
          sql`${events.assistantLeadIds} @> ${JSON.stringify([actor.userId])}::jsonb`,
          sql`exists (select 1 from ${eventStaffSlots} join ${eventShifts} on ${eventShifts.id} = ${eventStaffSlots.shiftId} where ${eventShifts.eventId} = ${events.id} and ${eventStaffSlots.assigneeId} = ${actor.userId} and ${eventStaffSlots.archivedAt} is null and ${eventShifts.archivedAt} is null)`,
        ),
      ),
    )
    .orderBy(asc(events.startsAt));
  // An event the actor's role doesn't let them open is left out.
  const eventById = await getEvents(db, actor, rows.map((row) => row.id));
  const list = rows.flatMap(({ id }) => eventById.get(id) ?? []);
  const beoByEvent = await beoViews(db, actor, list.map((event) => event.id), env);
  return { days, syncedAt: now.toISOString(), beos: list.map((event) => ({ event, beo: beoByEvent.get(event.id)! })) };
}
