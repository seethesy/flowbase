import { and, eq, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { Earnings, PastPaycheck } from "../../../shared/compensation";
import { payFor } from "../../../shared/pay-run";
import type { DbLike } from "../../db/client";
import { paychecks, payrolls } from "../../db/schema";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { toWaiting } from "./event-hours";
import { actorPerson } from "./hours";
import { openPeriodPay, paidPeriodPay } from "./pay-run";
import { periodScope, periodViewOf } from "./pay-schedule";

// Compensation › Earnings: what the signed-in person is paid, and nobody else.

const nothing = payFor({ rows: [], exceptions: [], replacedEvents: new Set(), salaryCents: null });

export async function getEarnings(db: DbLike, actor: Actor, date?: string): Promise<Earnings> {
  const scope = await periodScope(db, date);
  if (!scope) return { view: null, pay: null, waiting: [] };
  const person = await actorPerson(db, actor);
  const view = periodViewOf(scope);
  if (scope.payrollId) {
    const [paid] = await paidPeriodPay(db, scope.payrollId, person);
    return { view, pay: paid?.pay ?? nothing, waiting: [] };
  }
  const own = (await openPeriodPay(db, scope, { person })).people.at(0);
  return { view, pay: own?.pay ?? nothing, waiting: own?.cards.map(toWaiting) ?? [] };
}

type PaidRow = { check: typeof paychecks.$inferSelect; payroll: typeof payrolls.$inferSelect };
// Past Paychecks, newest first, as they were when their payroll was approved.
export async function listPaychecks(db: DbLike, actor: Actor, page: PageRequest): Promise<Page<PastPaycheck>> {
  const paging = keyset<PaidRow>([
    { column: sql`${payrolls.startDate}::text`, type: "text", desc: true, of: ({ payroll }) => payroll.startDate },
    { column: paychecks.id, type: "uuid", desc: true, of: ({ check }) => check.id },
  ], page);
  const rows = await db.select({ check: paychecks, payroll: payrolls }).from(paychecks)
    .innerJoin(payrolls, eq(payrolls.id, paychecks.payrollId))
    .where(and(eq(paychecks.userId, actor.userId), isNull(paychecks.archivedAt), isNull(payrolls.reopenedAt), isNull(payrolls.archivedAt), paging.where))
    .orderBy(...paging.orderBy).limit(paging.limit);
  return paging.page(rows, (kept) => kept.map(({ check, payroll }) => ({
    id: check.id, start: payroll.startDate, end: payroll.endDate, paycheckDate: payroll.paycheckDate, hours: check.hours, totalCents: check.totalCents,
  })));
}
