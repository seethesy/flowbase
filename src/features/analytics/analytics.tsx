import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { T } from "../../app/copy";
import { canSee, navigationGroups, visibleGroups } from "../../app/navigation";
import { usePermissions } from "../../app/permissions";
import { FilterNotes } from "../../components/reports/filter-notes";
import { PageHeader } from "../../components/shared";
import { NoAccess } from "../../components/shared/no-access";
import { analyticsLink, analyticsTabs, type AnalyticsTab } from "../../../shared/analytics-tabs";
import { analyticsScope } from "../../../shared/policy";
import { ReportFilterBar } from "./filters";
import { SalesTab } from "./sales/sales-tab";
import { ClientsVenuesTab, OperationsTab, OverviewTab, ProfitabilityTab } from "./tabs";
import "./analytics.css";

// Analytics, the reports about the business: one page per tab of its sidebar
// heading (/analytics/<tab>), all with the same Period and Event Type above their
// reports. Who may open each is the tab's own rule in src/app/navigation.ts, and
// the API refuses the reports of the others.
const titles: Record<AnalyticsTab, ReactNode> = {
  overview: <T id="analytics.overview.title">Overview</T>,
  sales: <T id="analytics.sales.title">Sales</T>,
  profitability: <T id="analytics.profitability.title">Profitability</T>,
  "clients-venues": <T id="analytics.clients-venues.title">Clients & Venues</T>,
  operations: <T id="analytics.operations.title">Operations</T>,
};

export function AnalyticsPage() {
  const { actor, can } = usePermissions();
  const { tab: requested } = useParams();
  const { search } = useLocation();
  const pages: Record<AnalyticsTab, ReactNode> = {
    overview: <OverviewTab />,
    sales: <SalesTab />,
    profitability: <ProfitabilityTab />,
    "clients-venues": <ClientsVenuesTab />,
    operations: <OperationsTab />,
  };
  const tabs = navigationGroups.find((group) => group.copyId === "analytics")!.tabs;
  const opens = (tab: AnalyticsTab) => tabs.some((each) => each.to === analyticsLink(tab) && canSee(each, actor));
  if (!actor || !can("analytics.read"))
    return <NoAccess backTo="/" title={<T id="analytics.no-access">You don't have access to Analytics.</T>} />;
  const tab = analyticsTabs.find((each) => each === requested);
  // No tab named, or none there is: the first one the person may open, before
  // one that is hidden from their role.
  if (!tab) {
    const shown = visibleGroups(actor).flatMap((group) => group.tabs.map(({ to }) => to));
    const first = analyticsTabs.find((each) => shown.includes(analyticsLink(each))) ?? analyticsTabs.find(opens) ?? "sales";
    return <Navigate replace to={{ pathname: analyticsLink(first), search }} />;
  }
  if (!opens(tab))
    return <NoAccess backTo={analyticsLink("sales")} title={<T id="analytics.no-access-tab">You don't have access to this part of Analytics.</T>} />;
  return (
    <FilterNotes>
      <PageHeader pageKey={`analytics.${tab}`} title={titles[tab]} />
      <ReportFilterBar />
      {analyticsScope(actor) === "own" && (
        <p className="report-scope"><Info size={14} aria-hidden="true" /><span><T id="analytics.own-leads">Showing your leads.</T></span></p>
      )}
      {pages[tab]}
    </FilterNotes>
  );
}
