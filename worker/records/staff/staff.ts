import { and, asc, eq, gt, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { activeRoleKeys, isAdminRole, mayGiveRole, type Actor } from "../../../shared/access";
import { can } from "../../../shared/policy";
import {
  selfEditableStaffFields,
  staffIds,
  staffMemberSchema,
  type StaffCreate,
  type StaffMember,
  type StaffUpdate,
} from "../../../shared/staff";
import { isSamePerson, ownRatesText } from "../../../shared/pay-rates";
import { richTextPlain } from "../../../shared/rich-text-plain";
import { seesContacts, serializeFields } from "../../../shared/visibility";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { approvalRequests, eventShifts, eventStaffSlots, events, staffPay, staffPayExceptions, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { staffNotesText } from "../notes/record-notes";
import { assertMayChangeAccount, assertMayGiveRole, assertMayTakeRole } from "../settings/engineer-role";
import { assertListLabels } from "../settings/settings";
import { currentStaffRates } from "./pay-rates";
import { staffSkillsByUser } from "./skills";

// Staff directory and profiles. Everyone signed in reads the directory;
// phone numbers and notes follow shared/visibility.ts. Anyone edits their own
// phone number and SMS consent; users.manage (Admin) edits everything.

// The name pay is linked by: the directory's name for the person.
export const staffFullName = (row: { name: string; email: string }) => (row.name || row.email).trim();

// employeeId: the staff ID worked out from every listed phone number;
// audit snapshots leave it blank because it isn't stored. notes: the Company
// notes about them as one plain text, which have a history of their own.
export const toStaffMember = (row: typeof users.$inferSelect, employeeId = "", notes: string | null = null): StaffMember =>
  staffMemberSchema.parse({
    id: row.id,
    name: row.name || row.email,
    email: row.email,
    secondaryEmail: row.secondaryEmail,
    mobile: row.mobile,
    // Staff without accounts have no user type.
    role: row.hasAccount ? row.role : null,
    hasAccount: row.hasAccount,
    status: row.status,
    active: row.status === "active",
    positions: row.positions,
    notes,
    address: row.address,
    employeeId,
    drives: row.drives,
    hasCar: row.hasCar,
    smsConsent: row.smsConsentAt !== null,
    smsConsentAt: row.smsConsentAt?.toISOString() ?? null,
    proposalTitle: row.proposalTitle,
    proposalBio: row.proposalBio,
  });

const forActor = (actor: Actor, member: StaffMember) =>
  serializeFields(actor, "staff_member", member, { subjectUserId: member.id });

const listed = and(isNull(users.archivedAt), ne(users.status, "revoked"));

// Staff IDs across everyone in the directory.
async function directoryIds(db: DbLike) {
  return staffIds(await db.select({ id: users.id, mobile: users.mobile }).from(users).where(listed));
}
// What the Company notes about people say, for whoever may read them.
async function notesAbout(db: DbLike, actor: Actor, ids: string[]) {
  const notes = seesContacts(actor) ? await staffNotesText(db, ids) : new Map();
  return (id: string) => richTextPlain(notes.get(id));
}
const presented = async (db: DbLike, actor: Actor, row: typeof users.$inferSelect) => ({
  ...forActor(actor, toStaffMember(row, (await directoryIds(db)).get(row.id) ?? "", (await notesAbout(db, actor, [row.id]))(row.id))),
  skills: (await staffSkillsByUser(db, [row.id])).get(row.id) ?? [],
});

// The pay type and the rates someone has of their own ride along only for people
// who may read pay: everyone else's response has no pay keys at all.
async function withPay(db: DbLike, actor: Actor, members: StaffMember[]): Promise<StaffMember[]> {
  if (!can(actor, "staff.pay.read")) return members;
  const rates = await currentStaffRates(db);
  return members.map((member) => {
    const own = rates.filter((rate) => isSamePerson({ userId: rate.userId, name: rate.staffName }, { userId: member.id, name: member.name }));
    const all = own.find((rate) => rate.positionId === null && rate.unplacedLabel === null);
    return { ...member, payType: all?.payType ?? null, payRate: ownRatesText(own) };
  });
}

// Each person's positions on the staffing sheet (live slots of live
// shifts and events), for the directory's Positions column.
async function scheduledPositions(db: DbLike) {
  const rows = await db.selectDistinct({ userId: eventStaffSlots.assigneeId, position: eventStaffSlots.position })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(and(isNull(eventStaffSlots.archivedAt), isNull(eventShifts.archivedAt), isNull(events.archivedAt),
      isNotNull(eventStaffSlots.assigneeId)));
  const byUser = new Map<string, string[]>();
  for (const row of rows) if (row.userId && row.position) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row.position]);
  for (const positions of byUser.values()) positions.sort((a, b) => a.localeCompare(b));
  return byUser;
}

