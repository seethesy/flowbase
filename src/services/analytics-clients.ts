import type { ReportQuery } from "../../shared/analytics";
import { clientsReportSchema } from "../../shared/analytics-clients";
import { partnersReportSchema } from "../../shared/analytics-partners";
import { query, request } from "./core";

const asked = ({ from, to, types = [] }: ReportQuery) => query({ from, to, type: types });

export const clientReportsApi = {
  clients: (filters: ReportQuery) => request(clientsReportSchema, `/api/analytics/clients${asked(filters)}`),
  partners: (filters: ReportQuery) => request(partnersReportSchema, `/api/analytics/partners${asked(filters)}`),
};
