import { usageStatusSchema } from "../../shared/app-usage";
import { usageReportSchema, type UsageReportQuery } from "../../shared/app-usage-reports";
import { request } from "./core";

// App usage analytics: whether the company collects, the collection switch and
// the App analytics reports. The recorder sends its batches itself
// (src/app/usage.ts).
const query = (filter: UsageReportQuery) => {
  const params = new URLSearchParams(Object.entries(filter).filter((entry): entry is [string, string] => Boolean(entry[1])));
  const text = params.toString();
  return text ? `?${text}` : "";
};

export const usageApi = {
  status: () => request(usageStatusSchema, "/api/app-usage/status"),
  setCollection: (enabled: boolean) => request(usageStatusSchema, "/api/app-usage/collection", "PUT", { enabled }),
  report: (filter: UsageReportQuery) => request(usageReportSchema, `/api/app-usage/report${query(filter)}`),
};
