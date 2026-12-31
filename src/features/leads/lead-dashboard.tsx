import { FilterItem } from "../../app/live-edit/layout-row";
import { TrailBackLink } from "../../app/navigation-trail";
import { DateFilter, useFilterSet } from "../../components/filter-row";
import { useState } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useNavigate } from "../../app/use-navigate";
import type { ColumnDef } from "../../components/shared/table-features";
import { CircleDollarSign, Clock, Inbox, TrendingUp } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  leadChannelLabels,
  leadStatusLabels,
  type LeadDashboard,
  type LeadDashboardRow,
} from "../../../shared/leads";
import { leadsApi } from "../../services/leads";
import { useResource } from "../../app/useResource";
import {
  DataTable,
  FilterBar,
  KpiCard,
  LoadingSkeleton,
  PageHeader,
  Section,
  ErrorText,
  RecordBubble,
} from "../../components/shared";
import { T, LabelT, useCopy } from "../../app/copy";
import { reduceMotion } from "../../app/motion";

// Lead dashboard: which lead sources are worth paying for. Dollar
// figures come from proposal totals only: each closed record
// counts at the totals of its proposals' current versions.
const money = (cents: number) =>
  `$${Math.round(cents / 100).toLocaleString("en-US")}`;
const percent = (rate: number | null) =>
  rate === null ? "—" : `${Math.round(rate * 100)}%`;
const responseTime = (seconds: number | null) => {
  if (seconds === null) return "—";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
};

type SourceRow = LeadDashboard["bySource"][number];
const rowColumns = <T extends LeadDashboardRow>(): ColumnDef<T, unknown>[] => [
  { id: "leads", header: "Leads", accessorFn: (row) => row.leads },
  { id: "converted", header: "Converted", accessorFn: (row) => row.converted },
  {
    id: "rate",
    header: "Conversion",
    accessorFn: (row) => row.conversionRate ?? -1,
    cell: (c) => percent(c.row.original.conversionRate),
  },
  { id: "closed", header: "Closed", accessorFn: (row) => row.closed },
  {
    id: "value",
    header: "Closed Value",
    accessorFn: (row) => row.estimatedClosedCents,
    cell: (c) => money(c.row.original.estimatedClosedCents),
  },
  {
    id: "response",
    header: "Median First Response",
    accessorFn: (row) => row.medianFirstResponseSeconds ?? Number.MAX_SAFE_INTEGER,
    cell: (c) => responseTime(c.row.original.medianFirstResponseSeconds),
  },
  { id: "awaiting", header: "Awaiting Action", accessorFn: (row) => row.awaitingAction },
];
// Leads with no source count under "Unknown".
const sourceName = (row: SourceRow) => row.source || "Unknown";
const sourceColumns: ColumnDef<SourceRow, unknown>[] = [
  {
    id: "source",
    header: "Source",
    accessorFn: sourceName,
    cell: ({ row }) => row.original.source || <T id="lead-dashboard.lead-dashboard-page.unknown-source">Unknown</T>,
  },
  ...rowColumns<SourceRow>(),
  {
    id: "purchased",
    header: "Purchased / Not",
    accessorFn: (row) => row.purchased,
    cell: (c) =>
      c.row.original.hasPurchased
        ? `${c.row.original.purchased} / ${c.row.original.leads - c.row.original.purchased}`
        : "—",
  },
];
type SalespersonRow = LeadDashboard["bySalesperson"][number];
const salespersonColumns: ColumnDef<SalespersonRow, unknown>[] = [
  // The salesperson's name as a person bubble, never their id.
  {
    id: "salesperson",
    header: "Salesperson",
    accessorFn: (row) => row.salespersonId ? row.salespersonName ?? "Unknown user" : "No salesperson",
    cell: ({ row }) => {
      const { salespersonId, salespersonName } = row.original;
      if (!salespersonId) return <T id="lead-dashboard.lead-dashboard-page.no-salesperson">No salesperson</T>;
      if (!salespersonName) return <T id="lead-dashboard.lead-dashboard-page.unknown-user">Unknown user</T>;
      return <RecordBubble kind="person" id={salespersonId}>{salespersonName}</RecordBubble>;
    },
  },
  ...rowColumns<SalespersonRow>(),
];
type ChannelRow = LeadDashboard["byChannel"][number];
const channelColumns: ColumnDef<ChannelRow, unknown>[] = [
  {
    id: "channel",
    header: "Channel",
    accessorFn: (row) => leadChannelLabels[row.channel],
    cell: ({ row }) => <LabelT id="labels.lead-channel" value={row.original.channel}>{leadChannelLabels[row.original.channel]}</LabelT>,
  },
  ...rowColumns<ChannelRow>(),
];
// By status is a table like By source and By channel.
type StatusRow = LeadDashboard["byStatus"][number];
const statusColumns: ColumnDef<StatusRow, unknown>[] = [
  {
    id: "status",
    header: "Status",
    accessorFn: (row) => leadStatusLabels[row.status],
    cell: ({ row }) => <LabelT id="labels.pipeline-status" value={row.original.status}>{leadStatusLabels[row.original.status]}</LabelT>,
  },
  { id: "leads", header: "Leads", accessorFn: (row) => row.leads },
  {
    id: "value",
    header: "Closed Value",
    accessorFn: (row) => row.estimatedClosedCents,
    cell: (c) => money(c.row.original.estimatedClosedCents),
  },
];

