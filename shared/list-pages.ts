// The most rows one page of a long list holds, for the lists a screen loads
// whole in portions (useWholeList). The API gives no more, whatever `limit` is
// asked for, and the screen asks for this many. A size is the largest of 500,
// 400, 300, 200 and 100 whose full page leaves room in the processor test
// (tests/db/settings/list-cpu.test.ts), which fails when one no longer does.
export const LIST_PAGE = {
  payments: 500,
  contracts: 500,
  invoices: 500,
  proposals: 500,
  marketingOrders: 500,
  socialLeads: 500,
  // A row may carry a link to its poster, and a request signs 300 at most.
  pastMarketingEvents: 300,
  canvaDesigns: 500,
  // The Sales tracker's portions, by the kind of record they hold. A lead brings
  // its proposals along. The next larger page of leads and of events comes so
  // near the test's limit that a slower machine goes over it.
  salesLeads: 100,
  salesClients: 500,
  salesEvents: 300,
} as const;
