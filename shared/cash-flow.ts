import { z } from "zod";
import type { Answer } from "./analytics";
import { allocatePayments, scheduleKindSchema, type ScheduleLike } from "./payments";
import { inRange, periodOf, type DateRange } from "./report-periods";
import { id, localDate } from "./schema-primitives";
import { addLocalDays } from "./time";

// Cash Flow: the scheduled payments clients still owe, by the day each is due.
// Payments due in only: there are no expenses here, so there is never a net.
// Money is whole cents and dates are New York dates.
const cents = z.number().int().nonnegative();
export const cashFlowReportSchema = z.object({
  // The day the report was read, which overdue is measured against.
  today: localDate,
  // Every installment with money still owed, oldest due first, overdue or due on
  // any later day: the weeks and the months are both worked out from these.
  installments: z.object({
    id,
    eventId: id,
    eventTitle: z.string(),
    kind: scheduleKindSchema,
    label: z.string(),
    dueDate: localDate,
    amountCents: cents,
    // What the payments spread to it have left owed.
    remainingCents: cents,
    overdue: z.boolean(),
    // The event's invoice, once it has one.
    invoice: z.object({ id, number: z.string() }).nullable(),
  }).array(),
  // Payments received since the start of this week or this month, whichever is
  // earlier, added up by the day they came in.
  received: z.object({ date: localDate, cents }).array(),
  // Invoices that ask for more than their event's schedule, and that much of
  // them still owed: it has no due date, so it is in no week or month.
  undated: z.object({ invoices: z.number().int().nonnegative(), cents }),
});
export type CashFlowReport = z.infer<typeof cashFlowReportSchema>;
export type DueInstallment = CashFlowReport["installments"][number];

const sum = <T>(rows: readonly T[], read: (row: T) => number) => rows.reduce((all, row) => all + read(row), 0);

// What one event's client still owes, spread as its Payments card spreads it:
// what was received covers the oldest due first. `items` come in due order.
// `undatedCents` is what an invoice asks for past the schedule (null: no invoice,
// or one still waiting for its lines).
export function stillOwed<T extends ScheduleLike>(items: T[], receivedCents: number, invoiceCents: number | null, today: string) {
  const installments = allocatePayments(items, receivedCents, today).filter((item) => item.remainingCents > 0);
  const askedCents = Math.max(sum(items, (item) => item.amountCents), invoiceCents ?? 0);
  return { installments, undatedCents: Math.max(askedCents - receivedCents, 0) - sum(installments, (item) => item.remainingCents) };
}

export type CashFlowUnit = "week" | "month";
const PERIODS = 6;

// Monday to Sunday.
function weekOf(date: string): DateRange {
  const from = addLocalDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));
  return { from, to: addLocalDays(from, 6) };
}
// This week (or month) and the five after it.
export function cashFlowPeriods(by: CashFlowUnit, today: string): DateRange[] {
  let date = today;
  return Array.from({ length: PERIODS }, () => {
    const range = by === "week" ? weekOf(date) : periodOf("month", date).range;
    date = addLocalDays(range.to, 1);
    return range;
  });
}
// The first day the report needs payments from.
export const receivedSince = (today: string) =>
  [cashFlowPeriods("week", today)[0].from, cashFlowPeriods("month", today)[0].from].sort()[0];

export const OVERDUE = "overdue";
export type CashFlowGroup = {
  // OVERDUE, or the first day of the week or month.
  key: string;
  installments: DueInstallment[];
  depositCents: number;
  // Every installment but the deposits.
  balanceCents: number;
  // Null where nothing can have been received: Overdue, and a week to come.
  receivedCents: number | null;
};
export type CashFlow = {
  // Overdue, then the six weeks or months. An installment is in one of them.
  groups: CashFlowGroup[];
  // What is still owed on the installments in the groups, overdue ones included.
  status: Answer;
  installments: DueInstallment[];
  overdueCents: number;
  dueCents: number;
  // Received so far this week (or month). Never part of the amounts due.
  receivedCents: number;
  // How many installments are due after the last week or month.
  later: number;
};

export function cashFlowBy(by: CashFlowUnit, { today, installments: all, received }: CashFlowReport): CashFlow {
  const group = (key: string, installments: DueInstallment[], receivedCents: number | null): CashFlowGroup => ({
    key, installments, receivedCents,
    depositCents: sum(installments.filter((item) => item.kind === "deposit"), (item) => item.remainingCents),
    balanceCents: sum(installments.filter((item) => item.kind !== "deposit"), (item) => item.remainingCents),
  });
  const due = all.filter((item) => !item.overdue);
  const periods = cashFlowPeriods(by, today);
  const receivedCents = sum(received.filter(({ date }) => inRange(date, periods[0])), (day) => day.cents);
  const groups = [
    group(OVERDUE, all.filter((item) => item.overdue), null),
    ...periods.map((range, index) => group(range.from, due.filter((item) => inRange(item.dueDate, range)), index ? null : receivedCents)),
  ];
  const installments = groups.flatMap((each) => each.installments);
  const [overdueCents, ...dueCents] = groups.map((each) => each.depositCents + each.balanceCents);
  const counted = { records: installments.length, leftOut: [] };
  return {
    groups, installments, overdueCents, receivedCents,
    dueCents: sum(dueCents, (value) => value),
    status: installments.length ? { state: "value", value: sum(installments, (item) => item.remainingCents), ...counted } : { state: "no_records", ...counted },
    later: all.length - installments.length,
  };
}
