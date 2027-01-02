import { and, eq, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { BeoView } from "../../../shared/beo";
import { eventFieldsOf } from "../../../shared/beo-from-proposal";
import type { ProposalMapping } from "../../../shared/proposal-mapping";
import { proposalVersionRequired } from "../../../shared/proposals";
import { utcToBusinessTime } from "../../../shared/time";
import { timelineLines } from "../events/event-timeline";
import { parseTimelineLine } from "../../../shared/event-timeline";
import type { Db, DbLike } from "../../db/client";
import { beos, eventTimelineEntries, events, proposalMappings } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { can } from "../../policy";
import { writeAudit } from "../../audit/log";
import { emitDomainEvent } from "../../jobs/queue";
import { eventSnapshot, instants, lockVisibleEvent } from "../events/events";
import { moveEventDays } from "../events/event-days";
import { markPlanningStale } from "../events/planning-stale";
import { syncEventHolds } from "../events/holds";
import { requestEventRecompute } from "../inventory/allocations";
import { generateKitchenMenu } from "../kitchen/kitchen-menu";
import { findVisibleProposal } from "../sales/proposals";
import { ensureBeoDraft, findBeo, getBeo } from "./beo";
import { currentStructuredVersion, generateStructuredBeo } from "./beo-structured";
import { liveEventOfLead } from "../sales/proposal-lead";
import { writeEventToLead } from "../leads/shared-details";

// Generate BEO from a proposal whose lead has its event (from Closing on) and
// whose event has no BEO: it never replaces one. The proposal's confirmed mapping for
// its current version (reviewed first) is applied to the event records the BEO
// reads: guest count, date, times and address on the event; the kitchen menu
// from its menu lines; its timed timeline lines as event timeline entries. The
// staffing roster was written when the mapping was saved, and rental, decor and
// service lines reach the BEO through the pull list. Then the event's BEO is
// made. The event is locked first, so two presses make one: the second finds it
// there and answers 409 BEO_EXISTS.
export async function generateBeoFromProposal(db: Db, actor: Actor, proposalId: string): Promise<BeoView> {
  if (!can(actor, "events.write")) throw forbidden();
  const proposal = await findVisibleProposal(db, actor, proposalId);
  const eventId = await liveEventOfLead(db, proposal.leadId);
  if (!eventId) throw new ApiError(409, "NO_EVENT", "The lead has no event yet. A BEO is generated once the lead is at Closing or Closed.");
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    if (await findBeo(tx, eventId, true)) throw new ApiError(409, "BEO_EXISTS", "This event already has a BEO.");
    if (!proposal.currentVersionId) throw new ApiError(409, "VERSION_REQUIRED", proposalVersionRequired);
    // A current version made in the structured editor builds a structured BEO
    // (no mapping to review).
    const structured = await currentStructuredVersion(tx, proposalId);
    if (structured) return generateStructuredBeo(tx, actor, eventId, structured);
    const [mapped] = await tx.select().from(proposalMappings)
      .where(and(eq(proposalMappings.proposalId, proposalId), isNull(proposalMappings.archivedAt)));
    if (mapped?.versionId !== proposal.currentVersionId)
      throw new ApiError(409, "MAPPING_REQUIRED", "Review and confirm the proposal's current version before generating the BEO.");
    await buildBeoFromMapping(tx, actor, eventId, proposal, mapped.data);
  });
  return getBeo(db, actor, eventId);
}

// The event's first BEO from a proposal's confirmed mapping, inside the
// caller's transaction (Generate BEO, and with `made` a lead's event being made).
export async function buildBeoFromMapping(tx: DbLike, actor: Actor, eventId: string, proposal: { id: string; title: string }, mapping: ProposalMapping, made = false) {
  await lockVisibleEvent(tx, actor, eventId);
  await applyEventFields(tx, actor, eventId, mapping, made);
  await generateKitchenMenu(tx, actor, eventId);
  await addTimelineEntries(tx, actor, eventId, proposal.id, mapping);
  await ensureBeoDraft(tx, actor.userId, eventId);
  const beo = (await findBeo(tx, eventId, true))!;
  await tx.update(beos)
    .set({ sourceProposalId: proposal.id, sourceVersionId: mapping.versionId, updatedBy: actor.userId })
    .where(eq(beos.id, beo.id));
  await writeAudit(tx, actor, {
    entityType: "beo",
    entityId: beo.id,
    action: "create",
    before: null,
    after: { sourceProposalId: proposal.id, sourceVersionId: mapping.versionId, fromProposal: proposal.title },
  });
}

