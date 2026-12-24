import { targetsSchema, type TargetsInput } from "../../shared/analytics-targets";
import { cashFlowReportSchema } from "../../shared/cash-flow";
import type { DateRange } from "../../shared/report-periods";
import { revenueForecastSchema } from "../../shared/revenue-forecast";
import { scorecardSchema } from "../../shared/scorecard";
import { query, request } from "./core";

// Analytics › Overview's reports (/api/analytics).
export const analyticsApi = {
  scorecard: ({ from, to }: DateRange, types: readonly string[]) => request(scorecardSchema, `/api/analytics/scorecard${query({ from, to, type: types })}`),
  targets: () => request(targetsSchema, "/api/analytics/targets"),
  saveTargets: (year: number, input: TargetsInput) => request(targetsSchema, `/api/analytics/targets/${year}`, "PUT", input),
  forecast: (types: readonly string[]) => request(revenueForecastSchema, `/api/analytics/forecast${query({ type: types })}`),
  cashFlow: () => request(cashFlowReportSchema, "/api/analytics/cash-flow"),
};
