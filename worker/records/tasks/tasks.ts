import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { z } from "zod";
import { adminRoles, roleKeysBasedOn, taskManagerRoles, type Actor } from "../../../shared/access";
import { businessDefaultsSchema, defaultBusinessDefaults } from "../../../shared/settings";
import {
  completion,
  DASHBOARD_SECTION_SIZE,
  dueBucket,
  dueBounds,
  NEEDS_DELEGATION_DAYS,
  storedDueAt,
  taskFilterValues,
  taskStatusLabels,
  taskTypeLabels,
  type ChecklistItemUpdate,
  type Task,
  type TaskDashboard,
  type TaskDashboardSection,
  type TaskDueBucket,
  type TaskFilter,
  type TaskPerson,
  type TaskStatus,
  type TaskSummary,
  type TaskType,
  type TaskUpdate,
  type taskInputSchema,
} from "../../../shared/tasks";
import { writeAudit, writeAuditMany } from "../../audit/log";
import type { DbLike } from "../../db/client";
import {
  clients,
  events,
  jobs,
  leads,
  taskAssignees,
  taskManagers,
  taskChecklistItems,
  taskComments,
  tasks,
  settings,
  users,
} from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { approvesEveryTask, can, mayApproveTask, mayManageTask, taskScope } from "../../policy";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { findVisibleClient } from "../sales/clients";
import { findVisibleEvent, visibleEvents } from "../events/events";
import { leadTitle } from "../leads/lead-columns";
import { findVisibleLead, visibleLeads } from "../leads/leads";
import { labelMatches } from "../../../shared/text-search";
import { contains } from "../core/text-search";
import { findItem } from "../inventory/inventory-items";
import { findSop } from "./sops";
import { recordNotesOf, recordNotesSql, writeFirstNoteText } from "../notes/record-notes";
import { groupBy, indexBy, keyset, type Page, type PageRequest, type SortKey } from "../core/paging";

// Task engine. This is the service every module uses to create and
// update tasks; there are no task tables per module. createTask and updateTask
// take the caller's transaction, so a module creates its kitchen, production or
// truck-loading tasks in the same transaction as its own change. actor is null
// when the system creates or changes a task on its own.
//
// Every change writes an audit row (entity "task"), and a change of assignees
// emits task.assigned with the users added and removed, which is how the
// new assignees are notified. Moving to done emits task.completed.

type TaskRow = typeof tasks.$inferSelect;
export type NewTask = z.output<typeof taskInputSchema>;

const assignedTo = (userId: string) =>
  sql`exists (select 1 from ${taskAssignees} where ${taskAssignees.taskId} = ${tasks.id} and ${taskAssignees.userId} = ${userId} and ${taskAssignees.archivedAt} is null)`;
const managedBy = (userId: string) =>
  sql`exists (select 1 from ${taskManagers} where ${taskManagers.taskId} = ${tasks.id} and ${taskManagers.userId} = ${userId} and ${taskManagers.archivedAt} is null)`;
const unassigned = sql`not exists (select 1 from ${taskAssignees} where ${taskAssignees.taskId} = ${tasks.id} and ${taskAssignees.archivedAt} is null)`;

// Tasks this user is assigned to, manages or created (also the calendar's
// "their tasks").
export const involving = (userId: string) =>
  or(eq(tasks.createdBy, userId), managedBy(userId), assignedTo(userId));

// Everyone also sees the open unassigned tasks, so any employee can pick one up.
// Assigned tasks stay limited by taskScope.
export function visibleTasks(actor: Actor): SQL | undefined {
  return taskScope(actor) === "all"
    ? undefined
    : or(
        involving(actor.userId),
        and(unassigned, ne(tasks.status, "done")),
      );
}

// Tasks in one due bucket (shared/tasks.ts dueBucket) as of now.
function dueIn(bucket: TaskDueBucket, now: Date): SQL | undefined {
  const { tomorrow } = dueBounds(now);
  if (bucket === "overdue") return lt(tasks.dueAt, now);
  if (bucket === "today") return and(gte(tasks.dueAt, now), lt(tasks.dueAt, tomorrow));
  return or(isNull(tasks.dueAt), gte(tasks.dueAt, tomorrow));
}

// All tasks' Search box, over what its table shows by default: the
// task, its event (only one the viewer may open), assignees, managers, status,
// type and position. It only narrows what the viewer sees anyway.
function searchWhere(actor: Actor, search: string) {
  const person = (table: typeof taskAssignees | typeof taskManagers) =>
    sql`exists (select 1 from ${table} inner join ${users} on ${users.id} = ${table.userId} where ${table.taskId} = ${tasks.id} and ${table.archivedAt} is null and ${contains(users.name, search)})`;
  const statuses = labelMatches(taskStatusLabels, search);
  const types = labelMatches(taskTypeLabels, search);
  return or(
    contains(tasks.title, search),
    contains(sql`coalesce(${tasks.position}, '')`, search),
    // The task's Company notes; personal notes are never searched.
    contains(recordNotesSql("task", tasks.id), search),
    sql`exists (select 1 from ${events} where ${events.id} = ${tasks.eventId} and ${and(visibleEvents(actor), contains(events.title, search))})`,
    person(taskAssignees),
    person(taskManagers),
    statuses.length ? inArray(tasks.status, statuses) : undefined,
    types.length ? inArray(tasks.type, types) : undefined,
  );
}

// A task list's filters and, on GET /api/tasks, its search.
export type TaskListFilter = TaskFilter & { search?: string };

// The conditions of a task list: visibility, then every given filter.
function listWhere(actor: Actor, filter: TaskListFilter, now: Date) {
  const search = filter.search?.trim();
  return and(
    isNull(tasks.archivedAt),
    visibleTasks(actor),
    filter.mine ? involving(actor.userId) : undefined,
    filter.type ? inArray(tasks.type, taskFilterValues(filter.type) as TaskType[]) : undefined,
    filter.status
      ? inArray(tasks.status, taskFilterValues(filter.status) as TaskStatus[])
      : filter.includeDone
        ? undefined
        : ne(tasks.status, "done"),
    filter.eventId ? inArray(tasks.eventId, taskFilterValues(filter.eventId)) : undefined,
    // A lead's tasks, only for a lead the viewer may open (as the lead itself).
    filter.leadId
      ? and(
          inArray(tasks.leadId, taskFilterValues(filter.leadId)),
          sql`exists (select 1 from ${leads} where ${leads.id} = ${tasks.leadId} and ${visibleLeads(actor) ?? sql`true`})`,
        )
      : undefined,
    // Any of the chosen assignees, or nobody when Unassigned is chosen too.
    filter.assigneeId || filter.unassigned
      ? or(...taskFilterValues(filter.assigneeId).map(assignedTo), filter.unassigned ? unassigned : undefined)
      : undefined,
    filter.overseerId ? or(...taskFilterValues(filter.overseerId).map(managedBy)) : undefined,
    filter.due ? dueIn(filter.due, now) : undefined,
    search ? searchWhere(actor, search) : undefined,
  );
}

