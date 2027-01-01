import {
  and,
  asc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { syncDrinkRequirements } from "./drinks";
import { labelMatches } from "../../../shared/text-search";
import { contains } from "../core/text-search";
import type { z } from "zod";
import type { Version } from "../../../shared/schema-primitives";
import type { StatusRecordsInput } from "../../../shared/contracts";
import type { PaymentMethod } from "../../../shared/payments";
import { actorFor, type Actor } from "../../../shared/access";
import { canSeePayments, serializeFields } from "../../../shared/visibility";
import { leadTitle } from "../leads/lead-columns";
import {
  eventStatusDetailLabels,
  eventStatusLabels,
  internalArchiveText,
  internalEventType,
  isInternalEventType,
  pastEventStatuses,
  type InternalArchive,
  type EventPeriod,
  type EventStatus,
  type EventStatusChange,
  type FlowEvent,
  type eventInputSchema,
  type eventUpdateSchema,
} from "../../../shared/core-records";
import {
  automaticNextStatuses,
  isAutomaticTransition,
  mayOverrideStatus,
} from "../../../shared/event-lifecycle";
import { eventActivityFields } from "../../../shared/event-activity";
import { EVENT_STOCK_CARDS_ON, type EventHub, type HubSection } from "../../../shared/event-hub";
import type { GuestRestrictions, guestRestrictionsInputSchema } from "../../../shared/guest-restrictions";
import { eventsHeadingStatuses } from "../../../shared/leads";
import {
  addLocalDays,
  businessTimeToUtc,
  isBusinessTime,
  utcToBusinessTime,
} from "../../../shared/time";
import { hideFields, listHistoryPage, writeAudit } from "../../audit/log";
import { among } from "../../db/among";
import type { Db, DbLike } from "../../db/client";
import { markPlanningStale } from "./planning-stale";
import {
  attachments,
  clientContacts,
  clients,
  eventAreas,
  events,
  eventShifts,
  eventStaffSlots,
  eventStatusHistory,
  users,
  venues,
  leads,
} from "../../db/schema";
import { ApiError, forbidden, notFound, requireVersion } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can, clientScope, eventScope } from "../../policy";
import type { productionLeadsInputSchema } from "../../../shared/event-staff";
import { setArchived } from "../settings/archive";
import { assertListLabels } from "../settings/settings";
import { requestEventRecompute } from "../inventory/allocations";
import { syncEventHolds } from "./holds";
import {
  groupBy,
  indexBy,
  keyset,
  type Page,
  type PageRequest,
  type SortKey,
} from "../core/paging";
import { findVisibleClient, getClient, updateShownContact } from "../sales/clients";
import { hasSalesperson, salespeopleOf, salespersonIdsSql, salespersonNamed, writeEventSalespeople } from "../sales/salespeople";
import { findVenue, venueAreaNames } from "../sales/venues";
import { notDeleted } from "../settings/deleted";
import { eventNotesText, writeFirstNote } from "../notes/record-notes";
import { withBalances } from "./balance-due";
import { archiveSalesRecords } from "./internal-events";

// Events, the record everything else attaches to. A salesperson sees the
// events assigned to them; other staff see events they lead or assist and
// events with a shift they are assigned to.
type EventRow = typeof events.$inferSelect;
type EventInput = z.output<typeof eventInputSchema>;

// The events the Events heading lists: Pending, Confirmed and Finished. A
// Canceled event is kept (with everything attached to it) but not listed.
export function inEventsHeading(): SQL {
  return inArray(events.status, [...eventsHeadingStatuses]);
}

export function visibleEvents(actor: Actor): SQL | undefined {
  const scope = eventScope(actor);
  if (scope === "all") return undefined;
  // Any of the event's salespeople sees it.
  if (scope === "own") return or(eq(events.assignedSalespersonId, actor.userId), hasSalesperson(actor.userId));
  return or(
    eq(events.productionLeadId, actor.userId),
    sql`${events.assistantLeadIds} @> ${JSON.stringify([actor.userId])}::jsonb`,
    sql`exists (select 1 from ${eventStaffSlots} join ${eventShifts} on ${eventShifts.id} = ${eventStaffSlots.shiftId} where ${eventShifts.eventId} = ${events.id} and ${eventStaffSlots.assigneeId} = ${actor.userId} and ${eventStaffSlots.archivedAt} is null and ${eventShifts.archivedAt} is null)`,
  );
}

// A New York wall-clock time as a UTC instant; a time that doesn't happen (skipped
// when clocks spring forward) is a validation error, not a silently moved hour.
export function businessInstant(date: string, time: string) {
  if (!isBusinessTime(date, time))
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      `${time} doesn't exist on ${date} in New York: clocks skip that hour. Pick another time.`,
    );
  return businessTimeToUtc(date, time);
}

// Stored as UTC instants from New York wall-clock times. An end time earlier than
// the start runs past midnight, so it is that time on the next calendar date.
export function instants(input: {
  date: string;
  startTime: string;
  endTime: string | null;
}) {
  const startsAt = businessInstant(input.date, input.startTime);
  if (!input.endTime) return { startsAt, endsAt: null };
  const endDate =
    input.endTime < input.startTime ? addLocalDays(input.date, 1) : input.date;
  return { startsAt, endsAt: businessInstant(endDate, input.endTime) };
}

// An event's guest restrictions, as every screen and the BEO read them.
const restrictionsOf = (row: EventRow, confirmedBy = ""): GuestRestrictions => ({
  allergies: row.guestAllergies,
  dietary: row.guestDietary,
  detail: row.restrictionsDetail,
  noneReported: row.noRestrictionsAt ? { by: confirmedBy, at: row.noRestrictionsAt.toISOString() } : null,
  updatedAt: row.restrictionsSavedAt?.toISOString() ?? null,
});

// The same for one event, with who confirmed that there are none.
export async function guestRestrictionsOf(db: DbLike, row: EventRow): Promise<GuestRestrictions> {
  if (!row.noRestrictionsAt || !row.noRestrictionsBy) return restrictionsOf(row);
  const [person] = await db.select({ name: users.name }).from(users).where(eq(users.id, row.noRestrictionsBy));
  return restrictionsOf(row, person?.name);
}

