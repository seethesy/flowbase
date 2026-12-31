import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FilterItem } from "../../app/live-edit/layout-row";
import { usePermissions } from "../../app/permissions";
import { usePagedList, usePagedSearch } from "../../app/paging";
import { T, useCopy } from "../../app/copy";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ErrorText, FilterBar, PageHeader, Tabs } from "../../components/shared";
import { useFilterSet } from "../../components/filter-row";
import { Dropdown } from "../../components/ui/Dropdown";
import { eventsApi } from "../../services/core";
import { eventStatuses, pastEventStatuses, type EventPeriod, type EventStatus } from "../../../shared/core-records";
import { MarketingAnalytics, NothingYet } from "../home/heading-overview";
import { useMarketingAnalyticsShown } from "../home/marketing-analytics";
import { EventTable } from "../events/event-list";
import { ClientList } from "./clients";
import { VenueList } from "./venues";
import { SalesReports, SalesTracker } from "./sales";

// Three pages of the Sales heading without a tab: Past Events, Network and
// Analytics, each with views switched by sub-tabs (?view=). The former Clients, Venues, Sales tracker and Sales
// reports pages are views that keep their page keys, so the Admin's saved
// layouts and wording of those pages still apply.

// Events dated before today, newest first, split like this:
// Past was booked (Confirmed or Finished); Lost never was, or was
// canceled. The API applies the rule and the viewer's event scope
// (`?period=`). Each view has its own page key (the generator needs it literal).
const periodStatuses = (period: EventPeriod): readonly EventStatus[] =>
  period === "past" ? pastEventStatuses : eventStatuses.filter((status) => !(pastEventStatuses as readonly EventStatus[]).includes(status));
function PeriodEvents({ period }: { period: EventPeriod }) {
  // The Search box searches every past (or lost) event on the server.
  const { search, term } = usePagedSearch();
  const events = usePagedList(["events", period, term], (cursor) => eventsApi.list({ period, search: term }, cursor));
  return events.error ? <ErrorText message={events.error} />
    : <>
      <EventTable loading={!events.data} events={events.data ?? []} exportName={`${period}-events`} exportAll={events.loadAll}
        listed={periodStatuses(period)} onSaved={() => events.reload()} paging={events} search={search} />
    </>;
}

// One page and one tab row. Past or Lost is a filter in the table's
// filter row (?view=lost keeps old links working), beside Export CSV.
export function PastEventsPage() {
  const [params, setParams] = useSearchParams();
  const period: EventPeriod = params.get("view") === "lost" ? "lost" : "past";
  const show = (next: string) => setParams(next === "lost" ? { view: "lost" } : {});
  const filters = useFilterSet({ view: [period, show, "past"] });
  const showLabel = useCopy("sales.past-events.show", "Show");
  return (
    <>
      <PageHeader pageKey="sales.past-events" title={<T id="sales.past-events.title">Past Events</T>}
        subtitle={period === "past"
          ? <T id="sales.past-events.subtitle">Events dated before today that reached Closed, newest first.</T>
          : <T id="sales.lost-events.subtitle">Events dated before today that never reached Closed or were marked Lost, newest first.</T>} />
      <PageGrid pageKey="sales.past-events">
        <Block id="table" name="Past Events Table" h={24}>
          <FilterBar state={filters} clear={false} actionsOf="events.event-table" views={false}>
            <FilterItem id="sales.past-events.show-filter" name="Show" keys={["view"]} view><Dropdown variant="filter" aria-label={showLabel} value={period} className={period === "lost" ? "is-filtering" : undefined}
              options={[
                { value: "past", label: <T id="sales.past-events-views.past">Past</T> },
                { value: "lost", label: <T id="sales.past-events-views.lost">Lost</T> },
              ]}
              onValueChange={show} /></FilterItem>
          </FilterBar>
          <PeriodEvents key={period} period={period} />
        </Block>
      </PageGrid>
    </>
  );
}

// Corporate and Industry have no records of their own yet: each
// starts as an empty page the Admin fills in live edit, like the heading
// Overviews.
function CorporateView() {
  return (
    <>
      <PageHeader pageKey="sales.corporate" title={<T id="sales.corporate.title">Corporate</T>} />
      <PageGrid pageKey="sales.corporate"><NothingYet /></PageGrid>
    </>
  );
}

function IndustryView() {
  return (
    <>
      <PageHeader pageKey="sales.industry" title={<T id="sales.industry.title">Industry</T>} />
      <PageGrid pageKey="sales.industry"><NothingYet /></PageGrid>
    </>
  );
}

// One page holding several views, switched by tabs below the heading's tab
// bar: the view is in the URL (?view=), so a link opens straight to it and Back
// returns to the other one. Each view is the former page itself,
// with its own heading, page key and saved layout.
function SubPages<V extends string>({ views, copyKey }: { views: { view: V; name: string; page: ReactNode }[]; copyKey: string }) {
  const [params, setParams] = useSearchParams();
  const current = views.find((entry) => entry.view === params.get("view")) ?? views[0];
  if (!current) return null;
  return (
    <>
      {views.length > 1 && (
        <Tabs copyKey={copyKey} tabs={views.map((entry) => entry.name)} value={current.name}
          onChange={(name) => {
            const next = views.find((entry) => entry.name === name) ?? views[0];
            setParams(next === views[0] ? {} : { view: next.view });
          }} />
      )}
      <div id="record-panel" role="tabpanel" aria-label={current.name}>{current.page}</div>
    </>
  );
}

// Clients, Venues, Corporate and Industry. A role sees the record
// views it may read.
export function SalesNetworkPage() {
  const { can } = usePermissions();
  return (
    <SubPages copyKey="sales.network" views={[
      ...(can("clients.read") ? [{ view: "clients" as const, name: "Clients", page: <ClientList /> }] : []),
      ...(can("venues.read") ? [{ view: "venues" as const, name: "Venues", page: <VenueList /> }] : []),
      { view: "corporate" as const, name: "Corporate", page: <CorporateView /> },
      { view: "industry" as const, name: "Industry", page: <IndustryView /> },
    ]} />
  );
}

// The Sales tracker, the sales reports and Marketing analytics; the
// last is the same page as Marketing › Analytics, listed like that
// tab only once it holds something.
export function SalesAnalyticsPage() {
  const { can } = usePermissions();
  const marketing = useMarketingAnalyticsShown(can("marketing.read"));
  return (
    <SubPages copyKey="sales.analytics" views={[
      { view: "tracker", name: "Sales Tracker", page: <SalesTracker /> },
      { view: "reports", name: "Sales Reports", page: <SalesReports /> },
      ...(can("marketing.read") && marketing ? [{ view: "marketing" as const, name: "Marketing Analytics", page: <MarketingAnalytics /> }] : []),
    ]} />
  );
}