async function findTaskRow(
  db: DbLike,
  actor: Actor | null,
  id: string,
  lock = false,
) {
  const query = db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.id, id),
        isNull(tasks.archivedAt),
        actor ? visibleTasks(actor) : undefined,
      ),
    );
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw notFound("Task");
  return row;
}

// The task's Notes card: whoever may open the task reads its Company notes
// (404 otherwise). Whoever may change tasks and manages this one, or is
// assigned to it, writes them.
export async function mayWriteTaskNotes(db: DbLike, actor: Actor, id: string): Promise<boolean> {
  const row = await findTaskRow(db, actor, id);
  if (!can(actor, "tasks.write")) return false;
  if (mayManageTask(actor, { createdBy: row.createdBy, managerIds: await managerIdsOf(db, id) })) return true;
  return (await assigneeIdsOf(db, id)).includes(actor.userId);
}

async function assigneeIdsOf(db: DbLike, taskId: string) {
  const rows = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(and(eq(taskAssignees.taskId, taskId), isNull(taskAssignees.archivedAt)))
    .orderBy(asc(taskAssignees.createdAt), asc(taskAssignees.userId));
  return rows.map((row) => row.userId);
}
async function managerIdsOf(db: DbLike, taskId: string) {
  const rows = await db.select({ userId: taskManagers.userId }).from(taskManagers)
    .where(and(eq(taskManagers.taskId, taskId), isNull(taskManagers.archivedAt)))
    .orderBy(asc(taskManagers.createdAt), asc(taskManagers.userId));
  return rows.map((row) => row.userId);
}

async function defaultManagerIds(db: DbLike) {
  const [stored] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, "defaults"));
  const parsed = businessDefaultsSchema.safeParse(stored?.value);
  const setting = (parsed.success ? parsed.data : defaultBusinessDefaults).defaultTaskManagers;
  if (setting.mode === "people") {
    if (!setting.userIds.length) return [];
    const rows = await db.select({ id: users.id }).from(users).where(and(
      inArray(users.id, setting.userIds), eq(users.status, "active"), inArray(users.role, adminRoles), eq(users.hasAccount, true), isNull(users.archivedAt),
    ));
    return setting.userIds.filter((id) => rows.some((row) => row.id === id));
  }
  const rows = await db.select({ id: users.id }).from(users)
    .where(and(inArray(users.role, adminRoles), eq(users.hasAccount, true), eq(users.status, "active"), isNull(users.archivedAt)));
  return rows.map((row) => row.id);
}

// New assignees and managers must be active staff.
async function assertPeople(db: DbLike, ids: string[]) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return;
  const found = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        inArray(users.id, wanted),
        eq(users.status, "active"),
        isNull(users.archivedAt),
      ),
    );
  if (found.length !== wanted.length)
    throw new ApiError(
      400,
      "INVALID_REQUEST",
      "Assign tasks to active staff only.",
    );
}
async function assertManagers(db: DbLike, ids: string[]) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return;
  const found = await db.select({ id: users.id }).from(users).where(and(inArray(users.id, wanted),
    eq(users.status, "active"), inArray(users.role, roleKeysBasedOn(taskManagerRoles)), eq(users.hasAccount, true), isNull(users.archivedAt)));
  // Admin, Technical, Sales Manager, Salesperson or Marketing accounts.
  if (found.length !== wanted.length) throw new ApiError(400, "INVALID_REQUEST", "Choose active Admin, Technical, Sales Manager, Salesperson or Marketing accounts as managers.");
}

// Linked records must exist, and a person may link only records they can open.
async function assertLinks(
  db: DbLike,
  actor: Actor | null,
  links: { eventId?: string | null; leadId?: string | null; clientId?: string | null; inventoryItemId?: string | null; sopId?: string | null },
) {
  if (links.leadId) {
    if (actor) await findVisibleLead(db, actor, links.leadId);
    else {
      const [row] = await db.select({ id: leads.id }).from(leads).where(eq(leads.id, links.leadId));
      if (!row) throw notFound("Lead");
    }
  }
  if (links.eventId) {
    if (actor) await findVisibleEvent(db, actor, links.eventId);
    else {
      const [row] = await db
        .select({ id: events.id })
        .from(events)
        .where(eq(events.id, links.eventId));
      if (!row) throw notFound("Event");
    }
  }
  if (links.clientId) {
    if (actor) await findVisibleClient(db, actor, links.clientId);
    else {
      const [row] = await db
        .select({ id: clients.id })
        .from(clients)
        .where(eq(clients.id, links.clientId));
      if (!row) throw notFound("Client");
    }
  }
  if (links.inventoryItemId) await findItem(db, links.inventoryItemId);
  if (links.sopId) await findSop(db, links.sopId);
}

// Only people who may delegate assign tasks to, or name as manager, anyone but
// themselves. Already-assigned people may stay.
function assertDelegation(
  actor: Actor | null,
  added: string[],
  managerIds: string[] | undefined,
  currentManagerIds: string[] = [],
  isManager = false,
) {
  if (!actor || can(actor, "tasks.delegate") || isManager) return;
  const others =
    added.some((userId) => userId !== actor.userId) ||
    (managerIds ?? []).some((id) => !currentManagerIds.includes(id) && id !== actor.userId);
  if (others)
    throw new ApiError(
      403,
      "FORBIDDEN",
      "Your role can't assign tasks to other people.",
    );
}

type TaskSnapshot = ReturnType<typeof snapshotOf>;

