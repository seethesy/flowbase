import { z } from "zod";
import { salesClientSchema, salesOverviewSchema, salesReportSchema, salesRowSchema, salesViewSchema, type SalesFilter } from "../../shared/sales";
import { query, request, requestPage } from "./core";

export const salesApi = {
  // One portion of the tracker's rows: leads with their proposals, clients or
  // events. The API gives fewer than asked for where a kind's page is smaller.
  list: (cursor?: string) => requestPage(salesRowSchema, `/api/sales${query({ limit: "500", cursor })}`),
  overview: () => request(salesOverviewSchema, "/api/sales/overview"),
  client: (clientId: string) => request(salesClientSchema, `/api/sales/clients/${encodeURIComponent(clientId)}`),
  report: (range: { from?: string; to?: string }) => request(salesReportSchema, `/api/sales/reports${query(range)}`),
  views: () => request(salesViewSchema.array(), "/api/sales/views"),
  saveView: (name: string, filter: SalesFilter) => request(salesViewSchema, "/api/sales/views", "POST", { name, filter }),
  deleteView: (viewId: string) => request(z.null(), `/api/sales/views/${encodeURIComponent(viewId)}`, "DELETE"),
};
