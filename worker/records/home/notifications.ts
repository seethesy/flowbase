import { and, count, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  NOTIFICATION_INBOX_SIZE,
  notificationCatalog,
  offeredNotificationTypes,
  type Notification,
  type NotificationInbox,
  type NotificationPreferences,
  type NotificationPreferencesInput,
  type NotificationType,
} from "../../../shared/notifications";
import { businessDefaultsSchema, defaultBusinessDefaults } from "../../../shared/settings";
import type { Db, DbLike } from "../../db/client";
import { notificationPreferences, notifications, settings, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { mayBeTold } from "../../notifications/audience";

// The proposed value in an upsert's ON CONFLICT DO UPDATE.
const excluded = (column: string) => sql.raw(`excluded."${column}"`);

// The signed-in user's notification center and email and text preferences.
// Everyone sees only their own notifications, and chooses only for the types
// their role is told about (worker/notifications/audience.ts).

type NotificationRow = typeof notifications.$inferSelect;
// The type a stored notification counts as: "Proposal approved" is retired and
// reads as an approval's decision.
export const liveType = (type: NotificationRow["type"]): Notification["type"] => (type === "proposal_approved" ? "approval_decided" : type);
const toNotification = (row: NotificationRow): Notification => ({
  id: row.id,
  type: liveType(row.type),
  title: row.title,
  body: row.body,
  link: row.link,
  readAt: row.readAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

// Notices about what only some roles may see leave the bell of someone who no
// longer has such a role.
const restrictedTypes: NotificationType[] = ["collector_failure", "system_health"];
const mine = (actor: Actor) => {
  const hidden = restrictedTypes.filter((type) => !mayBeTold(actor, type));
  return and(eq(notifications.userId, actor.userId), isNull(notifications.archivedAt),
    hidden.length ? notInArray(notifications.type, hidden) : undefined);
};

export async function getInbox(db: DbLike, actor: Actor): Promise<NotificationInbox> {
  const rows = await db
    .select()
    .from(notifications)
    .where(mine(actor))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(NOTIFICATION_INBOX_SIZE);
  const [{ unread }] = await db
    .select({ unread: count() })
    .from(notifications)
    .where(and(mine(actor), isNull(notifications.readAt)));
  return { unreadCount: unread, notifications: rows.map(toNotification) };
}

export async function markRead(db: DbLike, actor: Actor, id: string) {
  const [row] = await db
    .select()
    .from(notifications)
    .where(and(eq(notifications.id, id), mine(actor)));
  if (!row) throw notFound("Notification");
  if (row.readAt) return toNotification(row);
  const [updated] = await db
    .update(notifications)
    .set({ readAt: new Date(), updatedBy: actor.userId })
    .where(eq(notifications.id, id))
    .returning();
  return toNotification(updated);
}

export async function markAllRead(db: DbLike, actor: Actor) {
  await db
    .update(notifications)
    .set({ readAt: new Date(), updatedBy: actor.userId })
    .where(and(mine(actor), isNull(notifications.readAt)));
  return getInbox(db, actor);
}

// What the business settings say about texts (defaults).
async function textSettings(db: DbLike) {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, "defaults"));
  const parsed = businessDefaultsSchema.safeParse(row?.value ?? {});
  const { urgentNotificationTypes, monthlySmsCap } = parsed.success ? parsed.data : defaultBusinessDefaults;
  return { urgent: new Set(urgentNotificationTypes), off: monthlySmsCap === 0 || !urgentNotificationTypes.length };
}

export async function getPreferences(
  db: DbLike,
  actor: Actor,
): Promise<NotificationPreferences> {
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, actor.userId),
        isNull(notificationPreferences.archivedAt),
      ),
    );
  const saved = new Map(rows.map((row) => [row.type as string, row]));
  const texts = await textSettings(db);
  const [person] = await db.select({ mobile: users.mobile }).from(users).where(eq(users.id, actor.userId));
  return {
    textsOff: texts.off ? "company" : person?.mobile.trim() ? null : "no_mobile",
    preferences: offeredNotificationTypes.filter((type) => mayBeTold(actor, type)).map((type) => {
      const { section, label, description, emailDefault } = notificationCatalog[type];
      return {
        type,
        section: section!,
        label,
        description,
        email: saved.get(type)?.email ?? emailDefault === true,
        sms: saved.get(type)?.sms ?? false,
        urgent: texts.urgent.has(type),
      };
    }),
  };
}

// Turns email or text on or off for the given types; what is left out keeps its
// setting. Each channel is written on its own, so two changes saved at the same
// moment never undo each other.
export async function setPreferences(
  db: Db,
  actor: Actor,
  input: NotificationPreferencesInput,
) {
  const changed = (["email", "sms"] as const).flatMap((channel) =>
    (Object.entries(input[channel]) as [NotificationType, boolean][]).map(([type, on]) => ({ channel, type, on })));
  if (changed.some(({ type }) => notificationCatalog[type].section === null || !mayBeTold(actor, type)))
    throw new ApiError(403, "NOTIFICATION_NOT_OFFERED", "Your role doesn't get one of these notifications.");
  await db.transaction(async (tx) => {
    for (const channel of ["email", "sms"] as const) {
      const values = changed.filter((change) => change.channel === channel).map(({ type, on }) => ({
        userId: actor.userId,
        type,
        email: notificationCatalog[type].emailDefault === true,
        sms: false,
        [channel]: on,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      }));
      if (values.length)
        await tx.insert(notificationPreferences).values(values).onConflictDoUpdate({
          target: [notificationPreferences.userId, notificationPreferences.type],
          set: { [channel]: excluded(channel), updatedBy: actor.userId, updatedAt: new Date(), archivedAt: null },
        });
    }
  });
  return getPreferences(db, actor);
}
