import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { and, eq, inArray } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import {
  createStaffMember,
  getStaffMember,
  listStaff,
  updateStaffMember,
} from "../../../worker/records/staff/staff";
import { changeUser, inviteUser, resolveUser } from "../../../worker/records/settings/users";
import { createNote, saveNote } from "../../../worker/records/notes/notes-docs";
import type { Actor } from "../../../shared/access";
import { noteFromText } from "../../../shared/notes";
import { countingDb } from "../counting-db";

if (!process.env.DATABASE_URL)
  throw new Error("DATABASE_URL must point to disposable CI Postgres.");
const connection = postgres(process.env.DATABASE_URL, { max: 1 });
const db = drizzle(connection, { schema });
const system: Actor = {
  userId: "42000000-0000-4000-8000-000000000000",
  role: "admin",
};

let invited = 0;
const invite = async (
  email: string,
  role: Actor["role"],
): Promise<Actor> => {
  const user = await inviteUser(db, system, {
    email,
    role,
    mobile: `20255501${String(++invited).padStart(2, "0")}`,
  });
  await db
    .update(schema.users)
    .set({ status: "active", name: email.split("@")[0] })
    .where(eq(schema.users.id, user.id));
  return { userId: user.id, role };
};
let admin: Actor;
let partTime: Actor;
let fullTime: Actor;
const cleanUp = async () => {
  await db.delete(schema.auditLog).where(eq(schema.auditLog.entityType, "user"));
  // Another file may have left notes with saved versions, which refer to them.
  await db.delete(schema.noteVersions);
  await db.delete(schema.notesDocs);
  await db.delete(schema.users);
};
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await cleanUp();
  admin = await invite("admin@gmail.com", "admin");
  partTime = await invite("server@gmail.com", "part_time_staff");
  fullTime = await invite("lead@gmail.com", "kitchen_lead");
});
afterAll(async () => {
  await cleanUp();
  await connection.end();
});

it("lists staff for everyone, showing phone numbers to FT+ and to the person only, and notes as their Company notes say", async () => {
  await createNote(db, admin, { title: "Trucks", space: "company", place: { kind: "staff", key: fullTime.userId } })
    .then((note) => saveNote(db, admin, note.id, { content: noteFromText("Drives the box truck"), updatedAt: note.updatedAt }));
  const pending = await inviteUser(db, system, {
    email: "new@gmail.com",
    role: "part_time_staff",
    mobile: "2025550000",
  });
  const revoked = await inviteUser(db, system, {
    email: "gone@gmail.com",
    role: "part_time_staff",
    mobile: "2025550001",
  });
  await changeUser(db, system, revoked.id, "revoke");
  const seenByPartTime = await listStaff(db, partTime);
  expect(seenByPartTime.map((m) => m.email).sort()).toEqual([
    "admin@gmail.com",
    "lead@gmail.com",
    "new@gmail.com",
    "server@gmail.com",
  ]);
  const byId = new Map(seenByPartTime.map((m) => [m.id, m]));
  // Own number visible, everyone else's hidden; notes hidden.
  expect(byId.get(partTime.userId)!.mobile).toMatch(/^202555/);
  expect(byId.get(fullTime.userId)).toMatchObject({ mobile: null, notes: null });
  expect(byId.get(pending.id)).toMatchObject({ active: false, status: "pending" });
  const seenByFullTime = await getStaffMember(db, fullTime, partTime.userId);
  expect(seenByFullTime.mobile).toMatch(/^202555/);
  expect((await getStaffMember(db, fullTime, fullTime.userId)).notes).toBe(
    "Drives the box truck",
  );
  await expect(getStaffMember(db, partTime, revoked.id)).rejects.toMatchObject({
    status: 404,
  });
});

it("lets a user change only their own phone number and SMS consent", async () => {
  const saved = await updateStaffMember(db, partTime, partTime.userId, {
    mobile: "2025550188",
    smsConsent: true,
  });
  expect(saved).toMatchObject({ mobile: "2025550188", smsConsent: true });
  const consentedAt = saved.smsConsentAt;
  expect(consentedAt).not.toBeNull();
  // Consent again keeps the original opt-in date; opting out clears it.
  expect(
    (await updateStaffMember(db, partTime, partTime.userId, { smsConsent: true }))
      .smsConsentAt,
  ).toBe(consentedAt);
  expect(
    await updateStaffMember(db, partTime, partTime.userId, { smsConsent: false }),
  ).toMatchObject({ smsConsent: false, smsConsentAt: null });
  // Every field an Admin changes is refused on their own profile, and stays as it was.
  const before = await getStaffMember(db, admin, partTime.userId);
  for (const input of [{ positions: ["Server"] }, { name: "New name" }, { role: "admin" as const }, { address: "12 Example Lane" },
    { drives: true }, { hasCar: true }, { status: "deactivated" as const }, { proposalTitle: "Captain" }, { proposalBio: "Bio" },
    { mobile: "2025550199", positions: ["Server"] }])
    await expect(
      updateStaffMember(db, partTime, partTime.userId, input),
      JSON.stringify(input),
    ).rejects.toMatchObject({ status: 403 });
  expect(await getStaffMember(db, admin, partTime.userId)).toEqual(before);
  await expect(
    updateStaffMember(db, partTime, fullTime.userId, { mobile: "2025550111" }),
  ).rejects.toMatchObject({ status: 403 });
  const [row] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, fullTime.userId));
  expect(row.mobile).not.toBe("2025550111");
});

