import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { uuidPattern } from "../../../shared/app-usage";
import { filledRentals, filledRunOfShow, type BeoArea, type BeoContent } from "../../../shared/beo";
import type { BeoOptional } from "../../../shared/beo-document";
import { businessDefaultsSchema, defaultBusinessDefaults } from "../../../shared/settings";
import type { DbLike } from "../../db/client";
import { groupBy } from "../core/paging";
import { beoAreas, beoChecklistItems, beoRunOfShow, beos, settings, users } from "../../db/schema";

// The pieces of a BEO that have rows of their own: the Run of the Show, setup and
// layout areas and the cleanup checklist. The edits of areas and checklist live in
// beo-edit.ts.

type AreaRow = typeof beoAreas.$inferSelect;

export async function businessDefaults(tx: DbLike) {
  const [row] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, "defaults"));
  const parsed = businessDefaultsSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : defaultBusinessDefaults;
}

export type BeoParts = {
  run: (typeof beoRunOfShow.$inferSelect)[];
  areas: AreaRow[];
  items: (typeof beoChecklistItems.$inferSelect)[];
  names: Map<string, string>;
};

// Each BEO's rows, by BEO id, in a fixed number of queries.
export async function loadParts(tx: DbLike, beoIds: string[]): Promise<Map<string, BeoParts>> {
  if (!beoIds.length) return new Map();
  const [run, areas, items] = await Promise.all([
    tx
      .select()
      .from(beoRunOfShow)
      .where(and(inArray(beoRunOfShow.beoId, beoIds), isNull(beoRunOfShow.archivedAt)))
      .orderBy(asc(beoRunOfShow.sortOrder), asc(beoRunOfShow.createdAt)),
    tx
      .select()
      .from(beoAreas)
      .where(and(inArray(beoAreas.beoId, beoIds), isNull(beoAreas.archivedAt)))
      .orderBy(asc(beoAreas.sortOrder), asc(beoAreas.createdAt)),
    tx
      .select()
      .from(beoChecklistItems)
      .where(and(inArray(beoChecklistItems.beoId, beoIds), isNull(beoChecklistItems.archivedAt)))
      .orderBy(asc(beoChecklistItems.sortOrder), asc(beoChecklistItems.createdAt)),
  ]);
  const wanted = [...new Set(items.flatMap((item) => (item.checkedBy ? [item.checkedBy] : [])))];
  const people = wanted.length
    ? await tx.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, wanted))
    : [];
  const names = new Map(people.map((p) => [p.id, p.name || p.email]));
  const runByBeo = groupBy(run, (row) => row.beoId);
  const areasByBeo = groupBy(areas, (row) => row.beoId);
  const itemsByBeo = groupBy(items, (row) => row.beoId);
  return new Map(beoIds.map((id) => [id, {
    run: runByBeo.get(id) ?? [], areas: areasByBeo.get(id) ?? [], items: itemsByBeo.get(id) ?? [], names,
  }]));
}
export const noParts: BeoParts = { run: [], areas: [], items: [], names: new Map() };

const toArea = (row: AreaRow): BeoArea => ({
  id: row.id,
  name: row.name,
  notes: row.notes,
  hasScene: row.scene !== null,
});

// The content sections these rows fill in.
export function partsContent(parts: BeoParts, beo: Pick<typeof beos.$inferSelect, "runOfShowMode" | "rentalDivision"> | null) {
  const sections: BeoContent["setupCleanup"]["cleanup"] = [];
  for (const item of parts.items) {
    let section = sections.find((s) => s.section === item.section);
    if (!section) sections.push((section = { section: item.section, items: [] }));
    section.items.push({
      id: item.id,
      label: item.label,
      checkedAt: item.checkedAt?.toISOString() ?? null,
      checkedBy: item.checkedBy ? (parts.names.get(item.checkedBy) ?? "") : null,
    });
  }
  return {
    runOfShow: {
      enabled: beo?.runOfShowMode === "on",
      rows: parts.run.map((row) => ({ id: row.id, time: row.time, cue: row.cue, owner: row.owner, notes: row.notes })),
    },
    rentalDivision: { enabled: Boolean(beo?.rentalDivision), rows: beo?.rentalDivision ?? [] },
    layoutAreas: parts.areas.filter((a) => a.kind === "layout").map(toArea),
    setupAreas: parts.areas.filter((a) => a.kind === "setup").map(toArea),
    cleanup: sections,
  };
}

// Writes the sections a BEO can have as they are now. A Run of the Show taken off
// the BEO loses its rows; one that was off already keeps the rows it had.
export async function saveOptional(tx: DbLike, actor: { userId: string | null }, beo: { id: string; eventId: string }, was: BeoOptional, now: BeoOptional) {
  const { runOfShow, rentalDivision } = now;
  await tx.update(beos).set({
    runOfShowMode: runOfShow.enabled ? "on" : "off", rentalDivision: rentalDivision.enabled ? filledRentals(rentalDivision.rows) : null, updatedBy: actor.userId,
  }).where(eq(beos.id, beo.id));
  const rows = runOfShow.enabled ? filledRunOfShow(runOfShow.rows) : was.runOfShow.enabled ? [] : was.runOfShow.rows;
  if (JSON.stringify(rows) === JSON.stringify(was.runOfShow.rows)) return;
  await tx.delete(beoRunOfShow).where(eq(beoRunOfShow.beoId, beo.id));
  const named = (id: string, index: number) => uuidPattern.test(id) && rows.findIndex((row) => row.id === id) === index;
  if (rows.length)
    await tx.insert(beoRunOfShow).values(rows.map(({ id, ...row }, index) => ({
      ...row, ...(named(id, index) && { id }), beoId: beo.id, eventId: beo.eventId, sortOrder: index, createdBy: actor.userId, updatedBy: actor.userId,
    })));
}

// A new BEO starts with the event's areas as setup and layout areas, and the
// settings' cleanup template as its checklist.
export async function seedParts(
  tx: DbLike,
  actor: { userId: string | null },
  beo: { id: string; eventId: string },
  areaNames: string[],
) {
  const by = { createdBy: actor.userId, updatedBy: actor.userId };
  const defaults = await businessDefaults(tx);
  if (areaNames.length)
    await tx.insert(beoAreas).values(
      (["setup", "layout"] as const).flatMap((kind) =>
        areaNames.map((name, index) => ({
          beoId: beo.id,
          eventId: beo.eventId,
          kind,
          name,
          sortOrder: index,
          ...by,
        })),
      ),
    );
  const items = defaults.cleanupTemplate.flatMap((section) =>
    section.items.map((label) => ({ section: section.section, label })),
  );
  if (items.length)
    await tx.insert(beoChecklistItems).values(
      items.map((item, index) => ({
        beoId: beo.id,
        eventId: beo.eventId,
        ...item,
        sortOrder: index,
        ...by,
      })),
    );
}
