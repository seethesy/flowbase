import { and, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  leadOriginChannels,
  leadWarningLabels,
  needsReviewCauseLabels,
  needsReviewCausesOf,
  type LeadWarning,
  type LeadWarningKind,
  type NeedsReviewCause,
} from "../../../shared/leads";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { events, leadDuplicates, leadWarningDismissals } from "../../db/schema";
import { ApiError } from "../../hono";
import type { LeadRow } from "./lead-columns";

// A record's warnings: Needs review (no event date, or no email or
// phone) and Possible duplicate (its open lead_duplicates rows whose other
// record isn't archived). Each warning is the causes not dismissed; a warning
// with none left doesn't show. Dismissals apply for everyone. Migration
// 0118's trigger archives a Needs review dismissal once its cause stops being
// true, so the cause shows again when it returns; a new duplicate is a new
// cause and shows.

// An internal event never has a warning.
// Records added in the app or imported never need review (cameAsLead).
type WarningSource = Pick<LeadRow, "id" | "eventDate" | "email" | "phone" | "channel"> & { internal?: boolean };

// Every current cause of each record's warnings, dismissed or not.
async function currentCauses(db: DbLike, rows: WarningSource[]) {
  const ids = rows.map((row) => row.id);
  const causes = new Map<string, Record<LeadWarningKind, string[]>>(
    rows.map((row) => [row.id, { needs_review: row.internal ? [] : needsReviewCausesOf(row), possible_duplicate: [] }]),
  );
  const internal = new Set(rows.filter((row) => row.internal).map((row) => row.id));
  if (!ids.length) return causes;
  const duplicates = await db
    .select({ id: leadDuplicates.id, leadId: leadDuplicates.leadId, matchedLeadId: leadDuplicates.matchedLeadId })
    .from(leadDuplicates)
    .where(and(
      eq(leadDuplicates.status, "open"),
      or(inArray(leadDuplicates.leadId, ids), inArray(leadDuplicates.matchedLeadId, ids)),
    ));
  const others = [...new Set(duplicates.flatMap((row) => [row.leadId, row.matchedLeadId]).filter((id): id is string => Boolean(id)))];
  // A match with an archived or internal record doesn't count.
  const archived = new Set(others.length
    ? (await db.select({ id: events.id }).from(events)
      .where(and(inArray(events.id, others), or(isNotNull(events.archivedAt), eq(events.internal, true))))).map((row) => row.id)
    : []);
  for (const row of duplicates)
    for (const [self, other] of [[row.leadId, row.matchedLeadId], [row.matchedLeadId, row.leadId]] as const) {
      if (!self || !causes.has(self) || internal.has(self) || (other && archived.has(other))) continue;
      causes.get(self)!.possible_duplicate.push(row.id);
    }
  return causes;
}

async function dismissedCauses(db: DbLike, ids: string[]) {
  const dismissed = new Map<string, Set<string>>();
  if (!ids.length) return dismissed;
  const rows = await db
    .select({ eventId: leadWarningDismissals.eventId, warning: leadWarningDismissals.warning, cause: leadWarningDismissals.cause })
    .from(leadWarningDismissals)
    .where(and(inArray(leadWarningDismissals.eventId, ids), isNull(leadWarningDismissals.archivedAt)));
  for (const row of rows) {
    const key = `${row.eventId}:${row.warning}`;
    if (!dismissed.has(key)) dismissed.set(key, new Set());
    dismissed.get(key)!.add(row.cause);
  }
  return dismissed;
}

// Each record's warnings with at least one cause not dismissed.
export async function leadWarnings(db: DbLike, rows: WarningSource[]): Promise<Map<string, LeadWarning[]>> {
  const causes = await currentCauses(db, rows);
  const dismissed = await dismissedCauses(db, rows.map((row) => row.id));
  const result = new Map<string, LeadWarning[]>();
  for (const [id, byKind] of causes) {
    const warnings: LeadWarning[] = [];
    for (const kind of Object.keys(byKind) as LeadWarningKind[]) {
      const shown = byKind[kind].filter((cause) => !dismissed.get(`${id}:${kind}`)?.has(cause));
      if (shown.length) warnings.push({ kind, causes: shown });
    }
    result.set(id, warnings);
  }
  return result;
}

// The inbox's Needs review filter: a cause that is true and not
// dismissed.
const notDismissed = (cause: NeedsReviewCause) => sql`not exists (select 1 from ${leadWarningDismissals}
  where ${leadWarningDismissals.eventId} = ${events.id} and ${leadWarningDismissals.archivedAt} is null
  and ${leadWarningDismissals.warning} = 'needs_review' and ${leadWarningDismissals.cause} = ${cause})`;
export const needsReviewFilter: SQL = and(
  eq(events.internal, false),
  inArray(events.channel, [...leadOriginChannels]),
  or(
    and(eq(events.dateTbd, true), notDismissed("no_date")),
    and(sql`btrim(${events.contactEmail}) = ''`, sql`btrim(${events.contactPhone}) = ''`, notDismissed("no_contact")),
  ),
)!;

// The record's history line for its dismissed warnings (event history, where
// the Event page shows it).
const describe = (kind: LeadWarningKind, causes: string[]) =>
  kind === "needs_review"
    ? `${leadWarningLabels[kind]}: ${causes.map((cause) => needsReviewCauseLabels[cause as NeedsReviewCause] ?? cause).join(", ")}`
    : `${leadWarningLabels[kind]} (${causes.length})`;

// Dismisses the warning's current causes on the record, for everyone, and logs
// it in the record's history. The caller has checked that the actor may edit
// the record and has locked it.
export async function dismissWarning(
  tx: DbLike,
  actor: Actor,
  row: WarningSource,
  kind: LeadWarningKind,
): Promise<void> {
  const shown = (await leadWarnings(tx, [row])).get(row.id) ?? [];
  const warning = shown.find((item) => item.kind === kind);
  if (!warning) throw new ApiError(409, "NO_WARNING", "This warning isn't showing on the record any more.");
  await tx.insert(leadWarningDismissals).values(warning.causes.map((cause) => ({
    eventId: row.id,
    warning: kind,
    cause,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  }))).onConflictDoNothing();
  await writeAudit(tx, actor, {
    entityType: "event",
    entityId: row.id,
    action: "update",
    // Shows as "Warning dismissed: — → Needs review: No event date".
    before: { warningDismissed: null },
    after: { warningDismissed: describe(kind, warning.causes) },
  });
}