async function toEvents(db: DbLike, rows: EventRow[]): Promise<FlowEvent[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const leadIds = rows.flatMap((row) => (row.leadId ? [row.leadId] : []));
  // What an event shows of its lead: source, received time, first response and
  // lost reason. A deleted lead (the one archived when its event was made
  // internal) is not shown or linked.
  const leadById = indexBy(leadIds.length
    ? await db.select({ id: leads.id, source: leads.source, receivedAt: leads.receivedAt, firstRespondedAt: leads.firstRespondedAt, lostReason: leads.lostReason })
      .from(leads).where(and(inArray(leads.id, leadIds), isNull(leads.archivedAt)))
    : [], (lead) => lead.id);
  const clientIds = [...new Set(rows.map((row) => row.clientId).filter((id): id is string => !!id))];
  const venueIds = [
    ...new Set(rows.map((row) => row.venueId).filter((id): id is string => !!id)),
  ];
  const confirmerIds = [...new Set(rows.flatMap((row) => (row.noRestrictionsAt && row.noRestrictionsBy ? [row.noRestrictionsBy] : [])))];
  const [clientNames, venueNames, areas, salespeople, notes, confirmers] = await Promise.all([
    clientIds.length ? db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(inArray(clients.id, clientIds)) : Promise.resolve([]),
    venueIds.length
      ? db
          .select({ id: venues.id, name: venues.name })
          .from(venues)
          .where(inArray(venues.id, venueIds))
      : Promise.resolve([]),
    db
      .select()
      .from(eventAreas)
      .where(and(inArray(eventAreas.eventId, ids), isNull(eventAreas.archivedAt)))
      .orderBy(asc(eventAreas.sortOrder)),
    // Every salesperson, in order.
    salespeopleOf(db, ids),
    // Its Company notes, as the lists and the read-only screens show them.
    eventNotesText(db, ids),
    // Who confirmed that the client reported no guest restrictions.
    confirmerIds.length
      ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, confirmerIds))
      : Promise.resolve([]),
  ]);
  const confirmerById = indexBy(confirmers, (user) => user.id);
  const clientById = indexBy(clientNames, (client) => client.id);
  const venueById = indexBy(venueNames, (venue) => venue.id);
  const areasByEvent = groupBy(areas, (area) => area.eventId);
  return rows.map((row) => {
    const start = utcToBusinessTime(row.startsAt);
    const lead = row.leadId ? leadById.get(row.leadId) : undefined;
    return {
      id: row.id,
      title: row.title,
      date: start.date,
      startTime: start.time,
      endTime: row.endsAt ? utcToBusinessTime(row.endsAt).time : null,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt?.toISOString() ?? null,
      client: row.clientId ? clientById.get(row.clientId) ?? { id: row.clientId, name: "" } : null,
      leadId: lead ? row.leadId : null,
      pocContactId: row.pocContactId,
      venue: (row.venueId && venueById.get(row.venueId)) || null,
      address: row.address,
      areas: (areasByEvent.get(row.id) ?? []).map(({ id, name }) => ({
        id,
        name,
      })),
      eventType: row.eventType,
      serviceType: row.serviceType,
      foodServiceStyle: row.foodServiceStyle,
      guestCount: row.guestCount,
      servingsCount: row.servingsCount,
      assignedSalespersonId: row.assignedSalespersonId,
      salespeople: salespeople.get(row.id) ?? [],
      productionLeadId: row.productionLeadId,
      assistantLeadIds: row.assistantLeadIds,
      dressCode: row.dressCode,
      timeNote: row.timeNote,
      arrivalTime: row.arrivesAt ? utcToBusinessTime(row.arrivesAt).time : null,
      eventNotes: notes.get(row.id) ?? null,
      paymentMethod: row.paymentMethod,
      status: row.status,
      internal: row.internal,
      marketing: row.marketing,
      posterAttachmentId: row.posterAttachmentId,
      guestRestrictions: restrictionsOf(row, row.noRestrictionsBy ? confirmerById.get(row.noRestrictionsBy)?.name : undefined),
      bookedAt: row.bookedAt?.toISOString() ?? null,
      planningStaleAt: row.planningStaleAt?.toISOString() ?? null,
      dateTbd: row.dateTbd,
      channel: row.channel,
      // Its lead's details (the event's own creation time when it has no lead).
      source: lead?.source ?? "",
      receivedAt: (lead?.receivedAt ?? row.createdAt).toISOString(),
      firstRespondedAt: lead?.firstRespondedAt?.toISOString() ?? null,
      lostReason: lead?.lostReason ?? "",
      archivedAt: row.archivedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

// The order of a list to pick an event from: the coming events, the soonest first
// (today in New York counts as coming), then those with no date yet, then the past
// ones, the latest first.
function comingFirst(): SortKey<EventRow>[] {
  const today = businessTimeToUtc(utcToBusinessTime(new Date()).date, "00:00");
  const group = (row: EventRow) => (row.dateTbd ? 1 : row.startsAt >= today ? 0 : 2);
  const start = sql`extract(epoch from date_trunc('milliseconds', ${events.startsAt})) * 1000`;
  return [
    { column: sql`case when ${events.dateTbd} then 1 when ${gte(events.startsAt, today)} then 0 else 2 end`, type: "number", of: group },
    {
      column: sql`case when ${events.dateTbd} or ${gte(events.startsAt, today)} then ${start} else -${start} end`,
      type: "number",
      of: (row) => (group(row) === 2 ? -row.startsAt.getTime() : row.startsAt.getTime()),
    },
    { column: events.id, type: "uuid", of: (row) => row.id },
  ];
}

export async function listEvents(
  db: Db,
  actor: Actor,
  filter: {
    archived?: boolean;
    clientId?: string;
    venueId?: string;
    // New York dates, inclusive.
    from?: string;
    to?: string;
    // What the events table shows: title, client, venue, address,
    // owner or status label (matched title, client and venue).
    search?: string;
    // Any of these statuses (one label can cover several).
    statuses?: EventStatus[];
    // Sales › Past Events: dated before today in New York and
    // booked (past: Confirmed or Finished) or not (lost), newest first.
    period?: EventPeriod;
    // The Events heading's lists show Pending, Confirmed and Finished, and
    // Canceled only when `statuses` asks for it.
    heading?: "events";
    // These events, whatever their status and also deleted ones: the chosen
    // events of a filter, to name them.
    ids?: string[];
    // For a list to pick from; the soonest first when it isn't given.
    order?: "coming";
  },
  page: PageRequest = {},
): Promise<Page<FlowEvent>> {
  const paging = keyset<EventRow>(
    filter.order === "coming" ? comingFirst() : [
      { column: events.startsAt, type: "timestamp", of: (row) => row.startsAt, desc: !!filter.period },
      { column: events.id, type: "uuid", of: (row) => row.id, desc: !!filter.period },
    ],
    page,
  );
  const search = filter.search?.trim();
  const statusesFound = search ? labelMatches(eventStatusLabels, search) : [];
  const rows = await db
    .select()
    .from(events)
    .where(
      and(
        visibleEvents(actor),
        filter.ids ? among(events.id, filter.ids) : undefined,
        filter.archived ? and(isNotNull(events.archivedAt), notDeleted("event", events.id)) : filter.ids ? undefined : isNull(events.archivedAt),
        filter.clientId ? eq(events.clientId, filter.clientId) : undefined,
        filter.venueId ? eq(events.venueId, filter.venueId) : undefined,
        // A Canceled event is listed only when it is asked for by status or by its
        // id, in the Lost period, or among archived events.
        filter.statuses?.length
          ? inArray(events.status, filter.statuses)
          : filter.period || filter.archived || filter.ids ? undefined : ne(events.status, "canceled"),
        // The Events heading leaves Canceled out unless the status filter
        // names it (its Canceled option).
        filter.heading === "events" && !filter.statuses?.includes("canceled") ? inEventsHeading() : undefined,
        filter.from
          ? gte(events.startsAt, businessTimeToUtc(filter.from, "00:00"))
          : undefined,
        filter.to
          ? lt(events.startsAt, businessTimeToUtc(addLocalDays(filter.to, 1), "00:00"))
          : undefined,
        // Sales › Past and Lost events leave internal events out.
        filter.period ? eq(events.internal, false) : undefined,
        filter.period
          ? and(lt(events.startsAt, businessTimeToUtc(utcToBusinessTime(new Date()).date, "00:00")),
            filter.period === "past"
              ? inArray(events.status, [...pastEventStatuses])
              : notInArray(events.status, [...pastEventStatuses]))
          : undefined,
        search
          ? or(
              contains(events.title, search),
              contains(events.address, search),
              sql`exists (select 1 from ${clients} where ${clients.id} = ${events.clientId} and ${contains(clients.name, search)})`,
              sql`exists (select 1 from ${venues} where ${venues.id} = ${events.venueId} and ${contains(venues.name, search)})`,
              // Any salesperson's name.
              salespersonNamed((name) => contains(name, search)),
              statusesFound.length ? inArray(events.status, statusesFound) : undefined,
            )
          : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, async (kept) => withBalances(db, actor, await toEvents(db, kept)));
}

// The row carries its salespeople's ids too, so a visibility rule
// on the row (canSeePayments) counts every salesperson.
// Of these events, the ones the person can open: what opening their leads opens.
// A deleted event isn't one, whatever its status was.
export async function openableEvents(db: DbLike, actor: Actor, ids: readonly (string | null)[]): Promise<Set<string>> {
  const wanted = ids.filter((id) => id !== null);
  if (!wanted.length || !can(actor, "events.read") || eventScope(actor) === "none") return new Set();
  const rows = await db.select({ id: events.id }).from(events)
    .where(and(inArray(events.id, wanted), isNull(events.archivedAt), visibleEvents(actor)));
  return new Set(rows.map((row) => row.id));
}
// In a query on `events`: the ones whose own page opens for the person, a deleted
// one too. A record that only names its event joins on it, so that the name
// reaches nobody else.
export const opensForActor = (actor: Actor): SQL | undefined => (can(actor, "events.read") ? visibleEvents(actor) : sql`false`);
// The same for one event, which is not found (404) for anyone else.
export async function findOpenableEvent(db: DbLike, actor: Actor, id: string) {
  if (!can(actor, "events.read")) throw notFound("Event");
  return findVisibleEvent(db, actor, id);
}
export async function findVisibleEvent(db: DbLike, actor: Actor, id: string) {
  const [row] = await db
    .select({ ...getTableColumns(events), salespersonIds: salespersonIdsSql })
    .from(events)
    .where(and(eq(events.id, id), visibleEvents(actor)));
  if (!row) throw notFound("Event");
  return row;
}

// The detail adds the event's lead: who it is, its status and how to reach
// them (contact details follow the lead's own visibility rule).
// An id that is no event but a lead the viewer may open answers 404 with that
// `leadId`, so an old link to a record that became a lead can be sent on to it.
export async function getEvent(db: Db, actor: Actor, id: string): Promise<FlowEvent> {
  const event = (await getEvents(db, actor, [id])).get(id);
  if (event) return (await withBalances(db, actor, [event]))[0];
  const { visibleLeads } = await import("../leads/leads");
  const [lead] = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.id, id), visibleLeads(actor)));
  if (lead) throw new ApiError(404, "NOT_FOUND", "Event not found.", { leadId: lead.id });
  throw notFound("Event");
}

// getEvent for many events at once, by id. An event the actor can't open is
// left out.
export async function getEvents(db: DbLike, actor: Actor, ids: string[]): Promise<Map<string, FlowEvent>> {
  if (!ids.length) return new Map();
  const rows = await db.select().from(events).where(and(inArray(events.id, ids), visibleEvents(actor)));
  const leadIds = rows.flatMap((row) => (row.leadId ? [row.leadId] : []));
  const [list, leadRows] = await Promise.all([
    toEvents(db, rows),
    leadIds.length ? db.select().from(leads).where(and(inArray(leads.id, leadIds), isNull(leads.archivedAt))) : [],
  ]);
  const leadById = indexBy(leadRows, (lead) => lead.id);
  return new Map(list.map((event, index) => {
    const leadId = rows[index].leadId;
    const lead = leadId ? leadById.get(leadId) : undefined;
    return [event.id, {
      ...event,
      lead: lead ? serializeFields(actor, "lead", {
        id: lead.id,
        name: leadTitle(lead.eventName, lead.name),
        status: lead.status,
        contactName: lead.name,
        email: lead.email,
        phone: lead.phone,
        source: lead.source,
        receivedAt: lead.receivedAt.toISOString(),
      }) : null,
    }];
  }));
}

// The event as an audit snapshot. Areas are compared by name because
// saving the form replaces their rows; startsAt/endsAt repeat date and times.
// Its notes have a history of their own.
export async function eventSnapshot(db: DbLike, id: string) {
  const [row] = await db.select().from(events).where(eq(events.id, id));
  const [event] = await toEvents(db, [row]);
  const snapshot: Record<string, unknown> = {
    ...event,
    areas: event.areas.map((area) => area.name),
    // One History line per part of the guest restrictions.
    guestAllergies: event.guestRestrictions?.allergies ?? [],
    guestDietary: event.guestRestrictions?.dietary ?? [],
    guestDetail: event.guestRestrictions?.detail ?? "",
    noRestrictionsReported: Boolean(event.guestRestrictions?.noneReported),
  };
  delete snapshot.guestRestrictions;
  delete snapshot.startsAt;
  delete snapshot.endsAt;
  delete snapshot.eventNotes;
  return snapshot;
}

// Everyone who can open an event sees the changes to all of its fields but the
// ones about its payments, which only those who see its payments do.
const financialHistory = hideFields(...eventActivityFields.payments);
export async function eventHistory(db: DbLike, actor: Actor, id: string, page: PageRequest = {}) {
  const event = await findVisibleEvent(db, actor, id);
  return listHistoryPage(db, "event", id, canSeePayments(actor, event) ? (changes) => changes : financialHistory, page);
}

// Hub sections whose module exists, in display order. Each module ticket
// adds its section here: booking and payments, BEO, pull list, timeline and
// trucks.
const builtSections: HubSection[] = [
  "details",
  "client",
  // Proposals and their versions, for those who read proposals.
  "proposal",
  // Equipment holds, conflicts and consumable needs.
  "inventory",
  // The event's tasks and its task templates. Everyone reads tasks;
  // the list itself keeps part-time staff to their own.
  "tasks",
  "production",
  "staff",
  // The event timeline and production schedule.
  "timeline",
  // The pull list and the kitchen menu. No Planning section.
  "pull_list",
  "trucks",
  "kitchen_menu",
  // Post-event closeout and returns.
  "closeout",
  // The banquet event order (144, 148).
  "beo",
  // The payment schedule and log, for FT+ users who may see financials.
  "payments",
  // What the event made and cost once it is Finished, for the same people.
  "financials",
  "files",
  // The event's change history (from the audit rows).
  "history",
];
const stockSections: HubSection[] = ["inventory", "trucks", "closeout"];

// Everything the event hub shows, limited to what the actor may see. The client
// section needs access to the client record itself: staff who only work the event
// see the client's name in the details, not the client.
export async function getEventHub(
  db: Db,
  actor: Actor,
  id: string,
): Promise<EventHub> {
  const event = await getEvent(db, actor, id);
  const client =
    clientScope(actor) === "none" || !event.client || event.internal
      ? null
      : await getClient(db, actor, event.client.id).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        });
  const { leadAccess } = await import("../leads/shared-details");
  return {
    event,
    client,
    ...(event.lead && { leadAccess: await leadAccess(db, actor, event.lead.id) }),
    sections: builtSections.filter(
      (section) =>
        (EVENT_STOCK_CARDS_ON || !stockSections.includes(section)) &&
        // An internal event has no client, proposals, payments or financials.
        !(event.internal && (section === "client" || section === "proposal" || section === "payments" || section === "financials")) &&
        (section !== "client" || client !== null) &&
        (section !== "proposal" || can(actor, "proposals.read")) &&
        ((section !== "payments" && section !== "financials") ||
          canSeePayments(actor, {
            assignedSalespersonId: event.assignedSalespersonId,
            salespersonIds: event.salespeople?.map((person) => person.id),
          })),
    ),
    canEdit: can(actor, "events.write"),
    canChangeStatus: mayOverrideStatus(actor, event),
  };
}

