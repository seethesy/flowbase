import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  describeCostLine,
  type costLineInputSchema,
  type EventFinancials,
  type EventRevenueInput,
  type newCostLineInputSchema,
} from "../../../shared/event-financials";
import { formatCents } from "../../../shared/payments";
import { canSeePayments } from "../../../shared/visibility";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { eventCostLines, eventFinancials, invoices, proposalMappings, proposals, proposalVersions } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { findVisibleEvent, lockVisibleEvent } from "../events/events";
import { assertListLabels, ensureListLabel, invalidateSettings } from "../settings/settings";
import { proposalsOfEvents } from "./proposal-lead";

// The Financials card of a Finished event: its revenue, its cost lines and the
// profit worked out from them (shared/event-financials.ts). Whoever sees the
// event's payments sees it, and whoever may record them edits it. An event that
// isn't Finished has no card, so its writes are refused.

type CostLineSave = z.output<typeof costLineInputSchema>;

// The total the revenue starts from: the invoice's once it has lines, else the
// proposal's (a signed one first, then the active one, then the latest not lost).
async function revenuePrefill(db: DbLike, eventId: string): Promise<EventFinancials["prefill"]> {
  const [invoice] = await db.select({ cents: invoices.amountTotal }).from(invoices)
    .where(and(eq(invoices.eventId, eventId), isNull(invoices.archivedAt), eq(invoices.needsLines, false)));
  if (invoice) return { source: "invoice", cents: invoice.cents };
  const [proposal] = await db.select({
    priced: sql<number | null>`(${proposalVersions.pricing} ->> 'totalCents')::float8`,
    read: sql<number | null>`(${proposalMappings.data} ->> 'totalCents')::float8`,
  }).from(proposals)
    .innerJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
    .leftJoin(proposalMappings, and(eq(proposalMappings.proposalId, proposals.id), eq(proposalMappings.versionId, proposals.currentVersionId), isNull(proposalMappings.archivedAt)))
    .where(and(proposalsOfEvents([eventId]), isNull(proposals.archivedAt), ne(proposals.stage, "lost")))
    .orderBy(desc(sql`${proposals.stage} = 'closed'`), desc(proposals.active), desc(proposals.updatedAt))
    .limit(1);
  const cents = proposal?.priced ?? proposal?.read ?? null;
  return cents === null ? null : { source: "proposal", cents: Number(cents) };
}

async function financialsOf(db: DbLike, actor: Actor, event: { id: string; status: string; internal: boolean }): Promise<EventFinancials> {
  const [[saved], costs, prefill] = await Promise.all([
    db.select({ revenueCents: eventFinancials.revenueCents }).from(eventFinancials).where(eq(eventFinancials.eventId, event.id)),
    db.select({ id: eventCostLines.id, category: eventCostLines.category, note: eventCostLines.note, amountCents: eventCostLines.amountCents })
      .from(eventCostLines).where(and(eq(eventCostLines.eventId, event.id), isNull(eventCostLines.archivedAt)))
      .orderBy(asc(eventCostLines.createdAt), asc(eventCostLines.id)),
    revenuePrefill(db, event.id),
  ]);
  return {
    eventId: event.id,
    revenueCents: saved?.revenueCents ?? null,
    prefill,
    costs,
    canEdit: can(actor, "payments.record") && event.status === "finished" && !event.internal,
  };
}

export async function getEventFinancials(db: DbLike, actor: Actor, eventId: string): Promise<EventFinancials> {
  const event = await findVisibleEvent(db, actor, eventId);
  if (!canSeePayments(actor, event)) throw forbidden();
  return financialsOf(db, actor, event);
}

// One change, on the locked event, by someone who may make it.
async function change(db: Db, actor: Actor, eventId: string, save: (tx: DbLike) => Promise<void>): Promise<EventFinancials> {
  return db.transaction(async (tx) => {
    const event = await lockVisibleEvent(tx, actor, eventId);
    if (!canSeePayments(actor, event)) throw forbidden();
    if (event.internal) throw new ApiError(400, "INTERNAL_EVENT", "An internal event has no financials.");
    if (event.status !== "finished")
      throw new ApiError(409, "NOT_FINISHED", "Financials open once the event is Finished.");
    await save(tx);
    return financialsOf(tx, actor, event);
  });
}

