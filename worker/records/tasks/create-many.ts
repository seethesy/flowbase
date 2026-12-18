import { and, asc, eq, inArray } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  productionTaskTypes,
  taskManyRowSchema,
  type TaskRowError,
  type TaskType,
} from "../../../shared/tasks";
import type { DbLike } from "../../db/client";
import { events, taskCreateRequests, tasks } from "../../db/schema";
import { ApiError } from "../../hono";
import { createTasks } from "./tasks";
import { suggestedItems } from "./task-templates";

// Several tasks in one request and one transaction (Generate tasks, Add
// several tasks). Every row is checked before anything is written: one bad row
// creates nothing, and the answer names each bad row and field. A row made from
// a template item is skipped, and reported, when its event already has that
// item; the event rows are locked first, so two requests at once can't both add
// it. The browser's requestId is stored with the answer, so the same request
// sent again (a double press, a retry after a lost answer) returns that answer
// and creates nothing. Permissions, history, notifications and the default
// managers are those of creating one task (createTasks).

type Skipped = { row: number; title: string; reason: string };
export type CreateManyOutcome = { createdIds: string[]; skipped: Skipped[]; scanEventIds: string[] };

const fieldOf = (path: readonly PropertyKey[]) => (path.length ? String(path[0]) : "row");

export async function createManyTasks(
  tx: DbLike,
  actor: Actor,
  input: { requestId: string; rows: unknown[] },
): Promise<CreateManyOutcome> {
  // The request's id is claimed first: a second copy waits here until the
  // first commits, then reads its answer.
  const [claimed] = await tx.insert(taskCreateRequests)
    .values({ id: input.requestId, createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoNothing({ target: taskCreateRequests.id })
    .returning({ id: taskCreateRequests.id });
  if (!claimed) {
    const [first] = await tx.select().from(taskCreateRequests).where(eq(taskCreateRequests.id, input.requestId));
    if (!first || first.createdBy !== actor.userId)
      throw new ApiError(409, "ALREADY_EXISTS", "This request was already sent. Try again.");
    return { createdIds: first.createdIds, skipped: first.skipped, scanEventIds: [] };
  }

  const errors: TaskRowError[] = [];
  const rows = input.rows.flatMap((raw, row) => {
    const parsed = taskManyRowSchema.safeParse(raw);
    if (parsed.success) return [{ row, ...parsed.data }];
    for (const issue of parsed.error.issues) errors.push({ row, field: fieldOf(issue.path), message: issue.message });
    return [];
  });
  const items = await suggestedItems(tx, [...new Set(rows.flatMap((row) => row.templateItemId ? [row.templateItemId] : []))]);
  for (const row of rows)
    if (row.templateItemId && !items.has(row.templateItemId))
      errors.push({ row: row.row, field: "templateItemId", message: "This suggestion is no longer in its template." });
  if (errors.length)
    throw new ApiError(400, "INVALID_ROWS", errors.length === 1
      ? `Row ${errors[0].row + 1}: ${errors[0].message}`
      : "Some rows can't be created. Fix the marked rows and try again.", { rows: errors });

  // The events of template rows, locked in id order, then what they have.
  const eventIds = [...new Set(rows.flatMap((row) => row.templateItemId && row.eventId ? [row.eventId] : []))].sort();
  const have = new Set<string>();
  if (eventIds.length) {
    await tx.select({ id: events.id }).from(events).where(inArray(events.id, eventIds)).orderBy(asc(events.id)).for("update");
    const existing = await tx.select({ eventId: tasks.eventId, itemId: tasks.templateItemId }).from(tasks)
      .where(and(inArray(tasks.eventId, eventIds), inArray(tasks.templateItemId, [...items.keys()])));
    for (const each of existing) have.add(`${each.eventId}:${each.itemId}`);
  }
  const skipped: Skipped[] = [];
  const kept = rows.filter((row) => {
    if (!row.templateItemId) return true;
    const key = `${row.eventId}:${row.templateItemId}`;
    if (have.has(key)) {
      skipped.push({ row: row.row, title: row.title, reason: "Already on this event." });
      return false;
    }
    have.add(key);
    return true;
  });
  const typeOf = (row: (typeof kept)[number]): TaskType => (row.templateItemId ? items.get(row.templateItemId)!.type : "none");
  const createdIds = await createTasks(tx, actor, kept.map((row) => {
    const item = row.templateItemId ? items.get(row.templateItemId) : undefined;
    return {
      templateItemId: row.templateItemId,
      input: {
        title: row.title,
        description: "",
        notes: row.notes,
        type: typeOf(row),
        status: "todo" as const,
        priority: "normal" as const,
        dueAt: row.dueAt,
        dueHasTime: row.dueHasTime,
        assigneeIds: row.assigneeIds,
        overseerId: null,
        ...(row.managerIds ? { managerIds: row.managerIds } : {}),
        eventId: row.eventId,
        leadId: row.leadId,
        clientId: null,
        inventoryItemId: null,
        beoId: null,
        sopId: item?.sopId ?? null,
        position: item?.position ?? null,
        checklist: [],
      },
    };
  }));
  await tx.update(taskCreateRequests).set({ createdIds, skipped, updatedBy: actor.userId })
    .where(eq(taskCreateRequests.id, input.requestId));
  const scanEventIds = [...new Set(kept.flatMap((row) =>
    row.eventId && (productionTaskTypes as readonly string[]).includes(typeOf(row)) ? [row.eventId] : []))];
  return { createdIds, skipped, scanEventIds };
}
