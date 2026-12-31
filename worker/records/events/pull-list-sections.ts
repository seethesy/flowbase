import { and, eq, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { pullGroupTaken, samePullGroupName, type PullGroupInput, type PullLineMove, type PullList, type PullListKey } from "../../../shared/pull-list";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { pullListGroups, pullListLines } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { redrawBeo } from "../beo/beo";
import { lockTabs, requireTab } from "./event-tabs";
import { findVisibleEvent } from "./events";
import { ensureList, findLine, getPullList, lineSnapshot, requireEdit } from "./pull-list";
import { groupsOf, lastPlace, linesInGroup, savePlaces, type ListPart } from "./pull-list-places";

// The sections of an event's pull lists, and where each line goes. The people who
// add and remove lines change them. The event's Pull List card and its BEO's
// editor work on this one set. In the audit log a change of a list's sections is
// on the pull list, as their names in order; a line's move is on the line.

type Group = Awaited<ReturnType<typeof groupsOf>>[number];

const namesOf = (groups: Group[]) => groups.map((group) => group.name);

// `item` among the others: before the one named, or last.
function placed<T extends { id: string }>(others: T[], item: T, before: string | null): T[] {
  const at = others.findIndex((each) => each.id === before);
  return at < 0 ? [...others, item] : [...others.slice(0, at), item, ...others.slice(at)];
}

function requireFree(groups: Group[], name: string) {
  if (groups.some((group) => samePullGroupName(group.name, name))) throw new ApiError(409, "ALREADY_EXISTS", pullGroupTaken(name));
}

// One change to the sections of a list, which is named itself or by one of its
// sections. The event's BEO prints them, so it is made again.
async function changeGroups(db: Db, actor: Actor, eventId: string, target: { list: PullListKey } | { groupId: string },
  change: (tx: DbLike, groups: Group[], part: ListPart) => Promise<void>): Promise<PullList> {
  requireEdit(actor);
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await lockTabs(tx, eventId);
    const { id: pullListId } = await ensureList(tx, actor, eventId);
    const list = "list" in target ? target.list : await listOfGroup(tx, pullListId, target.groupId);
    await requireTab(tx, eventId, list);
    const part = { pullListId, list };
    const before = await groupsOf(tx, part);
    await change(tx, before, part);
    await writeAudit(tx, actor, {
      entityType: "pull_list",
      entityId: pullListId,
      action: "update",
      before: { [`${list}Sections`]: namesOf(before) },
      after: { [`${list}Sections`]: namesOf(await groupsOf(tx, part)) },
    });
    await redrawBeo(tx, eventId);
  });
  return getPullList(db, actor, eventId);
}

async function listOfGroup(tx: DbLike, pullListId: string, groupId: string) {
  const [group] = await tx.select({ list: pullListGroups.list }).from(pullListGroups)
    .where(and(eq(pullListGroups.id, groupId), eq(pullListGroups.pullListId, pullListId)));
  if (!group) throw notFound("Pull list section");
  return group.list as PullListKey;
}

export const addPullGroup = (db: Db, actor: Actor, eventId: string, input: PullGroupInput) =>
  changeGroups(db, actor, eventId, input, async (tx, groups, part) => {
    requireFree(groups, input.name);
    const position = Math.max(-1, ...groups.map((group) => group.position)) + 1;
    await tx.insert(pullListGroups).values({ ...part, name: input.name, position, createdBy: actor.userId, updatedBy: actor.userId });
  });

export const renamePullGroup = (db: Db, actor: Actor, eventId: string, groupId: string, name: string) =>
  changeGroups(db, actor, eventId, { groupId }, async (tx, groups) => {
    requireFree(groups.filter((group) => group.id !== groupId), name);
    await tx.update(pullListGroups).set({ name, updatedBy: actor.userId }).where(eq(pullListGroups.id, groupId));
  });

// Its lines go with it: they are in the section wherever it is.
export const movePullGroup = (db: Db, actor: Actor, eventId: string, groupId: string, before: string | null) =>
  changeGroups(db, actor, eventId, { groupId }, async (tx, groups) => {
    const own = groups.find((group) => group.id === groupId)!;
    await savePlaces(tx, pullListGroups, placed(groups.filter((group) => group !== own), own, before));
  });

// Its lines stay on the list, after the ones without a section.
export const removePullGroup = (db: Db, actor: Actor, eventId: string, groupId: string) =>
  changeGroups(db, actor, eventId, { groupId }, async (tx, _groups, part) => {
    const after = ((await lastPlace(tx, part, null)) ?? -1) + 1;
    await tx.update(pullListLines)
      .set({ groupId: null, position: sql`${pullListLines.position} + ${after}` })
      .where(eq(pullListLines.groupId, groupId));
    await tx.delete(pullListGroups).where(eq(pullListGroups.id, groupId));
  });

// Puts a line in a section of its own list, or among the lines without one:
// before another line there, or last.
export async function movePullLine(db: Db, actor: Actor, eventId: string, lineId: string, input: PullLineMove): Promise<PullList> {
  requireEdit(actor);
  await findVisibleEvent(db, actor, eventId);
  await db.transaction(async (tx) => {
    await lockTabs(tx, eventId);
    const { id: pullListId } = await ensureList(tx, actor, eventId);
    const line = await findLine(tx, eventId, lineId);
    const part = { pullListId, list: line.list as PullListKey };
    const groups = await groupsOf(tx, part);
    if (input.groupId !== null && !groups.some((group) => group.id === input.groupId))
      throw new ApiError(400, "INVALID_REQUEST", "Choose a section of the line's own list.");
    const from = await linesInGroup(tx, part, line.groupId);
    const to = input.groupId === line.groupId ? from : await linesInGroup(tx, part, input.groupId);
    const next = placed(to.filter((each) => each.id !== lineId), { id: lineId, position: line.position }, input.before);
    const at = (groupId: string | null, lines: { id: string }[]) => ({
      ...lineSnapshot(line),
      section: groups.find((group) => group.id === groupId)?.name ?? null,
      place: lines.findIndex((each) => each.id === lineId) + 1,
    });
    const before = at(line.groupId, from), after = at(input.groupId, next);
    if (line.groupId === input.groupId && before.place === after.place) return;
    await tx.update(pullListLines).set({ groupId: input.groupId, updatedBy: actor.userId }).where(eq(pullListLines.id, lineId));
    await savePlaces(tx, pullListLines, next);
    await writeAudit(tx, actor, { entityType: "pull_list_line", entityId: lineId, action: "update", before, after });
    await redrawBeo(tx, eventId);
  });
  return getPullList(db, actor, eventId);
}
