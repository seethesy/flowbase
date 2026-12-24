// The Analytics heading's pages, one per part of the business, each at its own
// address. Who opens which is in src/app/navigation.ts.
export const analyticsTabs = ["overview", "sales", "profitability", "clients-venues", "operations"] as const;
export type AnalyticsTab = (typeof analyticsTabs)[number];
export const analyticsLink = (tab: AnalyticsTab) => `/analytics/${tab}`;

// The query keys of the filters every tab shares (shared/report-filters.ts): the
// links between the tabs keep them.
export const reportFilterKeys = ["period", "from", "to", "type"] as const;
