import { z } from "zod";
import { eventHoursCardSchema } from "./event-hours";
import { periodLabel, weeksOf, type PayPeriod } from "./pay-periods";
import { payResultSchema } from "./pay-run";
import { id, localDate, text, timestamp } from "./schema-primitives";
import { payExceptionSchema, payTypeLabels } from "./staff-pay";
import { formatBusinessDate, formatBusinessTime } from "./time";
import {
  hoursEventSchema, hoursInputSchema, hoursStatusLabels, hoursPositionSchema, hoursRowSchema, hoursTotals, OVER_WEEK, periodViewSchema, positionRateSchema, shownStatusSchema,
} from "./work-hours";

// What each Compensation tab is sent, and what Staff Hours and Payroll save.

// An event whose hours someone hasn't confirmed yet.
export const waitingEventSchema = z.object({ cardId: id, eventId: id, eventTitle: z.string(), date: localDate });
export type WaitingEvent = z.infer<typeof waitingEventSchema>;

// GET /api/hours. period null: nobody has set the pay schedule yet.
export const myHoursSchema = z.object({
  view: periodViewSchema.nullable(),
  // The first day time can be added for here: the period's own, or an earlier one
  // whose period is paid already.
  from: localDate.nullable(),
  rows: z.array(hoursRowSchema),
  // Every event that waits for this person, whatever the period.
  cards: z.array(eventHoursCardSchema),
  // Those of this period.
  waiting: z.array(waitingEventSchema),
  positions: z.array(hoursPositionSchema),
  // Their own first position, or the one they used last.
  positionId: id.nullable(),
  rates: z.array(positionRateSchema),
  events: z.array(hoursEventSchema),
});
export type MyHours = z.infer<typeof myHoursSchema>;
// anyway: the person was told which events still wait.
export const submitHoursSchema = z.object({ period: localDate, anyway: z.boolean().default(false) }).strict();

// GET /api/earnings
export const earningsSchema = z.object({
  view: periodViewSchema.nullable(),
  pay: payResultSchema.nullable(),
  waiting: z.array(waitingEventSchema),
});
export type Earnings = z.infer<typeof earningsSchema>;
export const pastPaycheckSchema = z.object({
  id, start: localDate, end: localDate, paycheckDate: localDate, hours: z.number().int(), totalCents: z.number().int(),
});
export type PastPaycheck = z.infer<typeof pastPaycheckSchema>;

// GET /api/staff-hours: everyone with hours in the period, or an event of it to
// confirm. Admin and Software Engineer (the Staff Pay area).
export const staffHoursPersonSchema = z.object({
  // One per person, someone with only a name too.
  key: z.string(),
  userId: id.nullable(),
  name: z.string(),
  status: shownStatusSchema,
  rows: z.array(hoursRowSchema),
  // Events they were on and haven't confirmed, with the hours on the card.
  waiting: z.array(waitingEventSchema.extend({ lines: eventHoursCardSchema.shape.scheduled })),
});
export type StaffHoursPerson = z.infer<typeof staffHoursPersonSchema>;
export const staffHoursSchema = z.object({
  view: periodViewSchema.nullable(),
  from: localDate.nullable(),
  people: z.array(staffHoursPersonSchema),
  positions: z.array(hoursPositionSchema),
  events: z.array(hoursEventSchema),
});
export type StaffHours = z.infer<typeof staffHoursSchema>;
// Everyone's hours, the team's weeks over 40 and who has sent theirs.
export function staffHoursTotals(period: Pick<PayPeriod, "start" | "end">, people: readonly Pick<StaffHoursPerson, "rows" | "status">[]) {
  const each = people.map((person) => hoursTotals(period, person.rows));
  return {
    hours: each.reduce((sum, totals) => sum + totals.hours, 0),
    over: each.reduce((sum, totals) => sum + totals.weeks.filter((week) => week.hours > OVER_WEEK).length, 0),
    sent: people.filter((person) => person.status === "submitted" || person.status === "approved").length,
    approved: people.filter((person) => person.status === "approved").length,
    people: people.length,
    weeks: weeksOf(period),
  };
}
// Several changes to one person's hours, saved and told together.
export const staffHoursSaveSchema = z.object({
  userId: id.nullable(),
  // Of someone without an id.
  name: text(200).default(""),
  add: z.array(hoursInputSchema).max(100).default([]),
  change: z.array(hoursInputSchema.extend({ id })).max(200).default([]),
  remove: z.array(id).max(200).default([]),
}).strict().refine((value) => value.userId !== null || value.name !== "", { message: "Choose a person.", path: ["userId"] });
export type StaffHoursSave = z.input<typeof staffHoursSaveSchema>;