// The task as an audit snapshot: its fields by API name, assignees and checklist.
function snapshotOf(
  row: TaskRow,
  assigneeIds: string[],
  managerIds: string[],
  checklist: { label: string; done: boolean }[],
) {
  return {
    title: row.title,
    description: row.description,
    type: row.type,
    status: row.status,
    priority: row.priority,
    dueAt: row.dueAt?.toISOString() ?? null,
    dueHasTime: row.dueHasTime,
    assigneeIds: [...assigneeIds].sort(),
    managerIds: [...managerIds].sort(),
    eventId: row.eventId,
    clientId: row.clientId,
    inventoryItemId: row.inventoryItemId,
    beoId: row.beoId,
    sopId: row.sopId,
    position: row.position,
    checklist,
    completedAt: row.completedAt?.toISOString() ?? null,
    completedBy: row.completedBy,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

async function checklistOf(db: DbLike, id: string) {
  const items = await db
    .select()
    .from(taskChecklistItems)
    .where(
      and(
        eq(taskChecklistItems.taskId, id),
        isNull(taskChecklistItems.archivedAt),
      ),
    )
    .orderBy(asc(taskChecklistItems.sortOrder), asc(taskChecklistItems.createdAt));
  return items.map((item) => ({ label: item.label, done: item.doneAt !== null }));
}

// The snapshot's parts are read together, and the row is taken from
// the caller when it already has it.
async function taskSnapshot(db: DbLike, id: string, known?: TaskRow): Promise<TaskSnapshot> {
  const [row, assigneeIds, managerIds, checklist] = await Promise.all([
    known ?? db.select().from(tasks).where(eq(tasks.id, id)).then(([found]) => found),
    assigneeIdsOf(db, id),
    managerIdsOf(db, id),
    checklistOf(db, id),
  ]);
  return snapshotOf(row, assigneeIds, managerIds, checklist);
}

async function emitAssigned(
  db: DbLike,
  actor: Actor | null,
  taskId: string,
  added: string[],
  removed: string[],
) {
  if (!added.length && !removed.length) return;
  await emitDomainEvent(db, {
    name: "task.assigned",
    entityId: taskId,
    data: {
      addedUserIds: added,
      removedUserIds: removed,
      actorId: actor?.userId ?? null,
    },
  });
}

async function emitCompleted(db: DbLike, actor: Actor | null, taskId: string) {
  await emitDomainEvent(db, {
    name: "task.completed",
    entityId: taskId,
    data: { actorId: actor?.userId ?? null },
  });
}

type TaskInput = Omit<NewTask, "sopId" | "notes" | "needsApproval" | "dueHasTime"> & { sopId?: string | null; notes?: string; needsApproval?: boolean; dueHasTime?: boolean };

// Creates a task in the caller's transaction and returns its id.
export async function createTask(db: DbLike, actor: Actor | null, input: TaskInput): Promise<string> {
  return (await createTasks(db, actor, [{ input }]))[0];
}

// Creates tasks in the caller's transaction, each kind of row in one insert, and
// returns their ids in the order given. templateItemId is set only by applying a
// template (task-templates.ts).
export async function createTasks(
  db: DbLike,
  actor: Actor | null,
  entries: { input: TaskInput; templateItemId?: string | null }[],
): Promise<string[]> {
  if (!entries.length) return [];
  const namedManagers = (input: TaskInput) => input.managerIds ?? (input.overseerId ? [input.overseerId] : undefined);
  const defaults = entries.some(({ input }) => !namedManagers(input)) ? await defaultManagerIds(db) : [];
  const by = actor?.userId ?? null;
  const now = new Date();
  const planned = entries.map(({ input, templateItemId = null }) => ({
    id: crypto.randomUUID(), input, templateItemId, managerIds: namedManagers(input) ?? defaults,
  }));
  for (const { input } of planned) assertDelegation(actor, input.assigneeIds, namedManagers(input));
  await assertPeople(db, planned.flatMap(({ input }) => input.assigneeIds));
  if (actor) await assertManagers(db, planned.flatMap(({ managerIds }) => managerIds));
  // Tasks made together mostly link the same records: each set is checked once.
  const links = indexBy(
    planned.map(({ input: { eventId, leadId, clientId, inventoryItemId, sopId } }) => ({ eventId, leadId, clientId, inventoryItemId, sopId })),
    (link) => JSON.stringify(link),
  );
  for (const link of links.values()) await assertLinks(db, actor, link);
  const rows = await db
    .insert(tasks)
    .values(planned.map(({ id, input, templateItemId }) => ({
      id,
      title: input.title,
      description: input.description,
      type: input.type,
      status: input.status,
      priority: input.priority,
      needsApproval: input.needsApproval ?? false,
      dueAt: storedDueAt(input.dueAt ?? null, input.dueHasTime ?? true),
      dueHasTime: input.dueAt ? input.dueHasTime ?? true : true,
      eventId: input.eventId,
      leadId: input.leadId ?? null,
      clientId: input.clientId,
      inventoryItemId: input.inventoryItemId,
      beoId: input.beoId,
      sopId: input.sopId ?? null,
      position: input.position || null,
      templateItemId,
      ...completion(
        { status: "todo", completedAt: null, completedBy: null },
        input.status,
        by,
        now,
      ),
      statusChangedAt: now,
      createdBy: by,
      updatedBy: by,
    })))
    .returning();
  const assignees = planned.flatMap(({ id, input }) => input.assigneeIds.map((userId) => ({ taskId: id, userId, createdBy: by, updatedBy: by })));
  if (assignees.length) await db.insert(taskAssignees).values(assignees);
  const managers = planned.flatMap(({ id, managerIds }) => managerIds.map((userId) => ({ taskId: id, userId, createdBy: by, updatedBy: by })));
  if (managers.length) await db.insert(taskManagers).values(managers);
  const checklist = planned.flatMap(({ id, input }) => input.checklist.map((label, sortOrder) => ({ taskId: id, label, sortOrder, createdBy: by, updatedBy: by })));
  if (checklist.length) await db.insert(taskChecklistItems).values(checklist);
  const rowById = indexBy(rows, (row) => row.id);
  await writeAuditMany(db, actor, planned.map(({ id, input, managerIds }) => ({
    entityType: "task",
    entityId: id,
    action: "create",
    before: null,
    after: snapshotOf(rowById.get(id)!, input.assigneeIds, managerIds, input.checklist.map((label) => ({ label, done: false }))),
  })));
  for (const { id, input } of planned) {
    // Notes typed with a new task are its first Company note.
    await writeFirstNoteText(db, actor, "task", id, input.notes);
    await emitAssigned(db, actor, id, input.assigneeIds, []);
    if (input.status === "done") await emitCompleted(db, actor, id);
  }
  return planned.map(({ id }) => id);
}

const managedFields: (keyof TaskUpdate)[] = [
  "title",
  "description",
  "type",
  "priority",
  "needsApproval",
  "dueAt",
  "dueHasTime",
  "assigneeIds",
  "overseerId",
  "managerIds",
  "eventId",
  "leadId",
  "clientId",
  "inventoryItemId",
  "beoId",
  "sopId",
  "position",
];

// Updates a task in the caller's transaction. Anyone who can see the task may
// change its status; its other fields need mayManageTask.
export async function updateTask(
  db: DbLike,
  actor: Actor | null,
  id: string,
  patch: TaskUpdate,
) {
  const row = await findTaskRow(db, actor, id, true);
  const changing = managedFields.filter((key) => patch[key] !== undefined);
  // The audit's "before" is read once, and its managers and assignees
  // answer the access checks.
  const before = await taskSnapshot(db, id, row);
  const currentManagers = before.managerIds;
  if (actor && changing.length && !mayManageTask(actor, { createdBy: row.createdBy, managerIds: currentManagers })) throw forbidden();
  const current = before.assigneeIds;
  const next = patch.assigneeIds ?? current;
  const added = next.filter((userId) => !current.includes(userId));
  const removed = current.filter((userId) => !next.includes(userId));
  const nextManagers = patch.managerIds ?? (patch.overseerId !== undefined ? (patch.overseerId ? [patch.overseerId] : []) : currentManagers);
  const addedManagers = nextManagers.filter((userId) => !currentManagers.includes(userId));
  const removedManagers = currentManagers.filter((userId) => !nextManagers.includes(userId));
  assertDelegation(actor, added, nextManagers, currentManagers, currentManagers.includes(actor?.userId ?? ""));
  await assertPeople(db, [
    ...added,
  ]);
  if (actor && (patch.managerIds !== undefined || patch.overseerId !== undefined)) await assertManagers(db, nextManagers);
  await assertLinks(db, actor, {
    eventId: patch.eventId !== row.eventId ? patch.eventId : undefined,
    leadId: patch.leadId !== row.leadId ? patch.leadId : undefined,
    clientId: patch.clientId !== row.clientId ? patch.clientId : undefined,
    inventoryItemId:
      patch.inventoryItemId !== row.inventoryItemId
        ? patch.inventoryItemId
        : undefined,
    sopId: patch.sopId !== row.sopId ? patch.sopId : undefined,
  });
  // A "needs approval" task its assignee finishes waits in
  // awaiting_approval; only one of its managers (or an Admin) approves it into
  // done or sends it back.
  const approver = !actor || mayApproveTask(actor, currentManagers);
  const needsApproval = patch.needsApproval ?? row.needsApproval;
  let status = patch.status;
  if (status !== undefined && row.status === "awaiting_approval" && status !== "awaiting_approval" && !approver)
    throw new ApiError(403, "APPROVAL_REQUIRED", "Only a manager of this task can approve it.");
  if (status === "done" && needsApproval && row.status !== "done" && row.status !== "awaiting_approval" && !approver)
    status = "awaiting_approval";
  const by = actor?.userId ?? null;
  const now = new Date();
  const fields = {
    title: patch.title,
    description: patch.description,
    type: patch.type,
    status,
    needsApproval: patch.needsApproval,
    priority: patch.priority,
    eventId: patch.eventId,
    leadId: patch.leadId,
    clientId: patch.clientId,
    inventoryItemId: patch.inventoryItemId,
    beoId: patch.beoId,
    sopId: patch.sopId,
    position: patch.position === undefined ? undefined : patch.position || null,
  };
  const [updated] = await db
    .update(tasks)
    .set({
      // Drizzle leaves undefined fields unchanged.
      ...fields,
      // A new due has a time unless the patch says otherwise; dueHasTime
      // alone turns the current due into a date-only one or back.
      ...(patch.dueAt !== undefined && {
        dueAt: storedDueAt(patch.dueAt, patch.dueHasTime ?? true),
        dueHasTime: patch.dueAt ? patch.dueHasTime ?? true : true,
      }),
      ...(patch.dueAt === undefined && patch.dueHasTime !== undefined && row.dueAt && {
        dueAt: storedDueAt(row.dueAt.toISOString(), patch.dueHasTime),
        dueHasTime: patch.dueHasTime,
      }),
      ...(status !== undefined && completion(row, status, by, now)),
      ...(status !== undefined && status !== row.status && { statusChangedAt: now }),
      updatedBy: by,
    })
    .where(eq(tasks.id, id))
    .returning();
  if (removed.length)
    await db
      .update(taskAssignees)
      .set({ archivedAt: now, updatedBy: by })
      .where(
        and(
          eq(taskAssignees.taskId, id),
          inArray(taskAssignees.userId, removed),
          isNull(taskAssignees.archivedAt),
        ),
      );
  if (added.length)
    await db.insert(taskAssignees).values(
      added.map((userId) => ({ taskId: id, userId, createdBy: by, updatedBy: by })),
    );
  if (removedManagers.length)
    await db.update(taskManagers).set({ archivedAt: now, updatedBy: by }).where(and(
      eq(taskManagers.taskId, id), inArray(taskManagers.userId, removedManagers), isNull(taskManagers.archivedAt),
    ));
  if (addedManagers.length)
    await db.insert(taskManagers).values(addedManagers.map((userId) => ({
      taskId: id, userId, createdBy: by, updatedBy: by,
    })));
  // The "after" is the updated row with the people just written; the
  // checklist is unchanged.
  await writeAudit(db, actor, {
    entityType: "task",
    entityId: id,
    action: "update",
    before,
    after: snapshotOf(updated, [...new Set(next)], [...new Set(nextManagers)], before.checklist),
  });
  await emitAssigned(db, actor, id, added, removed);
  if (status === "done" && row.status !== "done")
    await emitCompleted(db, actor, id);
}

// Pick up joins the current assignees; Drop removes only the caller.
export async function claimTask(
  db: DbLike,
  actor: Actor,
  id: string,
  _options: { unassignedOnly?: boolean } = {},
) {
  void _options; // Accepted for older clients; joining no longer needs this guard.
  // The row is locked, so two pickers run one after the other and the second
  // sees the first one's assignee.
  const row = await findTaskRow(db, actor, id, true);
  if (row.status === "done")
    throw new ApiError(409, "TASK_DONE", "This task is already done.");
  const before = await taskSnapshot(db, id, row);
  if (before.assigneeIds.includes(actor.userId)) return;
  await assertPeople(db, [actor.userId]);
  await db.insert(taskAssignees).values({
    taskId: id,
    userId: actor.userId,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  });
  await db.update(tasks).set({ updatedBy: actor.userId }).where(eq(tasks.id, id));
  await writeAudit(db, actor, {
    entityType: "task",
    entityId: id,
    action: "update",
    before,
    after: { ...before, assigneeIds: [...before.assigneeIds, actor.userId].sort() },
  });
  await emitAssigned(db, actor, id, [actor.userId], []);
}

export async function dropTask(db: DbLike, actor: Actor, id: string) {
  const row = await findTaskRow(db, actor, id, true);
  const before = await taskSnapshot(db, id, row);
  if (!before.assigneeIds.includes(actor.userId)) return;
  await db.update(taskAssignees).set({ archivedAt: new Date(), updatedBy: actor.userId })
    .where(and(eq(taskAssignees.taskId, id), eq(taskAssignees.userId, actor.userId), isNull(taskAssignees.archivedAt)));
  await db.update(tasks).set({ updatedBy: actor.userId }).where(eq(tasks.id, id));
  await writeAudit(db, actor, { entityType: "task", entityId: id, action: "update", before,
    after: { ...before, assigneeIds: before.assigneeIds.filter((userId) => userId !== actor.userId) } });
  await emitAssigned(db, actor, id, [], [actor.userId]);
}

export async function taskAssignments(db: DbLike, actor: Actor, id: string) {
  await findTaskRow(db, actor, id);
  const rows = await db.select().from(taskAssignees).where(eq(taskAssignees.taskId, id));
  const person = await peopleOf(db, rows.flatMap((row) => [row.userId, row.createdBy, row.updatedBy]));
  return rows.flatMap((row) => [
    { id: `${row.id}:added`, user: person(row.userId)!, action: "added" as const,
      actor: person(row.createdBy), at: row.createdAt.toISOString() },
    ...(row.archivedAt ? [{ id: `${row.id}:removed`, user: person(row.userId)!, action: "removed" as const,
      actor: person(row.updatedBy), at: row.archivedAt.toISOString() }] : []),
  ]).sort((a, b) => a.at.localeCompare(b.at));
}

// Archives a task (it leaves every list). Needs mayManageTask.
export async function setTaskArchived(db: DbLike, actor: Actor, id: string, archived: boolean) {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.id, id), visibleTasks(actor))).for("update");
  if (!row) throw notFound("Task");
  // One snapshot read; its managers answer the access check.
  const before = await taskSnapshot(db, id, row);
  if (!mayManageTask(actor, { createdBy: row.createdBy, managerIds: before.managerIds })) throw forbidden();
  if (Boolean(row.archivedAt) === archived) return { id, archived };
  const archivedAt = archived ? new Date() : null;
  await db
    .update(tasks)
    .set({ archivedAt, updatedBy: actor.userId })
    .where(eq(tasks.id, id));
  await writeAudit(db, actor, {
    entityType: "task",
    entityId: id,
    action: archived ? "archive" : "restore",
    before,
    after: { ...before, archivedAt: archivedAt?.toISOString() ?? null },
  });
  return { id, archived };
}

