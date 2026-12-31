import { and, count, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { LIST_PAGE } from "../../../shared/list-pages";
import { designTabs, type CanvaDesign, type CanvaDesignInput, type CanvaDesignPatch, type DesignCounts, type DesignTab } from "../../../shared/marketing";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { canvaDesigns, events } from "../../db/schema";
import { notFound } from "../../hono";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { findVisibleEvent, visibleEvents } from "../events/events";

// Canva designs: saved Canva links shown as preview tiles on a
// Marketing tab, and on the page of the event they are tagged with. Read with
// marketing.read, changed with marketing.write (the routes check).

// A design without its preview picture, which can be 150,000 characters: only
// getDesignPicture reads one.
const designColumns = {
  id: canvaDesigns.id,
  title: canvaDesigns.title,
  url: canvaDesigns.url,
  tab: canvaDesigns.tab,
  eventId: canvaDesigns.eventId,
  hasPreview: sql<boolean>`${canvaDesigns.preview} is not null`,
  createdAt: canvaDesigns.createdAt,
  updatedAt: canvaDesigns.updatedAt,
};
type Row = Pick<typeof canvaDesigns.$inferSelect, Exclude<keyof typeof designColumns, "hasPreview">> & { hasPreview: boolean };

// The audit snapshot leaves the preview picture out, like the company logo.
const snapshot = (row: Row) => ({
  title: row.title,
  url: row.url,
  tab: row.tab,
  eventId: row.eventId,
  preview: row.hasPreview ? "picture" : null,
});

// Designs with the name of their event. An event the viewer
// can't open keeps its design but not its name.
const designRows = (db: DbLike, actor: Actor) =>
  db
    .select({ design: designColumns, eventTitle: events.title })
    .from(canvaDesigns)
    .leftJoin(events, and(eq(events.id, canvaDesigns.eventId), isNull(events.archivedAt), visibleEvents(actor)));
type DesignRow = Awaited<ReturnType<typeof designRows>>[number];

// A page of a tab's designs, or of every design (Marketing › Overview's one Canva
// designs card, with a chip per tab), the newest first. The Events tab also lists
// every design tagged with an event.
export async function listCanvaDesigns(
  db: DbLike,
  actor: Actor,
  filter: { tab: DesignTab } | { all: true },
  request: PageRequest = {},
): Promise<Page<CanvaDesign>> {
  const list = keyset<DesignRow>([
    { column: canvaDesigns.createdAt, type: "timestamp", desc: true, of: ({ design }) => design.createdAt },
    { column: canvaDesigns.id, type: "uuid", desc: true, of: ({ design }) => design.id },
  ], request, LIST_PAGE.canvaDesigns);
  const inTab = "all" in filter
    ? undefined
    : filter.tab === "events"
      ? or(eq(canvaDesigns.tab, "events"), isNotNull(canvaDesigns.eventId))
      : eq(canvaDesigns.tab, filter.tab);
  const rows = await designRows(db, actor).where(and(isNull(canvaDesigns.archivedAt), inTab, list.where)).orderBy(...list.orderBy).limit(list.limit);
  return list.page(rows, (kept) => kept.map(({ design, eventTitle }) => toDesign(design, eventTitle)));
}

// Every design tagged with an event, the newest first.
export async function listEventDesigns(db: DbLike, actor: Actor, eventId: string): Promise<CanvaDesign[]> {
  await findVisibleEvent(db, actor, eventId);
  const rows = await designRows(db, actor)
    .where(and(isNull(canvaDesigns.archivedAt), eq(canvaDesigns.eventId, eventId)))
    .orderBy(desc(canvaDesigns.createdAt), desc(canvaDesigns.id));
  return rows.map(({ design, eventTitle }) => toDesign(design, eventTitle));
}

// How many designs each tab lists, and how many there are.
export async function countCanvaDesigns(db: DbLike): Promise<DesignCounts> {
  const rows = await db
    .select({ tab: canvaDesigns.tab, designs: count(), tagged: count(canvaDesigns.eventId) })
    .from(canvaDesigns)
    .where(isNull(canvaDesigns.archivedAt))
    .groupBy(canvaDesigns.tab);
  const tabs = Object.fromEntries(designTabs.map((tab) => [tab, 0])) as DesignCounts["tabs"];
  let total = 0;
  for (const { tab, designs, tagged } of rows) {
    tabs[tab] += designs;
    if (tab !== "events") tabs.events += tagged;
    total += designs;
  }
  return { total, tabs };
}

// A design's preview picture, or null without one.
export async function getDesignPicture(db: DbLike, id: string): Promise<{ preview: string | null }> {
  const [row] = await db.select({ preview: canvaDesigns.preview }).from(canvaDesigns).where(and(eq(canvaDesigns.id, id), isNull(canvaDesigns.archivedAt)));
  if (!row) throw notFound("Design");
  return row;
}

const toDesign = (row: Row, eventTitle: string | null): CanvaDesign => ({
  id: row.id,
  title: row.title,
  url: row.url,
  tab: row.tab,
  eventId: row.eventId,
  eventTitle,
  hasPreview: row.hasPreview,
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
      .returning(designColumns);
    await writeAudit(tx, actor, { entityType: "canva_design", entityId: row.id, action: "create", before: null, after: snapshot(row) });
    return toDesign(row, eventTitle);
  });
}

async function findDesign(db: DbLike, id: string, archived = false) {
  const [row] = await db
    .select(designColumns)
    .from(canvaDesigns)
    .where(and(eq(canvaDesigns.id, id), archived ? isNotNull(canvaDesigns.archivedAt) : isNull(canvaDesigns.archivedAt)))
    .for("update");
  if (!row) throw notFound("Design");
  return row;
}

// A change keeps whatever the patch leaves out: the picture, the tab, the event.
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
      .returning(designColumns);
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