// Checks the references in an event and works out what it inherits from them.
async function resolveReferences(
  db: DbLike,
  actor: Actor,
  input: EventInput,
  current?: EventRow,
  // The address as it is, for an edit that comes from the event's lead: the two
  // have the same one.
  fromLead = false,
) {
  // Locked for share: the client can't be reassigned away from the
  // actor between this check and the event's commit.
  // The client is optional; with none there is no point of contact.
  // The client and contact an event already has stay on it, whoever saves.
  const keepsClient = Boolean(current) && input.clientId === current!.clientId;
  const client = input.clientId && !keepsClient
    ? await findVisibleClient(db, actor, input.clientId, "share").catch(() => {
        throw new ApiError(400, "INVALID_REQUEST", "Choose a client you can see.");
      })
    : null;
  if (input.pocContactId && !input.clientId)
    throw new ApiError(400, "INVALID_REQUEST", "Choose a client before its point of contact.");
  if (input.pocContactId && input.clientId && !(keepsClient && input.pocContactId === current!.pocContactId)) {
    const [contact] = await db
      .select({ id: clientContacts.id })
      .from(clientContacts)
      .where(
        and(
          eq(clientContacts.id, input.pocContactId),
          eq(clientContacts.clientId, input.clientId),
          isNull(clientContacts.archivedAt),
        ),
      );
    if (!contact)
      throw new ApiError(
        400,
        "INVALID_REQUEST",
        "The point of contact must be one of the client's contacts.",
      );
  }
  const venue = input.venueId
    ? await findVenue(db, input.venueId).catch(() => {
        throw new ApiError(400, "INVALID_REQUEST", "Choose an existing venue.");
      })
    : undefined;
  const venueChanged = input.venueId !== (current?.venueId ?? null);
  // Areas carry over from a newly picked venue unless the form sends its own.
  const areas =
    input.areas ??
    (venue && venueChanged
      ? (await venueAreaNames(db, venue.id)).map((area) => area.name)
      : undefined);
  // The salespeople, in order. Managers whose scope is every event
  // set the list (`salespeopleIds`, or `assignedSalespersonId` alone as a list
  // of one); omitted keeps the saved list, and a new event takes its client's
  // salesperson. Anyone else keeps the saved list, and starts a new event as
  // its salesperson. Undefined: leave the list as it is.
  let salespeople: string[] | undefined;
  if (eventScope(actor) === "all") {
    if (input.salespeopleIds !== undefined) salespeople = input.salespeopleIds;
    else if (input.assignedSalespersonId !== undefined) salespeople = input.assignedSalespersonId ? [input.assignedSalespersonId] : [];
    else if (!current) salespeople = client?.assignedSalespersonId ? [client.assignedSalespersonId] : [];
  } else if (!current) salespeople = [actor.userId];
  // An empty address is the venue's, but a save that leaves both as they are
  // fills nothing in.
  const asGiven = fromLead || (current && !venueChanged && (input.address ?? "") === current.address);
  return {
    address: input.address || (!asGiven && venue?.address) || "",
    areas,
    salespeople,
    // Picks named by the form are checked against who may be a salesperson.
    validateSalespeople: input.salespeopleIds !== undefined,
  };
}

