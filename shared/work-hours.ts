import { z } from "zod";
import { rateColorSchema, rateScopes } from "./pay-rates";
import { payPeriodSchema, weeksOf, type PayPeriod, type PayWeek } from "./pay-periods";
import { id, localDate, text, timestamp } from "./schema-primitives";
import { cents, payTypeSchema } from "./staff-pay";
import { addLocalDays, businessTimeToUtc, formatBusinessDate, formatBusinessTime, isBusinessTime, utcToBusinessTime } from "./time";

// Worked hours. A row is the time between two instants on the day it started,
// at one position. Its hours are the time that really passed, so a shift through
// a clock change counts right, kept as whole hundredths of an hour: 617 is 6.17.

export const hoursStatuses = ["not_submitted", "submitted", "sent_back", "approved"] as const;
export const hoursStatusSchema = z.enum(hoursStatuses);
export type HoursStatus = z.infer<typeof hoursStatusSchema>;
// To Confirm is an event's hours nobody has confirmed yet (shared/event-hours.ts);
// it is never a saved row's status.
export const shownStatuses = ["to_confirm", ...hoursStatuses] as const;
export const shownStatusSchema = z.enum(shownStatuses);
export type ShownStatus = z.infer<typeof shownStatusSchema>;
export const hoursStatusLabels: Record<ShownStatus, string> = {
  to_confirm: "To Confirm",
  not_submitted: "Not Submitted",
  submitted: "Submitted",
  sent_back: "Sent Back",
  approved: "Approved",
};

// A week with more than this is marked Over 40. It changes no pay.
export const OVER_WEEK = 4000;