// Archives (or restores) many tasks in one request and one transaction,
// for a table's Delete and its Undo. A task this person may not change, or can't
// see, is skipped with the reason; the rest are changed together.
export async function setTasksArchived(db: DbLike, actor: Actor, ids: string[], archived: boolean) {
  const wanted = [...new Set(ids)];
  const rows = await db.select().from(tasks)
    .where(and(inArray(tasks.id, wanted), visibleTasks(actor))).orderBy(asc(tasks.id)).for("update");
  const byId = new Map(rows.map((row) => [row.id, row]));
  const [assignees, managers, checklist] = await Promise.all([
    rows.length
      ? db.select({ taskId: taskAssignees.taskId, userId: taskAssignees.userId }).from(taskAssignees)
        .where(and(inArray(taskAssignees.taskId, rows.map((row) => row.id)), isNull(taskAssignees.archivedAt)))
      : [],
    rows.length
      ? db.select({ taskId: taskManagers.taskId, userId: taskManagers.userId }).from(taskManagers)
        .where(and(inArray(taskManagers.taskId, rows.map((row) => row.id)), isNull(taskManagers.archivedAt)))
      : [],
    rows.length
      ? db.select().from(taskChecklistItems)
        .where(and(inArray(taskChecklistItems.taskId, rows.map((row) => row.id)), isNull(taskChecklistItems.archivedAt)))
        .orderBy(asc(taskChecklistItems.sortOrder), asc(taskChecklistItems.createdAt))
      : [],
  ]);
  const of = <T extends { taskId: string }>(list: T[], id: string) => list.filter((entry) => entry.taskId === id);
  const done: string[] = [];
  const skipped: { id: string; name: string; reason: string }[] = [];
  const changing: { row: TaskRow; before: TaskSnapshot }[] = [];
  for (const id of wanted) {
    const row = byId.get(id);
    if (!row) {
      skipped.push({ id, name: "A task", reason: "was not found." });
      continue;
    }
    const managerIds = of(managers, id).map((entry) => entry.userId);
    if (!mayManageTask(actor, { createdBy: row.createdBy, managerIds })) {
      skipped.push({ id, name: row.title, reason: "can be deleted only by its creator or a manager." });
      continue;
    }
    done.push(id);
    if (Boolean(row.archivedAt) === archived) continue;
    changing.push({
      row,
      before: snapshotOf(row, of(assignees, id).map((entry) => entry.userId), managerIds,
        of(checklist, id).map((item) => ({ label: item.label, done: item.doneAt !== null }))),
    });
  }
  if (changing.length) {
    const archivedAt = archived ? new Date() : null;
    await db.update(tasks).set({ archivedAt, updatedBy: actor.userId })
      .where(inArray(tasks.id, changing.map(({ row }) => row.id)));
    await writeAuditMany(db, actor, changing.map(({ row, before }) => ({
      entityType: "task" as const,
      entityId: row.id,
      action: archived ? ("archive" as const) : ("restore" as const),
      before,
      after: { ...before, archivedAt: archivedAt?.toISOString() ?? null },
    })));
  }
  return { done, skipped, eventIds: [...new Set(changing.flatMap(({ row }) => (row.eventId ? [row.eventId] : [])))] };
}
export const archiveTask = (db: DbLike, actor: Actor | null, id: string) => {
  if (actor) return setTaskArchived(db, actor, id, true);
  return (async () => {
    await findTaskRow(db, null, id, true);
    const before = await taskSnapshot(db, id);
    await db.update(tasks).set({ archivedAt: new Date(), updatedBy: null }).where(eq(tasks.id, id));
    await writeAudit(db, null, { entityType: "task", entityId: id, action: "archive", before, after: await taskSnapshot(db, id) });
    return { id, archived: true };
  })();
};

