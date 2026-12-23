import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { COMPLETED_SHOWN, periodStarts, type CompletedTasks } from "../../../shared/completed-tasks";
import type { DbLike } from "../../db/client";
import { clients, events, leads, taskAssignees, tasks, users } from "../../db/schema";
import { forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { visibleEvents } from "../events/events";
import { leadTitle } from "../leads/lead-columns";
import { visibleLeads } from "../leads/leads";
import { visibleClients } from "../sales/clients";

// The tasks a person was assigned to and that are done, whoever marked them.
// Overseeing or approving a task doesn't count. For the person themself and
// whoever holds tasks.completed.read; a linked record is named only when the
// viewer can open it.
export async function completedTasksOf(db: DbLike, actor: Actor, id: string, now = new Date()): Promise<CompletedTasks> {
  if (id !== actor.userId && !can(actor, "tasks.completed.read")) throw forbidden();
  const [person] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.id, id), isNull(users.archivedAt), ne(users.status, "revoked")));
  if (!person) throw notFound("Staff member");
  const since = periodStarts(now);
  const done = and(
    eq(tasks.status, "done"),
    isNull(tasks.archivedAt),
    sql`exists (select 1 from ${taskAssignees} where ${taskAssignees.taskId} = ${tasks.id} and ${taskAssignees.userId} = ${id} and ${taskAssignees.archivedAt} is null)`,
  );
  const from = (start: Date) => sql<number>`(count(*) filter (where ${tasks.completedAt} >= ${start.toISOString()}::timestamptz))::int`;
  const [counts] = await db
    .select({ week: from(since.week), month: from(since.month), all: sql<number>`count(*)::int` })
    .from(tasks)
    .where(done);
  const rows = await db
    .select({
      id: tasks.id, title: tasks.title, completedAt: tasks.completedAt,
      eventId: events.id, eventTitle: events.title,
      leadId: leads.id, leadEventName: leads.eventName, leadName: leads.name,
      clientId: clients.id, clientName: clients.name,
    })
    .from(tasks)
    .leftJoin(events, and(eq(events.id, tasks.eventId), visibleEvents(actor)))
    .leftJoin(leads, and(eq(leads.id, tasks.leadId), visibleLeads(actor)))
    .leftJoin(clients, and(eq(clients.id, tasks.clientId), visibleClients(actor)))
    .where(done)
    .orderBy(sql`${tasks.completedAt} desc nulls last`, tasks.id)
    .limit(COMPLETED_SHOWN);
  return {
    counts,
    since: { week: since.week.toISOString(), month: since.month.toISOString() },
    recent: rows.map((row) => ({
      id: row.id,
      title: row.title,
      completedAt: row.completedAt?.toISOString() ?? null,
      record: row.eventId ? { kind: "event", id: row.eventId, title: row.eventTitle! }
        : row.leadId ? { kind: "lead", id: row.leadId, title: leadTitle(row.leadEventName!, row.leadName!) }
        : row.clientId ? { kind: "client", id: row.clientId, title: row.clientName! }
        : null,
    })),
  };
}
