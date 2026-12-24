import { z } from "zod";
import { figureKinds, type FigureKey } from "./analytics";
import { MAX_PAYMENT_CENTS } from "./payments";
import { periodOf, periodsIn, type DateRange } from "./report-periods";

// The yearly targets an Admin sets on Analytics › Overview, and what each asks
// of a part of the year. They are the company's, over every event type.
export const targetFigures = ["revenue", "profit", "margin", "bookings", "average_event_value"] as const satisfies readonly FigureKey[];
export type TargetFigure = (typeof targetFigures)[number];

// A number for the whole year, shared out over its months. The other two hold
// as they are for any part of it.
export const yearlyTotals: readonly TargetFigure[] = ["revenue", "profit", "bookings"];

// Null is no target. Money is whole cents and the margin a percentage.
const tooSmall = "A target must be more than zero.";
const cents = z.number().int().positive(tooSmall).max(MAX_PAYMENT_CENTS, "That amount is too large.").nullable();
export const yearTargetsSchema = z.object({
  revenue: cents,
  profit: cents,
  margin: z.number().positive(tooSmall).max(100, "A margin is at most 100%.").nullable(),
  bookings: z.number().int("Bookings must be a whole number.").positive(tooSmall).max(100_000, "That number is too large.").nullable(),
  average_event_value: cents,
});
export type YearTargets = z.infer<typeof yearTargetsSchema>;
export const noTargets: YearTargets = { revenue: null, profit: null, margin: null, bookings: null, average_event_value: null };

export const targetYearSchema = z.coerce.number().int().min(2000).max(2099);
// The setting as it is stored, by year.
export const storedTargetsSchema = z.object({ years: z.record(z.string().regex(/^20\d{2}$/), yearTargetsSchema) });
export type StoredTargets = z.infer<typeof storedTargetsSchema>;

// GET /api/analytics/targets. `updatedAt` is null until a target was ever set.
const version = z.object({ updatedAt: z.iso.datetime().nullable() });
export const targetsSchema = storedTargetsSchema.extend(version.shape);
export type Targets = z.infer<typeof targetsSchema>;
// PUT /api/analytics/targets/<year>: that year's targets, and the version of
// the setting they were read from.
export const targetsInputSchema = yearTargetsSchema.extend(version.shape);
export type TargetsInput = z.infer<typeof targetsInputSchema>;

// ---- Sharing a year out ------------------------------------------------------

export const daysIn = ({ from, to }: DateRange) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
const sum = (values: readonly number[]) => values.reduce((all, value) => all + value, 0);
const monthsOf = (year: number) => periodsIn("month", periodOf("year", `${year}-01-01`).range);

// The part of a yearly total each month is to bring: the part it brought of
// last year's. A month that lost money brought none of it. With nothing last
// year to follow, the year is spread evenly by days.
export function monthShares(year: number, lastYear: readonly number[]): number[] {
  const brought = lastYear.map((value) => Math.max(0, value));
  const whole = sum(brought);
  if (whole > 0) return brought.map((value) => value / whole);
  const days = monthsOf(year).map(({ range }) => daysIn(range));
  return days.map((count) => count / sum(days));
}

// What the targets ask of a period: a yearly total the sum of its months' parts,
// a part of a month counted by its days, and the other two weighed by the days
// each year has in it. Null unless every year the period is in has the target.
// `shares` gives a year's months their parts (monthShares).
export function targetOver(figure: TargetFigure, range: DateRange, years: StoredTargets["years"], shares: (year: number) => readonly number[]): number | null {
  let asked = 0;
  for (const { key, range: month } of periodsIn("month", range)) {
    const [year, number] = key.split("-").map(Number);
    const target = years[year]?.[figure] ?? null;
    if (target === null) return null;
    const days = daysIn({ from: month.from > range.from ? month.from : range.from, to: month.to < range.to ? month.to : range.to });
    asked += target * (yearlyTotals.includes(figure) ? (shares(year)[number - 1] * days) / daysIn(month) : days / daysIn(range));
  }
  // Whole cents and whole bookings. Less than one booking keeps a decimal, so it
  // never reads as a target of none.
  const kind = figureKinds[figure];
  return kind === "percent" || (kind === "count" && asked < 1) ? Math.round(asked * 10) / 10 : Math.round(asked);
}

// ---- History -----------------------------------------------------------------

export const targetNames: Record<TargetFigure, string> = {
  revenue: "Revenue", profit: "Profit", margin: "Margin", bookings: "Bookings", average_event_value: "Average Event Value",
};
// One year's targets as History writes them: "2026 Revenue": "$120,000".
export function describeTargets(year: number, targets: YearTargets): Record<string, string | null> {
  const write = (figure: TargetFigure, value: number) => {
    if (figureKinds[figure] === "percent") return `${value}%`;
    if (figureKinds[figure] === "count") return value.toLocaleString("en-US");
    return `$${(value / 100).toLocaleString("en-US", { minimumFractionDigits: value % 100 ? 2 : 0 })}`;
  };
  return Object.fromEntries(targetFigures.map((figure) => {
    const value = targets[figure];
    return [`${year} ${targetNames[figure]}`, value === null ? null : write(figure, value)];
  }));
}
