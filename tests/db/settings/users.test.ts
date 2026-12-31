import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import {
  changeUser,
  changeUserEmail,
  dismissTrackingNotice,
  dismissVersionNotice,
  inviteUser,
  listUsers,
  resolveUser,
  saveAnimations,
  saveAppearance,
  saveShortcuts,
  saveSounds,
  trackingNoticeSeen,
  userAnimations,
  userAppearance,
  userShortcuts,
  userSounds,
  versionNoticeSeen,
} from "../../../worker/records/settings/users";
import { listHistory, writeAudit } from "../../../worker/audit/log";
import { recordSessions, timeReport } from "../../../worker/records/staff/time-tracking";
import type { Actor } from "../../../shared/access";

if (!process.env.DATABASE_URL)
  throw new Error("DATABASE_URL must point to disposable CI Postgres.");
const connection = postgres(process.env.DATABASE_URL, { max: 1 });
const db = drizzle(connection, { schema });
const admin: Actor = {
  userId: "36000000-0000-4000-8000-000000000001",
  role: "admin",
};
const input = {
  email: "invited@gmail.com",
  role: "part_time_staff",
  mobile: "2025550101",
} as const;
const identity = {
  sub: "36000000-0000-4000-8000-000000000002",
  email: input.email,
  name: "Invited Person",
};
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.delete(schema.users);
});
afterAll(async () => {
  await db.delete(schema.users);
  await connection.end();
});

