import { and, desc, gte, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  inPeriod, nextPeriod, periodOf, previousPeriod, withSchedule, type PayPeriod, type PaySchedule, type PaySettingsSchedule, type ScheduleVersion,
} from "../../../shared/pay-periods";
import { addLocalDays, businessToday } from "../../../shared/time";
import type { PeriodView } from "../../../shared/work-hours";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { hoursEntries, paySchedules, payrolls } from "../../db/schema";
import { ApiError, notFound } from "../../hono";
import { mayReadPay, mayWritePay } from "./pay-rates";

// The pay schedule and the pay periods it makes. Only people with the Staff Pay
// area read or change the schedule; everyone is told their period's dates.

// Hours are written while nobody approves, reopens or moves a period, and those
// three happen one at a time.
export const whilePeriodsHold = (tx: DbLike) => tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('flowbase.payroll'))`);
export const holdPeriods = (tx: DbLike) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('flowbase.payroll'))`);

const toSchedule = ({ firstDay, dueDays, paycheckDays }: PaySchedule): PaySchedule => ({ firstDay, dueDays, paycheckDays });

export async function loadSchedule(db: DbLike): Promise<ScheduleVersion[]> {
  const rows = await db.select().from(paySchedules).where(isNull(paySchedules.archivedAt)).orderBy(sql`${paySchedules.appliesFrom} asc nulls first`);
  return rows.map((row) => ({ ...toSchedule(row), appliesFrom: row.appliesFrom }));
}

// The approved payrolls, by the day their period starts: the last 19 years of them.
const APPROVED_PERIODS = 500;
export type ApprovedPeriod = { id: string; start: string; end: string };
export const approvedPeriods = async (db: DbLike): Promise<ApprovedPeriod[]> =>
  (await db.select({ id: payrolls.id, start: payrolls.startDate, end: payrolls.endDate }).from(payrolls)
    .where(and(isNull(payrolls.reopenedAt), isNull(payrolls.archivedAt))).orderBy(desc(payrolls.startDate)).limit(APPROVED_PERIODS)).reverse();

// The first day a changed schedule can count from: the day after the last period
// that has hours or an approved payroll. null: no period has any.
async function changeFrom(db: DbLike, versions: ScheduleVersion[]): Promise<string | null> {
  const [{ last }] = await db.select({ last: sql<string | null>`max(${hoursEntries.workDate})::text` }).from(hoursEntries).where(isNull(hoursEntries.archivedAt));
  const approved = (await approvedPeriods(db)).at(-1)?.end ?? null;
  const day = [last, approved].filter((each): each is string => each !== null).sort().at(-1);
  const period = day ? periodOf(versions, day) : null;
  return period ? addLocalDays(period.end, 1) : null;
}

export async function getPaySchedule(db: DbLike, actor: Actor): Promise<PaySettingsSchedule> {
  mayReadPay(actor);
  const versions = await loadSchedule(db);
  const latest = versions.at(-1);
  return { schedule: latest ? toSchedule(latest) : null, versions, changeFrom: await changeFrom(db, versions) };
}

export async function savePaySchedule(db: Db, actor: Actor, input: PaySchedule): Promise<PaySettingsSchedule> {
  mayWritePay(actor);
  return db.transaction(async (tx) => {
    await holdPeriods(tx);
    const versions = await loadSchedule(tx);
    const before = versions.at(-1);
    if (before && JSON.stringify(toSchedule(before)) === JSON.stringify(toSchedule(input))) return getPaySchedule(tx, actor);
    const from = await changeFrom(tx, versions);
    const appliesFrom = withSchedule(versions, input, from).at(-1)!.appliesFrom;
    await tx.update(paySchedules).set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(and(isNull(paySchedules.archivedAt), appliesFrom === null ? undefined : gte(paySchedules.appliesFrom, appliesFrom)));
    const [row] = await tx.insert(paySchedules).values({ ...toSchedule(input), appliesFrom, createdBy: actor.userId, updatedBy: actor.userId })
      .returning({ id: paySchedules.id });
    await writeAudit(tx, actor, {
      entityType: "pay_schedule", entityId: row.id, action: before ? "update" : "create",
      before: before ? toSchedule(before) : null, after: { ...toSchedule(input), ...(appliesFrom && { countsFrom: appliesFrom }) },
    });
    return getPaySchedule(tx, actor);
  });
}

// How many periods the picker offers before the current one: a year of them.
const PICKER_PERIODS = 26;

// A period with what decides the rows in it. An approved one has the rows its
// payroll paid. An open one has the rows of its own days and, carried over, the
// ones left out of the approved periods right before it.
export type PeriodScope = PeriodView & {
  payrollId: string | null;
  // The first day of the rows carried over, or the period's own first day.
  carriedFrom: string;
};

export async function periodScope(db: DbLike, date?: string, today = businessToday()): Promise<PeriodScope | null> {
  const versions = await loadSchedule(db);
  const period = periodOf(versions, date ?? today);
  const current = periodOf(versions, today);
  if (!period || !current) return null;
  const approved = await approvedPeriods(db);
  const of = (each: PayPeriod) => approved.find((payroll) => payroll.start === each.start) ?? null;
  const choices: PayPeriod[] = [];
  const next = nextPeriod(versions, current);
  for (let each = next; each && choices.length < PICKER_PERIODS + 2; each = previousPeriod(versions, each)) choices.push(each);
  if (!choices.some((each) => each.start === period.start)) choices.push(period);
  let carriedFrom = period.start;
  if (!of(period))
    for (let each = previousPeriod(versions, period); each && of(each); each = previousPeriod(versions, each)) carriedFrom = each.start;
  return {
    period,
    previous: previousPeriod(versions, period)?.start ?? null,
    next: nextPeriod(versions, period)?.start ?? null,
    current: current.start,
    choices: choices.sort((a, b) => (a.start < b.start ? 1 : -1)),
    approved: of(period) !== null,
    payrollId: of(period)?.id ?? null,
    carriedFrom,
  };
}
export const periodViewOf = ({ period, previous, next, current, choices, approved }: PeriodScope): PeriodView =>
  ({ period, previous, next, current, choices, approved });

// The open period a day's hours are paid in: its own, or the next one whose
// payroll isn't approved.
export async function openPeriodFor(db: DbLike, date: string): Promise<PayPeriod | null> {
  const versions = await loadSchedule(db);
  const approved = await approvedPeriods(db);
  let period = periodOf(versions, date);
  while (period && approved.some((payroll) => payroll.start === period!.start)) period = nextPeriod(versions, period);
  return period;
}

export async function requirePeriod(db: DbLike, date?: string, today?: string): Promise<PeriodScope> {
  const scope = await periodScope(db, date, today);
  if (!scope) throw new ApiError(409, "NO_PAY_SCHEDULE", "Pay periods aren't set up yet.");
  if (date !== undefined && !inPeriod(scope.period, date)) throw notFound("Pay period");
  return scope;
}