// GET /api/payroll
export const payrollPersonSchema = z.object({
  key: z.string(),
  userId: id.nullable(),
  name: z.string(),
  // Of their hours; null with none, such as someone on a salary.
  status: shownStatusSchema.nullable(),
  // They have a week over 40 hours.
  over: z.boolean(),
  pay: payResultSchema,
});
export type PayrollPerson = z.infer<typeof payrollPersonSchema>;
export const notReadySchema = z.object({
  // Whose hours aren't sent, aren't confirmed or aren't approved. They can be left out.
  notSubmitted: z.array(z.string()),
  notConfirmed: z.array(z.string()),
  notApproved: z.array(z.string()),
  // "Bartender (Sam Rivera)": these must be fixed first.
  missingRates: z.array(z.string()),
});
export type NotReady = z.infer<typeof notReadySchema>;
export const payrollViewSchema = z.object({
  view: periodViewSchema.nullable(),
  people: z.array(payrollPersonSchema),
  notReady: notReadySchema,
  approved: z.object({
    by: z.string(), at: timestamp,
    // A later period is approved, so this one can't be reopened.
    locked: z.boolean(),
  }).nullable(),
});
export type PayrollView = z.infer<typeof payrollViewSchema>;
export const payrollTotals = (people: readonly Pick<PayrollPerson, "pay" | "status">[]) => {
  const sum = (of: (person: Pick<PayrollPerson, "pay">) => number) => people.reduce((total, person) => total + of(person), 0);
  return {
    hours: sum(({ pay }) => pay.hours),
    exceptionCents: sum(({ pay }) => pay.totalCents - pay.linesCents),
    totalCents: sum(({ pay }) => pay.totalCents),
    notApproved: people.filter((person) => person.status !== null && person.status !== "approved").length,
  };
};
export const approvePayrollSchema = z.object({ period: localDate, leaveOut: z.boolean().default(false) }).strict();
export const reopenPayrollSchema = z.object({ period: localDate, reason: text(500).min(1, "Say why it's reopened.") }).strict();

// GET /api/staff-pay/exceptions: those of a period, or all of them.
export const payExceptionListSchema = z.array(payExceptionSchema);

// ---- Exports -----------------------------------------------------------------
const decimal = (hundredths: number) => (hundredths / 100).toFixed(2);
type Cell = string;

// Staff Hours: a line per row, of the people on screen.
export const staffHoursCsvHeaders = ["Name", "Date", "In", "Out", "# of Hrs", "Position", "Pay Rate", "Event", "Status"];
export const staffHoursCsvRows = (people: readonly Pick<StaffHoursPerson, "name" | "rows">[]): Cell[][] =>
  people.flatMap(({ name, rows }) => rows.map((row) => [
    name, formatBusinessDate(row.date), formatBusinessTime(row.start), formatBusinessTime(row.end), decimal(row.hours), row.position,
    row.rate && row.rate.rateCents !== null ? decimal(row.rate.rateCents) : "", row.eventTitle ?? "", hoursStatusLabels[row.status],
  ]));

// Payroll: a line per person and pay rate, then one per exception, so the amounts
// add up to the total on screen.
export const payrollCsvHeaders = ["Name", "Position", "Pay Type", "Pay Rate", "# of Hrs", "Amount", "Event or Project", "Note", "Pay Period", "Paycheck Date"];
export function payrollCsvRows({ view, people }: Pick<PayrollView, "view" | "people">): Cell[][] {
  const period = view ? [periodLabel(view.period), formatBusinessDate(view.period.paycheckDate)] : ["", ""];
  return people.flatMap(({ name, pay }) => [
    ...pay.lines.map((line) => [
      name, line.position, line.payType ? payTypeLabels[line.payType] : "", line.rateCents === null ? "" : decimal(line.rateCents),
      line.kind === "salary" ? "" : decimal(line.hours), decimal(line.amountCents), line.eventTitle ?? "", "", ...period,
    ]),
    ...pay.exceptions.map((each) => [name, "", "Pay Exception", "", "", decimal(each.amountCents), each.title, each.note, ...period]),
  ]);
}
