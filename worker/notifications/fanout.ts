import { and, eq, inArray, isNull } from "drizzle-orm";
import { shiftKindLabels } from "../../shared/event-staff";
import {
  notificationCatalog,
  notificationTypes,
  notifyPayloadSchema,
  type NotificationType,
} from "../../shared/notifications";
import { utcToBusinessTime } from "../../shared/time";
import type { Bindings } from "../bindings";
import type { Db, DbLike } from "../db/client";
import {
  events,
  eventShifts,
  jobs,
  leads,
  notificationPreferences,
  notifications,
  taskAssignees,
  taskManagers,
  tasks,
  users,
} from "../db/schema";
import {
  enqueueJob,
  type JobContext,
  type JobRegistry,
  type JobRow,
} from "../jobs/queue";
import {
  emailProviderFromEnv,
  notificationEmail,
  type EmailProvider,
} from "./email";
import { liveType } from "../records/home/notifications";
import { toldInAppAnyway, withAudience } from "./audience";
import { loadCrmName } from "../records/settings/crm-name";
import { paymentReceived, proposalAnswered } from "./sales";
import { routeSms } from "./sms";

// Notification fan-out. Each notification type subscribes to its domain
// event (shared/notifications.ts). The subscriber works out who is told and what
// they read, and deliver() stores one notification per recipient. The event job's
// idempotency key is stored with each row and (source_key, user_id) is unique, so
// a retried job never notifies anyone twice. Email goes out through its own
// job per notification, so a failed send is retried and logged by the jobs system
// without touching the in-app notification.

export const EMAIL_JOB = "notification.email";

// Types that go by SMS only to the recipients the subscriber marks eligible.
const smsGated = new Set<NotificationType>(["staff_assigned"]);

export type Recipient = {
  userId: string;
  title: string;
  body: string;
  link: string | null;
  smsEligible?: boolean;
  // Another address the same email also goes to.
  alsoEmail?: string;
};

const when = (instant: Date) => {
  const { date, time } = utcToBusinessTime(instant);
  return `${date} ${time}`;
};
// A task's due: date and time, or the date alone for a due with no time.
const dueWhen = (task: { dueAt: Date | null; dueHasTime: boolean }) =>
  task.dueHasTime ? when(task.dueAt!) : utcToBusinessTime(task.dueAt!).date;
const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
const payloadOf = (job: JobRow) => (job.payload ?? {}) as Record<string, unknown>;

// The person's saved choice, or the type's default (notificationCatalog).
async function emailOn(db: DbLike, userIds: string[], type: NotificationType) {
  if (!userIds.length) return new Set<string>();
  const rows = await db
    .select({ userId: notificationPreferences.userId, email: notificationPreferences.email })
    .from(notificationPreferences)
    .where(
      and(
        inArray(notificationPreferences.userId, userIds),
        eq(notificationPreferences.type, type),
        isNull(notificationPreferences.archivedAt),
      ),
    );
  const preferences = new Map(rows.map((row) => [row.userId, row.email]));
  return new Set(userIds.filter((id) => preferences.get(id) ?? notificationCatalog[type].emailDefault === true));
}

// Stores the notifications for one event and queues their emails, in one
// transaction. Nobody outside the type's audience (audience.ts) is told, emailed
// or texted. Returns how many notifications were new.
export async function deliver(
  db: DbLike,
  job: JobRow,
  type: NotificationType,
  recipients: Recipient[],
): Promise<number> {
  const byUser = new Map(recipients.map((r) => [r.userId, r]));
  if (!byUser.size) return 0;
  return withAudience(db, (told) => db.transaction(async (tx) => {
    // Only active staff are notified, and never staff without a Flowbase
    // account: no notification row, so no email or SMS either.
    const active = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(
        and(
          inArray(users.id, [...byUser.keys()]),
          eq(users.status, "active"),
          eq(users.hasAccount, true),
          isNull(users.archivedAt),
        ),
      );
    const audience = new Set(active.filter((person) => told(person, type)).map((person) => person.id));
    const shown = active.filter((person) => audience.has(person.id) || toldInAppAnyway.has(type));
    if (!shown.length) return 0;
    const created = await tx
      .insert(notifications)
      .values(
        shown.map(({ id }) => {
          const recipient = byUser.get(id)!;
          return {
            userId: id,
            type,
            title: recipient.title.slice(0, 200),
            body: recipient.body.slice(0, 1000),
            link: recipient.link,
            sourceKey: job.idempotencyKey,
          };
        }),
      )
      .onConflictDoNothing({
        target: [notifications.sourceKey, notifications.userId],
      })
      .returning({ id: notifications.id, userId: notifications.userId,
        title: notifications.title, body: notifications.body });
    const reachable = created.filter((row) => audience.has(row.userId));
    const fallback = await routeSms(tx, type, reachable.filter((row) =>
      !smsGated.has(type) || byUser.get(row.userId)?.smsEligible === true));
    const on = await emailOn(
      tx,
      reachable.map((row) => row.userId),
      type,
    );
    // One nobody chooses (an account's email change) is always emailed.
    const always = notificationCatalog[type].section === null;
    for (const row of reachable)
      if (always || on.has(row.userId) || fallback.has(row.id)) {
        const payload = { notificationId: row.id, force: always || fallback.has(row.id) };
        await enqueueJob(tx, { type: EMAIL_JOB, payload, idempotencyKey: `${EMAIL_JOB}:${row.id}` });
        const { alsoEmail } = byUser.get(row.userId)!;
        if (alsoEmail)
          await enqueueJob(tx, { type: EMAIL_JOB, payload: { ...payload, to: alsoEmail }, idempotencyKey: `${EMAIL_JOB}:${row.id}:also` });
      }
    return created.length;
  }));
}

