import { canSeeField, redactFieldHistory, serializeFields } from "../../../shared/visibility";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { leadHasAnySalesperson, leadHasSalesperson, leadNoSalesperson, leadSalespeopleOf, leadSalespersonIdsOf, requireSalespeople, salespersonUsers, writeLeadSalespeople, type SalespersonRef } from "../sales/salespeople";
import {
  isOpenLeadStatus,
  leadChannelSchema,
  leadIntakeSchema,
  pastImportLostReason,
  leadManualSchema,
  intakeBudget,
  leadNeedsReview,
  leadStatusLabels,
  leadStatusSchema,
  leadStatusTransitions,
  openLeadStatuses,
  leadsHeadingStatuses,
  lostDetailKeys,
  salesHeadingStatuses,
  type Lead,
  type LeadAssignChange,
  type LeadIntake,
  type LeadManualInput,
  type leadStatusChangeSchema,
  type LeadBeo,
  type LeadEvent,
  type LeadStatusChangeEntry,
  type LeadWarning,
  type LeadWarningKind,
  type LostDetails,
} from "../../../shared/leads";
import { clientEventType, isInternalEventType } from "../../../shared/core-records";
import { listHistoryPage, writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { beos, clientContacts, clients, events, leads, leadStatusHistory, proposals, proposalVersions, users, venues } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { leadNotLost } from "../sales/proposal-lead";
import { emitDomainEvent } from "../../jobs/queue";
import { openableEvents } from "../events/events";
import { updateShownContact, visibleClients } from "../sales/clients";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { can, leadScope, mayCloseLead, type Scope } from "../../policy";
import { businessToday } from "../../../shared/time";
import { changeLeadStatusTx, lockLead, mayOverrideLeadStatus, type LeadEventCreated } from "./lead-status";
import { auditLead, leadSnapshot } from "./lead-audit";
import { dismissWarning, leadWarnings, needsReviewFilter } from "./lead-warnings";
import { setArchived } from "../settings/archive";
import { assertListLabels } from "../settings/settings";
import { fileEntries, filesOn } from "../documents/file-entries";
import {
  leadMatchesFor,
  recordLeadDuplicates,
  sourceLinksFor,
} from "./lead-duplicates";
import { keyset, pageSize, type Page, type PageRequest } from "../core/paging";
import { phoneDigits } from "../core/sync";
import { latestLeadNotes, latestLeadNoteSql, writeFirstNote } from "../notes/record-notes";
import type { LeadUpdateInput } from "../../../shared/leads";
import type { ChangeArea } from "../../../shared/realtime";
import { leadTitle, selectLeads, type LeadRow } from "./lead-columns";

// Leads (inbox, triage and status). A lead is its own record, with the sales
// statuses and the proposals; its event is made when it first reaches Closing
// or Closed (lead-event.ts). Admin and Sales Manager see every lead; a
// salesperson sees only the leads they are a salesperson of, and anything else
// answers 404.
export type { LeadRow };

// In a query on `leads`: the leads this person is a salesperson of.
export const ownLeads = (userId: string) => or(eq(leads.assignedSalespersonId, userId), leadHasSalesperson(userId));

export function visibleLeads(actor: Actor): SQL | undefined {
  const scope = leadScope(actor);
  if (scope === "all") return undefined;
  // Any of the lead's salespeople sees it.
  if (scope === "own") return ownLeads(actor.userId);
  return sql`false`;
}

function requireLeadAccess(actor: Actor): Scope {
  const scope = leadScope(actor);
  if (scope === "none") throw forbidden();
  return scope;
}

// Each lead's event (Canceled ones too), by lead id.
async function eventsOfLeads(db: DbLike, actor: Actor, rows: Pick<LeadRow, "id" | "eventId">[]): Promise<Map<string, LeadEvent>> {
  const ids = rows.flatMap((row) => (row.eventId ? [row.eventId] : []));
  if (!ids.length) return new Map();
  const opens = await openableEvents(db, actor, ids);
  const found = await db
    .select({ id: events.id, name: events.title, status: events.status, startsAt: events.startsAt, leadId: events.leadId })
    .from(events)
    .where(inArray(events.id, ids));
  return new Map(found.flatMap((event) => event.leadId
    ? [[event.leadId, { id: event.id, name: event.name, status: event.status, canceled: event.status === "canceled", startsAt: event.startsAt.toISOString(), opens: opens.has(event.id) }] as const]
    : []));
}

function toLead(row: LeadRow, actor: Actor, withRawPayload = false, salespeople: SalespersonRef[] = [], event: LeadEvent | null = null, notes: Lead["notes"] = null): Lead {
  const live = event && !event.canceled ? event : null;
  return serializeFields<Lead>(actor, "lead", {
    id: row.id,
    receivedAt: row.receivedAt.toISOString(),
    channel: row.channel,
    source: row.source,
    sourceLeadId: row.sourceLeadId,
    sourceLeadUrl: row.sourceLeadUrl,
    purchased: row.purchased,
    name: row.name,
    email: row.email,
    phone: row.phone,
    eventDate: row.eventDate,
    guestCount: row.guestCount,
    location: row.location,
    eventType: row.eventType,
    eventName: row.eventName,
    eventTime: row.startTime,
    eventEndTime: row.endTime,
    foodServiceStyle: row.foodServiceStyle,
    company: row.company,
    venueId: row.venueId,
    pocContactId: row.pocContactId,
    event,
    notes,
    budget: row.budget,
    message: row.message,
    socialHandle: row.socialHandle,
    status: row.status,
    lostCategory: row.lostCategory,
    lostCompetitor: row.lostCompetitor,
    lostBudgetCents: row.lostBudgetCents,
    lostReason: row.lostReason,
    firstRespondedAt: row.firstRespondedAt?.toISOString() ?? null,
    firstResponseSeconds: row.firstRespondedAt
      ? Math.max(
          0,
          Math.round(
            (row.firstRespondedAt.getTime() - row.receivedAt.getTime()) / 1000,
          ),
        )
      : null,
    assignedSalespersonId: row.assignedSalespersonId,
    // Every salesperson, in order.
    salespeople,
    clientId: row.clientId,
    convertedClientId: row.clientId,
    convertedEventId: live?.id ?? null,
    needsReview: leadNeedsReview(row),
    latestEvent: live ? { id: live.id, title: live.name, startsAt: live.startsAt } : null,
    // Never in a list; on the detail only for FT+ users.
    ...(withRawPayload && {
      rawPayload: row.rawPayload ?? null,
    }),
    mergedIntoLeadId: row.mergedIntoLeadId,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }, financialsOf(row, salespeople));
}
// Whose financials a lead's are: every one of its salespeople sees them.
const financialsOf = (row: Pick<LeadRow, "assignedSalespersonId">, salespeople: readonly SalespersonRef[] = []) =>
  ({ assignedSalespersonId: row.assignedSalespersonId, salespersonIds: salespeople.map((person) => person.id) });

// The list flags as the warnings not dismissed.
const warningFlags = (warnings: LeadWarning[] = []) => ({
  needsReview: warnings.some((warning) => warning.kind === "needs_review"),
  possibleDuplicate: warnings.some((warning) => warning.kind === "possible_duplicate"),
});

type ParsedIntake = ReturnType<typeof leadIntakeSchema.parse>;

// The same source record again (matching step 1, and source status
// updates): details it now carries replace the stored ones; the lead's status,
// assignment and received time stay. Once the lead has an event (`stored`), what
// the two share is the company's and stays on both: the source's own words are
// what the person is called and how to reach them, the budget and the message.
function updatedFromSource(lead: ParsedIntake, stored: LeadRow) {
  const given = <T>(value: T) =>
    value === "" || value === null ? undefined : value;
  const shared = stored.eventId
    // A lead called by the person's name keeps the event's name when that changes.
    ? { ...(!stored.eventName.trim() && given(lead.name) !== undefined && lead.name !== stored.name && { eventName: leadTitle(stored.eventName, stored.name) }) }
    : {
        eventDate: given(lead.eventDate),
        guestCount: given(lead.guestCount),
        location: given(lead.location),
        // A lead is a client event: an Internal type from the source reads as none.
        eventType: given(clientEventType(lead.eventType)),
        eventName: given(lead.eventName),
      };
  return {
    ...shared,
    sourceLeadUrl: given(lead.sourceLeadUrl),
    ...(lead.purchased && { purchased: true }),
    name: given(lead.name),
    email: given(lead.email),
    phone: given(lead.phone),
    phoneDigits: given(phoneDigits(lead.phone)),
    budget: given(intakeBudget(lead)),
    message: given(lead.message),
    socialHandle: given(lead.socialHandle),
    ...(lead.rawPayload !== undefined && { rawPayload: lead.rawPayload }),
  };
}

// The one way a lead enters the system. Collectors, webhooks,
// manual entry and import all call this. It creates one
// lead at Inquiry, with its first status history row.
// Emits lead.collected for the collector and lead.received for everything else,
// in the same transaction, and records the lead's possible duplicates. One from
// outside waits for New Inquiry Received, and one that comes with a salesperson
// tells that person (lead.assigned).
// A lead with the same source and source lead id as a stored one updates that
// record instead (created: false) and emits lead.updated.
export async function createLead(
  db: DbLike,
  input: LeadIntake,
  options: { createdBy?: string; assignedSalespersonId?: string } = {},
): Promise<{ id: string; created: boolean }> {
  const lead = leadIntakeSchema.parse(input);
  const by = options.createdBy ? { userId: options.createdBy } : null;
  return db.transaction(async (tx) => {
    if (lead.sourceLeadId) {
      const [existing] = await selectLeads(tx)
        .where(
          and(
            eq(leads.source, lead.source),
            eq(leads.sourceLeadId, lead.sourceLeadId),
          ),
        )
        .orderBy(leads.createdAt)
        .limit(1);
      if (existing) {
        // Locked: its event may be being made.
        const stored = await lockLead(tx, existing.id);
        await tx
          .update(leads)
          .set({ ...updatedFromSource(lead, stored), updatedBy: options.createdBy ?? null })
          .where(eq(leads.id, existing.id));
        await writeFirstNote(tx, by, "lead", existing.id, lead.notes);
        await emitDomainEvent(tx, {
          name: "lead.updated",
          entityId: existing.id,
          data: { channel: lead.channel, source: lead.source },
        });
        return { id: existing.id, created: false };
      }
    }
    const receivedAt = lead.receivedAt ? new Date(lead.receivedAt) : new Date();
    // Came in from outside just now: nobody here typed it, and it isn't one of
    // the past lead emails imported once.
    const arrived = (lead.channel === "webhook" || lead.channel === "collector") && !lead.pastImport;
    // A past lead email imported for an event that already happened.
    const pastLost = Boolean(lead.pastImport && lead.eventDate && lead.eventDate < businessToday());
    const [row] = await tx
      .insert(leads)
      .values({
        eventName: lead.eventName,
        eventDate: lead.eventDate,
        receivedAt,
        channel: lead.channel,
        source: lead.source,
        sourceLeadId: lead.sourceLeadId,
        sourceLeadUrl: lead.sourceLeadUrl,
        purchased: lead.purchased,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        phoneDigits: phoneDigits(lead.phone),
        guestCount: lead.guestCount,
        location: lead.location,
        eventType: clientEventType(lead.eventType),
        budget: intakeBudget(lead),
        message: lead.message,
        socialHandle: lead.socialHandle,
        rawPayload: lead.rawPayload ?? null,
        status: pastLost ? "lost" : "inquiry",
        lostReason: pastLost ? pastImportLostReason : "",
        assignedSalespersonId: options.assignedSalespersonId ?? null,
        // New Inquiry Received tells about it (inquiry-notices.ts).
        noticeWaitingSince: arrived ? new Date() : null,
        createdBy: options.createdBy ?? null,
        updatedBy: options.createdBy ?? null,
      })
      .returning({ id: leads.id });
    await writeFirstNote(tx, by, "lead", row.id, lead.notes);
    await tx.insert(leadStatusHistory).values({
      leadId: row.id,
      fromStatus: null,
      toStatus: "inquiry",
      createdBy: options.createdBy ?? null,
      updatedBy: options.createdBy ?? null,
    });
    if (pastLost)
      await tx.insert(leadStatusHistory).values({
        leadId: row.id,
        fromStatus: "inquiry",
        toStatus: "lost",
        reason: pastImportLostReason,
        manual: false,
        createdBy: options.createdBy ?? null,
        updatedBy: options.createdBy ?? null,
      });
    await emitDomainEvent(tx, {
      name: lead.channel === "collector" ? "lead.collected" : "lead.received",
      entityId: row.id,
      data: { channel: lead.channel, source: lead.source },
    });
    if (arrived && options.assignedSalespersonId)
      await emitDomainEvent(tx, {
        name: "lead.assigned",
        entityId: row.id,
        data: { assignedSalespersonId: options.assignedSalespersonId, previousSalespersonId: null, salespeopleIds: [options.assignedSalespersonId] },
      });
    const [created] = await selectLeads(tx).where(eq(leads.id, row.id));
    await recordLeadDuplicates(tx, created);
    // A lead from someone who is already a client is linked to them.
    const { linkMatchingClient } = await import("./client-link");
    await linkMatchingClient(tx, null, row.id);
    return { id: row.id, created: true };
  });
}

// Manual entry: channel manual, in the inbox at once. A salesperson's
// lead is assigned to them (they could not see it otherwise); Admin and the Sales
// Manager's land unassigned for triage. createLead records the possible duplicates.
export async function createManualLead(
  db: Db,
  actor: Actor,
  input: LeadManualInput,
): Promise<Lead> {
  const scope = requireLeadAccess(actor);
  const { salespeopleIds, ...lead } = leadManualSchema.parse(input);
  const id = await db.transaction(async (tx) => {
    // The form's salespeople; someone with their own leads is the one.
    const salespeople = scope === "own" ? [actor.userId] : salespeopleIds;
    if (scope !== "own" && salespeople?.length) await requireSalespeople(tx, salespeople);
    const created = await createLead(
      tx,
      { ...lead, channel: "manual" },
      {
        createdBy: actor.userId,
        assignedSalespersonId: salespeople?.[0],
      },
    );
    if (salespeople && salespeople.length > 1) await writeLeadSalespeople(tx, actor, created.id, salespeople);
    await writeAudit(tx, actor, {
      entityType: "lead",
      entityId: created.id,
      action: "create",
      before: null,
      after: await leadSnapshot(tx, created.id),
    });
    return created.id;
  });
  return getLead(db, actor, id);
}

// A lead an import makes for a past record, at the status its row or file
// says: never flagged Needs review, its Source reads Imported, and its first
// history row is that status. Someone who works only their own leads owns what
// they import, so they can open it. Audited as any new lead is.
export async function insertImportedLead(
  tx: DbLike,
  actor: Actor,
  input: {
    eventName: string;
    eventDate: string | null;
    startTime?: string | null;
    endTime?: string | null;
    guestCount?: number | null;
    location?: string;
    eventType?: string;
    status: LeadRow["status"];
    lostReason?: string;
    assignedSalespersonId?: string | null;
    venueId?: string | null;
  },
): Promise<string> {
  const [row] = await tx.insert(leads).values({
    channel: "import",
    eventName: input.eventName,
    eventDate: input.eventDate,
    startTime: input.eventDate ? input.startTime ?? null : null,
    endTime: input.eventDate && input.startTime ? input.endTime ?? null : null,
    guestCount: input.guestCount ?? null,
    location: input.location ?? "",
    eventType: clientEventType(input.eventType ?? ""),
    venueId: input.venueId ?? null,
    status: input.status,
    lostReason: input.status === "lost" ? input.lostReason ?? "" : "",
    assignedSalespersonId: input.assignedSalespersonId !== undefined ? input.assignedSalespersonId : leadScope(actor) === "all" ? null : actor.userId,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  }).returning({ id: leads.id });
  await tx.insert(leadStatusHistory).values({
    leadId: row.id, fromStatus: null, toStatus: input.status, manual: false, createdBy: actor.userId, updatedBy: actor.userId,
  });
  await writeAudit(tx, actor, { entityType: "lead", entityId: row.id, action: "create", before: null, after: await leadSnapshot(tx, row.id) });
  await emitDomainEvent(tx, { name: "lead.received", entityId: row.id, data: { channel: "import", source: "" } });
  return row.id;
}

export type LeadFilter = {
  // A status, or a comma-separated list of statuses.
  status?: string;
  // A heading's Overview; only that heading's statuses are listed,
  // whatever ?status= asks for.
  heading?: "leads" | "sales";
  // Comma-separated values; "none" selects no records.
  source?: string;
  channel?: string;
  // Comma-separated user ids and/or "unassigned".
  assigned?: string;
  sort?: string;
  direction?: "asc" | "desc";
  // Missing an event date or any contact method.
  needsReview?: boolean;
  // The triage queue: open leads with no salesperson yet.
  triage?: boolean;
  search?: string;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listLeads(
  db: DbLike,
  actor: Actor,
  filter: LeadFilter,
  page: PageRequest = {},
): Promise<Page<Lead>> {
  requireLeadAccess(actor);
  const none: Page<Lead> = { rows: [], next: null };
  // One status, or several separated by commas (each heading's
  // Overview lists its own pipeline stages).
  const status = filter.status
    ? leadStatusSchema.array().min(1).safeParse(filter.status.split(","))
    : undefined;
  if (status && !status.success) return none;
  const headingStatuses: readonly string[] | undefined =
    filter.heading === "leads" ? leadsHeadingStatuses : filter.heading === "sales" ? salesHeadingStatuses : undefined;
  const statuses = headingStatuses
    ? (status?.success ? status.data : headingStatuses).filter((value) => headingStatuses.includes(value))
    : status?.success ? status.data : undefined;
  if (statuses && !statuses.length) return none;
  const channel = filter.channel
    ? leadChannelSchema.safeParse(filter.channel)
    : undefined;
  if (channel && !channel.success) return none;
  const sources = filter.source?.split(",").filter(Boolean);
  const assigned = filter.assigned?.split(",").filter(Boolean);
  if (sources?.includes("none") || assigned?.includes("none")) return none;
  if (assigned?.some((value) => value !== "unassigned" && !uuidPattern.test(value))) return none;
  const standardPaging = keyset<LeadRow>(
    [
      { column: leads.receivedAt, type: "timestamp", desc: true, of: (row) => row.receivedAt },
      { column: leads.id, type: "uuid", desc: true, of: (row) => row.id },
    ],
    filter.sort ? { ...page, cursor: undefined } : page,
  );
  // A requested sort is applied in SQL before each page is fetched. The cursor
  // for this path is an offset because several sortable columns are derived.
  const sortColumns: Record<string, SQL> = {
    status: sql`array_position(ARRAY[${sql.join(leadStatusSchema.options.map((value) => sql`${value}`), sql`, `)}]::text[], ${leads.status}::text)`,
    updatedAt: sql`${leads.updatedAt}`,
    receivedAt: sql`${leads.receivedAt}`,
    createdAt: sql`${leads.createdAt}`,
    // The Client column shows the client, else the contact.
    name: sql`lower(coalesce((select ${clients.name} from ${clients} where ${clients.id} = ${leads.clientId}), ${leads.name}))`,
    eventName: sql`lower(${leads.eventName})`,
    phone: sql`lower(${leads.phone})`,
    email: sql`lower(${leads.email})`,
    eventDate: sql`coalesce(${leads.eventDate}, '0001-01-01'::date)`,
    // The note the Notes column shows.
    notes: sql`lower(coalesce(${latestLeadNoteSql}, ''))`,
    source: sql`lower(${leads.source})`,
    channel: sql`lower(${leads.channel})`,
    assignedSalespersonId: sql`coalesce(${leads.assignedSalespersonId}::text, '')`,
    latestProposal: sql`coalesce((select lower(p.title) from proposals p where p.lead_id = ${leads.id} and p.archived_at is null order by p.created_at desc, p.id desc limit 1), '')`,
    latestBeo: sql`case when exists (select 1 from beos b where b.event_id = ${leads.eventId} and b.archived_at is null) then 1 else 0 end`,
    guestCount: sql`coalesce(${leads.guestCount}, 0)`,
    eventType: sql`lower(coalesce(${leads.eventType}, ''))`,
    location: sql`lower(coalesce(${leads.location}, ''))`,
    // Text as typed.
    budget: sql`lower(${leads.budget})`,
    message: sql`lower(coalesce(${leads.message}, ''))`,
    firstRespondedAt: sql`coalesce(${leads.firstRespondedAt}, 'epoch'::timestamptz)`,
    lostReason: sql`lower(coalesce(${leads.lostReason}, ''))`,
    // Follows dismissals, as the filter does.
    needsReview: sql`case when ${needsReviewFilter} then 1 else 0 end`,
    // The Event column: the lead's event, by name.
    latestEvent: sql`lower(coalesce((select e.title from events e where e.id = ${leads.eventId}), ''))`,
    event: sql`lower(coalesce((select e.title from events e where e.id = ${leads.eventId}), ''))`,
    proposalTotal: sql`coalesce((select sum((v.pricing ->> 'totalCents')::bigint) from proposals p join proposal_versions v on v.id = p.current_version_id
      where p.lead_id = ${leads.id} and p.archived_at is null and ${leads.status} <> 'lost'), -1)`,
  };
  const sortColumn = filter.sort ? sortColumns[filter.sort] : undefined;
  if (filter.sort && !sortColumn) throw new ApiError(400, "INVALID_REQUEST", "Unknown sort column.");
  const limit = pageSize(page.limit);
  const offset = sortColumn && !page.card ? Number(page.cursor ?? 0) : 0;
  if (sortColumn && (!Number.isSafeInteger(offset) || offset < 0))
    throw new ApiError(400, "INVALID_REQUEST", "That page of results is no longer valid. Reload the list.");
  const paging = sortColumn && !page.card ? {
    where: page.filter,
    orderBy: [filter.direction === "asc" ? asc(sortColumn) : desc(sortColumn), desc(leads.id)],
    limit: limit + 1,
    page: async <T = LeadRow>(rows: LeadRow[], map?: (kept: LeadRow[]) => T[] | Promise<T[]>): Promise<Page<T>> => {
      const kept = rows.slice(0, limit);
      return { rows: map ? await map(kept) : kept as unknown as T[], next: rows.length > limit ? String(offset + limit) : null };
    },
    offset,
  } : { ...standardPaging, offset: 0 };
  const search = filter.search ? `%${filter.search}%` : undefined;
  const rows = await selectLeads(db)
    .where(
      and(
        visibleLeads(actor),
        isNull(leads.archivedAt),
        statuses ? inArray(leads.status, statuses as Lead["status"][]) : undefined,
        sources?.length ? inArray(leads.source, sources) : undefined,
        channel?.success ? eq(leads.channel, channel.data) : undefined,
        // An owner matches a lead when any of its salespeople is picked.
        assigned?.length ? or(
          assigned.includes("unassigned") ? and(isNull(leads.assignedSalespersonId), leadNoSalesperson) : undefined,
          assigned.some((value) => value !== "unassigned") ? leadHasAnySalesperson(assigned.filter((value) => value !== "unassigned")) : undefined,
        ) : undefined,
        // A dismissed Needs review isn't listed.
        filter.needsReview ? needsReviewFilter : undefined,
        filter.triage
          ? and(
              isNull(leads.assignedSalespersonId),
              inArray(leads.status, [...openLeadStatuses]),
            )
          : undefined,
        search
          ? or(
              ilike(leads.name, search),
              ilike(leads.email, search),
              ilike(leads.phone, search),
              ilike(leads.eventName, search),
              ilike(leads.company, search),
            )
          : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit)
    .offset(paging.offset);
  const ids = rows.map((row) => row.id);
  const linked = await eventsOfLeads(db, actor, rows);
  const liveEventId = (leadId: string) => {
    const event = linked.get(leadId);
    return event && !event.canceled ? event.id : null;
  };
  const proposalRows = await proposalsOfLeads(db, ids);
  const activeProposal = activeProposals(actor, proposalRows);
  const latestProposal = new Map<string, { id: string; leadId: string; eventId: string | null; title: string }>();
  for (const { id, leadId, title } of proposalRows) if (!latestProposal.has(leadId))
    latestProposal.set(leadId, { id, leadId, title, eventId: liveEventId(leadId) });
  const latestBeo = await latestBeosForLeads(db, rows);
  const proposalTotals = can(actor, "proposals.read") ? await proposalTotalsOfLeads(db, ids) : new Map<string, number>();
  // The Client column shows the record's client when it has one.
  const clientIds = [...new Set(rows.flatMap((row) => (row.clientId ? [row.clientId] : [])))];
  const clientNames = new Map(
    (clientIds.length
      ? await db.select({ id: clients.id, name: clients.name }).from(clients).where(inArray(clients.id, clientIds))
      : []
    ).map((client) => [client.id, client.name]),
  );
  // The row's warning icon follows dismissals. Each row
  // carries its warnings (kind and causes) for the table's triangle tooltip.
  const warnings = await leadWarnings(db, rows);
  const salespeople = await leadSalespeopleOf(db, ids);
  const notes = await latestLeadNotes(db, ids);
  return paging.page(rows, (kept) => kept.map((row) => ({ ...toLead(row, actor, false, salespeople.get(row.id), linked.get(row.id) ?? null, notes.get(row.id) ?? null),
    clientName: (row.clientId && clientNames.get(row.clientId)) || null,
    latestProposal: latestProposal.get(row.id) ?? null,
    activeProposal: activeProposal.get(row.id) ?? null,
    latestBeo: latestBeo.get(row.id) ?? null,
    proposalTotalCents: proposalTotals.get(row.id) ?? null,
    ...warningFlags(warnings.get(row.id)),
    warnings: warnings.get(row.id) ?? [] })));
}

// The leads' proposals, newest first, archived ones left out.
const proposalsOfLeads = async (db: DbLike, ids: string[]) => ids.length ? db
  .select({ id: proposals.id, leadId: proposals.leadId, title: proposals.title, active: proposals.active })
  .from(proposals)
  .where(and(inArray(proposals.leadId, ids), isNull(proposals.archivedAt)))
  .orderBy(desc(proposals.createdAt), desc(proposals.id)) : [];

// Each lead's Active proposal, by lead id; none for someone who may not read
// proposals.
const activeProposals = (actor: Actor, rows: Awaited<ReturnType<typeof proposalsOfLeads>>) =>
  new Map((can(actor, "proposals.read") ? rows : []).filter((row) => row.active).map((row) => [row.leadId, { id: row.id, title: row.title }]));

// Each lead's proposal total: its proposals' current versions added up,
// archived ones left out; a version with no pricing adds 0. A Lost lead, or one
// with no proposal, has no entry.
async function proposalTotalsOfLeads(db: DbLike, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await db
    .select({ leadId: proposals.leadId, cents: sql<number>`coalesce(sum((${proposalVersions.pricing} ->> 'totalCents')::bigint), 0)::float8` })
    .from(proposals)
    .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
    .where(and(inArray(proposals.leadId, ids), isNull(proposals.archivedAt), leadNotLost))
    .groupBy(proposals.leadId);
  return new Map(rows.map((row) => [row.leadId, Number(row.cents)]));
}

// A lead the actor may see; otherwise 404, never 403.
export async function findVisibleLead(db: DbLike, actor: Actor, id: string) {
  requireLeadAccess(actor);
  const [row] = await selectLeads(db)
    .where(and(eq(leads.id, id), isNull(leads.archivedAt), visibleLeads(actor)))
    .limit(1);
  if (!row) throw notFound("Lead");
  return row;
}

// Locks the lead, then checks visibility on the current row: a
// reassignment that commits first is seen, so the previous salesperson's change
// answers 404 and writes nothing; one that comes second waits for this change.
async function lockVisibleLead(tx: DbLike, actor: Actor, id: string) {
  requireLeadAccess(actor);
  await tx
    .select({ id: leads.id })
    .from(leads)
    .where(eq(leads.id, id))
    .for("update");
  return findVisibleLead(tx, actor, id);
}

// Archive and restore a lead (bulk delete and its Undo). The lead is
// locked and checked against the actor's visibility, archived or not. A lead
// with a client, or with an event that isn't Canceled, is never archived here.
export async function setLeadArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  requireLeadAccess(actor);
  await setArchived(db, actor, id, archived, {
    lock: async (tx) => {
      const [row] = await tx
        .select({ clientId: leads.clientId, eventId: leads.eventId })
        .from(leads)
        .where(and(eq(leads.id, id), visibleLeads(actor)))
        .for("update");
      if (!row) throw notFound("Lead");
      if (archived && row.clientId)
        throw new ApiError(409, "LEAD_CONVERTED", "already has a client record");
      if (archived && row.eventId) {
        const [event] = await tx.select({ status: events.status, archivedAt: events.archivedAt }).from(events).where(eq(events.id, row.eventId));
        if (event && event.status !== "canceled" && !event.archivedAt)
          throw new ApiError(409, "LEAD_CONVERTED", "already has an event");
      }
    },
    update: (tx, values) => tx.update(leads).set(values).where(eq(leads.id, id)),
    audit: { entityType: "lead", snapshot: leadSnapshot },
    event: "lead",
  });
}

// The detail adds every source link and the possible duplicates the actor may see.
export async function getLead(
  db: DbLike,
  actor: Actor,
  id: string,
): Promise<Lead> {
  const row = await findVisibleLead(db, actor, id);
  const { duplicates, assignedElsewhere } = await leadMatchesFor(
    db,
    actor,
    row,
  );
  const warnings = (await leadWarnings(db, [row])).get(row.id) ?? [];
  return {
    ...toLead(row, actor, true, (await leadSalespeopleOf(db, [row.id])).get(row.id), (await eventsOfLeads(db, actor, [row])).get(row.id) ?? null,
      (await latestLeadNotes(db, [row.id])).get(row.id) ?? null),
    activeProposal: activeProposals(actor, await proposalsOfLeads(db, [row.id])).get(row.id) ?? null,
    ...warningFlags(warnings),
    warnings,
    sourceLinks: await sourceLinksFor(db, row),
    duplicates,
    assignedElsewhere,
  };
}

// Lead history, with the lead's files, for anyone who can see the lead. Contact details are
// hidden from those who can't see them; raw payloads are never in the history.
export async function leadHistory(
  db: DbLike,
  actor: Actor,
  id: string,
  page: PageRequest = {},
) {
  const row = await findVisibleLead(db, actor, id);
  const financials = financialsOf(row, (await leadSalespeopleOf(db, [row.id])).get(row.id));
  return listHistoryPage(
    db,
    "lead",
    row.id,
    (changes) => redactFieldHistory(actor, "lead", changes, financials),
    page,
    { where: filesOn(actor, row.id), read: (rows) => fileEntries(db, actor, row.id, rows) },
  );
}

function requireAssign(actor: Actor) {
  if (!can(actor, "leads.assign")) throw forbidden();
}

const requireOpen = (row: { status: LeadRow["status"] }) => {
  if (!isOpenLeadStatus(row.status))
    throw new ApiError(
      409,
      "INVALID_TRANSITION",
      `A ${leadStatusLabels[row.status].toLowerCase()} lead can't be assigned.`,
    );
};

// Changes the leads' salespeople, all or nothing: the whole list for each (in
// order; the first is the lead salesperson), or one person added at the end of
// each lead's own list or taken off it, which keeps the others. Admin only.
// Each lead whose list changes writes an audit row, and each person newly on it
// gets lead.assigned, which is how they are notified.
export async function bulkAssignLeads(
  db: Db,
  actor: Actor,
  leadIds: string[],
  change: LeadAssignChange,
): Promise<Lead[]> {
  requireAssign(actor);
  const ids = [...new Set(leadIds)];
  const updated = await db.transaction(async (tx) => {
    // Locked in id order, so a status change that commits first is
    // seen, and one that comes second waits.
    const rows = await tx
      .select({ id: leads.id, status: leads.status, assignedSalespersonId: leads.assignedSalespersonId })
      .from(leads)
      .where(and(inArray(leads.id, ids), isNull(leads.archivedAt)))
      .orderBy(asc(leads.id))
      .for("update");
    if (rows.length !== ids.length) throw notFound("Lead");
    rows.forEach(requireOpen);
    // Only the people this change puts on: someone already on a lead who may no
    // longer be a salesperson stays until they are taken off.
    await requireSalespeople(tx, "set" in change ? change.set : "add" in change ? [change.add] : []);
    const nextOf = async (leadId: string) => {
      if ("set" in change) return change.set;
      const current = await leadSalespersonIdsOf(tx, leadId);
      return "add" in change ? [...current, change.add] : current.filter((person) => person !== change.remove);
    };
    for (const row of rows) {
      const before = await leadSnapshot(tx, row.id);
      const { previous, next } = await writeLeadSalespeople(tx, actor, row.id, await nextOf(row.id));
      if (previous.join(",") === next.join(",")) continue;
      await auditLead(tx, actor, row.id, before);
      for (const person of next.filter((id) => !previous.includes(id)))
        await emitDomainEvent(tx, {
          name: "lead.assigned",
          entityId: row.id,
          data: {
            assignedSalespersonId: person,
            previousSalespersonId: previous[0] ?? null,
            salespeopleIds: next,
          },
        });
    }
    return ids;
  });
  const rows = await selectLeads(db)
    .where(inArray(leads.id, updated))
    .orderBy(desc(leads.receivedAt));
  const warnings = await leadWarnings(db, rows);
  const salespeople = await leadSalespeopleOf(db, updated);
  const linked = await eventsOfLeads(db, actor, rows);
  const notes = await latestLeadNotes(db, updated);
  return rows.map((row) => ({ ...toLead(row, actor, false, salespeople.get(row.id), linked.get(row.id) ?? null, notes.get(row.id) ?? null), ...warningFlags(warnings.get(row.id)) }));
}

export async function listLeadOwners(db: DbLike) {
  return db.select({ id: users.id, name: users.name, role: users.role }).from(users)
    .where(salespersonUsers())
    .orderBy(asc(users.name));
}

export async function assignLead(
  db: Db,
  actor: Actor,
  id: string,
  salespeopleIds: readonly string[],
): Promise<Lead> {
  const row = await findVisibleLead(db, actor, id);
  await bulkAssignLeads(db, actor, [row.id], { set: salespeopleIds });
  return getLead(db, actor, row.id);
}

// What an event's save also changes (its planned tasks, holds and production
// scan), which a lead's save does too once it reaches the event.
export const EVENT_SAVE_AREAS = ["tasks", "inventory", "production"] as const satisfies readonly ChangeArea[];
export type Touched = (...areas: ChangeArea[]) => void;

// A save is refused when a field it changes no longer holds the value the person
// started from; a change to another field since is no reason to.
function requireUnchanged(row: LeadRow, was: NonNullable<LeadUpdateInput["was"]>) {
  const { startTime, endTime, ...rest } = row;
  // An end time shows only with a start.
  const now: Record<string, unknown> = { ...rest, eventTime: startTime, eventEndTime: startTime && endTime };
  const plain = (value: unknown) => (typeof value === "string" ? value.trim() || null : value ?? null);
  if (Object.entries(was).some(([key, value]) => key in now && plain(now[key]) !== plain(value)))
    throw new ApiError(409, STALE_CODE, "This lead changed since you opened it. Load the current version and make your changes again.");
}

// A budget is a financial: whoever can't see the lead's can't set it.
async function requireFinancials(tx: DbLike, actor: Actor, row: LeadRow) {
  if (!canSeeField(actor, "financials", financialsOf(row, (await leadSalespeopleOf(tx, [row.id])).get(row.id)))) throw forbidden();
}
// What is entered about a lost lead: a reason the Lost reasons list offers, or
// the one the lead has, archived or not.
async function checkLostDetails(tx: DbLike, actor: Actor, row: LeadRow, details: LostDetails) {
  if (details.lostBudgetCents !== undefined) await requireFinancials(tx, actor, row);
  if (details.lostCategory) await assertListLabels(tx, "lost_reason", [details.lostCategory], [row.lostCategory]);
}

// The competitors entered on lost leads, each once in the spelling used most:
// for whoever may edit a lead to pick from, whoever's lead it was entered on.
export async function lostCompetitors(db: DbLike): Promise<string[]> {
  const name = sql`btrim(${leads.lostCompetitor})`;
  const rows = await db.select({ name: sql<string>`mode() within group (order by ${name})` }).from(leads)
    .where(and(isNull(leads.archivedAt), sql`${name} <> ''`))
    .groupBy(sql`lower(${name})`)
    .orderBy(sql`lower(${name})`)
    .limit(500);
  return rows.map((row) => row.name);
}

// `touched` hears of the areas the save changed beyond a lead's own.
export async function updateLead(db: Db, actor: Actor, id: string, input: LeadUpdateInput, touched?: Touched) {
  const recordId = (await findVisibleLead(db, actor, id)).id;
  const { clientContact, was, ...fields } = input;
  await db.transaction(async (tx) => {
    const row = await lockVisibleLead(tx, actor, recordId);
    if (was) requireUnchanged(row, was);
    if (input.budget !== undefined) await requireFinancials(tx, actor, row);
    if (lostDetailKeys.some((key) => input[key] !== undefined) && row.status !== "lost")
      throw new ApiError(400, "INVALID_REQUEST", "Only a lost lead has a lost reason.");
    await checkLostDetails(tx, actor, row, input);
    // Internal is an internal event's type, made on the event page; a lead is a client event.
    if (input.eventType && isInternalEventType(input.eventType))
      throw new ApiError(400, "INVALID_REQUEST", "A lead can't be internal: choose another event type.");
    const before = await leadSnapshot(tx, recordId);
    const { eventTime, eventEndTime, receivedAt, phone, clientId, pocContactId, venueId, ...same } = fields;
    // The client, and its point of contact there (a new client clears the old contact).
    const client: { clientId?: string | null; pocContactId?: string | null } = {};
    if (clientId !== undefined && clientId !== row.clientId) {
      if (clientId) {
        const [found] = await tx.select({ id: clients.id }).from(clients).where(and(eq(clients.id, clientId), isNull(clients.archivedAt), visibleClients(actor)));
        if (!found) throw new ApiError(400, "INVALID_REQUEST", "Choose an existing client.");
      }
      client.clientId = clientId;
      client.pocContactId = null;
    }
    if (pocContactId !== undefined) {
      const owner = client.clientId !== undefined ? client.clientId : row.clientId;
      if (pocContactId) {
        const [found] = owner ? await tx.select({ id: clientContacts.id }).from(clientContacts)
          .where(and(eq(clientContacts.id, pocContactId), eq(clientContacts.clientId, owner), isNull(clientContacts.archivedAt))) : [];
        if (!found) throw new ApiError(400, "INVALID_REQUEST", "Choose one of the client's contacts.");
      }
      client.pocContactId = pocContactId;
    }
    if (venueId) {
      const [found] = await tx.select({ id: venues.id }).from(venues).where(and(eq(venues.id, venueId), isNull(venues.archivedAt)));
      if (!found) throw new ApiError(400, "INVALID_REQUEST", "Choose an existing venue.");
    }
    await tx.update(leads).set({ ...same,
      ...client,
      ...(venueId !== undefined && { venueId }),
      ...(eventTime !== undefined && { startTime: eventTime }),
      ...(eventEndTime !== undefined && { endTime: eventEndTime }),
      ...(phone !== undefined && { phone, phoneDigits: phoneDigits(phone) }),
      ...(receivedAt !== undefined && { receivedAt: new Date(receivedAt) }),
      updatedBy: actor.userId,
    }).where(eq(leads.id, recordId));
    await auditLead(tx, actor, recordId, before);
    await emitDomainEvent(tx, { name: "lead.updated", entityId: recordId });
    if (clientContact) {
      await updateShownContact(tx, actor, { clientId: row.clientId, pocContactId: row.pocContactId, ...client }, clientContact);
      touched?.("clients");
    }
    // The lead's event takes what the two share, in the same save: if it can't,
    // the lead isn't changed either.
    const { writeLeadToEvent } = await import("./lead-event");
    if (await writeLeadToEvent(tx, actor, recordId, row)) touched?.(...EVENT_SAVE_AREAS);
  });
  return getLead(db, actor, recordId);
}

// Dismisses one of the lead's warnings for everyone. Whoever may
// update the lead may dismiss (the route checks leads.update); the lead is
// locked and must be visible to them.
export async function dismissLeadWarning(db: Db, actor: Actor, id: string, kind: LeadWarningKind) {
  const recordId = (await findVisibleLead(db, actor, id)).id;
  await db.transaction(async (tx) => {
    const row = await lockVisibleLead(tx, actor, recordId);
    await dismissWarning(tx, actor, row, kind);
  });
  return getLead(db, actor, recordId);
}

// The BEO of the lead's event, if it has one.
// The lead must be visible.
export async function listLeadBeos(db: Db, actor: Actor, id: string): Promise<LeadBeo[]> {
  const row = await findVisibleLead(db, actor, id);
  return beosForEvents(db, row.eventId ? [row.eventId] : []);
}

async function beosForEvents(db: DbLike, eventIds: string[]): Promise<LeadBeo[]> {
  if (!eventIds.length) return [];
  return db
    .select({ id: beos.id, eventId: beos.eventId })
    .from(beos)
    .where(and(inArray(beos.eventId, eventIds), isNull(beos.archivedAt)));
}
// Each lead's BEO (its event's), by lead id.
async function latestBeosForLeads(db: DbLike, rows: Pick<LeadRow, "id" | "eventId">[]): Promise<Map<string, LeadBeo>> {
  const leadOf = new Map(rows.flatMap((row) => (row.eventId ? [[row.eventId, row.id] as const] : [])));
  return new Map((await beosForEvents(db, [...leadOf.keys()])).map((beo) => [leadOf.get(beo.eventId)!, beo]));
}

// Status moves. From the Leads and Sales tables the list rules apply
// (leadStatusTransitions), Closed only from Closing. From
// the lead's own page (`override`), Admin or one of the lead's salespeople may
// set any status. The change is the lead's own (history, audit and
// lead.status_changed); the first move on from Inquiry stamps the
// first-response time. The answer says when the change just made the lead's
// event.
export async function changeLeadStatus(
  db: Db,
  actor: Actor,
  id: string,
  change: z.output<typeof leadStatusChangeSchema>,
): Promise<Lead> {
  const recordId = (await findVisibleLead(db, actor, id)).id;
  const eventCreated: LeadEventCreated | null = await db.transaction(async (tx) => {
    // Authorized and checked against the current, locked lead.
    const current = await lockVisibleLead(tx, actor, recordId);
    const salespeople = [current.assignedSalespersonId, ...((await leadSalespeopleOf(tx, [recordId])).get(recordId)?.map((person) => person.id) ?? [])];
    if (change.status === "closed" && !mayCloseLead(actor, current.assignedSalespersonId) && !mayOverrideLeadStatus(actor, salespeople))
      throw forbidden();
    if (change.override) {
      if (!mayOverrideLeadStatus(actor, salespeople)) throw forbidden();
    } else if (!leadStatusTransitions[current.status].includes(change.status))
      throw new ApiError(
        409,
        "INVALID_TRANSITION",
        `A ${leadStatusLabels[current.status].toLowerCase()} lead can't be marked ${leadStatusLabels[change.status].toLowerCase()}.`,
      );
    const lost = change.status === "lost" ? change.lost : undefined;
    if (lost) await checkLostDetails(tx, actor, current, lost);
    const result = await changeLeadStatusTx(tx, recordId, {
      to: change.status,
      reason: change.reason,
      manual: true,
      actor,
      lost,
      paymentMethod: change.paymentMethod,
      records: { sent: change.sent, contract: change.contract },
    });
    return result.eventCreated;
  });
  return { ...(await getLead(db, actor, recordId)), eventCreated };
}

// A person canceled the lead's event, so the lead moves to Lost with their
// reason, inside the event's transaction. It takes the access a move to Lost
// takes on the lead itself; without it nothing changes, the event included.
export async function loseLeadWithEvent(tx: DbLike, actor: Actor, id: string, reason: string) {
  const [lead] = can(actor, "leads.update") && leadScope(actor) !== "none"
    ? await tx.select({ status: leads.status, assignedSalespersonId: leads.assignedSalespersonId }).from(leads).where(and(eq(leads.id, id), visibleLeads(actor)))
    : [];
  const salespeople = lead ? [lead.assignedSalespersonId, ...((await leadSalespeopleOf(tx, [id])).get(id)?.map((person) => person.id) ?? [])] : [];
  if (!lead || !(mayOverrideLeadStatus(actor, salespeople) || leadStatusTransitions[lead.status].includes("lost")))
    throw new ApiError(403, "FORBIDDEN", "The event wasn't canceled: its lead would move to Lost, and you can't change that lead.");
  if (!reason) throw new ApiError(400, "INVALID_REQUEST", "Give the reason: the event's lead moves to Lost with it.");
  await changeLeadStatusTx(tx, id, { to: "lost", reason, manual: true, actor, fromEvent: true });
}

// The lead's status changes, newest first.
export async function leadStatusChanges(db: DbLike, actor: Actor, id: string, page: PageRequest = {}): Promise<Page<LeadStatusChangeEntry>> {
  await findVisibleLead(db, actor, id);
  type Row = typeof leadStatusHistory.$inferSelect;
  const paging = keyset<Row>(
    [
      { column: leadStatusHistory.createdAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
      { column: leadStatusHistory.id, type: "uuid", desc: true, of: (row) => row.id },
    ],
    page,
  );
  const rows = await db
    .select()
    .from(leadStatusHistory)
    .where(and(eq(leadStatusHistory.leadId, id), paging.where))
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) =>
    kept.map((row): LeadStatusChangeEntry => ({
      id: row.id,
      manual: row.manual,
      from: row.fromStatus,
      to: row.toStatus,
      reason: row.reason,
      actorId: row.createdBy,
      at: row.createdAt.toISOString(),
    })),
  );
}