// `scheduled`: with the positions each person is scheduled for, which only the
// directory shows and which reads every live staffing slot.
export async function listStaff(db: DbLike, actor: Actor, { scheduled: withScheduled = false } = {}) {
  const rows = await db
    .select()
    .from(users)
    .where(listed)
    .orderBy(asc(users.name), asc(users.email));
  const ids = staffIds(rows);
  const scheduled = withScheduled ? await scheduledPositions(db) : null;
  const skills = await staffSkillsByUser(db);
  const notes = await notesAbout(db, actor, rows.map((row) => row.id));
  return withPay(db, actor, rows.map((row) => ({
    ...forActor(actor, toStaffMember(row, ids.get(row.id) ?? "", notes(row.id))),
    ...(scheduled && { scheduledPositions: scheduled.get(row.id) ?? [] }),
    skills: skills.get(row.id) ?? [],
  })));
}

// A person in the directory; anyone else isn't there.
export async function findListedStaff(db: DbLike, id: string) {
  const [row] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, id), listed));
  if (!row) throw notFound("Staff member");
}

export async function getStaffMember(db: DbLike, actor: Actor, id: string) {
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, id), listed));
  if (!row) throw notFound("Staff member");
  const [member] = await withPay(db, actor, [await presented(db, actor, row)]);
  // The person's change waiting for Admin, for them and for Admin.
  return id === actor.userId || can(actor, "users.manage")
    ? { ...member, proposalRequest: await pendingProposalRequest(db, id) }
    : member;
}

// The subject type of a person's own proposal title and bio change.
export const PROPOSAL_BIO_SUBJECT = "staff_proposal_bio";
// Their pending request, if any: when it was sent and the requested values.
export async function pendingProposalRequest(db: DbLike, userId: string) {
  const [row] = await db
    .select()
    .from(approvalRequests)
    .where(and(eq(approvalRequests.subjectType, PROPOSAL_BIO_SUBJECT), eq(approvalRequests.subjectId, userId), eq(approvalRequests.status, "pending")))
    .orderBy(sql`${approvalRequests.createdAt} desc`)
    .limit(1);
  if (!row?.proposedChange) return null;
  const change = row.proposedChange;
  return {
    id: row.id,
    sentAt: row.createdAt.toISOString(),
    proposalTitle: String(change.proposalTitle?.to ?? change.proposalTitle?.from ?? ""),
    proposalBio: String(change.proposalBio?.to ?? change.proposalBio?.from ?? ""),
  };
}