// The mapping's event fields, written only where they differ, on the event and
// on its lead, which has the same details.
async function applyEventFields(tx: DbLike, actor: Actor, eventId: string, mapping: ProposalMapping, made: boolean) {
  const fields = eventFieldsOf(mapping);
  const [current] = await tx.select().from(events).where(eq(events.id, eventId));
  const local = utcToBusinessTime(current.startsAt);
  const date = fields.date ?? local.date;
  const startTime = fields.startTime ?? local.time;
  const endTime = fields.endTime ?? (current.endsAt ? utcToBusinessTime(current.endsAt).time : null);
  const { startsAt, endsAt } = instants({ date, startTime, endTime });
  const changes = {
    ...(startsAt.getTime() !== current.startsAt.getTime() && { startsAt }),
    // An event with no date yet has the proposal's, also its stand-in one.
    ...(fields.date !== null && current.dateTbd && { dateTbd: false }),
    ...((endsAt?.getTime() ?? null) !== (current.endsAt?.getTime() ?? null) && { endsAt }),
    ...(fields.guestCount !== null && fields.guestCount !== current.guestCount && { guestCount: fields.guestCount }),
    ...(fields.address !== null && fields.address !== current.address && { address: fields.address }),
  };
  if (!Object.keys(changes).length) return;
  const before = await eventSnapshot(tx, eventId);
  const [saved] = await tx.update(events).set({ ...changes, updatedBy: actor.userId }).where(eq(events.id, eventId)).returning();
  // What the event already had moves with a new date; the entries this build adds
  // are written on that date after this.
  await moveEventDays(tx, actor, eventId, current.startsAt, saved.startsAt);
  if (current.leadId) await writeEventToLead(tx, actor, current.leadId, current, saved, { made });
  await writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after: await eventSnapshot(tx, eventId) });
  await emitDomainEvent(tx, { name: "event.updated", entityId: eventId });
  const causes = [
    "guestCount" in changes && "Guest count changed",
    ("startsAt" in changes || "endsAt" in changes || "dateTbd" in changes) && "Event date or time changed",
  ].filter((cause): cause is string => Boolean(cause));
  if (causes.length) await markPlanningStale(tx, actor, eventId, causes.join(", "));
  await syncEventHolds(tx, eventId);
  await requestEventRecompute(tx, eventId);
}

// Each timed line of the mapping's timeline becomes an event-day entry, once: a
// line already added (by hand or an earlier run) is skipped. Lines without a time
// stay suggestions on the event's timeline.
async function addTimelineEntries(tx: DbLike, actor: Actor, eventId: string, proposalId: string, mapping: ProposalMapping) {
  const existing = await tx.select({ sourceKey: eventTimelineEntries.sourceKey }).from(eventTimelineEntries)
    .where(and(eq(eventTimelineEntries.eventId, eventId), eq(eventTimelineEntries.proposalId, proposalId), isNull(eventTimelineEntries.archivedAt)));
  const used = new Set(existing.map((row) => row.sourceKey));
  const [event] = await tx.select({ startsAt: events.startsAt }).from(events).where(eq(events.id, eventId));
  const date = utcToBusinessTime(event.startsAt).date;
  for (const line of timelineLines(mapping)) {
    if (!line.text || used.has(line.sourceKey)) continue;
    const parsed = parseTimelineLine(line.text);
    if (!parsed.startTime) continue;
    const endTime = parsed.endTime && parsed.endTime !== parsed.startTime ? parsed.endTime : halfHourAfter(parsed.startTime);
    // An end before the start runs past midnight, as on the timeline.
    const times = instants({ date, startTime: parsed.startTime, endTime });
    const [row] = await tx.insert(eventTimelineEntries).values({
      eventId,
      kind: "event",
      startsAt: times.startsAt,
      endsAt: times.endsAt!,
      activity: parsed.activity.slice(0, 500),
      proposalId,
      sourceKey: line.sourceKey,
      createdBy: actor.userId,
      updatedBy: actor.userId,
    }).returning();
    await writeAudit(tx, actor, { entityType: "event_timeline_entry", entityId: row.id, action: "create", before: null,
      after: { eventId, activity: row.activity, proposalId, sourceKey: line.sourceKey } });
  }
}

const halfHourAfter = (time: string) => {
  const [hour, minute] = time.split(":").map(Number);
  const total = (hour * 60 + minute + 30) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};