// Tells people inside the caller's transaction, for a sweep that decides itself
// whom to tell: the notice is there as soon as it commits, and its email goes
// through the queue as always. The same key again tells nobody.
export async function deliverNow(tx: DbLike, type: NotificationType, key: string, recipients: Recipient[], now = new Date()) {
  const job = await enqueueJob(tx, { type: `event:${notificationCatalog[type].event}`, payload: {}, idempotencyKey: key });
  if (!job) return;
  await deliver(tx, job, type, recipients);
  await tx.update(jobs).set({ status: "succeeded", completedAt: now }).where(eq(jobs.id, job.id));
}

export type Subscriber = (job: JobRow, db: Db) => Promise<Recipient[]>;

async function openTask(db: DbLike, id: unknown) {
  if (typeof id !== "string") return undefined;
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, id), isNull(tasks.archivedAt)));
  return task;
}

// task.assigned: the people just added, and on a reassignment
// the people taken off, except whoever made the change.
const taskAssigned: Subscriber = async (job, db) => {
  const payload = payloadOf(job);
  const task = await openTask(db, payload.entityId);
  if (!task) return [];
  const body = task.dueAt ? `Due ${dueWhen(task)}` : "";
  const notActor = (userId: string) => userId !== payload.actorId;
  return [
    ...ids(payload.addedUserIds).filter(notActor).map((userId) => ({
      userId,
      title: `Task assigned: ${task.title}`,
      body,
      link: `/tasks/${task.id}`,
    })),
    ...ids(payload.removedUserIds).filter(notActor).map((userId) => ({
      userId,
      title: `Task reassigned: ${task.title}`,
      body: "You're no longer assigned to this task.",
      link: null,
    })),
  ];
};

async function assigneesOf(db: DbLike, taskId: string) {
  const rows = await db
    .select({ userId: taskAssignees.userId })
    .from(taskAssignees)
    .where(and(eq(taskAssignees.taskId, taskId), isNull(taskAssignees.archivedAt)));
  return rows.map((row) => row.userId);
}
async function managersOf(db: DbLike, taskId: string) {
  const rows = await db.select({ userId: taskManagers.userId }).from(taskManagers)
    .innerJoin(users, eq(users.id, taskManagers.userId))
    .where(and(eq(taskManagers.taskId, taskId), isNull(taskManagers.archivedAt),
      eq(users.status, "active"), isNull(users.archivedAt)));
  return rows.map((row) => row.userId);
}

// task.due_soon: the assignees of a task that is still open.
const taskDueSoon: Subscriber = async (job, db) => {
  const task = await openTask(db, payloadOf(job).entityId);
  if (!task || task.status === "done" || !task.dueAt) return [];
  return (await assigneesOf(db, task.id)).map((userId) => ({
    userId,
    title: `Task due soon: ${task.title}`,
    body: `Due ${dueWhen(task)}`,
    link: `/tasks/${task.id}`,
  }));
};

// task.due (due-time scan): the task is overdue. Its assignees and
// managers are told once if it is still open.
const taskDue: Subscriber = async (job, db) => {
  const task = await openTask(db, payloadOf(job).entityId);
  if (!task || task.status === "done" || !task.dueAt) return [];
  const people = new Set([
    ...(await assigneesOf(db, task.id)),
    ...(await managersOf(db, task.id)),
  ]);
  return [...people].map((userId) => ({
    userId,
    title: `Task overdue: ${task.title}`,
    body: `Was due ${dueWhen(task)}`,
    link: `/tasks/${task.id}`,
  }));
};