// Checklist items: anyone who can see the task works its checklist. Each change
// is audited as a change of the task's checklist.
async function changeChecklist(
  db: DbLike,
  actor: Actor | null,
  taskId: string,
  change: () => Promise<void>,
) {
  await findTaskRow(db, actor, taskId, true);
  const before = await taskSnapshot(db, taskId);
  await change();
  await db
    .update(tasks)
    .set({ updatedBy: actor?.userId ?? null })
    .where(eq(tasks.id, taskId));
  await writeAudit(db, actor, {
    entityType: "task",
    entityId: taskId,
    action: "update",
    before,
    after: await taskSnapshot(db, taskId),
  });
}

async function findChecklistItem(db: DbLike, taskId: string, itemId: string) {
  const [item] = await db
    .select()
    .from(taskChecklistItems)
    .where(
      and(
        eq(taskChecklistItems.id, itemId),
        eq(taskChecklistItems.taskId, taskId),
        isNull(taskChecklistItems.archivedAt),
      ),
    );
  if (!item) throw notFound("Checklist item");
  return item;
}

export function addChecklistItem(
  db: DbLike,
  actor: Actor | null,
  taskId: string,
  label: string,
) {
  return changeChecklist(db, actor, taskId, async () => {
    const [{ last }] = await db
      .select({ last: sql<number | null>`max(${taskChecklistItems.sortOrder})` })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, taskId));
    await db.insert(taskChecklistItems).values({
      taskId,
      label,
      sortOrder: (last ?? -1) + 1,
      createdBy: actor?.userId ?? null,
      updatedBy: actor?.userId ?? null,
    });
  });
}