export function LeadDashboardPage() {
  const navigate = useNavigate();
  // The chart draws at once when motion is off.
  const animate = reduceMotion() ? false : "auto";
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  // Clear goes back to the default dates.
  const setFrom = (from: string) => setRange((current) => ({ ...current, from: from || undefined }));
  const setTo = (to: string) => setRange((current) => ({ ...current, to: to || undefined }));
  const filters = useFilterSet({ from: [range.from ?? "", setFrom, ""], to: [range.to ?? "", setTo, ""] });
  const dashboard = useResource(
    ["lead-dashboard", range.from, range.to],
    () => leadsApi.dashboard(range),
    { keepPrevious: true },
  );
  const data = dashboard.data;
  const unknownSource = useCopy("lead-dashboard.lead-dashboard-page.unknown-source", "Unknown");
  const closedValueTip = useCopy(
    "lead-dashboard.lead-dashboard-page.closed-value-is-proposal-totals",
    "Closed Value adds up the totals of each closed record's proposals (their current versions). A proposal with no priced lines counts as $0.",
  );
  const sourceChart = data?.bySource.map((row) => ({ ...row, source: row.source || unknownSource }));
  return (
    <>
      <TrailBackLink to="/leads">
        <T id="lead-dashboard.lead-dashboard-page.all-leads">← All Leads</T>
      </TrailBackLink>
      <PageHeader pageKey="leads.dashboard"
        title={<T id="lead-dashboard.lead-dashboard-page.lead-dashboard">Lead Dashboard</T>}
        subtitle={
          data?.scope === "own"
            ? <T id="lead-dashboard.lead-dashboard-page.your-leads-by-source-channel">Your leads by source, channel and status.</T>
            : <T id="lead-dashboard.lead-dashboard-page.which-lead-sources-are-worth">Which lead sources are worth paying for.</T>
        }
        eyebrow={<T id="lead-dashboard.lead-dashboard-page.leads">Leads</T>}
      />
      <PageGrid pageKey="leads.dashboard">
      <Block id="totals" name="Totals" h={8}>
      <FilterBar state={filters} views={false}>
        {/* date pills, as on every list page. */}
        <FilterItem id="lead-dashboard.lead-dashboard-page.from" name="From" keys={["from"]}>
          <DateFilter label={<T id="lead-dashboard.lead-dashboard-page.from">From</T>}
            value={range.from ?? data?.from ?? ""}
            onChange={(e) => setFrom(e.target.value)} />
        </FilterItem>
        <FilterItem id="lead-dashboard.lead-dashboard-page.to" name="To" keys={["to"]}>
          <DateFilter label={<T id="lead-dashboard.lead-dashboard-page.to">To</T>}
            value={range.to ?? data?.to ?? ""}
            onChange={(e) => setTo(e.target.value)} />
        </FilterItem>
      </FilterBar>
      {dashboard.error ? (
        <ErrorText message={dashboard.error} />
      ) : !data ? (
        <LoadingSkeleton />
      ) : (
          <div className="kpi-grid">
            <KpiCard
              label={<T id="lead-dashboard.lead-dashboard-page.leads">Leads</T>}
              value={data.totals.leads}
              icon={<Inbox size={19} />}
              comparison={<T id="lead-dashboard.lead-dashboard-page.awaiting-action" values={{ awaitingAction: data.totals.awaitingAction }}>{"{awaitingAction} awaiting action"}</T>}
              onClick={() => navigate("/leads")}
            />
            <KpiCard
              label={<T id="lead-dashboard.lead-dashboard-page.conversion-rate">Conversion Rate</T>}
              value={percent(data.totals.conversionRate)}
              icon={<TrendingUp size={19} />}
              comparison={<T id="lead-dashboard.lead-dashboard-page.converted-closed" values={{ converted: data.totals.converted, closed: data.totals.closed }}>{"{converted} converted · {closed} closed"}</T>}
              onClick={() => navigate("/leads")}
            />
            <KpiCard
              label={<T id="lead-dashboard.lead-dashboard-page.closed-value">Closed Value</T>}
              value={money(data.totals.estimatedClosedCents)}
              icon={<CircleDollarSign size={19} />}
              comparison={<T id="lead-dashboard.lead-dashboard-page.from-proposal-totals">From proposal totals</T>}
              tip={closedValueTip}
              onClick={() => navigate("/events/overview")}
            />
            <KpiCard
              label={<T id="lead-dashboard.lead-dashboard-page.median-first-response">Median First Response</T>}
              value={responseTime(data.totals.medianFirstResponseSeconds)}
              icon={<Clock size={19} />}
              comparison={<T id="lead-dashboard.lead-dashboard-page.received-to-first-contact">Received to first contact</T>}
              onClick={() => navigate("/leads")}
            />
          </div>
      )}
      </Block>
      {data && (
        <Block id="by-source" name="By Source" h={18}>
          <Section title={<T id="lead-dashboard.lead-dashboard-page.by-source">By Source</T>}>
            {data.bySource.length > 0 && (
              <div className="lead-source-chart" aria-hidden="true">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={sourceChart}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="source" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip isAnimationActive={animate} />
                    <Legend />
                    <Bar dataKey="leads" name="Leads" fill="var(--soft)" stroke="var(--primary)" isAnimationActive={animate} />
                    <Bar dataKey="converted" name="Converted" fill="var(--primary)" isAnimationActive={animate} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <DataTable copyKey="lead-dashboard.lead-dashboard-page" tableKey="lead-dashboard.by-source"
              data={data.bySource}
              columns={sourceColumns}
              label={<T id="lead-dashboard.lead-dashboard-page.sources">sources</T>} labelOne={<T id="lead-dashboard.lead-dashboard-page.sources-one">source</T>}
              exportName="lead sources"
            />
          </Section>
        </Block>
      )}
      {data && (
        // By channel has the full width so no column is cut; By
        // status is its own table below it.
        <Block id="by-channel" name="By Channel" h={12}>
          <Section title={<T id="lead-dashboard.lead-dashboard-page.by-channel">By Channel</T>}>
            <DataTable copyKey="lead-dashboard.lead-dashboard-page" tableKey="lead-dashboard.by-channel" data={data.byChannel} columns={channelColumns} label={<T id="lead-dashboard.lead-dashboard-page.channels">channels</T>} labelOne={<T id="lead-dashboard.lead-dashboard-page.channels-one">channel</T>} />
          </Section>
        </Block>
      )}
      {data && (
        <Block id="by-status" name="By Status" h={12}>
          <Section title={<T id="lead-dashboard.lead-dashboard-page.by-status">By Status</T>}>
            <DataTable copyKey="lead-dashboard.lead-dashboard-page" tableKey="lead-dashboard.by-status" data={data.byStatus} columns={statusColumns} label={<T id="lead-dashboard.lead-dashboard-page.statuses">statuses</T>} labelOne={<T id="lead-dashboard.lead-dashboard-page.statuses-one">status</T>} />
          </Section>
        </Block>
      )}
          {data?.scope === "all" && (
            <Block id="by-salesperson" name="By Salesperson" h={12}>
            <Section title={<T id="lead-dashboard.lead-dashboard-page.by-salesperson">By Salesperson</T>}>
              <DataTable copyKey="lead-dashboard.lead-dashboard-page" tableKey="lead-dashboard.by-salesperson"
                data={data.bySalesperson}
                columns={salespersonColumns}
                label={<T id="lead-dashboard.lead-dashboard-page.salespeople">salespeople</T>} labelOne={<T id="lead-dashboard.lead-dashboard-page.salespeople-one">salesperson</T>}
              />
              {/* a lead with several salespeople is in each of their rows. */}
              <p className="muted lead-dashboard-note"><T id="lead-dashboard.lead-dashboard-page.shared-note">Shared leads count for each salesperson; the totals above count each lead once.</T></p>
            </Section>
            </Block>
          )}
      </PageGrid>
    </>
  );
}