// An internal event has no client.
function refuseInternalInput(input: Pick<EventInput, "clientId" | "pocContactId">) {
  if (input.clientId || input.pocContactId)
    throw new ApiError(400, "INVALID_REQUEST", "An internal event has no client.");
}
// The event type decides: an event is internal exactly when its type is
// Internal. `internal` on its own is refused when it disagrees with the type.
// Answers the input with the built-in type's own spelling, and whether it is internal.
function typedInput<T extends Pick<EventInput, "eventType" | "internal">>(input: T): { input: T; internal: boolean } {
  const internal = isInternalEventType(input.eventType ?? "");
  if (input.internal !== undefined && input.internal !== internal)
    throw new ApiError(400, "INVALID_REQUEST", input.internal
      ? `Choose ${internalEventType} as the event type to make an event internal.`
      : `An event of type ${internalEventType} is internal: choose another type to make it a client event.`);
  return { input: internal ? { ...input, eventType: internalEventType } : input, internal };
}

const eventValues = (input: EventInput, actor: Actor) => ({
  title: input.title,
  ...instants(input),
  clientId: input.clientId,
  pocContactId: input.pocContactId,
  venueId: input.venueId,
  eventType: input.eventType,
  serviceType: input.serviceType,
  foodServiceStyle: input.foodServiceStyle,
  guestCount: input.guestCount,
  servingsCount: input.servingsCount,
  dressCode: input.dressCode,
  // Omitted keeps the saved note.
  ...(input.timeNote !== undefined && { timeNote: input.timeNote }),
  arrivesAt: input.arrivalTime
    ? businessInstant(input.date, input.arrivalTime)
    : null,
  // Omitted keeps the saved method.
  ...(input.paymentMethod !== undefined && { paymentMethod: input.paymentMethod }),
  // Omitted keeps "Show on Marketing › Events".
  ...(input.marketing !== undefined && { marketing: input.marketing }),
  // Status is set on create and then only by the status changes below.
  updatedBy: actor.userId,
});

