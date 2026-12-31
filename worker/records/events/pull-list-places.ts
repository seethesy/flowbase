import { and, asc, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import type { PullListKey } from "../../../shared/pull-list";
import type { DbLike } from "../../db/client";
import { pullListGroups, pullListLines } from "../../db/schema";

// The order of a pull list: its sections (pull_list_groups), and the lines of
// each section and of the part without one, each with a place. A list nobody has
// arranged has every line in the same place, which reads as alphabetical
// (pullSections in shared/pull-list.ts). The caller holds the pull list
// (ensureList), so two changes to its order wait for each other.

// One of the event's lists: Rentals, Bar or Misc.
export type ListPart = { pullListId: string; list: PullListKey };
const ofList = (table: typeof pullListLines | typeof pullListGroups, { pullListId, list }: ListPart) =>
  and(eq(table.pullListId, pullListId), eq(table.list, list));
const inGroup = (groupId: string | null) => (groupId === null ? isNull(pullListLines.groupId) : eq(pullListLines.groupId, groupId));

export const groupsInOrder = [asc(pullListGroups.position), asc(pullListGroups.createdAt)];

export const groupsOf = (tx: DbLike, part: ListPart) =>
  tx.select({ id: pullListGroups.id, name: pullListGroups.name, position: pullListGroups.position })
    .from(pullListGroups).where(ofList(pullListGroups, part)).orderBy(...groupsInOrder);

// The lines of one section (null: those without one), as they read.
export const linesInGroup = (tx: DbLike, part: ListPart, groupId: string | null) =>
  tx.select({ id: pullListLines.id, position: pullListLines.position }).from(pullListLines)
    .where(and(ofList(pullListLines, part), inGroup(groupId), isNull(pullListLines.archivedAt)))
    .orderBy(asc(pullListLines.position), asc(pullListLines.name), asc(pullListLines.createdAt));

// The place of a section's last line; null when it has none.
export async function lastPlace(tx: DbLike, part: ListPart, groupId: string | null): Promise<number | null> {
  const [row] = await tx.select({ last: max(pullListLines.position) }).from(pullListLines)
    .where(and(ofList(pullListLines, part), inGroup(groupId), isNull(pullListLines.archivedAt)));
  return row.last;
}

// The end of the list, where a line someone adds goes: the end of its last
// section, or of its lines when it has no sections.
export async function endOfList(tx: DbLike, part: ListPart): Promise<{ groupId: string | null; position: number }> {
  const [last] = await tx.select({ id: pullListGroups.id }).from(pullListGroups)
    .where(ofList(pullListGroups, part)).orderBy(desc(pullListGroups.position), desc(pullListGroups.createdAt)).limit(1);
  const groupId = last?.id ?? null;
  return { groupId, position: ((await lastPlace(tx, part, groupId)) ?? -1) + 1 };
}

// Where a line Generate adds goes: after the lines without a section, or among
// them by name while nobody has arranged them.
export async function generatedPlace(tx: DbLike, part: ListPart): Promise<{ groupId: null; position: number }> {
  const last = await lastPlace(tx, part, null);
  return { groupId: null, position: last ? last + 1 : 0 };
}

// Saves an order: each row's place is its index.
export async function savePlaces(tx: DbLike, table: typeof pullListLines | typeof pullListGroups, rows: readonly { id: string; position: number }[]) {
  const moved = rows.filter((row, index) => row.position !== index).map((row) => row.id);
  if (!moved.length) return;
  const order = sql`array[${sql.join(rows.map((row) => sql`${row.id}`), sql`, `)}]::uuid[]`;
  await tx.update(table).set({ position: sql`array_position(${order}, ${table.id}) - 1` }).where(inArray(table.id, moved));
}