// The changes show in the event's History, only to those who see its payments
// (eventHistory hides these fields from everyone else).
const record = (tx: DbLike, actor: Actor, eventId: string, before: Record<string, unknown>, after: Record<string, unknown>) =>
  writeAudit(tx, actor, { entityType: "event", entityId: eventId, action: "update", before, after });

export const saveEventRevenue = (db: Db, actor: Actor, eventId: string, input: EventRevenueInput) =>
  change(db, actor, eventId, async (tx) => {
    const [before] = await tx.select({ revenueCents: eventFinancials.revenueCents }).from(eventFinancials).where(eq(eventFinancials.eventId, eventId));
    await tx.insert(eventFinancials)
      .values({ eventId, revenueCents: input.revenueCents, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoUpdate({ target: eventFinancials.eventId, set: { revenueCents: input.revenueCents, updatedBy: actor.userId, updatedAt: new Date() } });
    await record(tx, actor, eventId, { revenueCents: before?.revenueCents ?? null }, { revenueCents: input.revenueCents });
  });

const shown = (line: { category: string; note: string; amountCents: number }) => describeCostLine(line, formatCents(line.amountCents));

// The line's category as it is saved: a new one joins the Cost categories list,
// any other must be on it, unless the line already has it.
async function categoryOf(tx: DbLike, actor: Actor, input: CostLineSave, kept: string[] = []) {
  if (!input.category) return "";
  if (input.newCategory) return ensureListLabel(tx, actor, "cost_category", input.category);
  await assertListLabels(tx, "cost_category", [input.category], kept);
  return input.category;
}
// A new category changes the settings every screen shares.
async function withCategories<T>(input: CostLineSave, save: Promise<T>): Promise<T> {
  try {
    return await save;
  } finally {
    if (input.newCategory) invalidateSettings();
  }
}

export const addCostLine = (db: Db, actor: Actor, eventId: string, input: z.output<typeof newCostLineInputSchema>) =>
  withCategories(input, change(db, actor, eventId, async (tx) => {
    const line = { category: await categoryOf(tx, actor, input), note: input.note, amountCents: input.amountCents };
    const added = await tx.insert(eventCostLines)
      .values({ ...line, id: input.id, eventId, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoNothing({ target: eventCostLines.id })
      .returning({ id: eventCostLines.id });
    // Sent twice: the line is there already, on this event.
    if (!added.length) return void (await costLine(tx, eventId, input.id));
    await record(tx, actor, eventId, { costLine: null }, { costLine: shown(line) });
  }));

async function costLine(tx: DbLike, eventId: string, lineId: string) {
  const [line] = await tx.select().from(eventCostLines)
    .where(and(eq(eventCostLines.id, lineId), eq(eventCostLines.eventId, eventId), isNull(eventCostLines.archivedAt)));
  if (!line) throw notFound("Cost");
  return line;
}

export const updateCostLine = (db: Db, actor: Actor, eventId: string, lineId: string, input: CostLineSave) =>
  withCategories(input, change(db, actor, eventId, async (tx) => {
    const before = await costLine(tx, eventId, lineId);
    const line = { category: await categoryOf(tx, actor, input, [before.category]), note: input.note, amountCents: input.amountCents };
    await tx.update(eventCostLines).set({ ...line, updatedBy: actor.userId }).where(eq(eventCostLines.id, lineId));
    await record(tx, actor, eventId, { costLine: shown(before) }, { costLine: shown(line) });
  }));

export const archiveCostLine = (db: Db, actor: Actor, eventId: string, lineId: string) =>
  change(db, actor, eventId, async (tx) => {
    const before = await costLine(tx, eventId, lineId);
    await tx.update(eventCostLines).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(eq(eventCostLines.id, lineId));
    await record(tx, actor, eventId, { costLine: shown(before) }, { costLine: null });
  });