it("adds the allowlist entry, links first Google identity atomically, and preserves staff identity", async () => {
  const invited = await inviteUser(db, admin, input);
  expect(invited.status).toBe("pending");
  expect(invited.activatedAt).toBeNull();
  const actor = await resolveUser(db, identity);
  expect(actor).toEqual({
    userId: invited.id,
    role: "part_time_staff",
    });
  expect(await resolveUser(db, identity)).toEqual(actor);
  await db
    .update(schema.users)
    .set({ role: "salesperson" })
    .where(eq(schema.users.id, invited.id));
  expect(await resolveUser(db, identity)).toMatchObject({
    role: "salesperson",
    });
  expect((await listUsers(db))[0]).toMatchObject({
    id: invited.id,
    name: "Invited Person",
    status: "active",
  });
  expect(await resolveUser(db, { ...identity, sub: admin.userId })).toBeNull();
  await expect(
    inviteUser(db, admin, { ...input, email: input.email.toUpperCase() }),
  ).rejects.toMatchObject({ code: "USER_EXISTS" });
});
it("doesn't create an app user for an uninvited identity", async () => {
  expect(await resolveUser(db, identity)).toBeNull();
  expect(await listUsers(db)).toEqual([]);
});
it("changes the allowlisted contact email while retaining the Google identity", async () => {
  const invited = await inviteUser(db, admin, input);
  expect(await resolveUser(db, identity)).toMatchObject({ userId: invited.id });
  const updated = await changeUserEmail(db, admin, invited.id, "new-contact@gmail.com");
  expect(updated.email).toBe("new-contact@gmail.com");
  expect(await resolveUser(db, identity)).toMatchObject({ userId: invited.id });
  const [row] = await db.select().from(schema.users).where(eq(schema.users.id, invited.id));
  expect(row.authId).toBe(identity.sub);
  const jobs = await db.select({ type: schema.jobs.type }).from(schema.jobs);
  expect(jobs.map((job) => job.type)).toContain("event:user.email_changed");
});
it("supports resend, revoke, re-invite and deactivation/reactivation without losing name or history", async () => {
  const user = await inviteUser(db, admin, input);
  expect((await changeUser(db, admin, user.id, "resend")).status).toBe(
    "pending",
  );
  await changeUser(db, admin, user.id, "revoke");
  expect(await resolveUser(db, identity)).toBeNull();
  const reissued = await inviteUser(db, admin, input);
  expect(reissued.id).toBe(user.id);
  const actor = (await resolveUser(db, identity))!;
  const entityId = crypto.randomUUID();
  await writeAudit(db, actor, {
    entityType: "client",
    entityId,
    action: "create",
    before: null,
    after: { name: "History fixture" },
  });
  await recordSessions(db, actor, [
    {
      id: crypto.randomUUID(),
      startedAt: "2026-10-20T15:00:00.000Z",
      endedAt: "2026-10-20T15:01:00.000Z",
      activity: "general",
      recordType: null,
      recordId: null,
    },
  ]);
  try {
    await changeUser(db, admin, user.id, "deactivate");
    expect(await resolveUser(db, identity)).toBeNull();
    expect((await listUsers(db))[0]).toMatchObject({
      name: identity.name,
      status: "deactivated",
    });
    expect(
      (await listHistory(db, "client", entityId, (v) => v))[0],
    ).toMatchObject({ actorId: user.id, actorName: identity.name });
    const report = await timeReport(db, admin, {
      from: "2026-10-20",
      to: "2026-10-20",
      userId: user.id,
    });
    expect(report.workload).toEqual([
      {
        userId: user.id,
        userName: identity.name,
        activity: "general",
        seconds: 60,
      },
    ]);
    await changeUser(db, admin, user.id, "reactivate");
    expect(await resolveUser(db, identity)).toEqual(actor);
    await expect(
      changeUser(db, admin, user.id, "resend"),
    ).rejects.toMatchObject({ code: "INVALID_USER_STATE" });
    await expect(
      changeUser(db, actor, user.id, "deactivate"),
    ).rejects.toMatchObject({ code: "SELF_DEACTIVATION" });
  } finally {
    await db
      .delete(schema.activitySessions)
      .where(eq(schema.activitySessions.userId, user.id));
    await db
      .delete(schema.auditLog)
      .where(eq(schema.auditLog.entityId, entityId));
  }
});
it("the Auth hook refuses uninvited, revoked, deactivated and non-supported providers before creation", async () => {
  const check = async (email: string, provider = "google") =>
    (
      await connection`select public.flowbase_before_user_created(${JSON.stringify({ user: { email, app_metadata: { provider } } })}::jsonb) as result`
    )[0].result;
  expect(await check(input.email)).toHaveProperty("error");
  const user = await inviteUser(db, admin, input);
  expect(await check(input.email.toUpperCase())).toEqual({});
  // Supabase's Admin invite creates the pending Auth record with provider=email;
  // public email sign-in/sign-up must be disabled in the Supabase configuration.
  expect(await check(input.email, "email")).toEqual({});
  expect(await check(input.email, "github")).toHaveProperty("error");
  await changeUser(db, admin, user.id, "revoke");
  expect(await check(input.email)).toHaveProperty("error");
  await inviteUser(db, admin, input);
  await resolveUser(db, identity);
  await changeUser(db, admin, user.id, "deactivate");
  expect(await check(input.email)).toHaveProperty("error");
});

it("Got it on the time tracking notice is saved for the person, not the browser", async () => {
  const invited = await inviteUser(db, admin, input);
  const actor = (await resolveUser(db, identity))!;
  const other = await inviteUser(db, admin, { ...input, email: "other@gmail.com" });
  const before = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(await trackingNoticeSeen(db, actor)).toEqual({ seen: false });
  expect(await dismissTrackingNotice(db, actor)).toEqual({ seen: true });
  // Any later session of the same person (another device or browser) reads it.
  expect(await trackingNoticeSeen(db, { ...actor })).toEqual({ seen: true });
  // Only their own flag; another person still sees the notice.
  expect(await trackingNoticeSeen(db, { userId: other.id, role: "part_time_staff" })).toEqual({ seen: false });
  const after = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(after.trackingNoticeSeenAt).not.toBeNull();
  // Dismissing doesn't touch updated_at, so an open staff edit doesn't go stale.
  expect(after.updatedAt).toEqual(before.updatedAt);
  // A second Got it keeps the first time.
  await dismissTrackingNotice(db, actor);
  const again = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(again.trackingNoticeSeenAt).toEqual(after.trackingNoticeSeenAt);
});