async function replaceAreas(tx: DbLike, eventId: string, names: string[]) {
  await tx
    .update(eventAreas)
    .set({ archivedAt: new Date() })
    .where(and(eq(eventAreas.eventId, eventId), isNull(eventAreas.archivedAt)));
  if (names.length)
    await tx
      .insert(eventAreas)
      .values(names.map((name, sortOrder) => ({ eventId, name, sortOrder })));
}

// Inserts the event, its areas, its first status history row, its audit row and the
// event.created outbox row inside the caller's transaction; returns the new id.
// Its origin is "app" (Added in app: New event, the Schedule's + Add event), or
// "import" for an import; neither is ever flagged Needs review.
export async function insertEvent(
  tx: DbLike,
  actor: Actor,
  input: EventInput,
  channel: "app" | "import" = "app",
): Promise<string> {
  let internal: boolean;
  ({ input, internal } = typedInput(input));
  if (internal) refuseInternalInput(input);
  const { status } = input;
  const resolved = await resolveReferences(tx, actor, input);
  const [row] = await tx
    .insert(events)
    .values({
      ...eventValues(input, actor),
      channel,
      status,
      internal,
      address: resolved.address,
      assignedSalespersonId: resolved.salespeople?.[0] ?? null,
      createdBy: actor.userId,
    })
    .returning({ id: events.id });
  if (resolved.salespeople)
    await writeEventSalespeople(tx, actor, row.id, resolved.salespeople, { validate: resolved.validateSalespeople });
  await replaceAreas(tx, row.id, resolved.areas ?? []);
  await writeFirstNote(tx, actor, "event", row.id, input.eventNotes);
  await tx.insert(eventStatusHistory).values({
    eventId: row.id,
    fromStatus: null,
    toStatus: status,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  });
  await writeAudit(tx, actor, {
    entityType: "event",
    entityId: row.id,
    action: "create",
    before: null,
    after: await eventSnapshot(tx, row.id),
  });
  await emitDomainEvent(tx, { name: "event.created", entityId: row.id });
  // An internal event reaching Finished makes no client or invoice.
  if (status === "finished" && !internal) {
    const { ensureFinishedClient } = await import("../leads/client-link");
    await ensureFinishedClient(tx, actor, row.id);
    const { ensureEventInvoice } = await import("../sales/invoices");
    await ensureEventInvoice(tx, actor, row.id);
  }
  return row.id;
}

export async function createEvent(
  db: Db,
  actor: Actor,
  input: EventInput,
  options: { book?: boolean } = {},
): Promise<FlowEvent> {
  const id = await db.transaction(async (tx) => {
    const id = await insertEvent(tx, actor, input);
    // An event made Confirmed from New event is booked, an internal one too:
    // its preparation steps run once, as a change to Confirmed does. Imports
    // and the Schedule's + Add event don't run them.
    const [made] = options.book ? await tx.select({ status: events.status }).from(events).where(eq(events.id, id)) : [];
    if (made?.status === "preparation") {
      const { startEventPreparation } = await import("./planning");
      await startEventPreparation(tx, id, actor);
    }
    return id;
  });
  return getEvent(db, actor, id);
}

// `clientContact` changes the client's record and `leadContact` who inquired, in
// the same save. An edit that comes from the event's lead (`fromLead`) isn't
// written back to it.
export async function updateEvent(
  db: Db,
  actor: Actor,
  id: string,
  input: EventInput & Partial<Version> & Pick<z.output<typeof eventUpdateSchema>, "clientContact" | "leadContact" | "dated">,
  { fromLead = false }: { fromLead?: boolean } = {},
): Promise<FlowEvent> {
  // input.status is ignored here: status changes go through overrideEventStatus.
  // So is input.eventNotes: an event's notes are changed in the notes store.
  let archived: InternalArchive | undefined;
  await db.transaction(async (tx) => {
    // Authorized and version-checked against the current row, locked until this
    // save commits.
    const current = await lockVisibleEvent(tx, actor, id);
    requireVersion(current.updatedAt, input.updatedAt, "event");
    // An internal event has no client. The save that changes the type to
    // Internal clears it; once internal, naming one is refused. The save that
    // changes it to another type may name one.
    let internal: boolean;
    ({ input, internal } = typedInput(input));
    if (internal && current.internal) refuseInternalInput(input);
    if (internal) input = { ...input, clientId: null, pocContactId: null };
    if (input.clientContact) await updateShownContact(tx, actor, input, input.clientContact);
    if (input.leadContact && (input.clientId || internal || !current.leadId))
      throw new ApiError(400, "INVALID_REQUEST", "Only an event with a lead and no client record keeps a name, phone or email on its lead.");
    const resolved = await resolveReferences(tx, actor, input, current, fromLead);
    const before = await eventSnapshot(tx, id);
    const values = eventValues(input, actor);
    await tx
      .update(events)
      .set({
        ...values,
        internal,
        address: resolved.address,
        // A record with no date yet keeps that until it is given one; a new
        // start time alone gives none.
        dateTbd: current.dateTbd && !input.dated && input.date === utcToBusinessTime(current.startsAt).date,
      })
      .where(eq(events.id, id));
    // The lead it was made from has the same details, saved together.
    if (current.leadId && !fromLead) {
      const { writeEventToLead } = await import("../leads/shared-details");
      const [saved] = await tx.select().from(events).where(eq(events.id, id));
      await writeEventToLead(tx, actor, current.leadId, current, saved, { contact: input.leadContact });
    }
    if (resolved.salespeople)
      await writeEventSalespeople(tx, actor, id, resolved.salespeople, { validate: resolved.validateSalespeople });
    if (resolved.areas) await replaceAreas(tx, id, resolved.areas);
    const made = internal && !current.internal ? await makeInternal(tx, actor, id) : null;
    archived = made?.archived;
    const after = await eventSnapshot(tx, id);
    await writeAudit(tx, actor, {
      entityType: "event",
      entityId: id,
      action: "update",
      before: made?.text ? { ...before, salesRecordsArchived: null } : before,
      after: made?.text ? { ...after, salesRecordsArchived: made.text } : after,
    });
    await emitDomainEvent(tx, { name: "event.updated", entityId: id });
    const causes = [
      current.guestCount !== input.guestCount && "Guest count changed",
      current.servingsCount !== input.servingsCount && "Servings count changed",
      current.venueId !== input.venueId && "Venue changed",
      current.startsAt.getTime() !== new Date(eventValues(input, actor).startsAt).getTime() && "Event date or time changed",
      current.eventType !== input.eventType && "Event type changed",
      current.serviceType !== input.serviceType && "Service type changed",
    ].filter((value): value is string => Boolean(value));
    if (causes.length) await markPlanningStale(tx, actor, id, causes.join(", "));
    // A new date, venue buffer or guest count moves holds and per-guest needs.
    await syncEventHolds(tx, id);
    // The Drinks tab's quantities follow the guest count (except
    // those changed by hand).
    if (current.guestCount !== input.guestCount || current.servingsCount !== input.servingsCount) {
      const [fresh] = await tx.select().from(events).where(eq(events.id, id));
      await syncDrinkRequirements(tx, actor, fresh);
    }
    await requestEventRecompute(tx, id);
  });
  const event = await getEvent(db, actor, id);
  return archived ? { ...event, internalArchived: archived } : event;
}