export function updateChecklistItem(
  db: DbLike,
  actor: Actor | null,
  taskId: string,
  itemId: string,
  patch: ChecklistItemUpdate,
) {
  return changeChecklist(db, actor, taskId, async () => {
    const item = await findChecklistItem(db, taskId, itemId);
    const by = actor?.userId ?? null;
    const done =
      patch.done === undefined || patch.done === (item.doneAt !== null)
        ? {}
        : patch.done
          ? { doneAt: new Date(), doneBy: by }
          : { doneAt: null, doneBy: null };
    await db
      .update(taskChecklistItems)
      .set({
        ...(patch.label !== undefined && { label: patch.label }),
        ...done,
        updatedBy: by,
      })
      .where(eq(taskChecklistItems.id, itemId));
  });
}

export function archiveChecklistItem(
  db: DbLike,
  actor: Actor | null,
  taskId: string,
  itemId: string,
) {
  return changeChecklist(db, actor, taskId, async () => {
    await findChecklistItem(db, taskId, itemId);
    await db
      .update(taskChecklistItems)
      .set({ archivedAt: new Date(), updatedBy: actor?.userId ?? null })
      .where(eq(taskChecklistItems.id, itemId));
  });
}

// Comments are append-only; each is audited as a task_comment create.
export async function addComment(
  db: DbLike,
  actor: Actor,
  taskId: string,
  body: string,
) {
  await findTaskRow(db, actor, taskId);
  const [row] = await db
    .insert(taskComments)
    .values({ taskId, body, createdBy: actor.userId, updatedBy: actor.userId })
    .returning();
  await writeAudit(db, actor, {
    entityType: "task_comment",
    entityId: row.id,
    action: "create",
    before: null,
    after: { taskId, body },
  });
}

// Display names for user ids; an unknown id stands in for its own name.
async function peopleOf(db: DbLike, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  const rows = wanted.length
    ? await db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(inArray(users.id, wanted))
    : [];
  const names = new Map(rows.map((row) => [row.id, row.name || row.email]));
  return (id: string | null): TaskPerson | null =>
    id === null ? null : { id, name: names.get(id) ?? id };
}