it("shows the reworded tracking notice once more to people who dismissed the earlier one", async () => {
  const invited = await inviteUser(db, admin, input);
  const actor = (await resolveUser(db, identity))!;
  await dismissTrackingNotice(db, actor);
  const before = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
  const reworded = journal.entries.find((entry) => entry.tag.endsWith("_tracking_notice_again"))!;
  await connection.unsafe(readFileSync(`drizzle/${reworded.tag}.sql`, "utf8"));
  expect(await trackingNoticeSeen(db, actor)).toEqual({ seen: false });
  const cleared = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(cleared.updatedAt).toEqual(before.updatedAt);
  // Got it on the new notice holds.
  await dismissTrackingNotice(db, actor);
  expect(await trackingNoticeSeen(db, actor)).toEqual({ seen: true });
});

it("Sound effects start off, First-load sound and Message sounds on, each saved per person, not per browser", async () => {
  const invited = await inviteUser(db, admin, input);
  const actor = (await resolveUser(db, identity))!;
  const other = await inviteUser(db, admin, { ...input, email: "other@gmail.com" });
  const before = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(await userSounds(db, actor)).toEqual({ soundEffects: false, firstLoadSound: true, messageSounds: true });
  // Each change leaves the other switches as they were.
  expect(await saveSounds(db, actor, { soundEffects: true })).toEqual({ soundEffects: true, firstLoadSound: true, messageSounds: true });
  expect(await saveSounds(db, actor, { messageSounds: false })).toEqual({ soundEffects: true, firstLoadSound: true, messageSounds: false });
  expect(await userSounds(db, { ...actor })).toEqual({ soundEffects: true, firstLoadSound: true, messageSounds: false });
  expect(await saveSounds(db, actor, { firstLoadSound: false })).toEqual({ soundEffects: true, firstLoadSound: false, messageSounds: false });
  // Only their own record.
  expect(await userSounds(db, { userId: other.id, role: "part_time_staff" })).toEqual({ soundEffects: false, firstLoadSound: true, messageSounds: true });
  // It leaves updated_at alone, so an open staff edit doesn't go stale.
  const after = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(after.updatedAt).toEqual(before.updatedAt);
});

it("the migration turns sound effects off for everyone and keeps each person's Sounds choice as Message sounds", async () => {
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] };
  const sqlOf = (suffix: string) => readFileSync(`drizzle/${journal.entries.find((entry) => entry.tag.endsWith(suffix))!.tag}.sql`, "utf8");
  // A scratch table as it was before, so the real, migrated one is untouched.
  const rows = await connection.begin(async (tx) => {
    await tx.unsafe("create schema sound_switches_migration");
    await tx.unsafe("set local search_path to sound_switches_migration");
    await tx.unsafe(`create table users (name text primary key, sounds boolean default true not null)`);
    await tx.unsafe(`insert into users values ('Sample off', false), ('Sample on', true)`);
    await tx.unsafe(sqlOf("_sound_switches"));
    await tx.unsafe(sqlOf("_message_sounds_backfill"));
    const result = await tx.unsafe("select name, sound_effects, message_sounds from users order by name");
    await tx.unsafe("drop schema sound_switches_migration cascade");
    return result.map((row) => ({ ...row }));
  });
  expect(rows).toEqual([
    { name: "Sample off", sound_effects: false, message_sounds: false },
    { name: "Sample on", sound_effects: false, message_sounds: true },
  ]);
});

it("Animations start on and are saved per person, not per browser", async () => {
  const invited = await inviteUser(db, admin, input);
  const actor = (await resolveUser(db, identity))!;
  const other = await inviteUser(db, admin, { ...input, email: "other@gmail.com" });
  const before = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(before.animations).toBe(true);
  expect(await userAnimations(db, actor)).toEqual({ animations: true });
  expect(await saveAnimations(db, actor, false)).toEqual({ animations: false });
  expect(await userAnimations(db, { ...actor })).toEqual({ animations: false });
  // Only their own record, and only this switch.
  expect(await userAnimations(db, { userId: other.id, role: "part_time_staff" })).toEqual({ animations: true });
  expect(await userSounds(db, actor)).toEqual({ soundEffects: false, firstLoadSound: true, messageSounds: true });
  // It leaves updated_at alone, so an open staff edit doesn't go stale.
  const after = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(after.updatedAt).toEqual(before.updatedAt);
});

