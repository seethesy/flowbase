import { and, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { CanvaDesign, CanvaDesignInput, CanvaDesignPatch, DesignTab } from "../../../shared/marketing";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { canvaDesigns, events } from "../../db/schema";
import { notFound } from "../../hono";
import { findVisibleEvent, visibleEvents } from "../events/events";

// Canva designs (FLOW-781): saved Canva links shown as preview tiles on a
// Marketing tab, and on the page of the event they are tagged with. Read with
// marketing.read, changed with marketing.write (the routes check).

type Row = typeof canvaDesigns.$inferSelect;

// The audit snapshot leaves the preview picture out, like the company logo.
const snapshot = (row: Row) => ({
  title: row.title,
  url: row.url,
  tab: row.tab,
  eventId: row.eventId,
  preview: row.preview ? "picture" : null,
});

// A tab's designs, one event's, or every design (FLOW-853: Marketing ›
// Overview's one Canva designs card, with a chip per tab). The Events tab also
// lists every design tagged with an event. An event the viewer can't open
// keeps its design but not its name.
export async function listCanvaDesigns(
  db: DbLike,
  actor: Actor,
  filter: { tab: DesignTab } | { eventId: string } | { all: true },
): Promise<CanvaDesign[]> {
  if ("eventId" in filter) await findVisibleEvent(db, actor, filter.eventId);
  const which = "all" in filter
    ? undefined
    : "eventId" in filter
      ? eq(canvaDesigns.eventId, filter.eventId)
      : filter.tab === "events"
        ? or(eq(canvaDesigns.tab, "events"), isNotNull(canvaDesigns.eventId))
        : eq(canvaDesigns.tab, filter.tab);
  const rows = await db
    .select({ design: canvaDesigns, eventTitle: events.title })
    .from(canvaDesigns)
    .leftJoin(events, and(eq(events.id, canvaDesigns.eventId), isNull(events.archivedAt), visibleEvents(actor)))
    .where(and(isNull(canvaDesigns.archivedAt), which))
    .orderBy(desc(canvaDesigns.createdAt), desc(canvaDesigns.id));
  return rows.map(({ design, eventTitle }) => toDesign(design, eventTitle));
}

const toDesign = (row: Row, eventTitle: string | null): CanvaDesign => ({
  id: row.id,
  title: row.title,
  url: row.url,
  tab: row.tab,
  eventId: row.eventId,
  eventTitle,
  preview: row.preview,
  updatedAt: row.updatedAt.toISOString(),
});

async function eventTitleFor(db: DbLike, actor: Actor, eventId: string | null) {
  return eventId ? (await findVisibleEvent(db, actor, eventId)).title : null;
}

export async function createCanvaDesign(db: Db, actor: Actor, input: CanvaDesignInput): Promise<CanvaDesign> {
  return db.transaction(async (tx) => {
    const eventTitle = await eventTitleFor(tx, actor, input.eventId);
    const [row] = await tx
      .insert(canvaDesigns)
      .values({ ...input, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "canva_design", entityId: row.id, action: "create", before: null, after: snapshot(row) });
    return toDesign(row, eventTitle);
  });
}

async function findDesign(db: DbLike, id: string, archived = false) {
  const [row] = await db
    .select()
    .from(canvaDesigns)
    .where(and(eq(canvaDesigns.id, id), archived ? isNotNull(canvaDesigns.archivedAt) : isNull(canvaDesigns.archivedAt)))
    .for("update");
  if (!row) throw notFound("Design");
  return row;
}

export async function updateCanvaDesign(db: Db, actor: Actor, id: string, patch: CanvaDesignPatch): Promise<CanvaDesign> {
  return db.transaction(async (tx) => {
    const before = await findDesign(tx, id);
    const eventId = patch.eventId === undefined ? before.eventId : patch.eventId;
    // A new event must be one the person can open; a kept one stays as it is.
    const eventTitle = eventId && eventId !== before.eventId
      ? await eventTitleFor(tx, actor, eventId)
      : eventId ? ((await tx.select({ title: events.title }).from(events).where(and(eq(events.id, eventId), visibleEvents(actor))))[0]?.title ?? null) : null;
    const [row] = await tx
      .update(canvaDesigns)
      .set({ ...patch, updatedBy: actor.userId })
      .where(eq(canvaDesigns.id, id))
      .returning();
    await writeAudit(tx, actor, { entityType: "canva_design", entityId: id, action: "update", before: snapshot(before), after: snapshot(row) });
    return toDesign(row, eventTitle);
  });
}

// Remove (and Undo): the design is archived, never deleted.
export async function setCanvaDesignArchived(db: Db, actor: Actor, id: string, archived: boolean): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const before = await findDesign(tx, id, !archived);
    await tx
      .update(canvaDesigns)
      .set({ archivedAt: archived ? new Date() : null, updatedBy: actor.userId })
      .where(eq(canvaDesigns.id, id));
    await writeAudit(tx, actor, {
      entityType: "canva_design",
      entityId: id,
      action: archived ? "archive" : "restore",
      before: snapshot(before),
      after: snapshot(before),
    });
    return { id };
  });
}