export type Span = { startsAt: Date; endsAt: Date };
export const hundredthsOf = ({ startsAt, endsAt }: Span) => Math.round((endsAt.getTime() - startsAt.getTime()) / 36_000);
export const hoursText = (hundredths: number) =>
  (hundredths / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const endsNextDay = (start: string, end: string) => Boolean(start && end) && end < start;
// The instants a row's day, In and Out mean, or why they can't be saved.
export function spanOf(date: string, start: string, end: string): Span | { error: string; field: "start" | "end" } {
  if (start === end) return { error: "In and Out can't be the same time.", field: "end" };
  const endDate = endsNextDay(start, end) ? addLocalDays(date, 1) : date;
  const skipped = (day: string, time: string) => `Clocks skip ${formatBusinessTime(time)} on ${formatBusinessDate(day)}. Choose another time.`;
  if (!isBusinessTime(date, start)) return { error: skipped(date, start), field: "start" };
  if (!isBusinessTime(endDate, end)) return { error: skipped(endDate, end), field: "end" };
  const span = { startsAt: businessTimeToUtc(date, start), endsAt: businessTimeToUtc(endDate, end) };
  // Inside the hour that clocks repeat, a later wall time can be no later at all.
  return span.endsAt > span.startsAt ? span : { error: "Out has to be after In.", field: "end" };
}
// The hours of a day, In and Out as they are typed; null while one is missing.
export function typedHours(date: string, start: string, end: string): number | null {
  if (!date || !start || !end) return null;
  const span = spanOf(date, start, end);
  return "error" in span ? null : hundredthsOf(span);
}
export const clockTimes = ({ startsAt, endsAt }: Span) => ({ start: utcToBusinessTime(startsAt).time, end: utcToBusinessTime(endsAt).time });

export const spansOverlap = (a: Span, b: Span) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;
export const timesText = (row: { start: string; end: string }) =>
  row.start || row.end ? `${formatBusinessTime(row.start) || "—"} to ${formatBusinessTime(row.end) || "—"}` : "";
export const overlapMessage = (row: { date: string; start: string; end: string; position: string }) =>
  `This overlaps ${timesText(row)} on ${formatBusinessDate(row.date)} (${row.position}).`;

// A row as it was before or after someone else's change, in words that last: the
// person reads it under the row's status and in their notification.
export const hoursSnapshotSchema = z.object({
  date: localDate, start: z.string(), end: z.string(), position: z.string(), event: z.string().nullable(),
});
export type HoursSnapshot = z.infer<typeof hoursSnapshotSchema>;
export const hoursChangeSchema = z.object({
  kind: z.enum(["added", "changed", "deleted", "sent_back"]),
  by: z.string(),
  at: timestamp,
  before: hoursSnapshotSchema.nullable(),
  after: hoursSnapshotSchema.nullable(),
});
export type HoursChange = z.infer<typeof hoursChangeSchema>;

// What differs between two snapshots, a line each: "Out: 5:30 PM → 5:00 PM".
export function changeLines({ before, after }: Pick<HoursChange, "before" | "after">): string[] {
  if (!before || !after) return [];
  const line = (label: string, from: string, to: string) => (from === to ? [] : [`${label}: ${from} → ${to}`]);
  return [
    ...line("Date", formatBusinessDate(before.date), formatBusinessDate(after.date)),
    ...line("In", formatBusinessTime(before.start), formatBusinessTime(after.start)),
    ...line("Out", formatBusinessTime(before.end), formatBusinessTime(after.end)),
    ...line("Position", before.position, after.position),
    ...line("Event", before.event ?? "None", after.event ?? "None"),
  ];
}
export const snapshotText = (row: HoursSnapshot) =>
  `${formatBusinessDate(row.date)}, ${timesText(row)}, ${row.position}${row.event ? ` (${row.event})` : ""}`;

// A change in the words of its notification: "Nov 12, 2026, Server: Out: 5:30 PM → 5:00 PM".
export function changeText(change: Pick<HoursChange, "kind" | "before" | "after">): string {
  const { kind, before, after } = change;
  if (kind === "added" && after) return `Added: ${snapshotText(after)}`;
  if (kind === "deleted" && before) return `Deleted: ${snapshotText(before)}`;
  if (kind === "sent_back" && before) return snapshotText(before);
  return before ? `${formatBusinessDate(before.date)}, ${before.position}: ${changeLines(change).join(", ")}` : "";
}

// What someone else changed, under the row's status: "Out from 5:30 PM and
// Position from Server".
export function changedFrom({ before, after }: Pick<HoursChange, "before" | "after">): string {
  if (!before || !after) return "";
  const from = (label: string, was: string, is: string) => (was === is ? [] : [`${label} from ${was}`]);
  const parts = [
    ...from("Date", formatBusinessDate(before.date), formatBusinessDate(after.date)),
    ...from("In", formatBusinessTime(before.start), formatBusinessTime(after.start)),
    ...from("Out", formatBusinessTime(before.end), formatBusinessTime(after.end)),
    ...from("Position", before.position, after.position),
    ...from("Event", before.event ?? "None", after.event ?? "None"),
  ];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join("");
}

export const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");
// A rate or a status sent along is dropped: the server decides both.
export const hoursInputSchema = z.object({ date: localDate, start: clockTime, end: clockTime, positionId: id, eventId: id.nullable().default(null) });
export type HoursInput = z.input<typeof hoursInputSchema>;

// The rate a row shows. rateCents null: the hours of someone paid per event or on
// a salary, which show without one.
export const shownRateSchema = z.object({
  payType: payTypeSchema,
  rateCents: cents.nullable(),
  color: rateColorSchema,
  scope: z.enum(rateScopes),
});
export type ShownRate = z.infer<typeof shownRateSchema>;

// A row without anything about pay: all a captain or an approver is sent.
export const plainHoursRowSchema = z.object({
  id,
  date: localDate,
  start: z.string(),
  end: z.string(),
  nextDay: z.boolean(),
  hours: z.number().int(),
  positionId: id.nullable(),
  position: z.string(),
  eventId: id.nullable(),
  eventTitle: z.string().nullable(),
  status: hoursStatusSchema,
  // Why it was sent back.
  note: z.string(),
  change: hoursChangeSchema.nullable(),
  // Worked in an earlier period whose payroll is approved, and paid in this one.
  carried: z.boolean(),
  // Its payroll is approved: nobody can change it.
  paid: z.boolean(),
});
export type PlainHoursRow = z.infer<typeof plainHoursRowSchema>;
export const hoursRowSchema = plainHoursRowSchema.extend({ rate: shownRateSchema.nullable() });
export type HoursRow = z.infer<typeof hoursRowSchema>;

// The period on screen, the ones beside it and the ones the picker offers.
export const periodViewSchema = z.object({
  period: payPeriodSchema,
  previous: localDate.nullable(),
  next: localDate.nullable(),
  current: localDate,
  choices: z.array(payPeriodSchema),
  // Its payroll is approved.
  approved: z.boolean(),
});
export type PeriodView = z.infer<typeof periodViewSchema>;

// GET /api/hours: one person's own hours for a period.
export const positionRateSchema = z.object({ positionId: id, from: localDate, rate: shownRateSchema.nullable() });
export type PositionRate = z.infer<typeof positionRateSchema>;
export const hoursEventSchema = z.object({ id, title: z.string(), date: localDate, staffed: z.boolean() });
export type HoursEvent = z.infer<typeof hoursEventSchema>;
export const hoursPositionSchema = z.object({ id, name: z.string(), color: rateColorSchema });
export type HoursPosition = z.infer<typeof hoursPositionSchema>;
// The rate of a position on a day, from a person's rates in the order they start:
// a day before the first takes the first.
export function rateOnDay(rates: readonly PositionRate[], positionId: string | null, date: string): ShownRate | null {
  const own = rates.filter((each) => each.positionId === positionId);
  return (own.filter((each) => each.from <= date).at(-1) ?? own[0])?.rate ?? null;
}

// Totals of rows: all of them, each week's and each rate's.
export type WeekTotal = PayWeek & { hours: number; over: boolean };
export type HoursTotals = { hours: number; weeks: WeekTotal[]; carried: number };
export function hoursTotals(period: Pick<PayPeriod, "start" | "end">, rows: readonly Pick<PlainHoursRow, "date" | "hours" | "carried">[]): HoursTotals {
  const sum = (some: readonly { hours: number }[]) => some.reduce((total, row) => total + row.hours, 0);
  const own = rows.filter((row) => !row.carried);
  return {
    hours: sum(rows),
    carried: sum(rows.filter((row) => row.carried)),
    weeks: weeksOf(period).map((week) => {
      const hours = sum(own.filter((row) => week.start <= row.date && row.date <= week.end));
      return { ...week, hours, over: hours > OVER_WEEK };
    }),
  };
}
// Hours per rate, for the chips above the table: a position's color goes with
// its rate, so two positions at one rate and color are one chip.
export type RateTotal = { rate: ShownRate | null; positions: string[]; hours: number };
export function rateTotals(rows: readonly Pick<HoursRow, "rate" | "position" | "hours">[]): RateTotal[] {
  const totals = new Map<string, RateTotal>();
  for (const row of rows) {
    const key = row.rate ? `${row.rate.payType}:${row.rate.rateCents}:${row.rate.color}` : "none";
    const total = totals.get(key) ?? { rate: row.rate, positions: [], hours: 0 };
    total.hours += row.hours;
    if (!total.positions.includes(row.position)) total.positions.push(row.position);
    totals.set(key, total);
  }
  return [...totals.values()].sort((a, b) => (b.rate?.rateCents ?? -1) - (a.rate?.rateCents ?? -1));
}

// One status for all of someone's hours in a period: the one furthest from
// approved.
export const statusOrder = ["to_confirm", "not_submitted", "sent_back", "submitted", "approved"] as const satisfies readonly ShownStatus[];
export const overallStatus = (statuses: readonly ShownStatus[]): ShownStatus =>
  statusOrder.find((status) => statuses.includes(status)) ?? "not_submitted";

export const sendBackSchema = z.object({ note: text(500).min(1, "Say what to fix.") }).strict();