async function toSummaries(
  db: DbLike,
  actor: Actor,
  rows: TaskRow[],
): Promise<TaskSummary[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const assigned = await db
    .select({ taskId: taskAssignees.taskId, userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(and(inArray(taskAssignees.taskId, ids), isNull(taskAssignees.archivedAt)))
    .orderBy(asc(taskAssignees.createdAt), asc(taskAssignees.userId));
  const managers = await db.select({ taskId: taskManagers.taskId, userId: taskManagers.userId })
    .from(taskManagers)
    .where(and(inArray(taskManagers.taskId, ids), isNull(taskManagers.archivedAt)))
    .orderBy(asc(taskManagers.createdAt), asc(taskManagers.userId));
  const counts = await db
    .select({
      taskId: taskChecklistItems.taskId,
      total: sql<number>`count(*)::int`,
      done: sql<number>`count(${taskChecklistItems.doneAt})::int`,
    })
    .from(taskChecklistItems)
    .where(
      and(
        inArray(taskChecklistItems.taskId, ids),
        isNull(taskChecklistItems.archivedAt),
      ),
    )
    .groupBy(taskChecklistItems.taskId);
  const eventIds = [
    ...new Set(rows.flatMap((row) => (row.eventId ? [row.eventId] : []))),
  ];
  const titles = new Map(
    eventIds.length
      ? (
          await db
            .select({ id: events.id, title: events.title, startsAt: events.startsAt, dateTbd: events.dateTbd })
            .from(events)
            .where(and(inArray(events.id, eventIds), visibleEvents(actor)))
        ).map((row) => [row.id, row])
      : [],
  );
  const leadIds = [...new Set(rows.flatMap((row) => (row.leadId ? [row.leadId] : [])))];
  const leadTitles = new Map(
    leadIds.length
      ? (await db.select({ id: leads.id, eventName: leads.eventName, name: leads.name }).from(leads)
          .where(and(inArray(leads.id, leadIds), visibleLeads(actor)))).map((row) => [row.id, leadTitle(row.eventName, row.name)])
      : [],
  );
  const person = await peopleOf(db, [
    ...assigned.map((row) => row.userId),
    ...managers.map((row) => row.userId),
    ...rows.flatMap((row) => [row.createdBy, row.completedBy]),
  ]);
  const assignedBy = groupBy(assigned, (a) => a.taskId);
  const managersBy = groupBy(managers, (m) => m.taskId);
  const countBy = indexBy(counts, (c) => c.taskId);
  return rows.map((row) => {
    const tally = countBy.get(row.id);
    return {
      id: row.id,
      title: row.title,
      type: row.type,
      status: row.status,
      priority: row.priority,
      needsApproval: row.needsApproval,
      dueAt: row.dueAt?.toISOString() ?? null,
      dueHasTime: row.dueHasTime,
      assignees: (assignedBy.get(row.id) ?? []).map((a) => person(a.userId)!),
      overseer: (managersBy.get(row.id) ?? []).map((m) => person(m.userId)!),
      managers: (managersBy.get(row.id) ?? []).map((m) => person(m.userId)!),
      creator: person(row.createdBy),
      eventId: row.eventId,
      eventTitle: row.eventId ? (titles.get(row.eventId)?.title ?? null) : null,
      eventDate: eventDateOf(row.eventId ? titles.get(row.eventId) : undefined),
      leadId: row.leadId,
      leadTitle: row.leadId ? (leadTitles.get(row.leadId) ?? null) : null,
      clientId: row.clientId,
      inventoryItemId: row.inventoryItemId,
      beoId: row.beoId,
      sopId: row.sopId,
      position: row.position,
      templateItemId: row.templateItemId,
      checklistDone: tally?.done ?? 0,
      checklistTotal: tally?.total ?? 0,
      completedAt: row.completedAt?.toISOString() ?? null,
      completedBy: person(row.completedBy),
      statusChangedAt: (row.statusChangedAt ?? row.createdAt).toISOString(),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

// The event's business date (YYYY-MM-DD), or null with no date yet.
function eventDateOf(event: { startsAt: Date; dateTbd: boolean } | undefined) {
  return event && !event.dateTbd ? utcToBusinessTime(event.startsAt).date : null;
}

// Summaries of the given tasks the actor can see, in the given order.
export async function getTaskSummaries(db: DbLike, actor: Actor, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(tasks)
    .where(and(inArray(tasks.id, ids), isNull(tasks.archivedAt), visibleTasks(actor)));
  const byId = indexBy(rows, (row) => row.id);
  return toSummaries(
    db,
    actor,
    ids.flatMap((id) => byId.get(id) ?? []),
  );
}

export async function getTask(db: DbLike, actor: Actor, id: string): Promise<Task> {
  const row = await findTaskRow(db, actor, id);
  const [summary] = await toSummaries(db, actor, [row]);
  const checklist = await db
    .select()
    .from(taskChecklistItems)
    .where(
      and(eq(taskChecklistItems.taskId, id), isNull(taskChecklistItems.archivedAt)),
    )
    .orderBy(asc(taskChecklistItems.sortOrder), asc(taskChecklistItems.createdAt));
  const comments = await db
    .select()
    .from(taskComments)
    .where(and(eq(taskComments.taskId, id), isNull(taskComments.archivedAt)))
    .orderBy(asc(taskComments.createdAt));
  const person = await peopleOf(db, [
    ...checklist.map((item) => item.doneBy),
    ...comments.map((comment) => comment.createdBy),
  ]);
  return {
    ...summary,
    description: row.description,
    // The Company notes as one text, for the screens that only read them;
    // they are written on the task's Notes card.
    notes: await recordNotesOf(db, "task", id),
    checklist: checklist.map((item) => ({
      id: item.id,
      label: item.label,
      done: item.doneAt !== null,
      doneAt: item.doneAt?.toISOString() ?? null,
      doneBy: person(item.doneBy),
    })),
    comments: comments.map((comment) => ({
      id: comment.id,
      body: comment.body,
      author: person(comment.createdBy),
      createdAt: comment.createdAt.toISOString(),
    })),
    canManage: mayManageTask(actor, { createdBy: row.createdBy, managerIds: summary.managers.map((m) => m.id) }),
  };
}

// A task with no due date sorts after every dated one.
const NO_DUE_DATE = new Date("9999-12-31T00:00:00.000Z");
export type TaskListOrder = "newest" | "due";

// Every task the actor can see, whichever module created it, newest first,
// or with order "due" (Team tasks) soonest due first, so overdue tasks
// lead and tasks with no due date come last.
// Without mine=true this is the communal list: FT+ see every task;
// everyone else sees the tasks they're on plus the open unassigned ones,
// which they can pick up.
export async function listTasksPage(
  db: DbLike,
  actor: Actor,
  filter: TaskListFilter,
  page: PageRequest = {},
  now = new Date(),
  order: TaskListOrder = "newest",
): Promise<Page<TaskSummary>> {
  const newest: SortKey<TaskRow>[] = [
    { column: tasks.createdAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
    { column: tasks.id, type: "uuid", desc: true, of: (row) => row.id },
  ];
  const paging = keyset<TaskRow>(
    order === "due"
      ? [{ column: sql`coalesce(${tasks.dueAt}, ${NO_DUE_DATE.toISOString()}::timestamptz)`, type: "timestamp", of: (row) => row.dueAt ?? NO_DUE_DATE }, ...newest]
      : newest,
    page,
  );
  const rows = await db
    .select()
    .from(tasks)
    .where(and(listWhere(actor, filter, now), paging.where))
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) => toSummaries(db, actor, kept));
}

// One dashboard section: how many tasks match, and the soonest-due of them.
async function section(
  db: DbLike,
  actor: Actor,
  where: SQL | undefined,
  now: Date,
): Promise<TaskDashboardSection> {
  const [{ total }] = await db.select({ total: count() }).from(tasks).where(where);
  const rows = await db
    .select()
    .from(tasks)
    .where(where)
    .orderBy(sql`${tasks.dueAt} asc nulls last`, asc(tasks.createdAt), asc(tasks.id))
    .limit(DASHBOARD_SECTION_SIZE);
  return { count: total, tasks: (await toSummaries(db, actor, rows)).map((task) => ({
    ...task, dueBucket: dueBucket(task.dueAt, now),
  })) };
}

// Unassigned open tasks that need someone: those on events that
// start between today and NEEDS_DELEGATION_DAYS from now (business dates), and
// those on no event that are due by then or have no due date. Archived and lost
// events don't count.
function needsDelegationWhere(now: Date) {
  const today = utcToBusinessTime(now).date;
  const from = businessTimeToUtc(today, "00:00");
  const until = businessTimeToUtc(addLocalDays(today, NEEDS_DELEGATION_DAYS + 1), "00:00");
  return and(
    unassigned,
    or(
      sql`exists (select 1 from ${events} where ${events.id} = ${tasks.eventId} and ${events.archivedAt} is null and ${events.status} <> 'canceled' and ${events.startsAt} >= ${from.toISOString()}::timestamptz and ${events.startsAt} < ${until.toISOString()}::timestamptz)`,
      and(isNull(tasks.eventId), or(isNull(tasks.dueAt), lte(tasks.dueAt, until))),
    ),
  );
}

// What the dashboard keeps: a completed task leaves it after the days in Company
// Settings ("Hide Completed Tasks After N Days").
async function keptOnDashboard(db: DbLike, now: Date) {
  const [setting] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, "defaults"));
  const parsed = businessDefaultsSchema.safeParse(setting?.value ?? {});
  const hideDays = parsed.success ? parsed.data.hideCompletedTasksAfterDays : defaultBusinessDefaults.hideCompletedTasksAfterDays;
  return or(ne(tasks.status, "done"), gte(tasks.completedAt, new Date(now.getTime() - hideDays * 86_400_000)));
}

// The dashboard's All Tasks with a manager chosen: what that person manages, out
// of every task the actor may see.
export async function managerDashboardTasks(
  db: DbLike,
  actor: Actor,
  managerId: string,
  now = new Date(),
): Promise<TaskDashboardSection> {
  const keep = await keptOnDashboard(db, now);
  return section(db, actor, and(listWhere(actor, { overseerId: managerId, includeDone: "true" }, now), keep), now);
}

// The task dashboard: the actor's own open tasks by when they're due,
// the open tasks they manage, and for managers "Needs delegation". Each count
// matches the task list with the same filters: mine=true&assigneeId=<me>&
// due=<bucket>, mine=true&overseerId=<me>, and unassigned=true for Needs
// delegation, which also keeps to the next 14 days.
export async function taskDashboard(
  db: DbLike,
  actor: Actor,
  now = new Date(),
): Promise<TaskDashboard> {
  const keep = await keptOnDashboard(db, now);
  const mine = (due: TaskDueBucket) =>
    section(
      db,
      actor,
      and(listWhere(actor, { mine: "true", assigneeId: actor.userId, due, includeDone: "true" }, now), keep),
      now,
    );
  return {
    all: await section(db, actor, and(listWhere(actor, { includeDone: "true" }, now), keep), now),
    mine: await section(db, actor, and(listWhere(actor, { assigneeId: actor.userId, includeDone: "true" }, now), keep), now),
    managing: await section(db, actor, and(listWhere(actor, { overseerId: actor.userId, includeDone: "true" }, now), keep), now),
    overdue: await mine("overdue"),
    today: await mine("today"),
    upcoming: await mine("upcoming"),
    overseeing: await section(
      db,
      actor,
      and(listWhere(actor, { mine: "true", overseerId: actor.userId, includeDone: "true" }, now), keep),
      now,
    ),
    needsApproval: await section(
      db,
      actor,
      listWhere(actor, approvesEveryTask(actor) ? { status: "awaiting_approval" } : { status: "awaiting_approval", overseerId: actor.userId }, now),
      now,
    ),
    needsDelegation: can(actor, "tasks.triage")
      ? await section(
          db,
          actor,
          and(
            listWhere(actor, { unassigned: "true" }, now),
            needsDelegationWhere(now),
          ),
          now,
        )
      : null,
  };
}

// How far back the due-task scan looks; a task further overdue than this when the
// scan first sees it (e.g. after an outage) is not announced.
const DUE_LOOKBACK_MS = 7 * 24 * 60 * 60_000;

// Emits task.due once for each open task whose due time has passed (the
// "task due" trigger). One statement per cron run: the key names the task and
// its due time, so a repeated scan adds nothing, and moving the due time later
// announces it again when the new time comes.
export async function emitDueTaskEvents(db: DbLike, now = new Date()) {
  const since = new Date(now.getTime() - DUE_LOOKBACK_MS);
  const result = await db.execute(sql`
    insert into ${jobs} (type, payload, idempotency_key, run_at)
    select 'event:task.due',
      jsonb_build_object('entityId', ${tasks.id}::text),
      'event:task.due:' || ${tasks.id}::text || ':' || floor(extract(epoch from ${tasks.dueAt}) * 1000)::bigint::text,
      ${now.toISOString()}::timestamptz
    from ${tasks}
    where ${tasks.archivedAt} is null
      and ${tasks.status} <> 'done'
      and ${tasks.dueAt} <= ${now.toISOString()}::timestamptz
      and ${tasks.dueAt} > ${since.toISOString()}::timestamptz
    on conflict (idempotency_key) do nothing`);
  return (result as unknown as { count?: number }).count ?? 0;
}

// How long before its due time a task counts as due soon.
export const DUE_SOON_MS = 24 * 60 * 60_000;

// Emits task.due_soon once for each open, assigned task that will be due within
// DUE_SOON_MS, keyed like task.due so a repeated scan adds nothing and a new due
// time is announced again.
export async function emitDueSoonTaskEvents(db: DbLike, now = new Date()) {
  const until = new Date(now.getTime() + DUE_SOON_MS);
  const result = await db.execute(sql`
    insert into ${jobs} (type, payload, idempotency_key, run_at)
    select 'event:task.due_soon',
      jsonb_build_object('entityId', ${tasks.id}::text),
      'event:task.due_soon:' || ${tasks.id}::text || ':' || floor(extract(epoch from ${tasks.dueAt}) * 1000)::bigint::text,
      ${now.toISOString()}::timestamptz
    from ${tasks}
    where ${tasks.archivedAt} is null
      and ${tasks.status} <> 'done'
      and ${tasks.dueAt} > ${now.toISOString()}::timestamptz
      and ${tasks.dueAt} <= ${until.toISOString()}::timestamptz
      and exists (select 1 from ${taskAssignees} where ${taskAssignees.taskId} = ${tasks.id} and ${taskAssignees.archivedAt} is null)
    on conflict (idempotency_key) do nothing`);
  return (result as unknown as { count?: number }).count ?? 0;
}