it("lets Admin edit everything, with positions from the configurable list, and audits it", async () => {
  const saved = await updateStaffMember(db, admin, partTime.userId, {
    name: "Sam Server",
    role: "kitchen_staff",
    positions: ["Server", "Bartender"],
  });
  expect(saved).toMatchObject({
    name: "Sam Server",
    role: "kitchen_staff",
    positions: ["Server", "Bartender"],
  });
  // The sign-in actor picks up the new role on the next request.
  const [row] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, partTime.userId));
  expect(row.role).toBe("kitchen_staff");
  await expect(
    updateStaffMember(db, admin, partTime.userId, { positions: ["Juggler"] }),
  ).rejects.toMatchObject({ status: 400, code: "INVALID_VALUE", extra: { field: "positions" } });
  // A position archived after it was given stays on the profile.
  const [bartender] = await db
    .select()
    .from(schema.listValues)
    .where(
      and(
        eq(schema.listValues.listKey, "staff_position"),
        eq(schema.listValues.label, "Bartender"),
      ),
    );
  await db
    .update(schema.listValues)
    .set({ archivedAt: new Date() })
    .where(eq(schema.listValues.id, bartender.id));
  try {
    await expect(
      updateStaffMember(db, admin, partTime.userId, {
        positions: ["Bartender", "Driver"],
      }),
    ).resolves.toMatchObject({ positions: ["Bartender", "Driver"] });
    await expect(
      updateStaffMember(db, admin, fullTime.userId, { positions: ["Bartender"] }),
    ).rejects.toMatchObject({ code: "INVALID_VALUE" });
  } finally {
    await db
      .update(schema.listValues)
      .set({ archivedAt: null })
      .where(eq(schema.listValues.id, bartender.id));
  }
  await expect(
    updateStaffMember(db, admin, admin.userId, { role: "staff" }),
  ).rejects.toMatchObject({ code: "SELF_ROLE_CHANGE" });
  const entries = await db
    .select()
    .from(schema.auditLog)
    .where(
      and(
        eq(schema.auditLog.entityType, "user"),
        eq(schema.auditLog.entityId, partTime.userId),
      ),
    );
  // Their invitation is an entry too.
  const audit = entries.filter((entry) => entry.changes.accountChange?.after !== "invited");
  expect(entries).toHaveLength(3);
  expect(audit).toHaveLength(2);
  expect(audit.every((entry) => entry.createdBy === admin.userId)).toBe(true);
  expect(audit.map((entry) => entry.changes.positions?.after)).toContainEqual([
    "Server",
    "Bartender",
  ]);
});

it("keeps a name Admin set before the first Google sign-in", async () => {
  const named = await inviteUser(db, system, {
    email: "named@gmail.com",
    role: "part_time_staff",
    mobile: "2025550123",
  });
  await updateStaffMember(db, admin, named.id, { name: "Pat Named" });
  await resolveUser(db, {
    sub: "42000000-0000-4000-8000-000000000009",
    email: "named@gmail.com",
    name: "Google Name",
  });
  expect((await getStaffMember(db, admin, named.id)).name).toBe("Pat Named");
});

