import { isLocalDate } from "./schema-primitives";
import { addLocalDays, formatBusinessDate, formatBusinessMonth } from "./time";

// The periods reports cover, as calendar dates in New York ("2026-04-01"), both
// ends included. A period is a month, a quarter, a season, a year or any range.
export type DateRange = { from: string; to: string };

const pad = (value: number) => String(value).padStart(2, "0");
const monthNumber = (date: string) => Number(date.slice(5, 7));
const yearNumber = (date: string) => Number(date.slice(0, 4));

// The first day of the month `months` after (or before) the one `date` is in.
function monthStart(date: string, months = 0): string {
  const index = yearNumber(date) * 12 + monthNumber(date) - 1 + months;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${pad((((index % 12) + 12) % 12) + 1)}-01`;
}
const monthEnd = (date: string, months = 0) => addLocalDays(monthStart(date, months + 1), -1);
const isMonthStart = (date: string) => date.endsWith("-01");
const isMonthEnd = (date: string) => date === monthEnd(date);

export const periodUnits = ["month", "quarter", "season", "year"] as const;
export type PeriodUnit = (typeof periodUnits)[number];
export type Period = { key: string; label: string; range: DateRange };

const seasons = ["Winter", "Spring", "Summer", "Fall"] as const;

// The month, quarter, season or year a date falls in. Keys sort in time order.
// Winter is December to February: one season, named by the year of its January.
export function periodOf(unit: PeriodUnit, date: string): Period {
  const year = yearNumber(date);
  const month = monthNumber(date);
  if (unit === "month")
    return { key: date.slice(0, 7), label: formatBusinessMonth(date), range: { from: monthStart(date), to: monthEnd(date) } };
  if (unit === "year") return { key: String(year), label: String(year), range: { from: `${date.slice(0, 4)}-01-01`, to: `${date.slice(0, 4)}-12-31` } };
  if (unit === "quarter") {
    const back = -((month - 1) % 3);
    const quarter = Math.ceil(month / 3);
    return { key: `${year}-Q${quarter}`, label: `Q${quarter} ${year}`, range: { from: monthStart(date, back), to: monthEnd(date, back + 2) } };
  }
  const back = -(month % 3);
  const index = Math.floor((month % 12) / 3);
  const named = month === 12 ? year + 1 : year;
  return { key: `${named}-S${index + 1}`, label: `${seasons[index]} ${named}`, range: { from: monthStart(date, back), to: monthEnd(date, back + 2) } };
}

// Every month (or quarter, season, year) a range touches, in order, whether or
// not anything happened in it.
export function periodsIn(unit: PeriodUnit, range: DateRange): Period[] {
  const found: Period[] = [];
  for (let date = range.from; date <= range.to; date = addLocalDays(found[found.length - 1].range.to, 1)) found.push(periodOf(unit, date));
  return found;
}

export const inRange = (date: string, range: DateRange) => date >= range.from && date <= range.to;

// A range in words: "April 2026", "2026", "April to June 2026", or its two
// dates ("Jan 5 to Mar 12, 2026").
export function describeRange({ from, to }: DateRange): string {
  if (from === to) return formatBusinessDate(from);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  if (isMonthStart(from) && isMonthEnd(to)) {
    if (from.slice(0, 7) === to.slice(0, 7)) return formatBusinessMonth(from);
    if (sameYear && monthNumber(from) === 1 && monthNumber(to) === 12) return from.slice(0, 4);
    const start = formatBusinessMonth(from);
    return `${sameYear ? start.replace(/ \d+$/, "") : start} to ${formatBusinessMonth(to)}`;
  }
  const start = formatBusinessDate(from);
  return `${sameYear ? start.replace(/, \d+$/, "") : start} to ${formatBusinessDate(to)}`;
}

// The same dates a year earlier. The end of a month stays the end of the month,
// so February compares with all of last February.
export function samePeriodLastYear({ from, to }: DateRange): DateRange {
  const back = (date: string) => {
    const end = monthEnd(date, -12);
    const same = `${end.slice(0, 8)}${date.slice(8)}`;
    return same > end ? end : same;
  };
  return { from: back(from), to: isMonthEnd(to) ? monthEnd(to, -12) : back(to) };
}

// The period of the same length just before: whole months go back by as many
// months, so April compares with all of March; any other range by its days.
export function periodBefore({ from, to }: DateRange): DateRange {
  if (isMonthStart(from) && isMonthEnd(to)) {
    const months = (yearNumber(to) - yearNumber(from)) * 12 + monthNumber(to) - monthNumber(from) + 1;
    return { from: monthStart(from, -months), to: monthEnd(from, -1) };
  }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  return { from: addLocalDays(from, -days), to: addLocalDays(from, -1) };
}

// The Period control's choices. A custom choice is its own two dates.
export const periodPresets = ["this-month", "last-month", "this-quarter", "this-year", "last-12-months"] as const;
export type PeriodPreset = (typeof periodPresets)[number];
export type PeriodChoice = PeriodPreset | DateRange;
export const defaultPeriod: PeriodPreset = "this-month";

// Why two dates make no period to report on, if they don't: one is missing or no
// date from these years, they are in the wrong order, or they are more than ten
// years apart.
export type RangeProblem = "not_dates" | "backwards" | "too_long";
export const EARLIEST_DAY = "2000-01-01";
export const LATEST_DAY = "2099-12-31";
const MAX_DAYS = 3_660;
export function rangeProblem({ from, to }: DateRange): RangeProblem | null {
  if (![from, to].every((date) => isLocalDate(date) && date >= EARLIEST_DAY && date <= LATEST_DAY)) return "not_dates";
  if (from > to) return "backwards";
  return Date.parse(to) - Date.parse(from) > MAX_DAYS * 86_400_000 ? "too_long" : null;
}
export const rangeProblemText: Record<RangeProblem, string> = {
  not_dates: "Enter a first and a last day, from 2000 to 2099.",
  backwards: "The first day must be on or before the last.",
  too_long: "Choose a period of 10 years or less.",
};

// The dates a choice stands for today. Last 12 Months is twelve whole calendar
// months, the one today falls in last.
export function choiceRange(choice: PeriodChoice, today: string): DateRange {
  if (typeof choice === "object") return choice;
  if (choice === "this-month") return periodOf("month", today).range;
  if (choice === "last-month") return periodOf("month", monthStart(today, -1)).range;
  if (choice === "this-quarter") return periodOf("quarter", today).range;
  if (choice === "this-year") return periodOf("year", today).range;
  return { from: monthStart(today, -11), to: monthEnd(today) };
}
