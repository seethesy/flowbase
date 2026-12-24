import { eventTypeKey } from "./analytics";
import { reportFilterKeys } from "./analytics-tabs";
import { defaultPeriod, periodPresets, rangeProblem, type PeriodChoice } from "./report-periods";

// The Period and Event Type every Analytics tab shares, kept in the address so
// that a reload, Back and a copied link show the same thing:
//   ?period=last-month            a choice that moves with the calendar
//   ?from=2026-04-01&to=2026-04-30  two dates of the person's own
//   &type=Wedding&type=Corporate  event types; none is every type
// This Month and every type are the defaults and leave the address clean.
export type ReportFilters = { period: PeriodChoice; types: string[] };
export const defaultFilters: ReportFilters = { period: defaultPeriod, types: [] };
export const isDefaultFilters = ({ period, types }: ReportFilters) => period === defaultPeriod && !types.length;

// An address someone edited or cut short falls back to the default, part by part.
export function filtersFrom(params: URLSearchParams): ReportFilters {
  const range = { from: params.get("from") ?? "", to: params.get("to") ?? "" };
  const types = params.getAll("type").map((type) => type.trim()).filter(Boolean);
  return {
    period: !rangeProblem(range) ? range : (periodPresets.find((preset) => preset === params.get("period")) ?? defaultPeriod),
    // Each once, whatever its capitals.
    types: types.filter((type, at) => types.findIndex((other) => eventTypeKey(other) === eventTypeKey(type)) === at),
  };
}

// The address with these filters, its other keys kept.
export function filtersTo(params: URLSearchParams, { period, types }: ReportFilters): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of reportFilterKeys) next.delete(key);
  if (typeof period === "object") {
    next.set("from", period.from);
    next.set("to", period.to);
  } else if (period !== defaultPeriod) next.set("period", period);
  for (const type of types) next.append("type", type);
  return next;
}