// The event's current poster: one of its own ready file attachments
// (an image or a PDF), or null to show none. Earlier posters stay in Files.
export async function setEventPoster(db: Db, actor: Actor, id: string, attachmentId: string | null): Promise<FlowEvent> {
  await db.transaction(async (tx) => {
    const current = await lockVisibleEvent(tx, actor, id);
    if (attachmentId) {
      const [file] = await tx
        .select({ id: attachments.id })
        .from(attachments)
        .where(and(eq(attachments.id, attachmentId), eq(attachments.recordType, "event"), eq(attachments.recordId, id),
          eq(attachments.status, "ready"), isNull(attachments.archivedAt)));
      if (!file) throw new ApiError(400, "INVALID_REQUEST", "Upload the poster to this event's files first.");
    }
    if (current.posterAttachmentId === attachmentId) return;
    const before = await eventSnapshot(tx, id);
    await tx.update(events).set({ posterAttachmentId: attachmentId, updatedBy: actor.userId }).where(eq(events.id, id));
    await writeAudit(tx, actor, { entityType: "event", entityId: id, action: "update", before, after: await eventSnapshot(tx, id) });
    await emitDomainEvent(tx, { name: "event.updated", entityId: id });
  });
  return getEvent(db, actor, id);
}

// How the client prefers to pay, picked on the Financials card and saved on its
// own. A payment recorded after this starts with it.
export async function setEventPaymentMethod(db: Db, actor: Actor, id: string, paymentMethod: PaymentMethod | null): Promise<FlowEvent> {
  await db.transaction(async (tx) => {
    const current = await lockVisibleEvent(tx, actor, id);
    if (current.internal) throw new ApiError(400, "INTERNAL_EVENT", "An internal event has no payments.");
    if (current.paymentMethod === paymentMethod) return;
    await tx.update(events).set({ paymentMethod, updatedBy: actor.userId }).where(eq(events.id, id));
    await writeAudit(tx, actor, { entityType: "event", entityId: id, action: "update", before: { paymentMethod: current.paymentMethod }, after: { paymentMethod } });
    await emitDomainEvent(tx, { name: "event.updated", entityId: id });
  });
  return getEvent(db, actor, id);
}

// Whether Marketing › Events lists the event, picked in the event page's More.
export async function setEventMarketing(db: Db, actor: Actor, id: string, marketing: boolean): Promise<FlowEvent> {
  await db.transaction(async (tx) => {
    const current = await lockVisibleEvent(tx, actor, id);
    if (current.marketing === marketing) return;
    await tx.update(events).set({ marketing, updatedBy: actor.userId }).where(eq(events.id, id));
    await writeAudit(tx, actor, { entityType: "event", entityId: id, action: "update", before: { marketing: current.marketing }, after: { marketing } });
    await emitDomainEvent(tx, { name: "event.updated", entityId: id });
  });
  return getEvent(db, actor, id);
}

// The Guest restrictions card's save. Newly picked tags must be active values of
// their Settings list; a tag the event already has stays when it is archived.
// Any tag clears "none reported"; confirming it again keeps who confirmed first.
export async function setGuestRestrictions(
  db: Db,
  actor: Actor,
  id: string,
  input: z.output<typeof guestRestrictionsInputSchema>,
): Promise<FlowEvent> {
  await db.transaction(async (tx) => {
    const current = await lockVisibleEvent(tx, actor, id);
    if ((current.restrictionsSavedAt?.getTime() ?? null) !== (input.loadedAt ? Date.parse(input.loadedAt) : null))
      throw new ApiError(409, "STALE", "These guest restrictions changed since you opened them. Load the current version and make your changes again.");
    await assertListLabels(tx, "allergen", input.allergies, current.guestAllergies);
    await assertListLabels(tx, "dietary_tag", input.dietary, current.guestDietary);
    const now = new Date();
    const confirmed = !input.noneReported ? { noRestrictionsAt: null, noRestrictionsBy: null }
      : current.noRestrictionsAt ? {}
      : { noRestrictionsAt: now, noRestrictionsBy: actor.userId };
    const before = await eventSnapshot(tx, id);
    await tx.update(events).set({
      guestAllergies: input.allergies,
      guestDietary: input.dietary,
      restrictionsDetail: input.detail,
      ...confirmed,
      restrictionsSavedAt: now,
      updatedBy: actor.userId,
    }).where(eq(events.id, id));
    await writeAudit(tx, actor, { entityType: "event", entityId: id, action: "update", before, after: await eventSnapshot(tx, id) });
    await emitDomainEvent(tx, { name: "event.updated", entityId: id });
  });
  return getEvent(db, actor, id);
}

