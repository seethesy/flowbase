import { answerValue, type FigureChange, type FigureKind } from "../../../shared/analytics";

// How every report writes its numbers. Money is whole cents, a percentage is
// the number before its sign (14 is 14%), a count is a count, days are days. A
// unit price is cents too, but what one of something costs: it always shows its
// cents, and needn't be whole ones.
export type Unit = FigureKind | "unit_price" | "days";

const grouped = (value: number, digits = 0) =>
  value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (value: number, text: (size: number) => string) => `${value < 0 ? "-" : ""}${text(Math.abs(value))}`;
// Rounds first, so what rounds to nothing carries no minus sign.
const rounded = (value: number, digits: number) => Number(value.toFixed(digits)) || 0;

// Whole dollars; an amount under a dollar keeps its cents, so it never reads as $0.
const wholeDollars = (cents: number) =>
  cents !== 0 && Math.abs(cents) < 100
    ? signed(cents / 100, (size) => `$${grouped(size, 2)}`)
    : signed(cents, (size) => `$${grouped(Math.round(size / 100))}`);
// "$2.50"; under a dollar up to four places, so a cost by the ounce ("$0.0833") still reads.
function unitPrice(cents: number): string {
  const most = Math.abs(cents) < 100 ? 4 : 2;
  return signed(rounded(cents / 100, most), (size) => `$${size.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: most })}`);
}
const toTenth = (value: number) => rounded(value, 1).toLocaleString("en-US", { maximumFractionDigits: 1 });
const percent = (value: number) => `${toTenth(value)}%`;

// A number on a chart, a tile, a tooltip or in a sentence: "$12,000", "14.5%",
// "3", "$2.50", "45 days".
export function formatFigure(value: number, unit: Unit): string {
  if (unit === "money") return wholeDollars(value);
  if (unit === "unit_price") return unitPrice(value);
  if (unit === "days") return `${toTenth(value)} ${toTenth(value) === "1" ? "day" : "days"}`;
  // A target can ask for a part of a booking; records are always whole.
  return unit === "percent" ? percent(value) : grouped(value, Number.isInteger(rounded(value, 1)) ? 0 : 1);
}

// A number in a table. Money shows cents in every row once any row has them.
export const hasCents = (values: readonly (number | null)[]) => values.some((value) => value !== null && value % 100 !== 0);
export const formatCell = (value: number, unit: Unit, cents: boolean): string =>
  unit === "money" && cents ? signed(value / 100, (size) => `$${grouped(size, 2)}`) : formatFigure(value, unit);

// How long something took, from its hours: "3.2 hours", "2.1 days" from two days
// on, or "3.2 working hours" where only working hours count.
export function formatHours(hours: number, working = false): string {
  const days = !working && hours >= 48;
  const text = toTenth(days ? hours / 24 : hours);
  return `${text} ${working ? "working " : ""}${days ? "days" : text === "1" ? "hour" : "hours"}`;
}

// A number on an axis, as short as it goes: "$80K", "$1.2M", "20%".
export function formatTick(value: number, unit: Unit): string {
  if (unit === "percent") return percent(value);
  if (unit === "unit_price" && Math.abs(value) < 100_000) return unitPrice(value);
  // Cents are written in dollars; a count and days as they are.
  const cents = unit === "money" || unit === "unit_price";
  const size = Math.abs(cents ? value / 100 : value);
  const [by, mark] = size >= 1_000_000 ? [1_000_000, "M"] : size >= 1_000 ? [1_000, "K"] : [1, ""];
  const text = `${(size / by).toLocaleString("en-US", { maximumFractionDigits: 2 })}${mark}`;
  return `${value < 0 ? "-" : ""}${cents ? "$" : ""}${text}`;
}

// A move as it is written: one between two percentages too small to show is none.
export const roundedMove = (value: number, unit: Unit) => (unit === "percent" ? rounded(value, 1) : value);

// How much a number moved, always signed: "+$2,000", "-3". Between two
// percentages it is points, never a percentage of a percentage: "+5 points".
export function formatChange(value: number, unit: Unit): string {
  if (unit !== "percent") return `${value > 0 ? "+" : ""}${formatFigure(value, unit)}`;
  const points = roundedMove(value, unit);
  return `${points > 0 ? "+" : ""}${points.toLocaleString("en-US")} ${Math.abs(points) === 1 ? "point" : "points"}`;
}

// A figure's move since an earlier period: "+$2,000 (+20%)", "+5 points", or
// only the amount where there is no percentage of the earlier one, or one too
// small to show. Null when there is nothing to compare with.
export function describeChange({ amount, percent: relative }: FigureChange, unit: Unit): string | null {
  const [by, share] = [answerValue(amount), answerValue(relative)];
  if (by === null) return null;
  return share === null || !rounded(share, 1) || unit === "percent" ? formatChange(by, unit) : `${formatChange(by, unit)} (${share > 0 ? "+" : ""}${percent(share)})`;
}
