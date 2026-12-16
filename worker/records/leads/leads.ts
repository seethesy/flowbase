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
import { hasAnySalesperson, hasSalesperson, noSalesperson, requireSalespeople, salespeopleOf, salespersonUsers, writeEventSalespeople, type SalespersonRef } from "../sales/salespeople";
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
  salesHeadingStatuses,
  type Lead,
  type LeadIntake,
  type LeadManualInput,
  type leadStatusChangeSchema,
  type LeadBeo,
  type LeadWarning,
  type LeadWarningKind,
} from "../../../shared/leads";
import { clientEventType, isInternalEventType } from "../../../shared/core-records";
import { listHistoryPage, writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { approvalRequests, beos, clients, events, eventStatusHistory, proposals, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { can, leadScope, mayCloseLead, type Scope } from "../../policy";
import { businessInstant, changeEventStatus, eventChangedEffects, savePaymentMethodAtClosing } from "../events/events";
import { businessToday, utcToBusinessTime } from "../../../shared/time";
import { auditLead, leadSnapshot } from "./lead-audit";
import { dismissWarning, leadWarnings, needsReviewFilter } from "./lead-warnings";
import { setArchived } from "../settings/archive";
import {
  leadMatchesFor,
  recordLeadDuplicates,
  sourceLinksFor,
} from "./lead-duplicates";
import { keyset, pageSize, type Page, type PageRequest } from "../core/paging";
import { phoneDigits } from "../core/sync";
import type { LeadUpdateInput } from "../../../shared/leads";
import { leadDateValues, leadTitle, selectLeads, type LeadRow } from "./lead-columns";

// Leads (inbox, triage and status). A lead is
// an Events record from its first inquiry: these functions read and write the
// events table under the lead's field names (lead-columns.ts), so /api/leads keeps
// its shapes. Admin and Sales Manager see every lead; a salesperson sees only the
// leads assigned to them, and anything else answers 404.
export type { LeadRow };

// Internal events stay out of Leads, Pipeline, Sales and the lead
// dashboards. They are still events: GET /api/leads/<id> opens one.
export const notInternal: SQL = eq(events.internal, false);

export function visibleLeads(actor: Actor): SQL | undefined {
  const scope = leadScope(actor);
  if (scope === "all") return undefined;
  // Any of the record's salespeople sees it.
  if (scope === "own") return or(eq(events.assignedSalespersonId, actor.userId), hasSalesperson(actor.userId));
  return sql`false`;
}

function requireLeadAccess(actor: Actor): Scope {
  const scope = leadScope(actor);
  if (scope === "none") throw forbidden();
  return scope;
}

function toLead(row: LeadRow, actor: Actor, withRawPayload = false, salespeople: SalespersonRef[] = []): Lead {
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
    notes: row.notes,
    budget: row.budget,
    message: row.message,
    socialHandle: row.socialHandle,
    status: row.status,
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
    convertedClientId: row.clientId,
    convertedEventId: row.id,
    needsReview: !row.internal && leadNeedsReview(row),
    // The record itself: its start, for the time shown with the date.
    latestEvent: { id: row.id, title: row.eventName, startsAt: row.startsAt.toISOString() },
    // Never in a list; on the detail only for FT+ users.
    ...(withRawPayload && {
      rawPayload: row.rawPayload ?? null,
    }),
    mergedIntoLeadId: row.mergedIntoLeadId,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

// The list flags as the warnings not dismissed.
const warningFlags = (warnings: LeadWarning[] = []) => ({
  needsReview: warnings.some((warning) => warning.kind === "needs_review"),
  possibleDuplicate: warnings.some((warning) => warning.kind === "possible_duplicate"),
});

type ParsedIntake = ReturnType<typeof leadIntakeSchema.parse>;

// The same source record again (matching step 1, and source status
// updates): details it now carries replace the stored ones; the lead's status,
// assignment and received time stay.
function updatedFromSource(lead: ParsedIntake, current: LeadRow) {
  const given = <T>(value: T) =>
    value === "" || value === null ? undefined : value;
  return {
    sourceLeadUrl: given(lead.sourceLeadUrl),
    ...(lead.purchased && { purchased: true }),
    contactName: given(lead.name),
    contactEmail: given(lead.email),
    contactPhone: given(lead.phone),
    contactPhoneDigits: given(phoneDigits(lead.phone)),
    ...(lead.eventDate && leadDateValues(lead.eventDate, current.receivedAt, current)),
    guestCount: given(lead.guestCount),
    address: given(lead.location),
    // A lead is a client event: an Internal type from the source reads as none.
    eventType: given(clientEventType(lead.eventType)),
    // A title made from the person's name (or the placeholder) follows a name the
    // source now gives (Thumbtack leads first arrived without one).
    title:
      given(lead.eventName) ??
      (lead.name && current.eventName === leadTitle("", current.name)
        ? leadTitle("", lead.name)
        : undefined),
    notes: lead.notes ?? undefined,
    budget: given(intakeBudget(lead)),
    message: given(lead.message),
    socialHandle: given(lead.socialHandle),
    ...(lead.rawPayload !== undefined && { rawPayload: lead.rawPayload }),
  };
}

// The one way a lead enters the system. Collectors, webhooks,
// manual entry and import all call this. It creates one
// Events record at Inquiry, with its first status history row.
// Emits lead.collected for the collector and lead.received for everything else,
// in the same transaction, and records the lead's possible duplicates.
// A lead with the same source and source lead id as a stored one updates that
// record instead (created: false) and emits lead.updated.
export async function createLead(
  db: DbLike,
  input: LeadIntake,
  options: { createdBy?: string; assignedSalespersonId?: string } = {},
): Promise<{ id: string; created: boolean }> {
  const lead = leadIntakeSchema.parse(input);
  return db.transaction(async (tx) => {
    if (lead.sourceLeadId) {
      const [existing] = await selectLeads(tx)
        .where(
          and(
            eq(events.source, lead.source),
            eq(events.sourceLeadId, lead.sourceLeadId),
          ),
        )
        .orderBy(events.createdAt)
        .limit(1);
      if (existing) {
        await tx
          .update(events)
          .set({
            ...updatedFromSource(lead, existing),
            updatedBy: options.createdBy ?? null,
          })
          .where(eq(events.id, existing.id));
        await emitDomainEvent(tx, {
          name: "lead.updated",
          entityId: existing.id,
          data: { channel: lead.channel, source: lead.source },
        });
        return { id: existing.id, created: false };
      }
    }
    const receivedAt = lead.receivedAt ? new Date(lead.receivedAt) : new Date();
    // A past lead email imported for an event that already happened.
    const pastLost = Boolean(lead.pastImport && lead.eventDate && lead.eventDate < businessToday());
    const [row] = await tx
      .insert(events)
      .values({
        title: leadTitle(lead.eventName, lead.name),
        ...leadDateValues(lead.eventDate, receivedAt),
        receivedAt,
        channel: lead.channel,
        source: lead.source,
        sourceLeadId: lead.sourceLeadId,
        sourceLeadUrl: lead.sourceLeadUrl,
        purchased: lead.purchased,
        contactName: lead.name,
        contactEmail: lead.email,
        contactPhone: lead.phone,
        contactPhoneDigits: phoneDigits(lead.phone),
        guestCount: lead.guestCount,
        address: lead.location,
        eventType: clientEventType(lead.eventType),
        notes: lead.notes,
        budget: intakeBudget(lead),
        message: lead.message,
        socialHandle: lead.socialHandle,
        rawPayload: lead.rawPayload ?? null,
        status: pastLost ? "lost" : "inquiry",
        lostReason: pastLost ? pastImportLostReason : "",
        assignedSalespersonId: options.assignedSalespersonId ?? null,
        createdBy: options.createdBy ?? null,
        updatedBy: options.createdBy ?? null,
      })
      .returning({ id: events.id });
    await tx.insert(eventStatusHistory).values({
      eventId: row.id,
      fromStatus: null,
      toStatus: "inquiry",
      createdBy: options.createdBy ?? null,
      updatedBy: options.createdBy ?? null,
    });
    if (pastLost)
      await tx.insert(eventStatusHistory).values({
        eventId: row.id,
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
    const [created] = await selectLeads(tx).where(eq(events.id, row.id));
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
    if (salespeople && salespeople.length > 1) await writeEventSalespeople(tx, actor, created.id, salespeople);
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
      { column: events.receivedAt, type: "timestamp", desc: true, of: (row) => row.receivedAt },
      { column: events.id, type: "uuid", desc: true, of: (row) => row.id },
    ],
    filter.sort ? { ...page, cursor: undefined } : page,
  );
  // A requested sort is applied in SQL before each page is fetched. The cursor
  // for this path is an offset because several sortable columns are derived.
  const sortColumns: Record<string, SQL> = {
    status: sql`array_position(ARRAY[${sql.join(leadStatusSchema.options.map((value) => sql`${value}`), sql`, `)}]::text[], ${events.status}::text)`,
    updatedAt: sql`${events.updatedAt}`,
    receivedAt: sql`${events.receivedAt}`,
    createdAt: sql`${events.createdAt}`,
    // The Client column shows the client, else the contact.
    name: sql`lower(coalesce((select ${clients.name} from ${clients} where ${clients.id} = ${events.clientId}), ${events.contactName}))`,
    eventName: sql`lower(${events.title})`,
    phone: sql`lower(${events.contactPhone})`,
    email: sql`lower(${events.contactEmail})`,
    eventDate: sql`case when ${events.dateTbd} then 'epoch'::timestamptz else ${events.startsAt} end`,
    notes: sql`lower(coalesce(${events.notes}::text, ''))`,
    source: sql`lower(${events.source})`,
    channel: sql`lower(${events.channel})`,
    assignedSalespersonId: sql`coalesce(${events.assignedSalespersonId}::text, '')`,
    latestProposal: sql`coalesce((select lower(p.title) from proposals p where p.event_id = ${events.id} and p.archived_at is null order by p.created_at desc, p.id desc limit 1), '')`,
    latestBeo: sql`coalesce((select b.status from beos b where b.event_id = ${events.id} and b.archived_at is null order by b.updated_at desc, b.id desc limit 1), '')`,
    guestCount: sql`coalesce(${events.guestCount}, 0)`,
    eventType: sql`lower(coalesce(${events.eventType}, ''))`,
    location: sql`lower(coalesce(${events.address}, ''))`,
    // Text as typed.
    budget: sql`lower(${events.budget})`,
    message: sql`lower(coalesce(${events.message}, ''))`,
    firstRespondedAt: sql`coalesce(${events.firstRespondedAt}, 'epoch'::timestamptz)`,
    lostReason: sql`lower(coalesce(${events.lostReason}, ''))`,
    // Follows dismissals, as the filter does.
    needsReview: sql`case when ${needsReviewFilter} then 1 else 0 end`,
    latestEvent: sql`lower(${events.title})`,
  };
  const sortColumn = filter.sort ? sortColumns[filter.sort] : undefined;
  if (filter.sort && !sortColumn) throw new ApiError(400, "INVALID_REQUEST", "Unknown sort column.");
  const limit = pageSize(page.limit);
  const offset = sortColumn && !page.card ? Number(page.cursor ?? 0) : 0;
  if (sortColumn && (!Number.isSafeInteger(offset) || offset < 0))
    throw new ApiError(400, "INVALID_REQUEST", "That page of results is no longer valid. Reload the list.");
  const paging = sortColumn && !page.card ? {
    where: page.filter,
    orderBy: [filter.direction === "asc" ? asc(sortColumn) : desc(sortColumn), desc(events.id)],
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
        isNull(events.archivedAt),
        notInternal,
        statuses ? inArray(events.status, statuses as Lead["status"][]) : undefined,
        sources?.length ? inArray(events.source, sources) : undefined,
        channel?.success ? eq(events.channel, channel.data) : undefined,
        // An owner matches a record when any of its salespeople is picked.
        assigned?.length ? or(
          assigned.includes("unassigned") ? and(isNull(events.assignedSalespersonId), noSalesperson) : undefined,
          assigned.some((value) => value !== "unassigned") ? hasAnySalesperson(assigned.filter((value) => value !== "unassigned")) : undefined,
        ) : undefined,
        // A dismissed Needs review isn't listed.
        filter.needsReview ? needsReviewFilter : undefined,
        filter.triage
          ? and(
              isNull(events.assignedSalespersonId),
              inArray(events.status, [...openLeadStatuses]),
            )
          : undefined,
        search
          ? or(
              ilike(events.contactName, search),
              ilike(events.contactEmail, search),
              ilike(events.contactPhone, search),
              ilike(events.title, search),
            )
          : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit)
    .offset(paging.offset);
  const ids = rows.map((row) => row.id);
  const proposalRows = ids.length ? await db.select({ id: proposals.id,
    eventId: proposals.eventId, title: proposals.title })
    .from(proposals)
    .where(and(inArray(proposals.eventId, ids), isNull(proposals.archivedAt)))
    .orderBy(desc(proposals.createdAt), desc(proposals.id)) : [];
  const latestProposal = new Map<string, { id: string; eventId: string; title: string }>();
  for (const proposal of proposalRows) if (!latestProposal.has(proposal.eventId))
    latestProposal.set(proposal.eventId, proposal);
  const latestBeo = await latestBeosForLeads(db, ids);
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
  const salespeople = await salespeopleOf(db, ids);
  return paging.page(rows, (kept) => kept.map((row) => ({ ...toLead(row, actor, false, salespeople.get(row.id)),
    clientName: (row.clientId && clientNames.get(row.clientId)) || null,
    latestProposal: latestProposal.get(row.id) ?? null,
    latestBeo: latestBeo.get(row.id) ?? null,
    ...warningFlags(warnings.get(row.id)),
    warnings: warnings.get(row.id) ?? [] })));
}

// A lead the actor may see; otherwise 404, never 403. An old lead id (from
// before leads became events) finds the record it became.
export async function findVisibleLead(db: DbLike, actor: Actor, id: string) {
  requireLeadAccess(actor);
  const [row] = await selectLeads(db)
    .where(
      and(or(eq(events.id, id), eq(events.leadId, id)), isNull(events.archivedAt), visibleLeads(actor)),
    )
    .orderBy(sql`${events.id} = ${id} desc`, asc(events.createdAt))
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
    .select({ id: events.id })
    .from(events)
    .where(eq(events.id, id))
    .for("update");
  return findVisibleLead(tx, actor, id);
}

// Archive and restore a lead (bulk delete and its Undo). The lead is
// locked and checked against the actor's visibility, archived or not; a record at
// Closing or later is an event in production and is never archived here.
export async function setLeadArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  requireLeadAccess(actor);
  await setArchived(db, actor, id, archived, {
    lock: async (tx) => {
      const [row] = await tx
        .select({ clientId: events.clientId })
        .from(events)
        .where(and(eq(events.id, id), visibleLeads(actor)))
        .for("update");
      if (!row) throw notFound("Lead");
      // A record with a client isn't deleted as a lead, whatever its status.
      if (archived && row.clientId)
        throw new ApiError(409, "LEAD_CONVERTED", "already has a client record");
    },
    update: (tx, values) => tx.update(events).set(values).where(eq(events.id, id)),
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
    ...toLead(row, actor, true, (await salespeopleOf(db, [row.id])).get(row.id)),
    ...warningFlags(warnings),
    warnings,
    sourceLinks: await sourceLinksFor(db, row),
    duplicates,
    assignedElsewhere,
  };
}

// Lead history, for anyone who can see the lead. Contact details are
// hidden from those who can't see them; raw payloads are never in the history.
export async function leadHistory(
  db: DbLike,
  actor: Actor,
  id: string,
  page: PageRequest = {},
) {
  const row = await findVisibleLead(db, actor, id);
  return listHistoryPage(
    db,
    "lead",
    row.id,
    (changes) => redactFieldHistory(actor, "lead", changes),
    page,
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

// Sets the leads' salespeople (the whole list, in order; the first
// is the lead salesperson), all or nothing. Admin only. Each lead
// whose list changes writes an audit row, and each person newly on it gets
// lead.assigned, which is how they are notified.
export async function bulkAssignLeads(
  db: Db,
  actor: Actor,
  leadIds: string[],
  salespeopleIds: readonly string[],
): Promise<Lead[]> {
  requireAssign(actor);
  const ids = [...new Set(leadIds)];
  const updated = await db.transaction(async (tx) => {
    // Locked in id order, so a status change that commits first is
    // seen, and one that comes second waits.
    const rows = await tx
      .select({ id: events.id, status: events.status, assignedSalespersonId: events.assignedSalespersonId })
      .from(events)
      .where(and(inArray(events.id, ids), isNull(events.archivedAt)))
      .orderBy(asc(events.id))
      .for("update");
    if (rows.length !== ids.length) throw notFound("Lead");
    rows.forEach(requireOpen);
    for (const row of rows) {
      const before = await leadSnapshot(tx, row.id);
      const { previous, next } = await writeEventSalespeople(tx, actor, row.id, salespeopleIds, { validate: true });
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
    .where(inArray(events.id, updated))
    .orderBy(desc(events.receivedAt));
  const warnings = await leadWarnings(db, rows);
  const salespeople = await salespeopleOf(db, updated);
  return rows.map((row) => ({ ...toLead(row, actor, false, salespeople.get(row.id)), ...warningFlags(warnings.get(row.id)) }));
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
  await bulkAssignLeads(db, actor, [row.id], salespeopleIds);
  return getLead(db, actor, row.id);
}

export async function updateLead(db: Db, actor: Actor, id: string, input: LeadUpdateInput) {
  const recordId = (await findVisibleLead(db, actor, id)).id;
  await db.transaction(async (tx) => {
    const row = await lockVisibleLead(tx, actor, recordId);
    // The budget is a financial; whoever can't see it can't set it.
    if (input.budget !== undefined &&
      !canSeeField(actor, "financials", { assignedSalespersonId: row.assignedSalespersonId,
        salespersonIds: (await salespeopleOf(tx, [recordId])).get(recordId)?.map((person) => person.id) })) throw forbidden();
    if (input.lostReason !== undefined) {
      if (row.status !== "lost") throw new ApiError(400, "INVALID_REQUEST", "Only a lost lead has a lost reason.");
    }
    // Internal is an internal event's type, made on the event page; a lead is a client event.
    if (input.eventType && isInternalEventType(input.eventType))
      throw new ApiError(400, "INVALID_REQUEST", "A lead can't be internal: choose another event type.");
    const before = await leadSnapshot(tx, recordId);
    const { eventTime, receivedAt, eventDate, eventName, name, email, phone, location, ...same } = input;
    // The date and time are the record's start: a new date keeps the
    // start time; a new time keeps the date (or the stand-in date when none).
    let dates: Partial<ReturnType<typeof leadDateValues>> = {};
    if (eventDate !== undefined) dates = leadDateValues(eventDate, row.receivedAt, row);
    if (eventTime !== undefined) {
      const base = dates.startsAt ?? row.startsAt;
      const startsAt = businessInstant(utcToBusinessTime(base).date, eventTime);
      dates = { ...dates, startsAt,
        endsAt: row.endsAt ? new Date(startsAt.getTime() + (row.endsAt.getTime() - row.startsAt.getTime())) : null };
    }
    await tx.update(events).set({ ...same,
      ...dates,
      ...(eventName !== undefined && { title: leadTitle(eventName, name ?? row.name) }),
      ...(name !== undefined && { contactName: name }),
      ...(email !== undefined && { contactEmail: email }),
      ...(phone !== undefined && { contactPhone: phone, contactPhoneDigits: phoneDigits(phone) }),
      ...(location !== undefined && { address: location }),
      ...(receivedAt !== undefined && { receivedAt: new Date(receivedAt) }),
      updatedBy: actor.userId,
    }).where(eq(events.id, recordId));
    await auditLead(tx, actor, recordId, before);
    await emitDomainEvent(tx, { name: "lead.updated", entityId: recordId });
    await emitDomainEvent(tx, { name: "event.updated", entityId: recordId });
    if (dates.startsAt && dates.startsAt.getTime() !== row.startsAt.getTime())
      await eventChangedEffects(tx, actor, recordId, "Event date or time changed");
    else if (input.guestCount !== undefined && input.guestCount !== row.guestCount)
      await eventChangedEffects(tx, actor, recordId, "Guest count changed");
  });
  return getLead(db, actor, recordId);
}

// Dismisses one of the record's warnings for everyone. Whoever may
// update the lead may dismiss (the route checks leads.update); the record is
// locked and must be visible to them.
export async function dismissLeadWarning(db: Db, actor: Actor, id: string, kind: LeadWarningKind) {
  const recordId = (await findVisibleLead(db, actor, id)).id;
  await db.transaction(async (tx) => {
    const row = await lockVisibleLead(tx, actor, recordId);
    await dismissWarning(tx, actor, row, kind);
  });
  return getLead(db, actor, recordId);
}

// The record's BEOs, newest first (the "BEO: v3 (Approved)" links).
// The lead must be visible.
export async function listLeadBeos(db: Db, actor: Actor, id: string): Promise<LeadBeo[]> {
  const row = await findVisibleLead(db, actor, id);
  const rows = await beoRowsForLeads(db, [row.id]);
  return withVersions(db, rows);
}

type BeoRow = { id: string; eventId: string; status: LeadBeo["status"] };
async function beoRowsForLeads(db: DbLike, eventIds: string[]): Promise<BeoRow[]> {
  if (!eventIds.length) return [];
  return db
    .select({ id: beos.id, eventId: beos.eventId, status: beos.status })
    .from(beos)
    .where(and(inArray(beos.eventId, eventIds), isNull(beos.archivedAt)))
    .orderBy(desc(beos.updatedAt), desc(beos.id));
}
async function withVersions(db: DbLike, rows: BeoRow[]): Promise<LeadBeo[]> {
  if (!rows.length) return [];
  const approved = await db
    .select({ subjectId: approvalRequests.subjectId, count: sql<number>`count(*)::int` })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.subjectType, "beo"),
        eq(approvalRequests.status, "approved"),
        inArray(approvalRequests.subjectId, rows.map((row) => row.id)),
      ),
    )
    .groupBy(approvalRequests.subjectId);
  const counts = new Map(approved.map((row) => [row.subjectId, Number(row.count)]));
  return rows.map((row) => {
    const times = counts.get(row.id) ?? 0;
    return { id: row.id, eventId: row.eventId, status: row.status, version: Math.max(1, row.status === "approved" ? times : times + 1) };
  });
}
async function latestBeosForLeads(db: DbLike, eventIds: string[]): Promise<Map<string, LeadBeo>> {
  const rows = await beoRowsForLeads(db, eventIds);
  const latest = new Map<string, BeoRow>();
  for (const row of rows) if (!latest.has(row.eventId)) latest.set(row.eventId, row);
  const versioned = await withVersions(db, [...latest.values()]);
  const byId = new Map(versioned.map((beo) => [beo.id, beo]));
  return new Map([...latest].map(([eventId, row]) => [eventId, byId.get(row.id)!]));
}

// Status moves from the Leads and Sales tables (leadStatusTransitions): Lost with
// a reason, Closed only from Closing, and no conversion step: the
// record moves on and a client is attached on its page. The change is the
// record's own status change (history, audit and event.<status>); the first move
// on from Inquiry stamps the first-response time.
export async function changeLeadStatus(
  db: Db,
  actor: Actor,
  id: string,
  change: z.output<typeof leadStatusChangeSchema>,
): Promise<Lead> {
  const recordId = (await findVisibleLead(db, actor, id)).id;
  await db.transaction(async (tx) => {
    // Authorized and checked against the current, locked lead.
    const current = await lockVisibleLead(tx, actor, recordId);
    if (change.status === "closed" && !mayCloseLead(actor, current.assignedSalespersonId))
      throw forbidden();
    if (!leadStatusTransitions[current.status].includes(change.status))
      throw new ApiError(
        409,
        "INVALID_TRANSITION",
        `A ${leadStatusLabels[current.status].toLowerCase()} lead can't be marked ${leadStatusLabels[change.status].toLowerCase()}.`,
      );
    const before = await leadSnapshot(tx, recordId);
    await changeEventStatus(tx, recordId, {
      to: change.status,
      reason: change.reason,
      manual: true,
      actor,
    });
    // The payment method picked with a move to Closing.
    await savePaymentMethodAtClosing(tx, actor, recordId, change.status, change.paymentMethod);
    await auditLead(tx, actor, recordId, before);
    await emitDomainEvent(tx, {
      name: "lead.status_changed",
      entityId: recordId,
      data: {
        from: current.status,
        to: change.status,
        ...(change.status === "lost" && { reason: change.reason }),
      },
    });
  });
  return getLead(db, actor, recordId);
}
