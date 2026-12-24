import type { ReportQuery } from "../../shared/analytics";
import { clientsReportSchema } from "../../shared/analytics-clients";
import { query, request } from "./core";

const asked = ({ from, to, types = [] }: ReportQuery) => query({ from, to, type: types });

export const clientReportsApi = {
  clients: (filters: ReportQuery) => request(clientsReportSchema, `/api/analytics/clients${asked(filters)}`),
};
