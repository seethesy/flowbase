import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  nextUserStatus,
  staffAccessSchema,
  userSchema,
  type InviteInput,
  type StaffAccess,
  type UserAction,
} from "../../../shared/users";
import type { AccountChange } from "../../../shared/recent-changes";
import { activeRoleKeys, isBuiltinRole, roles as builtinRoles, type Actor, type Role } from "../../../shared/access";
import type { Db, DbLike } from "../../db/client";
import { toAppearance, type Appearance, type AppearanceSetting } from "../../../shared/appearance";
import { DEFAULT_SOUNDS, type SoundsChange, type SoundsSetting } from "../../../shared/sounds";
import { DEFAULT_ANIMATIONS, type AnimationsSetting } from "../../../shared/animations";
import { myProfileLink } from "../../../shared/settings-tabs";
import type { ShortcutChanges, ShortcutsSetting } from "../../../shared/shortcuts";
import { allowedShortcuts } from "../../../shared/shortcut-rules";
import { roleRecords, users } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { emitDomainEvent } from "../../jobs/queue";
import { writeAudit } from "../../audit/log";
import { assertMayChangeAccount, assertMayGiveRole, assertMayTakeRole } from "./engineer-role";

export const toUser = (row: typeof users.$inferSelect) =>
  userSchema.parse({
    ...row,
    name: row.name || row.email,
    invitedAt: row.invitedAt.toISOString(),
    activatedAt: row.activatedAt?.toISOString() ?? null,
  });
// Company Settings › Staff: every account and invitation, newest first, with the
// staff who have no account (their stored role is never used, so it shows blank).
export const listUsers = async (db: Db): Promise<StaffAccess[]> => {
  const rows = await db.select().from(users).where(or(eq(users.hasAccount, true), isNull(users.archivedAt))).orderBy(desc(users.createdAt));
  return rows.map((row) => row.hasAccount
    ? { ...toUser(row), hasAccount: true }
    : staffAccessSchema.parse({
      ...row, role: null, invitedAt: row.invitedAt.toISOString(), activatedAt: row.activatedAt?.toISOString() ?? null,
    }));
};

