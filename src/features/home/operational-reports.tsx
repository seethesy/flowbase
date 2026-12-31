import { DateFilter } from "../../components/filter-row";
import { useState } from "react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Link } from "react-router-dom";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { PageHeader, Section, Button, LoadingSkeleton, ErrorText, FactDot, RecordBubble } from "../../components/shared";
import { leadsApi } from "../../services/leads";
import { timeApi } from "../../services/time-tracking";
import { activityLabels } from "../../../shared/time-tracking";
import { eventRows, proposalTotals, workGroupLabels, workGroupOf, workGroups } from "../../../shared/time-reports";
import { operationalReportsApi } from "../../services/operational-reports";
import { Plural, T } from "../../app/copy";

const csvCell = (value: string | number) => {
  const safe = typeof value === "string" && /^[\s]*[=+@-]/.test(value) ? `'${value}` : String(value);
  return `"${safe.replaceAll('"', '""')}"`;
};
const exportCsv = (rows: (string | number)[][]) => {
  const content = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "operational-reports.csv";
  link.click();
  URL.revokeObjectURL(url);
};

// The reports only. Collector health, the SMS outbox and usage are
// on Developer › Connections.
export function OperationalReports({ embedded = false }: { embedded?: boolean } = {}) {
  const { can } = usePermissions();
  return <OperationalReportsContent embedded={embedded} allowed={can("reports.operations.read")} />;
}

