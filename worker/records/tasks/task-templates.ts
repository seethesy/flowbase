import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  templateDueAt,
  templateItemAssignees,
  matchesProductionTemplate,
  type TaskSuggestions,
  type TaskTemplate,
  type TaskType,
  type taskTemplateInputSchema,
} from "../../../shared/tasks";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { allInventoryItems, tasks, taskTemplateItems, taskTemplates, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { findVisibleEvent } from "../events/events";
import { findSop } from "./sops";
import { eventProposalLines } from "../events/pull-list";
import { salespersonIdsOf } from "../sales/salespeople";

// Task templates: reusable sets of tasks with due dates relative to an
// event. A template never adds its tasks by itself: its Suggest for rule says
// which events it is suggested for, and Generate tasks on the event lists its
// items the event doesn't have yet, which a person ticks and creates
// (create-many.ts). Each task remembers its item, and (event, item) is unique on
// tasks, so an item is never on an event twice.

type TemplateInput = z.output<typeof taskTemplateInputSchema>;
type TemplateRow = typeof taskTemplates.$inferSelect;

async function itemsOf(db: DbLike, templateIds: string[]) {
  if (!templateIds.length) return [];
  return db
    .select()
    .from(taskTemplateItems)
    .where(
      and(
        inArray(taskTemplateItems.templateId, templateIds),
        isNull(taskTemplateItems.archivedAt),
      ),
    )
    .orderBy(asc(taskTemplateItems.sortOrder), asc(taskTemplateItems.createdAt));
}

async function toTemplates(db: DbLike, rows: TemplateRow[]): Promise<TaskTemplate[]> {
  const items = await itemsOf(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    sopUrl: row.sopUrl,
    sopId: row.sopId,
    matchCatalogId: row.matchCatalogId,
    matchLineKind: row.matchLineKind as TaskTemplate["matchLineKind"],
    autoAdd: row.autoAdd,
    autoEventTypes: row.autoEventTypes,
    items: items
      .filter((item) => item.templateId === row.id)
      .map((item) => ({
        id: item.id,
        title: item.title,
        type: item.type,
        offsetDays: item.offsetDays,
        time: item.time,
        position: item.position,
        assignTo: item.assignTo,
        assigneeId: item.assigneeId,
      })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

async function findTemplateRow(db: DbLike, id: string, lock = false) {
  const query = db
    .select()
    .from(taskTemplates)
    .where(and(eq(taskTemplates.id, id), isNull(taskTemplates.archivedAt)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw notFound("Task template");
  return row;
}

export async function listTaskTemplates(db: DbLike) {
  const rows = await db
    .select()
    .from(taskTemplates)
    .where(isNull(taskTemplates.archivedAt))
    .orderBy(asc(taskTemplates.name));
  return toTemplates(db, rows);
}

export async function getTaskTemplate(db: DbLike, id: string) {
  const [template] = await toTemplates(db, [await findTemplateRow(db, id)]);
  return template;
}

// The audit snapshot: the template as the API shows it, without ids and times.
async function snapshot(db: DbLike, id: string) {
  const [row] = await db.select().from(taskTemplates).where(eq(taskTemplates.id, id));
  const [template] = await toTemplates(db, [row]);
  return {
    name: template.name,
    sopUrl: template.sopUrl,
    sopId: template.sopId,
    matchCatalogId: template.matchCatalogId,
    matchLineKind: template.matchLineKind,
    autoAdd: template.autoAdd,
    autoEventTypes: template.autoEventTypes,
    items: template.items.map((item) => ({
      title: item.title,
      type: item.type,
      offsetDays: item.offsetDays,
      time: item.time,
      position: item.position,
      assignTo: item.assignTo,
      assigneeId: item.assigneeId,
    })),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

async function assertUniqueName(db: DbLike, name: string, except?: string) {
  const [clash] = await db
    .select({ id: taskTemplates.id })
    .from(taskTemplates)
    .where(
      and(
        sql`lower(${taskTemplates.name}) = lower(${name})`,
        isNull(taskTemplates.archivedAt),
      ),
    );
  if (clash && clash.id !== except)
    throw new ApiError(409, "ALREADY_EXISTS", "A template with this name already exists.");
}

// Writes the items: given ids update their item, new ones are added, and items
// left out are archived (tasks made from them keep their link).
async function saveItems(
  db: DbLike,
  actor: Actor,
  templateId: string,
  items: TemplateInput["items"],
) {
  const existing = await itemsOf(db, [templateId]);
  const known = new Set(existing.map((item) => item.id));
  const kept = new Set<string>();
  for (const [sortOrder, item] of items.entries()) {
    const values = {
      title: item.title,
      type: item.type,
      offsetDays: item.offsetDays,
      time: item.time,
      position: item.position || null,
      sortOrder,
      assignTo: item.assignTo,
      assigneeId: item.assignTo === "person" ? item.assigneeId : null,
      updatedBy: actor.userId,
    };
    if (item.id && known.has(item.id)) {
      kept.add(item.id);
      await db
        .update(taskTemplateItems)
        .set(values)
        .where(eq(taskTemplateItems.id, item.id));
    } else {
      await db
        .insert(taskTemplateItems)
        .values({ ...values, templateId, createdBy: actor.userId });
    }
  }
  const dropped = existing.filter((item) => !kept.has(item.id)).map((item) => item.id);
  if (dropped.length)
    await db
      .update(taskTemplateItems)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(inArray(taskTemplateItems.id, dropped));
}

export async function createTaskTemplate(
  db: DbLike,
  actor: Actor,
  input: TemplateInput,
) {
  await assertUniqueName(db, input.name);
  if (input.sopId) await findSop(db, input.sopId);
  await validateMatch(db, input);
  await validateAssignees(db, input);
  const [row] = await db
    .insert(taskTemplates)
    .values({
      name: input.name,
      sopUrl: input.sopUrl,
      sopId: input.sopId,
      matchCatalogId: input.matchCatalogId,
      matchLineKind: input.matchLineKind,
      ...autoValues(input),
      createdBy: actor.userId,
      updatedBy: actor.userId,
    })
    .returning();
  await saveItems(db, actor, row.id, input.items);
  await writeAudit(db, actor, {
    entityType: "task_template",
    entityId: row.id,
    action: "create",
    before: null,
    after: await snapshot(db, row.id),
  });
  return row.id;
}

export async function updateTaskTemplate(
  db: DbLike,
  actor: Actor,
  id: string,
  input: TemplateInput,
) {
  await findTemplateRow(db, id, true);
  await assertUniqueName(db, input.name, id);
  if (input.sopId) await findSop(db, input.sopId);
  await validateMatch(db, input);
  await validateAssignees(db, input);
  const before = await snapshot(db, id);
  await db
    .update(taskTemplates)
    .set({ name: input.name, sopUrl: input.sopUrl, sopId: input.sopId, matchCatalogId: input.matchCatalogId, matchLineKind: input.matchLineKind, ...autoValues(input), updatedBy: actor.userId })
    .where(eq(taskTemplates.id, id));
  await saveItems(db, actor, id, input.items);
  await writeAudit(db, actor, {
    entityType: "task_template",
    entityId: id,
    action: "update",
    before,
    after: await snapshot(db, id),
  });
}

async function validateMatch(db: DbLike, input: TemplateInput) {
  if (!input.matchCatalogId) return;
  const [item] = await db.select({ id: allInventoryItems.id, kind: allInventoryItems.kind })
    .from(allInventoryItems).where(and(eq(allInventoryItems.id, input.matchCatalogId), isNull(allInventoryItems.archivedAt)));
  if (!item || item.kind !== "service")
    throw new ApiError(400, "INVALID_MATCH", "Choose an active service offering.");
}

// "These event types" keeps each type once, as typed; the other choices keep none.
function autoValues(input: TemplateInput) {
  const types = input.autoAdd === "types"
    ? input.autoEventTypes.map((type) => type.trim()).filter((type, index, all) =>
      all.findIndex((other) => other.toLowerCase() === type.toLowerCase()) === index)
    : [];
  return { autoAdd: input.autoAdd, autoEventTypes: types };
}

// A named assignee must be active staff when the template is saved.
async function validateAssignees(db: DbLike, input: TemplateInput) {
  const wanted = [...new Set(input.items.flatMap((item) => item.assignTo === "person" && item.assigneeId ? [item.assigneeId] : []))];
  if (!wanted.length) return;
  const found = await activeUserIds(db, wanted);
  if (found.size !== wanted.length)
    throw new ApiError(400, "INVALID_REQUEST", "Assign template tasks to active staff only.");
}

// Active staff among ids, with their names.
async function activeUsers(db: DbLike, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db.select({ id: users.id, name: users.name }).from(users)
    .where(and(inArray(users.id, ids), eq(users.status, "active"), isNull(users.archivedAt)));
  return new Map(rows.map((row) => [row.id, row.name]));
}

async function activeUserIds(db: DbLike, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db.select({ id: users.id }).from(users)
    .where(and(inArray(users.id, ids), eq(users.status, "active"), isNull(users.archivedAt)));
  return new Set(rows.map((row) => row.id));
}

// Whether matching the template to an event reads the event's proposal lines.
const matchesLines = (template: TemplateRow) => Boolean(template.matchCatalogId || template.matchLineKind);

export async function archiveTaskTemplate(db: DbLike, actor: Actor, id: string) {
  await findTemplateRow(db, id, true);
  const before = await snapshot(db, id);
  await db
    .update(taskTemplates)
    .set({ archivedAt: new Date(), updatedBy: actor.userId })
    .where(eq(taskTemplates.id, id));
  await writeAudit(db, actor, {
    entityType: "task_template",
    entityId: id,
    action: "archive",
    before,
    after: await snapshot(db, id),
  });
}

// What the templates suggest for an event (Generate tasks): for each
// template whose Suggest for rule matches the event, its items the event has
// no task for yet, due as the template works it out from the event's date and
// going to the item's assignee (templateItemAssignees: the named person while
// active, or the event's salespeople). The template tasks already on the event,
// archived ones too, are listed apart and never suggested again. A canceled
// event gets no suggestions; a lead isn't an event, so it answers 404.
export async function getTaskSuggestions(db: DbLike, actor: Actor, eventId: string): Promise<TaskSuggestions> {
  const event = await findVisibleEvent(db, actor, eventId);
  const have = await db.select({ taskId: tasks.id, itemId: tasks.templateItemId, title: tasks.title, status: tasks.status,
    archivedAt: tasks.archivedAt, templateName: taskTemplates.name })
    .from(tasks)
    .innerJoin(taskTemplateItems, eq(taskTemplateItems.id, tasks.templateItemId))
    .innerJoin(taskTemplates, eq(taskTemplates.id, taskTemplateItems.templateId))
    .where(eq(tasks.eventId, eventId))
    .orderBy(asc(taskTemplates.name), asc(taskTemplateItems.sortOrder), asc(tasks.createdAt));
  const done = new Set(have.map((row) => row.itemId));
  const alreadyOn = have.map((row) => ({ taskId: row.taskId, templateItemId: row.itemId!, title: row.title,
    templateName: row.templateName, status: row.status, archived: row.archivedAt !== null }));
  const templates = event.status === "canceled" || event.archivedAt ? [] : await db.select().from(taskTemplates)
    .where(and(isNull(taskTemplates.archivedAt), sql`${taskTemplates.autoAdd} <> 'off'`))
    .orderBy(asc(taskTemplates.name));
  const lines = templates.some(matchesLines) ? await eventProposalLines(db, eventId) ?? [] : [];
  const matched = templates.filter((template) => matchesProductionTemplate(template, event.eventType, lines));
  const items = (await itemsOf(db, matched.map((template) => template.id))).filter((item) => !done.has(item.id));
  const salespeople = items.some((item) => item.assignTo === "salespeople") ? await salespersonIdsOf(db, eventId) : [];
  const active = await activeUsers(db, [...new Set([
    ...salespeople,
    ...items.flatMap((item) => item.assignTo === "person" && item.assigneeId ? [item.assigneeId] : []),
  ])]);
  const groups = matched.flatMap((template) => {
    const suggestions = items.filter((item) => item.templateId === template.id).map((item) => ({
      templateItemId: item.id,
      title: item.title,
      notes: template.sopUrl ? `SOP: ${template.sopUrl}` : "",
      type: item.type,
      position: item.position,
      dueAt: event.dateTbd ? null : templateDueAt(event.startsAt, item).toISOString(),
      assignees: templateItemAssignees(item, salespeople, (userId) => active.has(userId))
        .map((userId) => ({ id: userId, name: active.get(userId)! })),
    }));
    return suggestions.length ? [{ templateId: template.id, templateName: template.name, suggestions }] : [];
  });
  return {
    eventId,
    groups,
    alreadyOn,
    count: groups.reduce((sum, group) => sum + group.suggestions.length, 0),
    templates: groups.length,
  };
}

// The template item a create-many row names, with what a task made from it
// takes from its template: the type, position and SOP. Archived items and
// templates are left out (their suggestion is gone).
export async function suggestedItems(db: DbLike, itemIds: string[]) {
  if (!itemIds.length) return new Map<string, { type: TaskType; position: string | null; sopId: string | null }>();
  const rows = await db.select({ id: taskTemplateItems.id, type: taskTemplateItems.type, position: taskTemplateItems.position, sopId: taskTemplates.sopId })
    .from(taskTemplateItems)
    .innerJoin(taskTemplates, eq(taskTemplates.id, taskTemplateItems.templateId))
    .where(and(inArray(taskTemplateItems.id, itemIds), isNull(taskTemplateItems.archivedAt), isNull(taskTemplates.archivedAt)));
  return new Map(rows.map((row) => [row.id, { type: row.type, position: row.position, sopId: row.sopId }]));
}
