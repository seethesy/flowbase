import { contractListSchema } from "../../shared/contracts";
import { LIST_PAGE } from "../../shared/list-pages";
import { paymentListRowSchema } from "../../shared/payments";
import { query, requestPage } from "./core";

// One portion of each list, the latest first, for a page that loads it whole.
export const leadsFinancialsApi = {
  contracts: (cursor?: string) => requestPage(contractListSchema, `/api/proposals/contracts/all${query({ limit: String(LIST_PAGE.contracts), cursor })}`),
  payments: (cursor?: string) => requestPage(paymentListRowSchema, `/api/events/payments/all${query({ limit: String(LIST_PAGE.payments), cursor })}`),
};