export async function inviteUser(db: Db, actor: Actor, input: InviteInput) {
  // Only a stored, active role can be given.
  if (!activeRoleKeys().includes(input.role)) throw new ApiError(400, "INVALID_ROLE", "Choose an active role.");
  assertMayGiveRole(actor, input.role);
  // Only revoked invitations may be reissued. Preserve their stable staff id.
  return db.transaction(async (tx) => {
    const existsError = () =>
      new ApiError(
        409,
        "USER_EXISTS",
        "This email already has an account or pending invitation.",
      );
    const [existing] = await tx
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${input.email.toLowerCase()}`)
      .for("update");
    if (existing) {
      if (existing.status !== "revoked") throw existsError();
      const [updated] = await tx
        .update(users)
        .set({
          ...input,
          status: "pending",
          invitedAt: new Date(),
          updatedBy: actor.userId,
        })
        .where(eq(users.id, existing.id))
        .returning();
      await recordAccountChange(tx, actor, updated, "invited", { before: { name: existing.name, role: null }, after: { name: updated.name, role: updated.role } });
      return toUser(updated);
    }
    const [row] = await tx
      .insert(users)
      .values({ ...input, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoNothing()
      .returning();
    if (!row) throw existsError();
    await recordAccountChange(tx, actor, row, "invited", { before: {}, after: { name: row.name, email: row.email, role: row.role } });
    return toUser(row);
  });
}

export async function changeUser(
  db: Db,
  actor: Actor,
  id: string,
  action: UserAction,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(users)
      .where(eq(users.id, id))
      .for("update");
    // Staff without an account have no invite or sign-in to change.
    if (!row || !row.hasAccount) throw notFound("User");
    const status = nextUserStatus(row.status, action);
    if (!status)
      throw new ApiError(
        409,
        "INVALID_USER_STATE",
        "This action isn't available for this user's current status.",
      );
    if (action === "deactivate" || action === "revoke") await assertMayTakeRole(tx, actor, row);
    if (action === "reactivate") assertMayChangeAccount(actor, row);
    if (id === actor.userId && action === "deactivate")
      throw new ApiError(
        409,
        "SELF_DEACTIVATION",
        "Ask another Admin to deactivate your account.",
      );
    const [updated] = await tx
      .update(users)
      .set({
        status,
        updatedBy: actor.userId,
        ...(action === "resend" ? { invitedAt: new Date() } : {}),
      })
      .where(eq(users.id, id))
      .returning();
    await recordAccountChange(tx, actor, updated, accountChangeOf[action]);
    return toUser(updated);
  });
}

// What the audit log says of each action.
const accountChangeOf: Record<UserAction, AccountChange> = {
  resend: "invitation_resent",
  revoke: "invitation_revoked",
  deactivate: "deactivated",
  reactivate: "reactivated",
};
// One audit entry for a change to someone's account, in the change's own
// transaction, with the fields that changed with it. Never the invitation's link.
const recordAccountChange = (
  tx: DbLike, actor: Pick<Actor, "userId">, row: { id: string }, change: AccountChange,
  { before, after }: { before: Record<string, unknown>; after: Record<string, unknown> } = { before: {}, after: {} },
) => writeAudit(tx, actor, { entityType: "user", entityId: row.id, action: "update",
  before, after: { accountChange: change, ...after } });

export async function changeUserEmail(db: Db, actor: Actor, id: string, email: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, id)).for("update");
    if (!row || !row.hasAccount || row.archivedAt || row.status === "revoked") throw notFound("User");
    // Until the first sign-in, whoever holds the address gets the account's role.
    if (!row.authId) assertMayChangeAccount(actor, row);
    const [taken] = await tx.select({ id: users.id }).from(users)
      .where(and(sql`lower(${users.email}) = ${email.toLowerCase()}`, isNull(users.archivedAt)));
    if (taken && taken.id !== id) throw new ApiError(409, "USER_EXISTS", "This email already belongs to another user.");
    if (row.email.toLowerCase() === email.toLowerCase()) return toUser(row);
    const [updated] = await tx.update(users).set({ email, updatedBy: actor.userId }).where(eq(users.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "user", entityId: id, action: "update",
    before: { email: row.email }, after: { email: updated.email } });
    await emitDomainEvent(tx, { name: "user.email_changed", entityId: id,
      data: { recipientIds: [id], title: "Account email changed",
        body: `Your account contact email changed from ${row.email} to ${email}. Your existing Google sign-in remains linked.`,
        link: myProfileLink, previousEmail: row.email } });
    return toUser(updated);
  });
}

export const identitySchema = z.object({
  sub: z.uuid(),
  email: z.email(),
  name: z.string().max(200).optional(),
});
export type GoogleIdentity = z.infer<typeof identitySchema>;

export async function resolveUser(
  db: Db,
  identity: GoogleIdentity,
  onFirstSignIn?: () => void,
): Promise<Actor | null> {
  // Every request of an active, linked account: one plain select, no lock.
  // Anything else (first sign-in, an invitation to activate, an
  // inactive account or a mismatched identity) takes the locked path below.
  const [linked] = await db.select({ id: users.id, role: users.role, basedOn: roleRecords.basedOn, status: users.status, authId: users.authId })
    .from(users)
    .leftJoin(roleRecords, eq(roleRecords.key, users.role))
    .where(and(eq(users.authId, identity.sub), eq(users.hasAccount, true), isNull(users.archivedAt)))
    .limit(1);
  if (linked?.status === "active" && linked.authId === identity.sub)
    return actorOf(linked.id, linked.role, linked.basedOn);
  return db.transaction(async (tx) => {
    // Lock the invitation: concurrent first requests cannot claim it twice, and
    // revocation/deactivation cannot be overwritten by a sign-in.
    // Staff without a Flowbase account never sign in.
    const [byIdentity] = await tx.select().from(users)
      .where(and(eq(users.authId, identity.sub), eq(users.hasAccount, true), isNull(users.archivedAt))).for("update");
    const [byEmail] = byIdentity ? [] : await tx
      .select()
      .from(users)
      .where(
        and(
          sql`lower(${users.email}) = ${identity.email.toLowerCase()}`,
          eq(users.hasAccount, true),
          isNull(users.archivedAt),
        ),
      )
      .for("update");
    const row = byIdentity ?? byEmail;
    if (!row || !["active", "pending"].includes(row.status)) return null;
    if (row.authId && row.authId !== identity.sub) return null;
    if (row.status === "pending") {
      const [joined] = await tx
        .update(users)
        .set({
          authId: identity.sub,
          status: "active",
          activatedAt: new Date(),
          // A name Admin set in the staff directory wins.
          name: row.name || identity.name || row.email,
          updatedBy: row.id,
        })
        .where(eq(users.id, row.id))
        .returning();
      await recordAccountChange(tx, { userId: row.id }, row, "signed_in",
        { before: { name: row.name || row.email }, after: { name: joined.name } });
      onFirstSignIn?.();
    } else if (row.authId !== identity.sub) return null;
    const [stored] = isBuiltinRole(row.role)
      ? []
      : await tx.select({ basedOn: roleRecords.basedOn }).from(roleRecords).where(eq(roleRecords.key, row.role));
    return actorOf(row.id, row.role, stored?.basedOn ?? null);
  });
}

// A user's actor: a custom role acts as its based-on built-in role,
// keeping its own key for the permissions matrix.
function actorOf(userId: string, role: string, basedOn: string | null): Actor {
  if (isBuiltinRole(role)) return { userId, role };
  const base: Role = basedOn && (builtinRoles as readonly string[]).includes(basedOn) ? (basedOn as Role) : "part_time_staff";
  return { userId, role: base, roleKey: role };
}

// The time tracking notice: whether the signed-in person dismissed
// it, kept on their user so it stays dismissed on every device and browser.
// Their own flag only; it leaves updated_at alone so no staff edit goes stale.
export async function trackingNoticeSeen(db: Db, actor: Actor): Promise<{ seen: boolean }> {
  const [row] = await db
    .select({ seenAt: users.trackingNoticeSeenAt })
    .from(users)
    .where(eq(users.id, actor.userId));
  return { seen: Boolean(row?.seenAt) };
}

// The after-update note: the version the signed-in person last saw
// it for, on their user so closing it holds on every device and browser.
export async function versionNoticeSeen(db: Db, actor: Actor): Promise<{ seenVersion: string | null }> {
  const [row] = await db.select({ seenVersion: users.seenVersion }).from(users).where(eq(users.id, actor.userId));
  return { seenVersion: row?.seenVersion ?? null };
}

// Their own record only; it leaves updated_at alone so no staff edit goes stale.
export async function dismissVersionNotice(db: Db, actor: Actor, version: string): Promise<{ seenVersion: string }> {
  await db
    .update(users)
    .set({ seenVersion: version, updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, actor.userId));
  return { seenVersion: version };
}

// How Flowbase looks for the signed-in person: Light, Dark or
// Match my device, on their user so it follows them to every device. Their own
// record only; it leaves updated_at alone so no staff edit goes stale.
export async function userAppearance(db: Db, actor: Actor): Promise<AppearanceSetting> {
  const [row] = await db.select({ appearance: users.appearance }).from(users).where(eq(users.id, actor.userId));
  return { appearance: toAppearance(row?.appearance) };
}

export async function saveAppearance(db: Db, actor: Actor, appearance: Appearance): Promise<AppearanceSetting> {
  await db
    .update(users)
    .set({ appearance, updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, actor.userId));
  return { appearance };
}

// The signed-in person's three sound switches (Sound effects off, First-load
// sound and Message sounds on by default), kept on their user so they are the
// same on every device.
const soundColumns = { soundEffects: users.soundEffects, firstLoadSound: users.firstLoadSound, messageSounds: users.messageSounds };
export async function userSounds(db: Db, actor: Actor): Promise<SoundsSetting> {
  const [row] = await db.select(soundColumns).from(users).where(eq(users.id, actor.userId));
  return row ?? DEFAULT_SOUNDS;
}
// Changes only the switches given. Not an edit of the record: updatedAt stays
// as it was.
export async function saveSounds(db: Db, actor: Actor, change: SoundsChange): Promise<SoundsSetting> {
  const [row] = await db
    .update(users)
    .set({ ...change, updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, actor.userId))
    .returning(soundColumns);
  return row ?? DEFAULT_SOUNDS;
}

// Whether the app shows animations to the signed-in person (on by default),
// kept like Sounds.
export async function userAnimations(db: Db, actor: Actor): Promise<AnimationsSetting> {
  const [row] = await db.select({ animations: users.animations }).from(users).where(eq(users.id, actor.userId));
  return { animations: row?.animations ?? DEFAULT_ANIMATIONS };
}

export async function saveAnimations(db: Db, actor: Actor, animations: boolean): Promise<AnimationsSetting> {
  await db
    .update(users)
    .set({ animations, updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, actor.userId));
  return { animations };
}

// The keyboard shortcuts the signed-in person changed, kept like Sounds.
export async function userShortcuts(db: Db, actor: Actor): Promise<ShortcutsSetting> {
  const [row] = await db.select({ shortcuts: users.shortcuts }).from(users).where(eq(users.id, actor.userId));
  return { shortcuts: allowedShortcuts(row?.shortcuts ?? {}) };
}

export async function saveShortcuts(db: Db, actor: Actor, shortcuts: ShortcutChanges): Promise<ShortcutsSetting> {
  await db
    .update(users)
    .set({ shortcuts, updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, actor.userId));
  return { shortcuts };
}

export async function dismissTrackingNotice(db: Db, actor: Actor): Promise<{ seen: boolean }> {
  await db
    .update(users)
    // updated_at is set to itself: Drizzle would otherwise stamp it (baseColumns).
    .set({ trackingNoticeSeenAt: sql`coalesce(${users.trackingNoticeSeenAt}, now())`, updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, actor.userId));
  return { seen: true };
}
