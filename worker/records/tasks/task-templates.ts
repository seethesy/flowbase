import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  templateDueAt,
  templateItemAssignees,
  matchesProductionTemplate,
  type TaskTemplate,
  type TemplateBackfill,
  type taskTemplateInputSchema,
} from "../../../shared/tasks";
import { businessTimeToUtc, businessToday } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { events, allInventoryItems, tasks, taskTemplateItems, taskTemplates, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { findVisibleEvent } from "../events/events";
import { createTasks } from "./tasks";
import { findSop } from "./sops";
import { eventProposalLines, eventsProposalLines } from "../events/pull-list";
import { groupBy } from "../core/paging";
import { salespersonIdsOf } from "../sales/salespeople";

// Task templates: reusable sets of tasks with due dates relative to an
// event. Applying one creates a task per item through the task service, at its
// real due date and for the item's assignee. Each task remembers its item, and
// (event, item) is unique on tasks, so applying again only adds tasks for items
// the event doesn't have yet. A template set to add itself automatically is
// applied when a matching event is booked, when a booked event changes to a
// type it now matches, and by the back-fill to upcoming booked events.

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

async function activeUserIds(db: DbLike, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db.select({ id: users.id }).from(users)
    .where(and(inArray(users.id, ids), eq(users.status, "active"), isNull(users.archivedAt)));
  return new Set(rows.map((row) => row.id));
}

// The automatic templates that match the event as it is now. With fromType,
// only those that didn't match it under that type (a booked event whose type
// changed): the rest already added their tasks, or chose not to.
async function matchingTemplateIds(db: DbLike, eventId: string, fromType?: string) {
  const [event] = await db.select({ eventType: events.eventType }).from(events).where(eq(events.id, eventId));
  if (!event) throw notFound("Event");
  const templates = await db.select().from(taskTemplates)
    .where(and(isNull(taskTemplates.archivedAt), sql`${taskTemplates.autoAdd} <> 'off'`))
    .orderBy(asc(taskTemplates.name));
  if (!templates.length) return [];
  const lines = await eventProposalLines(db, eventId) ?? [];
  return templates
    .filter((template) => matchesProductionTemplate(template, event.eventType, lines))
    .filter((template) => fromType === undefined || !matchesProductionTemplate(template, fromType, lines))
    .map((template) => template.id);
}

// The booked trigger (the production_tasks preparation step): every matching
// template's missing tasks, added by the system.
export async function applyMatchingProductionTemplates(db: DbLike, eventId: string) {
  let created = 0;
  for (const templateId of await matchingTemplateIds(db, eventId))
    created += (await applyTaskTemplate(db, null, templateId, eventId)).createdIds.length;
  return created;
}

// A booked event (in Preparation, or Scheduled when internal) whose type changed gets
// the tasks of templates its new type matches and its old one didn't. Tasks
// already on the event stay whatever the new type.
export async function applyTemplatesForTypeChange(db: DbLike, eventId: string, fromType: string) {
  const [event] = await db.select({ status: events.status, eventType: events.eventType, archivedAt: events.archivedAt })
    .from(events).where(eq(events.id, eventId));
  if (!event || event.archivedAt || event.status !== "preparation") return 0;
  if (event.eventType.trim().toLowerCase() === fromType.trim().toLowerCase()) return 0;
  let created = 0;
  for (const templateId of await matchingTemplateIds(db, eventId, fromType))
    created += (await applyTaskTemplate(db, null, templateId, eventId)).createdIds.length;
  return created;
}

// Upcoming booked events: in Preparation or Scheduled, dated today or later in New
// York time, not archived.
const upcomingBooked = () =>
  and(eq(events.status, "preparation"), isNull(events.archivedAt),
    gte(events.startsAt, businessTimeToUtc(businessToday(), "00:00")));
// Whether matching the template to an event reads the event's proposal lines.
const matchesLines = (template: TemplateRow) => Boolean(template.matchCatalogId || template.matchLineKind);

// The upcoming booked events the template matches, with how many of its items
// each is missing. A fixed number of queries, whatever the number of events.
async function backfillPlan(db: DbLike, templateId: string) {
  const template = await findTemplateRow(db, templateId);
  const items = await itemsOf(db, [template.id]);
  if (template.autoAdd === "off" || !items.length) return [];
  const booked = await db.select({ id: events.id, eventType: events.eventType }).from(events)
    .where(upcomingBooked())
    .orderBy(asc(events.startsAt));
  const lines = matchesLines(template) ? await eventsProposalLines(db, booked.map((event) => event.id)) : new Map<string, never[]>();
  const matched = booked.filter((event) => matchesProductionTemplate(template, event.eventType, lines.get(event.id) ?? []));
  if (!matched.length) return [];
  // One row per (event, item): tasks keep that pair unique.
  const have = groupBy(
    await db.selectDistinct({ eventId: tasks.eventId, itemId: tasks.templateItemId }).from(tasks)
      .where(and(inArray(tasks.eventId, matched.map((event) => event.id)), inArray(tasks.templateItemId, items.map((item) => item.id)))),
    (row) => row.eventId,
  );
  return matched.flatMap((event) => {
    const missing = items.length - (have.get(event.id)?.length ?? 0);
    return missing > 0 ? [{ eventId: event.id, missing }] : [];
  });
}

// What the back-fill would add, without adding anything.
export async function previewTemplateBackfill(db: DbLike, templateId: string): Promise<TemplateBackfill> {
  const plan = await backfillPlan(db, templateId);
  return { events: plan.length, tasks: plan.reduce((sum, entry) => sum + entry.missing, 0) };
}

// Adds the template's missing tasks to every upcoming booked event it matches,
// as the booked trigger does, and answers what it added. Each event is its own
// transaction, so only one event is locked at a time; a run that stops part way
// keeps what it added, and running it again adds only the rest.
export async function backfillTemplate(db: Db, templateId: string): Promise<TemplateBackfill> {
  const result = { events: 0, tasks: 0 };
  for (const { eventId } of await backfillPlan(db, templateId)) {
    const added = await db.transaction((tx) => backfillEvent(tx, templateId, eventId));
    if (!added) continue;
    result.events += 1;
    result.tasks += added;
  }
  return result;
}

// One event of the back-fill. The event may have changed since the plan was
// made, so it is checked again once locked and skipped if it no longer counts.
async function backfillEvent(tx: DbLike, templateId: string, eventId: string) {
  const [event] = await tx.select({ eventType: events.eventType }).from(events)
    .where(and(eq(events.id, eventId), upcomingBooked())).for("update");
  if (!event) return 0;
  const template = await findTemplateRow(tx, templateId);
  const lines = matchesLines(template) ? await eventProposalLines(tx, eventId) ?? [] : [];
  if (template.autoAdd === "off" || !matchesProductionTemplate(template, event.eventType, lines)) return 0;
  return (await applyTaskTemplate(tx, null, templateId, eventId)).createdIds.length;
}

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

// Applies a template to an event in the caller's transaction. actor
// null is the system (automatic tasks); a person must be able to open the
// event. The event row is locked so two applies at once can't both add a task.
// Each task goes to its item's assignee (templateItemAssignees); an item for
// nobody, or whose person left, waits under Needs delegation.
export async function applyTaskTemplate(
  db: DbLike,
  actor: Actor | null,
  templateId: string,
  eventId: string,
): Promise<{ createdIds: string[]; skipped: number }> {
  const template = await findTemplateRow(db, templateId);
  if (actor) await findVisibleEvent(db, actor, eventId);
  const [event] = await db
    .select()
    .from(events)
    .where(and(eq(events.id, eventId), isNull(events.archivedAt)))
    .for("update");
  if (!event) throw notFound("Event");
  const items = await itemsOf(db, [template.id]);
  const done = new Set(
    items.length
      ? (
          await db
            .select({ itemId: tasks.templateItemId })
            .from(tasks)
            .where(
              and(
                eq(tasks.eventId, eventId),
                inArray(
                  tasks.templateItemId,
                  items.map((item) => item.id),
                ),
              ),
            )
        ).map((row) => row.itemId)
      : [],
  );
  const todo = items.filter((item) => !done.has(item.id));
  const salespeople = todo.some((item) => item.assignTo === "salespeople")
    ? await salespersonIdsOf(db, eventId)
    : [];
  const active = await activeUserIds(db, [...new Set([
    ...salespeople,
    ...todo.flatMap((item) => item.assignTo === "person" && item.assigneeId ? [item.assigneeId] : []),
  ])]);
  const createdIds = await createTasks(db, actor, todo.map((item) => ({
    templateItemId: item.id,
    input: {
      title: item.title,
      description: template.sopUrl ? `SOP: ${template.sopUrl}` : "",
      type: item.type,
      status: "todo",
      priority: "normal",
      needsApproval: false,
      dueAt: templateDueAt(event.startsAt, item).toISOString(),
      assigneeIds: templateItemAssignees(item, salespeople, (userId) => active.has(userId)),
      overseerId: null,
      eventId,
      leadId: null,
      clientId: null,
      inventoryItemId: null,
      beoId: null,
      sopId: template.sopId,
      position: item.position,
      checklist: [],
    },
  })));
  return { createdIds, skipped: items.length - createdIds.length };
}
