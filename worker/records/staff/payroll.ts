import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { payrollTotals, type NotReady, type PayrollPerson, type PayrollView } from "../../../shared/compensation";
import { periodLabel } from "../../../shared/pay-periods";
import { personKey } from "../../../shared/pay-rates";
import { businessToday, formatBusinessDate } from "../../../shared/time";
import { hoursTotals } from "../../../shared/work-hours";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { hoursEntries, paychecks, payrolls, staffPayExceptions, users } from "../../db/schema";
import { ApiError } from "../../hono";
import { deliverNow } from "../../notifications/fanout";
import { personOf, plainRow, rateOf, userName } from "./hours-rows";
import { mayReadPay, mayWritePay } from "./pay-rates";
import { openPeriodPay, paidPeriodPay, paidRows, type PersonPeriod } from "./pay-run";
import { approvedPeriods, holdPeriods, periodScope, periodViewOf, requirePeriod, type PeriodScope } from "./pay-schedule";

// Compensation › Payroll: what a period owes everyone, and approving it. An
// approved period keeps its own copy of every line, so nothing that changes later
// reaches it. The app pays nobody and works out no taxes.

const nobody: NotReady = { notSubmitted: [], notConfirmed: [], notApproved: [], missingRates: [] };
function notReady(people: readonly PersonPeriod[]): NotReady {
  const names = (which: (person: PersonPeriod) => boolean) => people.filter(which).map(({ person }) => person.name);
  const has = (...statuses: string[]) => ({ rows }: PersonPeriod) => rows.some(({ row }) => statuses.includes(row.status));
  return {
    notSubmitted: names(has("not_submitted", "sent_back")),
    notConfirmed: names(({ cards }) => cards.length > 0),
    notApproved: names(has("submitted")),
    missingRates: people.flatMap(({ person, pay }) => pay.missingRates.map((position) => `${position} (${person.name})`)),
  };
}
const hasOver = (scope: PeriodScope, rows: PersonPeriod["rows"]) =>
  hoursTotals(scope.period, rows.map((row) => plainRow(row, scope.period.start))).weeks.some((week) => week.over);
const toPerson = (scope: PeriodScope) => ({ key, person, rows, status, pay }: PersonPeriod): PayrollPerson =>
  ({ key, ...person, status, over: hasOver(scope, rows), pay });

export async function getPayroll(db: DbLike, actor: Actor, date?: string): Promise<PayrollView> {
  mayReadPay(actor);
  const scope = await periodScope(db, date);
  if (!scope) return { view: null, people: [], notReady: nobody, approved: null };
  const view = periodViewOf(scope);
  if (!scope.payrollId) {
    const { people } = await openPeriodPay(db, scope);
    return { view, people: people.map(toPerson(scope)), notReady: notReady(people), approved: null };
  }
  const [{ payroll, by }] = await db.select({ payroll: payrolls, by: userName }).from(payrolls)
    .leftJoin(users, eq(users.id, payrolls.approvedBy)).where(eq(payrolls.id, scope.payrollId));
  const rows = await paidRows(db, scope.payrollId);
  return {
    // The dates it was paid by.
    view: { ...view, period: { start: payroll.startDate, end: payroll.endDate, dueDate: payroll.dueDate, paycheckDate: payroll.paycheckDate } },
    people: (await paidPeriodPay(db, scope.payrollId)).map(({ key, person, pay }) => {
      const own = rows.filter((row) => personKey(personOf(row)) === key);
      return { key, ...person, status: own.length ? "approved" as const : null, over: hasOver(scope, own), pay };
    }),
    notReady: nobody,
    approved: { by: by || "Someone", at: payroll.approvedAt.toISOString(), locked: (await approvedPeriods(db)).some((each) => each.start > scope.period.start) },
  };
}