// Turning Internal on (allowed, after the app's
// confirm). Inside the caller's transaction, with the event locked and its
// internal flag already set: its proposals, invoice, payment schedule and
// payments are archived (each with an audit row) and the event's History says
// what was. Turning Internal off restores nothing.
export async function makeInternal(tx: DbLike, actor: Actor, id: string) {
  await tx.update(events).set({ clientId: null, pocContactId: null, updatedBy: actor.userId }).where(eq(events.id, id));
  const archived = await archiveSalesRecords(tx, actor, id);
  return { archived, text: internalArchiveText(archived) };
}

export async function setEventArchived(
  db: Db,
  actor: Actor,
  id: string,
  archived: boolean,
): Promise<FlowEvent> {
  await setArchived(db, actor, id, archived, {
    lock: (tx) => lockVisibleEvent(tx, actor, id),
    update: async (tx, values) => {
      await tx.update(events).set(values).where(eq(events.id, id));
      // An archived event stops holding equipment and drawing on stock; a
      // restored one starts again.
      await syncEventHolds(tx, id, { reevaluateAll: true });
      await requestEventRecompute(tx, id);
    },
    audit: { entityType: "event", snapshot: eventSnapshot },
    event: "event",
  });
  return getEvent(db, actor, id);
}

// The event's lead, unless that lead is deleted (an event that was internal
// keeps the id of the lead archived with its sales records).
async function liveLeadOf(db: DbLike, event: Pick<EventRow, "leadId">) {
  if (!event.leadId) return null;
  const [lead] = await db.select().from(leads).where(and(eq(leads.id, event.leadId), isNull(leads.archivedAt)));
  return lead ?? null;
}

// Status changes. Every change, automatic or manual, records who, when and
// why in event_status_history, writes the audit row and emits exactly one domain
// event, event.<new status>, all in one transaction.
async function changeStatus(
  tx: DbLike,
  current: EventRow,
  change: {
    to: EventStatus;
    reason: string;
    manual: boolean;
    // null when the system made the change.
    actor: Actor | null;
    // The event's lead made the change: the lead isn't moved back.
    fromLead?: boolean;
    // Recorded with the lead's move to Closed.
    records?: StatusRecordsInput;
  },
) {
  const from = current.status;
  const { to, reason, manual, actor } = change;
  // Canceling a lead's event goes with the lead: the lead moved back before
  // Closing or was lost, or a person cancels the event, which moves the lead to
  // Lost first (overrideEventStatus). Nothing else cancels it.
  if (to === "canceled" && !change.fromLead && !current.internal) {
    const lead = await liveLeadOf(tx, current);
    if (lead && lead.status !== "lost")
      throw new ApiError(409, "INVALID_TRANSITION", "This event follows its lead. To cancel it, move the lead back before Closing or mark the lead Lost.");
  }
  const before = await eventSnapshot(tx, current.id);
  await tx
    .update(events)
    .set({
      status: to,
      updatedBy: actor?.userId ?? null,
    })
    .where(eq(events.id, current.id));
  await tx.insert(eventStatusHistory).values({
    eventId: current.id,
    fromStatus: from,
    toStatus: to,
    reason,
    manual,
    createdBy: actor?.userId ?? null,
    updatedBy: actor?.userId ?? null,
  });
  await writeAudit(tx, actor, {
    entityType: "event",
    entityId: current.id,
    action: "update",
    before,
    after: await eventSnapshot(tx, current.id),
  });
  await emitDomainEvent(tx, {
    name: `event.${to}`,
    entityId: current.id,
    data: { from, to, reason, manual },
  });
  // Holds follow the event's status; booking, finishing or canceling an event
  // changes what it draws from consumable stock.
  await syncEventHolds(tx, current.id, { reevaluateAll: true });
  await requestEventRecompute(tx, current.id);
  // The first time an event reaches Confirmed (booked), its preparation
  // steps (holds, pull lists, requirements, production tasks, kitchen menu, BEO
  // draft, calendar) are queued; later moves there do nothing. Imported here,
  // as planning.ts imports this module (a static import is a cycle).
  if (to === "preparation") {
    const { startEventPreparation } = await import("./planning");
    await startEventPreparation(tx, current.id, actor);
  }
  // What someone took off the Menu and Pull List cards is deleted for good.
  if (to === "finished") {
    const { deleteRemovedTabRows } = await import("./event-tab-changes");
    await deleteRemovedTabRows(tx, actor, current.id);
  }
  // An internal event has no client or invoice.
  if (current.internal) return;
  // Pending is the lead at Closing and Confirmed the lead at Closed, in the
  // same save (followEventStatus says when the lead is left as it is).
  if (current.leadId && !change.fromLead && (to === "pending" || to === "preparation")) {
    const { followEventStatus } = await import("../leads/lead-event");
    await followEventStatus(tx, current.leadId, to, { reason, manual, actor, records: change.records });
  }
  // An event reaching Finished without a client gets its lead's client, or
  // one made from its lead's contact.
  if (to === "finished") {
    const { ensureFinishedClient } = await import("../leads/client-link");
    await ensureFinishedClient(tx, actor, current.id);
    const { ensureEventInvoice } = await import("../sales/invoices");
    await ensureEventInvoice(tx, actor, current.id);
  }
}

// A status change inside the caller's transaction (imports, and a lead moving
// its event): locks the event and records the change like any other.
export async function changeEventStatus(
  tx: DbLike,
  id: string,
  change: { to: EventStatus; reason: string; manual: boolean; actor: Actor | null; fromLead?: boolean },
) {
  const current = await lockEvent(tx, id);
  if (current.status === change.to) throw sameStatus(change.to);
  await changeStatus(tx, current, change);
}

// What a change to the record's date, guests or type sets off (as updateEvent):
// planning goes stale, holds move and needs are recomputed.
export async function eventChangedEffects(tx: DbLike, actor: Actor, id: string, cause: string) {
  await markPlanningStale(tx, actor, id, cause);
  await syncEventHolds(tx, id);
  await requestEventRecompute(tx, id);
}

// Locked so two changes to the same event can't both succeed. An event's lead
// is locked first: a change that starts on the lead locks the lead and then
// its event, so every change takes the pair in that one order and two people
// moving it at once wait for each other instead of deadlocking.
export async function lockEvent(tx: DbLike, id: string) {
  const [link] = await tx.select({ leadId: events.leadId }).from(events).where(eq(events.id, id));
  if (link?.leadId) await tx.select({ id: leads.id }).from(leads).where(eq(leads.id, link.leadId)).for("update");
  const [row] = await tx
    .select()
    .from(events)
    .where(eq(events.id, id))
    .for("update");
  if (!row) throw notFound("Event");
  return row;
}