// task.completed: every manager and the creator, except whoever
// completed it.
const taskCompleted: Subscriber = async (job, db) => {
  const payload = payloadOf(job);
  const task = await openTask(db, payload.entityId);
  // Reopened before the job ran: nothing to announce.
  if (!task || task.status !== "done") return [];
  const people = new Set(
    [...(await managersOf(db, task.id)), task.createdBy].filter(
      (userId): userId is string => !!userId && userId !== payload.actorId,
    ),
  );
  const [who] = task.completedBy
    ? await db
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, task.completedBy))
    : [];
  return [...people].map((userId) => ({
    userId,
    title: `Task completed: ${task.title}`,
    body: who ? `Marked done by ${who.name || who.email}.` : "",
    link: `/tasks/${task.id}`,
  }));
};

const leadAssigned: Subscriber = async (job, db) => {
  const payload = payloadOf(job);
  if (typeof payload.assignedSalespersonId !== "string" || typeof payload.entityId !== "string")
    return [];
  const [lead] = await db
    .select({ id: leads.id, name: leads.name })
    .from(leads)
    .where(eq(leads.id, payload.entityId));
  if (!lead) return [];
  return [{
    userId: payload.assignedSalespersonId,
    title: `Lead assigned: ${lead.name || "New lead"}`,
    body: "A lead has been assigned to you.",
    link: `/leads/${lead.id}`,
  }];
};

// event.staff_assigned: the schedule notice sweep (the older Publish
// step, `published`) emits one per affected person, listing their new,
// changed and removed shifts; by SMS where they consented (the urgent-types and
// consent rules of routeSms), otherwise in-app. Older queued jobs name
// one roster slot.
const staffAssigned: Subscriber = async (job, db) => {
  const payload = payloadOf(job);
  if (typeof payload.userId !== "string" || typeof payload.entityId !== "string")
    return [];
  if (payload.grouped === true || payload.published === true) {
    const lines = Array.isArray(payload.lines) ? payload.lines.filter((line): line is string => typeof line === "string") : [];
    if (!lines.length) return [];
    return [{
      userId: payload.userId,
      title: "Your schedule changed",
      body: lines.join("\n"),
      link: "/staffing/my-schedule",
      smsEligible: true,
    }];
  }
  const [event] = await db
    .select({ id: events.id, title: events.title })
    .from(events)
    .where(eq(events.id, payload.entityId));
  if (!event) return [];
  const [shift] =
    typeof payload.shiftId === "string"
      ? await db
          .select()
          .from(eventShifts)
          .where(eq(eventShifts.id, payload.shiftId))
      : [];
  const details = [
    typeof payload.position === "string" ? payload.position : "",
    shift ? `${shiftKindLabels[shift.kind]} ${when(shift.startsAt)}–${when(shift.endsAt)}` : "",
  ].filter(Boolean);
  return [
    {
      userId: payload.userId,
      title: `You're on the staff roster: ${event.title}`,
      body: details.join(" · "),
      link: `/events/${event.id}`,
      smsEligible: Boolean(shift &&
        utcToBusinessTime(shift.startsAt).date === utcToBusinessTime(job.createdAt).date),
    },
  ];
};

const staffUnassigned: Subscriber = async (job, db) => {
  const payload = payloadOf(job);
  if (payload.notifyRemovedStaff !== true || typeof payload.previousUserId !== "string" ||
      typeof payload.entityId !== "string") return [];
  const [event] = await db
    .select({ title: events.title })
    .from(events)
    .where(eq(events.id, payload.entityId));
  if (!event) return [];
  const [shift] = typeof payload.shiftId === "string"
    ? await db.select().from(eventShifts).where(eq(eventShifts.id, payload.shiftId))
    : [];
  return [{
    userId: payload.previousUserId,
    title: `Removed from staff roster: ${event.title}`,
    body: [
      typeof payload.position === "string" ? payload.position : "",
      shift ? `${shiftKindLabels[shift.kind]} ${when(shift.startsAt)}–${when(shift.endsAt)}` : "",
    ].filter(Boolean).join(" · "),
    link: null,
  }];
};