// Approves a period: saves what everyone is paid as it is now, and closes its
// hours and exceptions. Hours nobody approved are left out when `leaveOut` says
// so, and the next period pays them.
export async function approvePayroll(db: Db, actor: Actor, input: { period: string; leaveOut: boolean }, today = businessToday()): Promise<PayrollView> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await holdPeriods(tx);
    const scope = await requirePeriod(tx, input.period);
    if (scope.approved) throw new ApiError(409, "ALREADY_APPROVED", "Payroll for this period is approved already.");
    if (today < scope.period.end) throw new ApiError(409, "PERIOD_OPEN", `This period ends on ${formatBusinessDate(scope.period.end)}. Approve its payroll then.`);
    const waiting = notReady((await openPeriodPay(tx, scope)).people);
    if (waiting.missingRates.length)
      throw new ApiError(409, "RATES_MISSING", `Set a pay rate first for ${waiting.missingRates.join(", ")}.`, { notReady: waiting });
    if (!input.leaveOut && [waiting.notSubmitted, waiting.notConfirmed, waiting.notApproved].some((names) => names.length))
      throw new ApiError(409, "NOT_READY", "Some hours aren't approved yet. Approve them, or leave them for the next period.", { notReady: waiting });

    const { book, people: paid, exceptions } = await openPeriodPay(tx, scope, { approvedOnly: true });
    const owed = paid.filter(({ pay }) => pay.lines.length || pay.exceptions.length);
    const totals = payrollTotals(owed);
    const now = new Date();
    const { start, end, dueDate, paycheckDate } = scope.period;
    const [payroll] = await tx.insert(payrolls).values({
      startDate: start, endDate: end, dueDate, paycheckDate, hours: totals.hours, totalCents: totals.totalCents,
      approvedBy: actor.userId, approvedAt: now, createdBy: actor.userId, updatedBy: actor.userId,
    }).returning({ id: payrolls.id });
    if (owed.length)
      await tx.insert(paychecks).values(owed.map(({ person, pay }) => ({
        payrollId: payroll.id, userId: person.userId, staffName: person.name, hours: pay.hours, totalCents: pay.totalCents, detail: pay,
        createdBy: actor.userId, updatedBy: actor.userId,
      })));
    const rows = paid.flatMap((each) => each.rows);
    if (rows.length)
      await tx.update(hoursEntries).set({ payrollId: payroll.id }).where(inArray(hoursEntries.id, rows.map(({ row }) => row.id)));
    // A row approved before its position had a rate keeps the one it is paid at.
    for (const row of rows.filter(({ row }) => row.rateType === null)) {
      const rate = rateOf(book, row);
      if (rate) await tx.update(hoursEntries).set({ rateType: rate.payType, rateCents: rate.rateCents, rateScope: rate.scope }).where(eq(hoursEntries.id, row.row.id));
    }
    if (exceptions.length)
      await tx.update(staffPayExceptions).set({ payrollId: payroll.id }).where(inArray(staffPayExceptions.id, exceptions.map(({ id }) => id)));
    await writeAudit(tx, actor, {
      entityType: "payroll", entityId: payroll.id, action: "create", before: null,
      after: { payrollChange: "approved", hours: totals.hours, totalCents: totals.totalCents },
    });
    await deliverNow(tx, "payroll_approved", `payroll.approved:${payroll.id}`, owed.flatMap(({ person }) => (person.userId ? [{
      userId: person.userId, title: "Paycheck Approved",
      body: `Your pay for ${periodLabel(scope.period)} is approved. Your paycheck comes on ${formatBusinessDate(paycheckDate)}.`,
      link: `/compensation/earnings?period=${start}`,
    }] : [])), now);
    return getPayroll(tx, actor, start);
  });
}

// Opens an approved period again. Its hours and exceptions can change, and the
// payroll it had stays with who reopened it and why.
export async function reopenPayroll(db: Db, actor: Actor, input: { period: string; reason: string }): Promise<PayrollView> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await holdPeriods(tx);
    const scope = await requirePeriod(tx, input.period);
    if (!scope.payrollId) throw new ApiError(409, "NOT_APPROVED", "Payroll for this period isn't approved.");
    if ((await approvedPeriods(tx)).some((each) => each.start > scope.period.start))
      throw new ApiError(409, "LATER_APPROVED", "A later period's payroll is approved. Reopen that one first.");
    const [before] = await tx.update(payrolls)
      .set({ reopenedAt: new Date(), reopenedBy: actor.userId, reopenReason: input.reason, updatedBy: actor.userId })
      .where(and(eq(payrolls.id, scope.payrollId), isNull(payrolls.reopenedAt))).returning();
    await tx.update(hoursEntries).set({ payrollId: null }).where(eq(hoursEntries.payrollId, before.id));
    await tx.update(staffPayExceptions).set({ payrollId: null }).where(eq(staffPayExceptions.payrollId, before.id));
    await writeAudit(tx, actor, {
      entityType: "payroll", entityId: before.id, action: "update",
      before: { payrollChange: "approved", hours: before.hours, totalCents: before.totalCents, reason: null },
      after: { payrollChange: "reopened", hours: null, totalCents: null, reason: input.reason },
    });
    return getPayroll(tx, actor, scope.period.start);
  });
}
