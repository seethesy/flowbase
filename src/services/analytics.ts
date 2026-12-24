import { targetsSchema, type TargetsInput } from "../../shared/analytics-targets";
import { cashFlowReportSchema } from "../../shared/cash-flow";
import type { DateRange } from "../../shared/report-periods";
import { revenueForecastSchema } from "../../shared/revenue-forecast";
import {
  journeyReportSchema,
  leadTimesReportSchema,
  lostReportSchema,
  replyTimesReportSchema,
  type JourneyQuery,
  type LeadTimesQuery,
  type LostQuery,
  type ReplyTimesQuery,
} from "../../shared/sales-reports";
import { scorecardSchema } from "../../shared/scorecard";
import { query, request } from "./core";

// The reports of Analytics, each a request of its own (/api/analytics).
type Asked = { from: string; to: string; types?: readonly string[] };
const base = ({ from, to, types }: Asked) => ({ from, to, type: types });

export const analyticsApi = {
  // Overview.
  scorecard: ({ from, to }: DateRange, types: readonly string[]) => request(scorecardSchema, `/api/analytics/scorecard${query({ from, to, type: types })}`),
  targets: () => request(targetsSchema, "/api/analytics/targets"),
  saveTargets: (year: number, input: TargetsInput) => request(targetsSchema, `/api/analytics/targets/${year}`, "PUT", input),
  forecast: (types: readonly string[]) => request(revenueForecastSchema, `/api/analytics/forecast${query({ type: types })}`),
  cashFlow: () => request(cashFlowReportSchema, "/api/analytics/cash-flow"),
  // Sales.
  journey: ({ sources, salespeople, ...asked }: JourneyQuery) =>
    request(journeyReportSchema, `/api/analytics/journey${query({ ...base(asked), source: sources, salesperson: salespeople })}`),
  leadTimes: ({ by, ...asked }: LeadTimesQuery) =>
    request(leadTimesReportSchema, `/api/analytics/lead-times${query({ ...base(asked), by })}`),
  lost: ({ by, ...asked }: LostQuery) =>
    request(lostReportSchema, `/api/analytics/lost${query({ ...base(asked), by })}`),
  replyTimes: ({ sources, ...asked }: ReplyTimesQuery) =>
    request(replyTimesReportSchema, `/api/analytics/reply-times${query({ ...base(asked), source: sources })}`),
};