// Address, staff ID, drives and has a car, on every staff profile.
it("keeps address, staff ID, drives and has a car for staff without accounts, hiding address and ID below FT+", async () => {
  const noAccount = await createStaffMember(db, admin, { name: "Robin Runner", mobile: "2025550177" });
  const saved = await updateStaffMember(db, admin, noAccount.id, {
    address: "12 Example Lane\nSpringfield",
    drives: true,
    hasCar: false,
  });
  expect(saved).toMatchObject({
    address: "12 Example Lane\nSpringfield",
    // Staff ID: the phone number's last 4 digits.
    employeeId: "0177",
    notes: "",
    drives: true,
    hasCar: false,
  });
  // Saved, not just echoed.
  expect(await getStaffMember(db, admin, noAccount.id)).toMatchObject({ address: "12 Example Lane\nSpringfield", employeeId: "0177", drives: true, hasCar: false });
  expect(await getStaffMember(db, fullTime, noAccount.id)).toMatchObject({ address: "12 Example Lane\nSpringfield", employeeId: "0177" });
  // Below FT+: no address or ID through the API; drives / has a car still show.
  const seen = await getStaffMember(db, partTime, noAccount.id);
  expect(seen).toMatchObject({ address: null, employeeId: null, notes: null, drives: true, hasCar: false });
  const listed = (await listStaff(db, partTime)).find((member) => member.id === noAccount.id);
  expect(listed).toMatchObject({ address: null, employeeId: null, drives: true });
  // Clearing back to "not set".
  await expect(updateStaffMember(db, admin, noAccount.id, { drives: null })).resolves.toMatchObject({ drives: null });
  // Only Admin edits them, including on your own profile.
  await expect(updateStaffMember(db, partTime, partTime.userId, { address: "Somewhere" })).rejects.toMatchObject({ status: 403 });
  await expect(updateStaffMember(db, partTime, partTime.userId, { drives: true })).rejects.toMatchObject({ status: 403 });
  // The person sees their own address and ID (mobile number's rule).
  await updateStaffMember(db, admin, partTime.userId, { address: "1 Own Street" });
  const own = await getStaffMember(db, partTime, partTime.userId);
  expect(own).toMatchObject({ address: "1 Own Street", employeeId: own.mobile!.slice(-4) });
  // A second number ending the same way lengthens both IDs until they differ.
  const twin = await createStaffMember(db, admin, { name: "Sky Twin", mobile: "(202) 554-0177" });
  expect(twin.employeeId).toBe("40177");
  expect((await getStaffMember(db, admin, noAccount.id)).employeeId).toBe("50177");
  // Audited like other profile changes.
  const audit = await db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityType, "user"), eq(schema.auditLog.entityId, noAccount.id)));
  expect(audit.map((entry) => entry.changes.address?.after)).toContain("12 Example Lane\nSpringfield");
  expect(audit.map((entry) => entry.changes.drives?.after)).toContain(true);
});

// The directory carries the positions each person is scheduled for,
// which its Positions column shows when the profile has none.
it("lists each person's scheduled positions, leaving out archived slots", async () => {
  const [event] = await db.insert(schema.events).values({ title: "Synthetic gala",
    startsAt: new Date("2026-12-12T22:00:00.000Z"), status: "preparation" }).returning();
  try {
    const [shift] = await db.insert(schema.eventShifts).values({ eventId: event.id, kind: "event_day",
      startsAt: new Date("2026-12-12T21:00:00.000Z"), endsAt: new Date("2026-12-13T04:00:00.000Z") }).returning();
    await db.insert(schema.eventStaffSlots).values([
      { shiftId: shift.id, position: "Server", department: "service", assigneeId: partTime.userId },
      { shiftId: shift.id, position: "Captain", department: "service", assigneeId: partTime.userId, sortOrder: 1 },
      { shiftId: shift.id, position: "Server", department: "service", assigneeId: partTime.userId, sortOrder: 2 },
      { shiftId: shift.id, position: "Bartender", department: "bar", assigneeId: partTime.userId, sortOrder: 3, archivedAt: new Date() },
      { shiftId: shift.id, position: "Runner", department: "service", assigneeId: null, sortOrder: 4 },
    ]);
    const byId = new Map((await listStaff(db, admin, { scheduled: true })).map((member) => [member.id, member]));
    expect(byId.get(partTime.userId)).toMatchObject({ positions: [], scheduledPositions: ["Captain", "Server"] });
    expect(byId.get(fullTime.userId)?.scheduledPositions).toEqual([]);
    // A picker's list is the same people without them, and reads no staffing slot.
    const counted = countingDb(connection);
    let picker: Awaited<ReturnType<typeof listStaff>> = [];
    const statements = await counted.during(async () => { picker = await listStaff(counted.db, admin); });
    expect(picker).toEqual([...byId.values()].map((member) => ({ ...member, scheduledPositions: undefined })));
    expect(statements.filter((statement) => statement.includes("event_staff_slots"))).toEqual([]);
  } finally {
    const shifts = db.select({ id: schema.eventShifts.id }).from(schema.eventShifts).where(eq(schema.eventShifts.eventId, event.id));
    await db.delete(schema.eventStaffSlots).where(inArray(schema.eventStaffSlots.shiftId, shifts));
    await db.delete(schema.eventShifts).where(eq(schema.eventShifts.eventId, event.id));
    await db.delete(schema.events).where(eq(schema.events.id, event.id));
  }
});
