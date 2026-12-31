import { eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { PayPerson } from "../../../shared/pay-rates";
import { changeText, type HoursChange } from "../../../shared/work-hours";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { hoursEntries, users } from "../../db/schema";
import { deliverNow } from "../../notifications/fanout";
import { rateIn, type PayBook } from "./pay-rates";
import { auditOf, rowById, snapshotOf, userName, type HoursRecord, type LoadedRow } from "./hours-rows";

// The writes behind every change to worked hours: the row, its entry in the
// change history, and the words its owner reads when someone else made it.

type Values = Partial<typeof hoursEntries.$inferInsert>;
export const notApproved = { approvedBy: null, approvedAt: null, rateType: null, rateCents: null, rateScope: null } satisfies Values;
// Approving keeps the rate the row has that day, so a later one can't reach it. A
// position nobody has set a rate for keeps none, and takes the first one set.
export function approval(book: PayBook, person: PayPerson, row: Pick<HoursRecord, "positionId" | "workDate" | "submittedAt">, actor: Pick<Actor, "userId">, now = new Date()) {
  const rate = rateIn(book, person, row.positionId, row.workDate);
  return {
    status: "approved", note: "", approvedBy: actor.userId, approvedAt: now, submittedAt: row.submittedAt ?? now,
    rateType: rate?.payType ?? null, rateCents: rate?.rateCents ?? null, rateScope: rate?.scope ?? null,
  } satisfies Values;
}

export async function insertRow(tx: DbLike, actor: Pick<Actor, "userId">, person: PayPerson, values: Omit<typeof hoursEntries.$inferInsert, "userId" | "personName">): Promise<LoadedRow> {
  const [{ id }] = await tx.insert(hoursEntries)
    .values({ ...values, userId: person.userId, personName: person.userId ? "" : person.name.trim(), createdBy: actor.userId, updatedBy: actor.userId })
    .returning({ id: hoursEntries.id });
  const after = await rowById(tx, id);
  await writeAudit(tx, actor, { entityType: "hours_entry", entityId: id, action: "create", before: null, after: auditOf(after) });
  return after;
}
export async function updateRow(tx: DbLike, actor: Pick<Actor, "userId">, before: LoadedRow, values: Values): Promise<LoadedRow> {
  await tx.update(hoursEntries).set({ ...values, updatedBy: actor.userId }).where(eq(hoursEntries.id, before.row.id));
  const after = await rowById(tx, before.row.id);
  await writeAudit(tx, actor, { entityType: "hours_entry", entityId: before.row.id, action: "update", before: auditOf(before), after: auditOf(after) });
  return after;
}
export async function deleteRow(tx: DbLike, actor: Pick<Actor, "userId">, before: LoadedRow) {
  await tx.update(hoursEntries).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(eq(hoursEntries.id, before.row.id));
  await writeAudit(tx, actor, { entityType: "hours_entry", entityId: before.row.id, action: "archive", before: auditOf(before), after: auditOf(before) });
}

export async function actorName(tx: DbLike, actor: Pick<Actor, "userId">): Promise<string> {
  const [row] = await tx.select({ name: userName }).from(users).where(eq(users.id, actor.userId));
  return row?.name || "Someone";
}
export const changeOf = (kind: HoursChange["kind"], by: string, before: LoadedRow | null, after: LoadedRow | null, at = new Date()): HoursChange =>
  ({ kind, by, at: at.toISOString(), before: before && snapshotOf(before), after: after && snapshotOf(after) });
export const sameTimes = (a: HoursRecord, b: Pick<HoursRecord, "workDate" | "startsAt" | "endsAt" | "positionId" | "eventId">) =>
  a.workDate === b.workDate && a.startsAt.getTime() === b.startsAt.getTime() && a.endsAt.getTime() === b.endsAt.getTime()
  && a.positionId === b.positionId && a.eventId === b.eventId;

// One notice for everything someone else just changed in a person's hours. Nobody
// is told about their own changes, and someone without an account isn't told.
export async function tellPerson(tx: DbLike, actor: Pick<Actor, "userId">, person: PayPerson, changes: readonly HoursChange[], note = "") {
  if (!changes.length || !person.userId || person.userId === actor.userId) return;
  const { by, kind } = changes[0];
  const day = changes[0].after?.date ?? changes[0].before?.date;
  await deliverNow(tx, "hours_changed", `hours.changed:${crypto.randomUUID()}`, [{
    userId: person.userId,
    title: kind === "sent_back" ? `${by} Sent Your Hours Back` : `${by} Changed Your Hours`,
    body: [...changes.map(changeText), note].filter(Boolean).join("\n"),
    link: `/compensation/hours${day ? `?period=${day}` : ""}`,
  }]);
}