// Every other type: the producing module names the recipients and the message
// (notifyPayloadSchema). A malformed payload fails the job so it shows up for an
// admin instead of being dropped.
const fromPayload: Subscriber = async (job) => {
  const parsed = notifyPayloadSchema.safeParse(payloadOf(job));
  if (!parsed.success)
    throw new Error(
      `${job.type} has no valid notification payload: ${parsed.error.issues[0]?.message ?? "invalid"}`,
    );
  const { recipientIds, title, body, link } = parsed.data;
  return recipientIds.map((userId) => ({ userId, title, body, link }));
};

// user.email_changed: the account's holder, at the new address and the old one.
const accountEmailChanged: Subscriber = async (job, db) => {
  const { previousEmail } = payloadOf(job);
  return (await fromPayload(job, db)).map((recipient) =>
    ({ ...recipient, alsoEmail: typeof previousEmail === "string" ? previousEmail : undefined }));
};

const subscribers: Partial<Record<NotificationType, Subscriber>> = {
  account_email_changed: accountEmailChanged,
  task_assigned: taskAssigned,
  task_due_soon: taskDueSoon,
  task_due: taskDue,
  task_completed: taskCompleted,
  lead_assigned: leadAssigned,
  proposal_answered: proposalAnswered,
  payment_received: paymentReceived,
  staff_assigned: staffAssigned,
  staff_unassigned: staffUnassigned,
};

export type NotificationOptions = {
  // The email provider for a cron run; the configured Resend account by default.
  emailProvider?: (env: Bindings | undefined) => EmailProvider | undefined;
};

const isLiveType = (type: string): type is NotificationType => Object.hasOwn(notificationCatalog, type);

const log = (event: string, fields: Record<string, unknown>) =>
  console.log(JSON.stringify({ event, ...fields }));

// Sends one notification's email. Skips it when the person turned email off or
// left the type's audience since, is no longer active, or it was already sent. A failed send is logged and
// thrown, so the jobs system retries it with backoff.
export async function sendNotificationEmail(
  job: JobRow,
  { db, env }: JobContext,
  provider: EmailProvider | undefined,
) {
  const { notificationId, to } = payloadOf(job);
  if (typeof notificationId !== "string") return;
  // A copy to another address, beside the person's own email.
  const copyTo = typeof to === "string" ? to : null;
  const [row] = await db
    .select({
      notification: notifications,
      email: users.email,
      status: users.status,
      role: users.role,
      archivedAt: users.archivedAt,
    })
    .from(notifications)
    .innerJoin(users, eq(users.id, notifications.userId))
    .where(eq(notifications.id, notificationId));
  if (!row || row.notification.archivedAt || (row.notification.emailedAt && !copyTo)) return;
  if (row.status !== "active" || row.archivedAt) return;
  const type = liveType(row.notification.type);
  if (!isLiveType(type) || !(await withAudience(db, async (told) => told({ id: row.notification.userId, role: row.role }, type)))) {
    log("notification_email_skipped", { notificationId, reason: "not_for_this_person" });
    return;
  }
  const on = await emailOn(db, [row.notification.userId], type);
  if (!on.size && payloadOf(job).force !== true) {
    log("notification_email_skipped", { notificationId, reason: "turned_off" });
    return;
  }
  if (!provider) {
    log("notification_email_skipped", { notificationId, reason: "not_configured" });
    return;
  }
  try {
    const crmName = await loadCrmName(db);
    await provider.send({
      senderName: crmName,
      to: copyTo ?? row.email,
      ...notificationEmail(row.notification, env?.APP_URL, crmName, { optional: notificationCatalog[type].section !== null }),
      idempotencyKey: job.idempotencyKey,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "notification_email_failed",
        notificationId,
        jobId: job.id,
        attempt: job.attempts,
        provider: provider.name,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    throw error;
  }
  if (!copyTo) await db
    .update(notifications)
    .set({ emailedAt: new Date() })
    .where(eq(notifications.id, notificationId));
  log("notification_email_sent", { notificationId, provider: provider.name });
}

// Subscribes every notification type to its domain event and registers the
// email job.
export function registerNotifications(
  registry: JobRegistry,
  options: NotificationOptions = {},
) {
  for (const type of notificationTypes) {
    const subscriber = subscribers[type] ?? fromPayload;
    registry.register(
      `event:${notificationCatalog[type].event}`,
      async (job, { db }) => {
        const created = await deliver(db, job, type, await subscriber(job, db));
        if (created) log("notifications_created", { type, count: created, jobId: job.id });
      },
    );
  }
  const provider = options.emailProvider ?? emailProviderFromEnv;
  registry.register(EMAIL_JOB, (job, context) =>
    sendNotificationEmail(job, context, provider(context.env)),
  );
  return registry;
}
