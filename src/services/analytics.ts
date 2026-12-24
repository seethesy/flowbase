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
import { query, request } from "./core";

// The reports of Analytics, each a request of its own.
type Asked = { from: string; to: string; types?: readonly string[] };
const base = ({ from, to, types }: Asked) => ({ from, to, type: types });

export const analyticsApi = {
  journey: ({ sources, salespeople, ...asked }: JourneyQuery) =>
    request(journeyReportSchema, `/api/analytics/journey${query({ ...base(asked), source: sources, salesperson: salespeople })}`),
  leadTimes: ({ by, ...asked }: LeadTimesQuery) =>
    request(leadTimesReportSchema, `/api/analytics/lead-times${query({ ...base(asked), by })}`),
  lost: ({ by, ...asked }: LostQuery) =>
    request(lostReportSchema, `/api/analytics/lost${query({ ...base(asked), by })}`),
  replyTimes: ({ sources, ...asked }: ReplyTimesQuery) =>
    request(replyTimesReportSchema, `/api/analytics/reply-times${query({ ...base(asked), source: sources })}`),
};
