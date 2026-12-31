import { z } from "zod";
import { localDate } from "./schema-primitives";
import { addLocalDays, businessToday, formatBusinessDate, withoutYear } from "./time";

// Pay periods: two weeks each, one after another without a gap, counted in both
// directions from the first day an Admin set. Hours are due and the paycheck
// comes some days after a period ends. A changed schedule counts from the first
// period without hours, so there can be several versions, each for the days
// from its `appliesFrom` on. Every date is a New York day.

export const PERIOD_DAYS = 14;
export const MAX_DUE_DAYS = 7;
export const MAX_PAYCHECK_DAYS = 21;
// A year is 26 two-week periods: what a salary is divided by.
export const PERIODS_A_YEAR = 26;

export const payScheduleSchema = z.object({
  firstDay: localDate,
  dueDays: z.number().int().min(0).max(MAX_DUE_DAYS),
  paycheckDays: z.number().int().min(0).max(MAX_PAYCHECK_DAYS),
});
export type PaySchedule = z.infer<typeof payScheduleSchema>;
export const PAYCHECK_BEFORE_DUE = "The paycheck can't come before hours are due.";
export const payScheduleInputSchema = payScheduleSchema.strict()
  .refine((value) => value.paycheckDays >= value.dueDays, { message: PAYCHECK_BEFORE_DUE, path: ["paycheckDays"] });

export const scheduleVersionSchema = payScheduleSchema.extend({ appliesFrom: localDate.nullable() });
export type ScheduleVersion = z.infer<typeof scheduleVersionSchema>;

// GET /api/pay-settings/schedule: the schedule now, every version, and the first
// day a change can count from (null: from the start, nobody has hours yet).
export const paySettingsScheduleSchema = z.object({
  schedule: payScheduleSchema.nullable(),
  versions: z.array(scheduleVersionSchema),
  changeFrom: localDate.nullable(),
});
export type PaySettingsSchedule = z.infer<typeof paySettingsScheduleSchema>;

export const payPeriodSchema = z.object({
  // The first day, which is also the period's id in links.
  start: localDate,
  end: localDate,
  dueDate: localDate,
  paycheckDate: localDate,
});
export type PayPeriod = z.infer<typeof payPeriodSchema>;

const DAY_MS = 86_400_000;
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

// The first day of the two weeks a day is in, counted from firstDay.
const gridStart = (firstDay: string, date: string) =>
  addLocalDays(firstDay, Math.floor(daysBetween(firstDay, date) / PERIOD_DAYS) * PERIOD_DAYS);
const gridStartFrom = (firstDay: string, date: string) => {
  const start = gridStart(firstDay, date);
  return start === date ? start : addLocalDays(start, PERIOD_DAYS);
};

const versionFor = (versions: readonly ScheduleVersion[], date: string) =>
  versions.filter((version) => version.appliesFrom === null || version.appliesFrom <= date)
    .sort((a, b) => ((a.appliesFrom ?? "") < (b.appliesFrom ?? "") ? 1 : -1))[0] ?? null;

// The period a day is in, or null while no schedule is set. A later version's
// first period starts the day it counts from and ends where the new two weeks
// do, at least two weeks later, so it can be longer than the rest.
export function periodOf(versions: readonly ScheduleVersion[], date: string): PayPeriod | null {
  const version = versionFor(versions, date);
  if (!version) return null;
  const { firstDay, appliesFrom, dueDays, paycheckDays } = version;
  let start = gridStart(firstDay, date);
  let end = addLocalDays(start, PERIOD_DAYS - 1);
  if (appliesFrom !== null) {
    const second = gridStartFrom(firstDay, addLocalDays(appliesFrom, PERIOD_DAYS));
    if (date < second) {
      start = appliesFrom;
      end = addLocalDays(second, -1);
    }
  }
  return { start, end, dueDate: addLocalDays(end, dueDays), paycheckDate: addLocalDays(end, paycheckDays) };
}
export const nextPeriod = (versions: readonly ScheduleVersion[], period: PayPeriod) => periodOf(versions, addLocalDays(period.end, 1));
export const previousPeriod = (versions: readonly ScheduleVersion[], period: PayPeriod) => periodOf(versions, addLocalDays(period.start, -1));

export const periodLength = (period: Pick<PayPeriod, "start" | "end">) => daysBetween(period.start, period.end) + 1;
export const inPeriod = (period: Pick<PayPeriod, "start" | "end">, date: string) => period.start <= date && date <= period.end;

// The versions once a schedule is saved: the new one counts from `changeFrom`
// and replaces every later version; the periods before it keep their dates.
export const withSchedule = (versions: readonly ScheduleVersion[], schedule: PaySchedule, changeFrom: string | null): ScheduleVersion[] =>
  changeFrom === null || !versions.length
    ? [{ ...schedule, appliesFrom: null }]
    : [...versions.filter((version) => version.appliesFrom === null || version.appliesFrom < changeFrom), { ...schedule, appliesFrom: changeFrom }];

// The next paycheck dates from a day on, for the values typed in the card.
export function nextPaycheckDates(versions: readonly ScheduleVersion[], count: number, today = businessToday()): string[] {
  const dates: string[] = [];
  // A paycheck can come up to three weeks after its period.
  let period = periodOf(versions, addLocalDays(today, -MAX_PAYCHECK_DAYS - PERIOD_DAYS));
  while (period && dates.length < count) {
    if (period.paycheckDate >= today) dates.push(period.paycheckDate);
    period = nextPeriod(versions, period);
  }
  return dates;
}

// The period a changed schedule makes longer than two weeks, so no day is left
// out, or null when there is none.
export function lengthenedPeriod(versions: readonly ScheduleVersion[], changeFrom: string | null): PayPeriod | null {
  const period = changeFrom === null ? null : periodOf(versions, changeFrom);
  return period && periodLength(period) > PERIOD_DAYS ? period : null;
}

// "Nov 2 – Nov 15, 2026", with both years when they differ.
export function periodLabel(period: Pick<PayPeriod, "start" | "end">): string {
  const start = formatBusinessDate(period.start);
  return `${period.start.slice(0, 4) === period.end.slice(0, 4) ? withoutYear(start) : start} – ${formatBusinessDate(period.end)}`;
}

export const weekLabel = (week: Pick<PayPeriod, "start" | "end">) => `${withoutYear(formatBusinessDate(week.start))} – ${withoutYear(formatBusinessDate(week.end))}`;

// The weeks of a period, seven days each from its first day; the last one of a
// longer period can be shorter.
export type PayWeek = { number: number; start: string; end: string };
export function weeksOf(period: Pick<PayPeriod, "start" | "end">): PayWeek[] {
  return Array.from({ length: Math.ceil(periodLength(period) / 7) }, (_, index) => {
    const start = addLocalDays(period.start, index * 7);
    const end = addLocalDays(start, 6);
    return { number: index + 1, start, end: end < period.end ? end : period.end };
  });
}
// The number of the week a day is in, or null outside the period (a row carried
// over from an earlier one).
export const weekOf = (period: Pick<PayPeriod, "start" | "end">, date: string) =>
  inPeriod(period, date) ? Math.floor(daysBetween(period.start, date) / 7) + 1 : null;