// Locks the event, then checks visibility on the current row. The
// lock waits for any concurrent reassignment to commit, and the next statement
// sees it, so a change authorized against the previous owner can't commit.
// Not visible answers 404, as before.
// An event may have no client, but nothing is sent or signed for it
// until one is attached.
export async function requireEventClient(db: DbLike, eventId: string) {
  const [row] = await db.select({ clientId: events.clientId }).from(events).where(eq(events.id, eventId));
  if (!row?.clientId)
    throw new ApiError(409, "CLIENT_REQUIRED", "Attach a client to the event first.");
}

export async function lockVisibleEvent(tx: DbLike, actor: Actor, id: string) {
  await lockEvent(tx, id);
  return findVisibleEvent(tx, actor, id);
}

const sameStatus = (status: EventStatus) =>
  new ApiError(
    409,
    "INVALID_TRANSITION",
    `The event is already ${eventStatusDetailLabels[status]}.`,
  );

// A person changing the status (any status, at any time). Admin, or the
// salesperson assigned to the event. Canceling an event moves its lead to Lost
// with the reason given, in the same save: both change or neither does.
// Bringing a canceled event back leaves its lead where it is.
export async function overrideEventStatus(
  db: Db,
  actor: Actor,
  id: string,
  input: { status: EventStatus; reason: string; paymentMethod?: PaymentMethod | null } & StatusRecordsInput,
): Promise<FlowEvent> {
  await findVisibleEvent(db, actor, id);
  await db.transaction(async (tx) => {
    const current = await lockEvent(tx, id);
    if (!mayOverrideStatus(actor, current)) throw forbidden();
    if (current.status === input.status) throw sameStatus(input.status);
    if (input.status === "canceled" && !current.internal) {
      const lead = await liveLeadOf(tx, current);
      if (lead && lead.status !== "lost") {
        const { loseLeadWithEvent } = await import("../leads/leads");
        await loseLeadWithEvent(tx, actor, lead.id, input.reason);
      }
    }
    await changeStatus(tx, current, {
      to: input.status,
      reason: input.reason,
      manual: true,
      actor,
      records: { sent: input.sent, contract: input.contract },
    });
    if (input.status === "pending" && input.paymentMethod) await savePaymentMethod(tx, actor, id, input.paymentMethod);
  });
  return getEvent(db, actor, id);
}

// The payment method picked when the lead moved to Closing (the event to
// Pending), saved on the event.
export async function savePaymentMethod(tx: DbLike, actor: Actor | null, eventId: string, paymentMethod: PaymentMethod) {
  await tx.update(events).set({ paymentMethod, updatedBy: actor?.userId ?? null }).where(eq(events.id, eventId));
}

// The system moving an event along the forward chain (the night after its date
// finishing it).
// Call it inside the transaction that makes the triggering change. Anything
// but the next status, or Canceled, is refused.
export async function advanceEventStatus(
  tx: DbLike,
  id: string,
  to: EventStatus,
  reason = "",
) {
  const current = await lockEvent(tx, id);
  if (!isAutomaticTransition(current.status, to)) {
    if (current.status === to) throw sameStatus(to);
    const allowed = automaticNextStatuses(current.status);
    throw new ApiError(
      409,
      "INVALID_TRANSITION",
      `An event can't move automatically from ${eventStatusDetailLabels[current.status]} to ${eventStatusDetailLabels[to]}. ` +
        (allowed.length
          ? `Allowed next statuses: ${allowed.map((status) => eventStatusDetailLabels[status]).join(", ")}.`
          : `${eventStatusDetailLabels[current.status]} is final.`),
      { allowed },
    );
  }
  await changeStatus(tx, current, { to, reason, manual: false, actor: null });
}

// The event's status changes, newest first.
export async function eventStatusChanges(
  db: DbLike,
  actor: Actor,
  id: string,
  page: PageRequest = {},
): Promise<Page<EventStatusChange>> {
  await findVisibleEvent(db, actor, id);
  type Row = typeof eventStatusHistory.$inferSelect;
  const paging = keyset<Row>(
    [
      { column: eventStatusHistory.createdAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
      { column: eventStatusHistory.id, type: "uuid", desc: true, of: (row) => row.id },
    ],
    page,
  );
  const rows = await db
    .select()
    .from(eventStatusHistory)
    .where(and(eq(eventStatusHistory.eventId, id), paging.where))
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) =>
    kept.map(
      (row): EventStatusChange => ({
        id: row.id,
        manual: row.manual,
        from: row.fromStatus,
        to: row.toStatus,
        reason: row.reason,
        actorId: row.createdBy,
        at: row.createdAt.toISOString(),
      }),
    ),
  );
}

// Names the event's Production Leads: one primary, whose role
// must read Contact details (a level, not a role name), and optional assistants, who need a primary (checked by
// productionLeadsInputSchema). Everyone named must be active staff. Emits
// event.production_leads_changed, which production alerts follow.
export async function setProductionLeads(
  db: Db,
  actor: Actor,
  id: string,
  input: z.output<typeof productionLeadsInputSchema>,
): Promise<FlowEvent> {
  if (!can(actor, "events.production_leads")) throw forbidden();
  await findVisibleEvent(db, actor, id);
  const named = [
    ...(input.productionLeadId ? [input.productionLeadId] : []),
    ...input.assistantLeadIds,
  ];
  const people = named.length
    ? await db
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(
          and(
            inArray(users.id, named),
            eq(users.status, "active"),
            isNull(users.archivedAt),
          ),
        )
    : [];
  if (people.length !== named.length)
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      "Production Leads must be active staff members.",
    );
  const primary = people.find((person) => person.id === input.productionLeadId);
  if (primary && !can(actorFor(primary.id, primary.role), "contacts.read"))
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      "The primary Production Lead's role must be able to see contact details.",
    );
  await db.transaction(async (tx) => {
    const current = await lockEvent(tx, id);
    const before = await eventSnapshot(tx, id);
    await tx
      .update(events)
      .set({
        productionLeadId: input.productionLeadId,
        assistantLeadIds: input.assistantLeadIds,
        updatedBy: actor.userId,
      })
      .where(eq(events.id, id));
    await writeAudit(tx, actor, {
      entityType: "event",
      entityId: id,
      action: "update",
      before,
      after: await eventSnapshot(tx, id),
    });
    await emitDomainEvent(tx, {
      name: "event.production_leads_changed",
      entityId: id,
      data: {
        productionLeadId: input.productionLeadId,
        assistantLeadIds: input.assistantLeadIds,
        previousProductionLeadId: current.productionLeadId,
        previousAssistantLeadIds: current.assistantLeadIds,
      },
    });
  });
  return getEvent(db, actor, id);
}