it("Keyboard shortcuts start as the defaults and are saved per person, not per browser", async () => {
  const invited = await inviteUser(db, admin, input);
  const actor = (await resolveUser(db, identity))!;
  const other = await inviteUser(db, admin, { ...input, email: "other@gmail.com" });
  const before = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(await userShortcuts(db, actor)).toEqual({ shortcuts: {} });
  expect(await saveShortcuts(db, actor, { "new-task": "t", "new-lead": null })).toEqual({ shortcuts: { "new-task": "t", "new-lead": null } });
  // Another browser reads them after sign-in; nobody else has them.
  expect(await userShortcuts(db, { ...actor })).toEqual({ shortcuts: { "new-task": "t", "new-lead": null } });
  expect(await userShortcuts(db, { userId: other.id, role: "part_time_staff" })).toEqual({ shortcuts: {} });
  // Reset all.
  await saveShortcuts(db, actor, {});
  expect(await userShortcuts(db, actor)).toEqual({ shortcuts: {} });
  // It leaves updated_at alone, so an open staff edit doesn't go stale.
  const after = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(after.updatedAt).toEqual(before.updatedAt);
});

it("Appearance starts on Match my device and is saved per person, not per browser", async () => {
  const invited = await inviteUser(db, admin, input);
  const actor = (await resolveUser(db, identity))!;
  const other = await inviteUser(db, admin, { ...input, email: "other@gmail.com" });
  const before = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  // A new person has made no choice: Match my device.
  expect(before.appearance).toBe("system");
  expect(await userAppearance(db, actor)).toEqual({ appearance: "system" });
  // Saved on their user, so another browser reads Dark after sign-in.
  expect(await saveAppearance(db, actor, "dark")).toEqual({ appearance: "dark" });
  expect(await userAppearance(db, { ...actor })).toEqual({ appearance: "dark" });
  // Light is a choice like Dark, and it stays.
  await saveAppearance(db, actor, "light");
  expect(await userAppearance(db, actor)).toEqual({ appearance: "light" });
  // Only their own record.
  expect(await userAppearance(db, { userId: other.id, role: "part_time_staff" })).toEqual({ appearance: "system" });
  // Anything else is refused by the database.
  await expect(db.update(schema.users).set({ appearance: "sepia" as "light" }).where(eq(schema.users.id, invited.id))).rejects.toThrow();
  // It leaves updated_at alone, so an open staff edit doesn't go stale.
  const after = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(after.updatedAt).toEqual(before.updatedAt);
});

it("the after-update note is recorded per person and version, not per browser", async () => {
  const invited = await inviteUser(db, admin, input);
  const actor = (await resolveUser(db, identity))!;
  const other = await inviteUser(db, admin, { ...input, email: "other@gmail.com" });
  const before = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  // Never recorded: the app records the current version quietly.
  expect(await versionNoticeSeen(db, actor)).toEqual({ seenVersion: null });
  expect(await dismissVersionNotice(db, actor, "0.1.0")).toEqual({ seenVersion: "0.1.0" });
  expect(await versionNoticeSeen(db, { ...actor })).toEqual({ seenVersion: "0.1.0" });
  // Closing the note for a newer version replaces it.
  await dismissVersionNotice(db, actor, "0.2.0");
  expect(await versionNoticeSeen(db, actor)).toEqual({ seenVersion: "0.2.0" });
  // Only their own record.
  expect(await versionNoticeSeen(db, { userId: other.id, role: "part_time_staff" })).toEqual({ seenVersion: null });
  // It leaves updated_at alone, so an open staff edit doesn't go stale.
  const after = (await db.select().from(schema.users).where(eq(schema.users.id, invited.id)))[0];
  expect(after.updatedAt).toEqual(before.updatedAt);
});