// Pay from before a person had an id is kept by full name, so two listed staff
// can't share one.
async function assertNameFree(tx: DbLike, name: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        listed,
        sql`lower(trim(coalesce(nullif(${users.name}, ''), ${users.email}))) = ${name.trim().toLowerCase()}`,
        exceptId ? ne(users.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (taken)
    throw new ApiError(
      409,
      "DUPLICATE_NAME",
      `Another staff member is named ${name.trim()}. Pay is linked by full name, so give each person a different name.`,
      { field: "name" },
    );
}

// Moves pay rows to a staff member's new name in the same transaction as the
// rename, audit-logged like any pay change.
async function renamePay(tx: DbLike, actor: Actor, from: string, to: string) {
  const pay = await tx
    .update(staffPay)
    .set({ staffFullName: to, updatedBy: actor.userId })
    .where(and(sql`lower(${staffPay.staffFullName}) = ${from.toLowerCase()}`, isNull(staffPay.archivedAt)))
    .returning({ id: staffPay.id });
  const exceptions = await tx
    .update(staffPayExceptions)
    .set({ staffFullName: to, updatedBy: actor.userId })
    .where(and(sql`lower(${staffPayExceptions.staffFullName}) = ${from.toLowerCase()}`, isNull(staffPayExceptions.archivedAt)))
    .returning({ id: staffPayExceptions.id });
  for (const row of pay)
    await writeAudit(tx, actor, { entityType: "staff_pay", entityId: row.id, action: "update", before: { staffFullName: from }, after: { staffFullName: to } });
  for (const row of exceptions)
    await writeAudit(tx, actor, { entityType: "staff_pay_exception", entityId: row.id, action: "update", before: { staffFullName: from }, after: { staffFullName: to } });
}

// An Admin adds someone who has no Flowbase account: no email, no
// invite, no sign-in, blank role, schedulable, never notified.
export async function createStaffMember(db: Db, actor: Actor, input: StaffCreate) {
  if (!can(actor, "users.manage")) throw forbidden();
  return db.transaction(async (tx) => {
    const name = input.name.trim();
    await assertNameFree(tx, name);
    if (input.positions?.length) await assertListLabels(tx, "staff_position", input.positions, []);
    const [row] = await tx
      .insert(users)
      .values({
        email: "",
        name,
        mobile: input.mobile ?? "",
        positions: input.positions ?? [],
        // Stored as the least privileged role; shown blank and never used,
        // because a staff member without an account never signs in.
        role: "part_time_staff",
        status: "active",
        hasAccount: false,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    const member = toStaffMember(row);
    await writeAudit(tx, actor, { entityType: "user", entityId: row.id, action: "create", before: null, after: member });
    return presented(tx, actor, row);
  });
}

// Delete from the directory (rules): your own account, people on upcoming
// shifts and, unless you are one, Software Engineers are skipped.
export async function staffDeleteBlocked(db: DbLike, actor: Actor, id: string): Promise<string | null> {
  if (id === actor.userId) return "is your own account";
  const protectedRole = await staffPurgeBlocked(db, actor, id);
  if (protectedRole) return protectedRole;
  const [upcoming] = await db
    .select({ id: eventStaffSlots.id })
    .from(eventStaffSlots)
    .innerJoin(eventShifts, eq(eventShifts.id, eventStaffSlots.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(
      and(
        eq(eventStaffSlots.assigneeId, id),
        isNull(eventStaffSlots.archivedAt),
        isNull(eventShifts.archivedAt),
        isNull(events.archivedAt),
        gt(eventShifts.startsAt, new Date()),
      ),
    )
    .limit(1);
  return upcoming ? "is on upcoming shifts" : null;
}

// Why a deleted person's account can't be deleted permanently either.
export async function staffPurgeBlocked(db: DbLike, actor: Actor, id: string): Promise<string | null> {
  const [account] = await db.select({ role: users.role }).from(users).where(eq(users.id, id));
  return account && !mayGiveRole(actor.role, account.role) ? "is a Software Engineer, whom only a Software Engineer can delete" : null;
}

export async function staffDeleteName(db: DbLike, actor: Actor, id: string) {
  return (await getStaffMember(db, actor, id)).name;
}

export async function setStaffArchived(db: Db, actor: Actor, id: string, archived: boolean) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(users).where(eq(users.id, id)).for("update");
    if (!row || row.status === "revoked") throw notFound("Staff member");
    if (archived) await assertMayTakeRole(tx, actor, row);
    else {
      assertMayChangeAccount(actor, row);
      await assertNameFree(tx, staffFullName(row), id);
    }
    const [updated] = await tx
      .update(users)
      .set({ archivedAt: archived ? new Date() : null, updatedBy: actor.userId })
      .where(eq(users.id, id))
      .returning();
    await writeAudit(tx, actor, {
      entityType: "user",
      entityId: id,
      action: archived ? "archive" : "restore",
      before: toStaffMember(row),
      after: toStaffMember(updated),
    });
    return toStaffMember(updated);
  });
}

export async function updateStaffMember(
  db: Db,
  actor: Actor,
  id: string,
  input: StaffUpdate,
) {
  const manages = can(actor, "users.manage");
  const fields = Object.keys(input) as (keyof StaffUpdate)[];
  // Admin and Technical change roles, one by one or in bulk.
  const rolesOnly = fields.length > 0 && fields.every((field) => field === "role");
  if (!manages && !(rolesOnly && can(actor, "staff.roles"))) {
    if (id !== actor.userId) throw forbidden();
    if (
      fields.some(
        (field) =>
          !(selfEditableStaffFields as readonly string[]).includes(field),
      )
    )
      throw new ApiError(
        403,
        "FORBIDDEN",
        "You can change only your mobile number and SMS consent.",
      );
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, id), listed))
      .for("update");
    if (!row) throw notFound("Staff member");
    if (input.role && input.role !== row.role && row.hasAccount) {
      assertMayGiveRole(actor, input.role);
      await assertMayTakeRole(tx, actor, row);
    }
    // Changing your own role could remove the last Admin.
    if (id === actor.userId && input.role && input.role !== row.role)
      throw new ApiError(
        409,
        "SELF_ROLE_CHANGE",
        "Ask another Admin to change your role.",
      );
    if (input.role && input.role !== row.role) {
      // Staff without accounts keep a blank role.
      if (!row.hasAccount)
        throw new ApiError(409, "NO_ACCOUNT", "Staff without an account have no role.");
      // Only an Admin grants or removes Admin.
      if (!manages && (isAdminRole(input.role) || isAdminRole(row.role)))
        throw new ApiError(403, "FORBIDDEN", "Only an Admin can grant or remove the Admin role.");
      // Only a stored, active role can be given.
      if (!activeRoleKeys().includes(input.role))
        throw new ApiError(400, "INVALID_ROLE", "Choose an active role.", { field: "role" });
    }
    if (input.status && input.status !== row.status && row.hasAccount)
      throw new ApiError(409, "HAS_ACCOUNT", "Change this person's account status in Company settings › Staff.");
    if (input.positions)
      await assertListLabels(tx, "staff_position", input.positions, row.positions, "positions");
    const before = toStaffMember(row);
    const oldName = staffFullName(row);
    const newName = input.name?.trim();
    if (newName && newName !== oldName) {
      if (newName.toLowerCase() !== oldName.toLowerCase()) await assertNameFree(tx, newName, id);
      await renamePay(tx, actor, oldName, newName);
    }
    const { smsConsent, secondaryEmail, ...values } = input;
    const [updated] = await tx
      .update(users)
      .set({
        ...values,
        ...(secondaryEmail !== undefined && { secondaryEmail: secondaryEmail || null }),
        // The opt-in date is when consent was given; turning it off clears it.
        ...(smsConsent !== undefined && {
          smsConsentAt: smsConsent ? (row.smsConsentAt ?? new Date()) : null,
        }),
        updatedBy: actor.userId,
      })
      .where(eq(users.id, id))
      .returning();
    const after = toStaffMember(updated);
    await writeAudit(tx, actor, {
      entityType: "user",
      entityId: id,
      action: "update",
      before,
      after,
    });
    return presented(tx, actor, updated);
  }).then(async (member) => (await withPay(db, actor, [member]))[0]);
}
