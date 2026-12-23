import { and, eq, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Actor } from "../../../shared/access";
import {
  communicationInputSchema,
  communicationTargetSchema,
  type Communication,
  type CommunicationFollowUp,
  type CommunicationInput,
} from "../../../shared/communications";
import { taskInputSchema } from "../../../shared/tasks";
import { businessTimeToUtc } from "../../../shared/time";
import type { Db, DbLike } from "../../db/client";
import { communications, taskAssignees, tasks, users } from "../../db/schema";
import { ApiError } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { findVisibleClient } from "./clients";
import { findVisibleEvent } from "../events/events";
import { findVisibleLead } from "../leads/leads";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { createTask } from "../tasks/tasks";

// Client communication log. The log of a record is visible to whoever can
// open the record (a salesperson's own leads, clients and events; managers see all),
// so every read and write resolves the record through its own visibility check.
type Target = { leadId?: string; clientId?: string; eventId?: string };

// The record's name and the salesperson it is assigned to; 404 when the actor cannot
// open it.
async function findTarget(db: DbLike, actor: Actor, target: Target) {
  if (target.leadId) {
    const lead = await findVisibleLead(db, actor, target.leadId);
    return {
      name: lead.name || lead.eventName || "lead",
      ownerId: lead.assignedSalespersonId,
      links: { leadId: lead.id },
      leadId: null,
    };
  }
  if (target.clientId) {
    const client = await findVisibleClient(db, actor, target.clientId);
    return {
      name: client.name,
      ownerId: client.assignedSalespersonId,
      links: { clientId: client.id },
      leadId: null,
    };
  }
  const event = await findVisibleEvent(db, actor, target.eventId!);
  return {
    name: event.title,
    ownerId: event.assignedSalespersonId,
    links: { eventId: event.id, clientId: event.clientId },
    // The lead the event was made from: its entries show on the event's log.
    leadId: event.leadId,
  };
}

type Row = {
  entry: typeof communications.$inferSelect;
  loggedBy: string | null;
  task: typeof tasks.$inferSelect | null;
  assignees: string[] | null;
  doneBy: string | null;
};

// The follow-up line as its task stands now. Deleting an open task drops the
// follow-up; a done one stays done, with no task left to open.
const toFollowUp = ({ task, assignees, doneBy }: Row): CommunicationFollowUp | null => {
  if (!task) return null;
  if (task.status === "done")
    return {
      state: "done",
      taskId: task.archivedAt ? null : task.id,
      doneAt: task.completedAt?.toISOString() ?? null,
      doneBy: doneBy ?? "",
    };
  if (task.archivedAt) return null;
  return {
    state: "due",
    taskId: task.id,
    dueAt: task.dueAt?.toISOString() ?? null,
    dueHasTime: task.dueHasTime,
    people: assignees ?? [],
  };
};

const toCommunication = (row: Row, fromLead = false): Communication => {
  const { entry, loggedBy } = row;
  const followUp = toFollowUp(row);
  return {
    id: entry.id,
    leadId: entry.leadId,
    clientId: entry.clientId,
    eventId: entry.eventId,
    fromLead,
    kind: entry.kind,
    occurredAt: entry.occurredAt.toISOString(),
    summary: entry.summary,
    loggedById: entry.createdBy,
    loggedByName: loggedBy ?? "",
    followUpDate: entry.followUpDate,
    followUpTaskId: entry.followUpTaskId,
    followUpOpen: followUp?.state === "due",
    followUp,
    createdAt: entry.createdAt.toISOString(),
  };
};

const finisher = alias(users, "finisher");
const selectRows = (db: DbLike) =>
  db
    .select({
      entry: communications,
      loggedBy: users.name,
      task: tasks,
      // Who has the follow-up task, by name.
      assignees: sql<string[] | null>`(
        select json_agg(person.name order by person.name)
        from ${taskAssignees} assigned
        join ${users} person on person.id = assigned.user_id
        where assigned.task_id = ${communications.followUpTaskId} and assigned.archived_at is null
      )`,
      doneBy: finisher.name,
    })
    .from(communications)
    .leftJoin(users, eq(users.id, communications.createdBy))
    .leftJoin(tasks, eq(tasks.id, communications.followUpTaskId))
    .leftJoin(finisher, eq(finisher.id, tasks.completedBy));

// Newest first, with who logged each entry. An event's log also lists the
// entries logged on the lead it was made from, each marked `fromLead`.
export async function listCommunications(
  db: DbLike,
  actor: Actor,
  target: Target,
  page: PageRequest = {},
): Promise<Page<Communication>> {
  const parsed = communicationTargetSchema.safeParse(target);
  if (!parsed.success)
    throw new ApiError(400, "INVALID_REQUEST", parsed.error.issues[0].message);
  const record = await findTarget(db, actor, target);
  const paging = keyset<Row>(
    [
      {
        column: communications.occurredAt,
        type: "timestamp",
        desc: true,
        of: (row) => row.entry.occurredAt,
      },
      {
        column: communications.id,
        type: "uuid",
        desc: true,
        of: (row) => row.entry.id,
      },
    ],
    page,
  );
  const rows = await selectRows(db)
    .where(
      and(
        isNull(communications.archivedAt),
        target.leadId ? eq(communications.leadId, target.leadId) : undefined,
        target.clientId
          ? eq(communications.clientId, target.clientId)
          : undefined,
        target.eventId
          ? record.leadId ? or(eq(communications.eventId, target.eventId), eq(communications.leadId, record.leadId)) : eq(communications.eventId, target.eventId)
          : undefined,
        paging.where,
      ),
    )
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) => kept.map((row) => toCommunication(row, Boolean(target.eventId) && row.entry.leadId !== null)));
}

// Logs a conversation. With a follow-up date it also creates a task for the
// record's salesperson (the actor when none is assigned), due at that date and
// time, in the same transaction.
export async function logCommunication(
  db: Db,
  actor: Actor,
  input: CommunicationInput,
): Promise<Communication> {
  const entry = communicationInputSchema.parse(input);
  const id = await db.transaction(async (tx) => {
    const record = await findTarget(tx, actor, entry);
    let followUpTaskId: string | null = null;
    if (entry.followUpDate) {
      followUpTaskId = await createTask(
        tx,
        actor,
        taskInputSchema.parse({
          title: `Follow up: ${record.name}`,
          description: entry.summary,
          dueAt: businessTimeToUtc(
            entry.followUpDate,
            entry.followUpTime,
          ).toISOString(),
          assigneeIds: [record.ownerId ?? actor.userId],
          ...record.links,
        }),
      );
    }
    const [row] = await tx
      .insert(communications)
      .values({
        leadId: entry.leadId ?? null,
        clientId: entry.clientId ?? null,
        eventId: entry.eventId ?? null,
        kind: entry.kind,
        occurredAt: entry.occurredAt ? new Date(entry.occurredAt) : new Date(),
        summary: entry.summary,
        followUpDate: entry.followUpDate,
        followUpTaskId,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning({ id: communications.id });
    await emitDomainEvent(tx, {
      name: "communication.logged",
      entityId: row.id,
      data: { kind: entry.kind },
    });
    return row.id;
  });
  const [row] = await selectRows(db).where(eq(communications.id, id));
  return toCommunication(row);
}