function OperationalReportsContent({ embedded, allowed }: { embedded: boolean; allowed: boolean }) {
  const [from, setFrom] = useState(() => addLocalDays(utcToBusinessTime(new Date()).date, -29));
  const [to, setTo] = useState(() => utcToBusinessTime(new Date()).date);
  const range = { from, to };
  const report = useResource(["operational-report", from, to], () => operationalReportsApi.get(range));
  const time = useResource(["operational-time", from, to], () => timeApi.report(range));
  const leads = useResource(["operational-leads", from, to], () => leadsApi.dashboard(range));
  if (!allowed) return <p role="alert"><T id="operational-reports.operational-reports.you-do-not-have-access">You do not have access to operational reports.</T></p>;
  if (report.error || time.error || leads.error)
    return <ErrorText message={report.error ?? time.error ?? leads.error ?? "Unable to load reports."} />;
  const data = report.data;
  const timeData = time.data;
  const leadData = leads.data;
  // Time per event (its lead, proposals, event page, BEO and tasks) and per
  // proposal, and each person's time in the four groups of work.
  const eventTime = timeData ? eventRows(timeData).flatMap((row) => (row.job?.type === "event" ? [{ ...row, job: row.job }] : [])) : [];
  const proposalTime = timeData ? proposalTotals(timeData) : [];
  const workload = (timeData?.workload ?? []).reduce<{ userId: string; name: string; group: (typeof workGroups)[number]; seconds: number }[]>((all, row) => {
    const group = workGroupOf(row.activity);
    const same = all.find((each) => each.userId === row.userId && each.group === group);
    if (same) same.seconds += row.seconds;
    else all.push({ userId: row.userId, name: row.userName ?? row.userId, group, seconds: row.seconds });
    return all;
  }, []).sort((a, b) => a.name.localeCompare(b.name) || workGroups.indexOf(a.group) - workGroups.indexOf(b.group));
  const rows: (string | number)[][] = [["Section", "Name", "Detail", "Count", "Value"],
    ...eventTime.map((r) => ["Event time", r.job.title, r.job.date ?? "", r.people, r.seconds]),
    ...proposalTime.map((r) => ["Proposal time", r.title, r.jobTitle, r.people, r.seconds]),
    ...(timeData?.workload.map((r) => ["Workload", r.userName ?? r.userId, `${workGroupLabels[workGroupOf(r.activity)]} · ${activityLabels[r.activity]}`, 0, r.seconds]) ?? []),
    ...(leadData?.bySource.map((r) => ["Lead source", r.source, `${r.converted} converted`, r.leads, r.estimatedClosedCents]) ?? []),
    ...(leadData?.byChannel.map((r) => ["Lead channel", r.channel, `${r.converted} converted`, r.leads, r.estimatedClosedCents]) ?? []),
    ...(data?.rentals.map((r) => ["Rental", r.name, r.itemId, r.reservations, r.quantity]) ?? []),
    ...(data?.orders.map((r) => ["Vendor spend", r.vendor, r.month, r.orders, r.spendCents]) ?? []),
  ];
  return <>
    {!embedded && <PageHeader pageKey="reports.operations" title={<T id="operational-reports.operational-reports.operational-reports">Operational Reports</T>} subtitle={<T id="operational-reports.operational-reports.time-leads-rental-use-and">Time, leads, rental use and purchasing</T>} />}
    <PageGrid pageKey="reports.operations">
    <Block id="dates" name="Dates and Export" h={3}>
    <div className="sales-actions">
      {/* date pills, as on every list page. */}
      <DateFilter label={<T id="operational-reports.operational-reports.from">{"From "}</T>} aria-label="Report From" max={to} value={from} onChange={(e) => { if (e.target.value) setFrom(e.target.value); }} />
      <DateFilter label={<T id="operational-reports.operational-reports.to">{"To "}</T>} aria-label="Report to" min={from} value={to} onChange={(e) => { if (e.target.value) setTo(e.target.value); }} />
      <Button onClick={() => exportCsv(rows)} disabled={!data || !timeData || !leadData}><T id="operational-reports.operational-reports.export-csv">Export CSV</T></Button>
    </div>
    {(!data || !timeData || !leadData) && <LoadingSkeleton />}
    </Block>
      {data && timeData && leadData && (
      <Block id="time" name="Time Per Event and Proposal" h={10}>
      <Section title={<T id="operational-reports.operational-reports.time-per-event-and-proposal">Time Per Event and Proposal</T>}><p><Plural id="operational-reports.operational-reports.timed-events" count={eventTime.length} one="{count} event" other="{count} events" /><FactDot /><Plural id="operational-reports.operational-reports.timed-proposals" count={proposalTime.length} one="{count} proposal" other="{count} proposals" /></p>
        <ul>{eventTime.map((r) => <li key={r.key}><RecordBubble kind="event" id={r.job.id}>{r.job.title}</RecordBubble><T id="operational-reports.operational-reports.min" values={{ round: Math.round(r.seconds / 60) }}>{": {round} min"}</T></li>)}</ul>
        <ul>{proposalTime.map((r) => <li key={r.proposalId}><RecordBubble kind="proposal" id={r.proposalId}>{r.title}</RecordBubble><T id="operational-reports.operational-reports.min" values={{ round: Math.round(r.seconds / 60) }}>{": {round} min"}</T></li>)}</ul>
      </Section>
      </Block>
      )}
      {data && timeData && leadData && (
      <Block id="workload" name="Workload By Person and Activity" h={10}>
      <Section title={<T id="operational-reports.operational-reports.workload-by-person-and-activity">Workload By Person and Activity</T>}><ul>{workload.map((r) => <li key={`${r.userId}:${r.group}`}><T id="operational-reports.operational-reports.min-2" values={{ value: r.name, activity: workGroupLabels[r.group], round: Math.round(r.seconds / 60) }}>{"{value} · {activity}: {round} min"}</T></li>)}</ul></Section>
      </Block>
      )}
      {data && timeData && leadData && (
      <Block id="leads" name="Lead Source and Channel" h={10}>
      <Section title={<T id="operational-reports.operational-reports.lead-source-and-channel">Lead Source and Channel</T>}><p><Link to="/leads/dashboard"><T id="operational-reports.operational-reports.explore-lead-dashboard">Explore Lead Dashboard</T></Link></p>
        <ul>{leadData.bySource.map((r) => <li key={r.source}><Plural id="operational-reports.operational-reports.leads-converted-estimated-closed-value" count={r.leads} values={{ source: r.source, leads: r.leads, converted: r.converted, toFixed: (r.estimatedClosedCents / 100).toFixed(2) }} one="{source}: {leads} lead, {converted} converted, ${toFixed} estimated closed value" other="{source}: {leads} leads, {converted} converted, ${toFixed} estimated closed value" /></li>)}</ul>
        <ul>{leadData.byChannel.map((r) => <li key={r.channel}><Plural id="operational-reports.operational-reports.leads-converted-estimated-closed-value-2" count={r.leads} values={{ channel: r.channel, leads: r.leads, converted: r.converted, toFixed: (r.estimatedClosedCents / 100).toFixed(2) }} one="{channel}: {leads} lead, {converted} converted, ${toFixed} estimated closed value" other="{channel}: {leads} leads, {converted} converted, ${toFixed} estimated closed value" /></li>)}</ul>
      </Section>
      </Block>
      )}
      {data && timeData && leadData && (
      <Block id="rentals" name="Rental Utilization" h={10}>
      <Section title={<T id="operational-reports.operational-reports.rental-utilization">Rental Utilization</T>}><ul>{data.rentals.map((r) => <li key={r.itemId}><RecordBubble kind="item" id={r.itemId}>{r.name}</RecordBubble>{": "}<Plural id="operational-reports.operational-reports.reservations" count={r.reservations} one="{count} reservation" other="{count} reservations" />{", "}<Plural id="operational-reports.operational-reports.units" count={r.quantity} one="{count} unit" other="{count} units" /></li>)}</ul></Section>
      </Block>
      )}
      {data && timeData && leadData && (
      <Block id="orders" name="Order Spend By Vendor and Month" h={10}>
      <Section title={<T id="operational-reports.operational-reports.order-spend-by-vendor-and">Order Spend By Vendor and Month</T>}><ul>{data.orders.map((r) => <li key={`${r.vendor}:${r.month}`}><Plural id="operational-reports.operational-reports.orders" count={r.orders} values={{ vendor: r.vendor, month: r.month, orders: r.orders, toFixed: (r.spendCents / 100).toFixed(2) }} one="{vendor} · {month}: {orders} order, ${toFixed}" other="{vendor} · {month}: {orders} orders, ${toFixed}" /></li>)}</ul></Section>
      </Block>
      )}
    </PageGrid>
  </>;
}
