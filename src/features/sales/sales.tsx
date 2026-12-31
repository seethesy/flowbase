import { Dropdown } from "../../components/ui/Dropdown";
import { leadPath } from "../../../shared/leads";
import { proposalPath } from "../../../shared/proposals";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FilterItem } from "../../app/live-edit/layout-row";
import { useState } from "react";
import { Link } from "react-router-dom";
import { StatusPill } from "../../components/ui/status-pill";
import { pipelineLabels, pipelineStatusSchema } from "../../../shared/pipeline";
import { clientRecord, filterSalesRows, salesCsv, salesFilterSchema, type SalesFilter, type SalesRow } from "../../../shared/sales";
import { DateFilter, SavedViewsMenu, TableActions, type FilterState } from "../../components/filter-row";
import { Download } from "lucide-react";
import { LoadMore, useWholeList } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { Button, DataTable, EditableCell, FilterBar, LoadingSkeleton, PageHeader, SearchInput, Section, ErrorText, RecordBubble } from "../../components/shared";
import type { ColumnDef } from "../../components/shared/table-features";
import { salesApi } from "../../services/sales";
import { proposalsApi } from "../../services/proposals";
import { staffApi } from "../../services/staff";
import { usePermissions } from "../../app/permissions";
import { eventScope } from "../../../shared/policy";
import "./sales.css";
import { RoundCheck } from "../../components/ui/round-check";
import { formatBusinessDate } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { SalespeopleNames, salespeopleText } from "../events/event-salesperson";

const dollars = (cents: number | null) => cents === null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
// "Dec 8, 2026", as every date in the app.
const day = (value: string | null) => value ? formatBusinessDate(value) : "—";
const download = (name: string, content: string) => {
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
const sameFilter = (a: SalesFilter, b: SalesFilter) => JSON.stringify(salesFilterSchema.parse(a)) === JSON.stringify(salesFilterSchema.parse(b));
const path = (row: SalesRow) => row.kind === "lead" ? leadPath(row.id, row.eventId) : row.kind === "client" ? `/clients/${row.id}` : row.kind === "proposal" ? proposalPath(row.id) : `/events/${row.eventId}`;
// The record a row opens, as a bubble of its kind.
const bubbleKind = (row: SalesRow) => row.kind === "lead" ? "lead" : row.kind === "client" ? "client" : row.kind === "proposal" ? "proposal" : "event";
// The Type values by name.
const salesKinds = ["all", "lead", "client", "event", "proposal"] as const;
const salesKindLabels: Record<(typeof salesKinds)[number], string> = { all: "All", lead: "Lead", client: "Client", event: "Event", proposal: "Proposal" };
const stageLabel = (stage: string) => {
  const parsed = pipelineStatusSchema.safeParse(stage);
  return parsed.success ? pipelineLabels[parsed.data] : stage;
};

// A proposal row's title and salesperson are edited in place and
// saved to the proposal itself. Only managers whose scope is
// every event pick another salesperson; the API enforces both rules.
function useProposalEdits(reload: () => unknown) {
  const { actor, can } = usePermissions();
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true });
  const canEdit = can("proposals.write");
  const canAssign = canEdit && actor !== null && eventScope(actor) === "all";
  const save = async (id: string, change: { title?: string; assignedSalespersonId?: string | null }) => {
    const current = await proposalsApi.get(id);
    await proposalsApi.update(id, {
      title: change.title ?? current.title,
      assignedSalespersonId: change.assignedSalespersonId !== undefined
        ? change.assignedSalespersonId : current.assignedSalesperson?.id ?? null,
    });
    reload();
  };
  const people = (staff.data ?? []).filter((member) => member.active)
    .map((member) => ({ value: member.id, label: member.name }));
  const nameOf = (id: string) => staff.data?.find((member) => member.id === id)?.name;
  return { canEdit, canAssign, save, people, nameOf };
}

export function SalesTracker() {
  const searchPlaceholder = useCopy("sales.sales-tracker.search", "Search");
  const list = useWholeList(["sales", "rows"], salesApi.list);
  const edits = useProposalEdits(() => list.reload());
  const views = useResource(["sales", "views"], salesApi.views);
  const [filter, setFilter] = useState<SalesFilter>(salesFilterSchema.parse({}));
  const [error, setError] = useState("");
  const all = list.data;
  if (!all) return list.error ? <ErrorText message={list.error} /> : <LoadingSkeleton />;
  const rows = filterSalesRows(all, filter);
  // What is chosen stays an option, by its name, while no loaded row has it.
  const stages = new Set(all.map((row) => row.stage));
  if (filter.stage) stages.add(filter.stage);
  const names = new Map(all.filter((row) => row.ownerId).map((row) => [row.ownerId!, row.owner ?? "Unassigned"] as const));
  if (filter.owner && !names.has(filter.owner)) names.set(filter.owner, edits.nameOf(filter.owner) ?? "…");
  const owners = [...names].sort((a, b) => a[1].localeCompare(b[1]));
  const patch = (value: Partial<SalesFilter>) => setFilter({ ...filter, ...value });
  const filters: FilterState = { value: filter, empty: salesFilterSchema.parse({}), apply: (next) => setFilter(salesFilterSchema.parse(next)) };
  return <>
    <PageHeader pageKey="sales.tracker" title={<T id="sales.sales-tracker.sales-tracker">Sales Tracker</T>} subtitle={<T id="sales.sales-tracker.open-leads-clients-events-and">Open leads, clients, events and proposals</T>} />
    {error && <p role="alert">{error}</p>}
    <PageGrid pageKey="sales.tracker">
    <Block id="filters" name="Filters" h={5}>
    {/* the pill filter bar, Saved views as on Leads (kept on the
        server, per person), and the table's Export CSV at its right. */}
    <FilterBar state={filters} actionsOf="sales.sales-tracker.table" views={false}
      actions={<SavedViewsMenu views={views.data ?? []} current={views.data?.find((view) => sameFilter(view.filter, filter))?.id}
        onPick={(id) => { const view = views.data?.find((item) => item.id === id); if (view) setFilter(view.filter); }}
        onSave={async (name) => {
          try { const view = await salesApi.saveView(name.trim().slice(0, 80), filter); views.reload(); return view.id; }
          catch (cause) { setError((cause as Error).message); }
        }}
        onDelete={async (id) => { try { await salesApi.deleteView(id); views.reload(); } catch (cause) { setError((cause as Error).message); } }} />}>
      <FilterItem id="sales.sales-tracker.search" name="Search Box" keys={["search"]}>
        <SearchInput value={filter.search} onChange={(search) => patch({ search })} placeholder={searchPlaceholder} copyId="sales.sales-tracker.search" />
      </FilterItem>
      <FilterItem id="sales.sales-tracker.type-filter" name="Type" keys={["kind"]}><Dropdown variant="filter" aria-label="Type" value={filter.kind} className={filter.kind !== "all" ? "is-filtering" : undefined}
        options={salesKinds.map((kind) => ({ value: kind, label: kind === "all" ? <T id="sales.sales-tracker.all-types">All Types</T> : salesKindLabels[kind] }))}
        onValueChange={(kind) => patch({ kind: kind as SalesFilter["kind"] })} /></FilterItem>
      <FilterItem id="sales.sales-tracker.stage-filter" name="Stage" keys={["stage"]}><Dropdown variant="filter" aria-label="Stage" value={filter.stage} className={filter.stage ? "is-filtering" : undefined}
        options={[{ value: "", label: <T id="sales.sales-tracker.all-stages">All Stages</T> },
          ...[...stages].sort().map((stage) => ({ value: stage, label: stageLabel(stage) }))]}
        onValueChange={(stage) => patch({ stage })} /></FilterItem>
      <FilterItem id="sales.sales-tracker.salesperson-filter" name="Salesperson" keys={["owner"]}><Dropdown variant="filter" aria-label="Salesperson" value={filter.owner ?? ""} className={filter.owner ? "is-filtering" : undefined}
        options={[{ value: "", label: <T id="sales.sales-tracker.all-salespeople">All Salespeople</T> }, ...owners.map(([id, name]) => ({ value: id, label: name }))]}
        onValueChange={(owner) => patch({ owner: owner || undefined })} /></FilterItem>
      <FilterItem id="sales.sales-tracker.sort-filter" name="Sort" keys={["sort"]}><Dropdown variant="filter" aria-label="Sort" value={filter.sort}
        options={[{ value: "activity", label: <T id="sales.sales-tracker.sort-activity">Sort: Recent Activity</T> }, { value: "eventDate", label: <T id="sales.sales-tracker.sort-event-date">Sort: Event Date</T> },
          { value: "client", label: <T id="sales.sales-tracker.sort-client">Sort: Client</T> }, { value: "total", label: <T id="sales.sales-tracker.sort-total">Sort: Total</T> }]}
        onValueChange={(sort) => patch({ sort: sort as SalesFilter["sort"] })} /></FilterItem>
      {/* a checkbox with its label beside it. */}
      <FilterItem id="sales.sales-tracker.include-finished-and-lost-events" name="Include Finished and Lost Events" keys={["history"]}>
        <label className="checkbox-filter"><RoundCheck checked={filter.history} onChange={(event) => patch({ history: event.target.checked })} /><T id="sales.sales-tracker.include-finished-and-lost-events">{" Include Finished and Lost Events"}</T></label>
      </FilterItem>
    </FilterBar>
    </Block>
    <Block id="table" name="Sales Table" h={24}>
    {/* the Data table look, sorting and the pager. */}
    <Section title={<Plural id="sales.sales-tracker.rows" count={list.hasMore ? 2 : rows.length} values={{ rowsCount: `${rows.length}${list.hasMore ? "+" : ""}` }} one="{rowsCount} row" other="{rowsCount} rows" />}>
      {/* Export CSV in the table's toolbar (the filter row's right end). */}
      <TableActions table="sales.sales-tracker.table">
        <Button variant="outline" disabled={!rows.length || !list.complete} onClick={() => download("sales-tracker.csv", salesCsv(rows))}><Download size={16} /><T id="sales.sales-tracker.export-csv">Export CSV</T></Button>
      </TableActions>
      {/* In this block, so a Dashboard, which shows it alone, has them too. */}
      <ErrorText message={list.error} />
      <DataTable search={false} data={rows} paging={{ ...list, listKey: JSON.stringify([list.listKey, filter]) }} columns={salesColumns(edits)} copyKey="sales.sales-tracker.table" label={<T id="sales.sales-tracker.rows-label">rows</T>} labelOne={<T id="sales.sales-tracker.rows-label-one">row</T>} />
      {list.failed && <LoadMore list={list} />}
    </Section>
    </Block>
    </PageGrid>
  </>;
}

export function ClientSalesTracker({ clientId }: { clientId: string }) {
  const data = useResource(["sales", "client", clientId], () => salesApi.client(clientId));
  if (data.error) return <ErrorText message={data.error} />;
  if (!data.data) return <LoadingSkeleton />;
  return <Section title={<T id="sales.client-sales-tracker.client-proposal-tracker">Client Proposal Tracker</T>}>
    <p><Plural id="sales.client-sales-tracker.events-lifetime-booked-total" count={data.data.eventCount} values={{ eventCount: data.data.eventCount, dollars: dollars(data.data.lifetimeBookedCents) }} one="{eventCount} event · Lifetime booked total: {dollars}" other="{eventCount} events · Lifetime booked total: {dollars}" /></p>
    {data.data.events.map((event) => <article className="sales-client-event" key={event.eventId}>
      <h3><RecordBubble kind="event" id={event.eventId}>{event.title}</RecordBubble></h3>
      <p>{day(event.eventDate)} · <StatusPill status={event.status} /> · <T id="sales.client-sales-tracker.booked" values={{ day: day(event.bookedAt) }}>{"Booked {day}"}</T></p>
      <p><T id="sales.client-sales-tracker.total-received-balance-due" values={{ dollars: dollars(event.totalCents), dollars2: dollars(event.receivedCents), dollars3: dollars(event.balanceCents) }}>{"Total {dollars} · Received {dollars2} · Balance due {dollars3}"}</T></p>
      {event.proposals.map((proposal) => <div key={proposal.id}>
        <RecordBubble kind="proposal" id={proposal.id}>{proposal.title}</RecordBubble>
        <span><T id="sales.client-sales-tracker.versions">{" · Versions: "}</T>{proposal.versions.map((version) => `v${version.number} ${dollars(version.totalCents)}`).join(", ") || <T id="sales.client-sales-tracker.none">None</T>}</span>
      </div>)}
    </article>)}
  </Section>;
}

export function SalesReports() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const data = useResource(["sales", "reports", from, to], () => salesApi.report({ from, to }));
  if (data.error) return <ErrorText message={data.error} />;
  if (!data.data) return <LoadingSkeleton />;
  const report = data.data;
  const reportRows: (string | number | null)[][] = [["Section", "Name", "Count", "Total", "Rate"],
    ...report.pipeline.map((row) => ["Pipeline", row.status, row.count, row.totalCents / 100, null]),
    ...report.bookedByMonth.map((row) => ["Booked", row.month, row.count, row.totalCents / 100, null]),
    ...report.winBySalesperson.map((row) => ["Salesperson", row.owner, row.decided, null, row.rate]),
    ...report.winBySource.map((row) => ["Source", row.source, row.decided, null, row.rate])];
  const csv = reportRows.map((row) => row.map((value) => {
    const content = String(value ?? "");
    const safe = typeof value === "string" && /^[\s]*[=+@-]/.test(content) ? `'${content}` : content;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
  return <><PageHeader pageKey="sales.reports" title={<T id="sales.sales-reports.sales-reports">Sales Reports</T>} subtitle={<T id="sales.sales-reports.pipeline-booked-events-and-win">Pipeline, booked events and win rates</T>} />
    <PageGrid pageKey="sales.reports">
    <Block id="actions" name="Dates and Export" h={4}>
    <p><Link to="/sales/analytics"><T id="sales.sales-reports.sales-tracker">← Sales Tracker</T></Link></p>
    {/* date pills, as on every list page. */}
    <div className="sales-actions"><DateFilter label={<T id="sales.sales-reports.from">{"From "}</T>} aria-label="Report From" value={from} onChange={(event) => { setFrom(event.target.value); if (to && event.target.value > to) setTo(""); }} /><DateFilter label={<T id="sales.sales-reports.to">{"To "}</T>} aria-label="Report to" value={to} onChange={(event) => { setTo(event.target.value); if (from && event.target.value < from) setFrom(""); }} /><Button onClick={() => download("sales-reports.csv", csv)}><T id="sales.sales-reports.export-csv">Export CSV</T></Button></div>
    </Block>
    <Block id="pipeline" name="Pipeline By Lead Status" h={10} w={6}>
    <Section title={<T id="sales.sales-reports.pipeline-by-lead-status">Pipeline By Lead Status</T>}><table className="sales-table"><thead><tr><th><T id="sales.sales-reports.lead-status">Lead Status</T></th><th><T id="sales.sales-reports.count">Count</T></th><th><T id="sales.sales-reports.total">Total</T></th></tr></thead><tbody>{report.pipeline.map((row) => <tr key={row.status}><td><StatusPill status={row.status} /></td><td>{row.count}</td><td>{dollars(row.totalCents)}</td></tr>)}</tbody></table></Section>
    </Block>
    <Block id="booked-by-month" name="Booked Total By Event Month" h={10} w={6}>
    <Section title={<T id="sales.sales-reports.booked-total-by-event-month">Booked Total By Event Month</T>}><table className="sales-table"><thead><tr><th><T id="sales.sales-reports.month">Month</T></th><th><T id="sales.sales-reports.events">Events</T></th><th><T id="sales.sales-reports.total">Total</T></th></tr></thead><tbody>{report.bookedByMonth.map((row) => <tr key={row.month}><td>{row.month}</td><td>{row.count}</td><td>{dollars(row.totalCents)}</td></tr>)}</tbody></table></Section>
    </Block>
    <Block id="win-rates" name="Win Rates" h={14}>
    {(["winBySalesperson", "winBySource"] as const).map((key) => <Section key={key} title={key === "winBySource" ? <T id="sales.sales-reports.win-rate-by-lead-source">Win Rate By Lead Source</T> : <T id="sales.sales-reports.win-rate-by-salesperson">Win Rate By Salesperson</T>}><table className="sales-table"><thead><tr><th>{key === "winBySource" ? <T id="sales.sales-reports.source">Source</T> : <T id="sales.sales-reports.salesperson">Salesperson</T>}</th><th><T id="sales.sales-reports.wins">Wins</T></th><th><T id="sales.sales-reports.decided">Decided</T></th><th><T id="sales.sales-reports.win-rate">Win Rate</T></th></tr></thead><tbody>{report[key].map((row) => <tr key={"source" in row ? row.source : row.owner}><td>{"source" in row ? row.source : row.owner}</td><td>{row.wins}</td><td>{row.decided}</td><td>{row.rate === null ? "—" : `${Math.round(row.rate * 100)}%`}</td></tr>)}</tbody></table></Section>)}
    </Block>
    </PageGrid>
  </>;
}

// The Sales tracker's columns for DataTable. Each sorts on its value;
// the client cell links to the record and, for a proposal the viewer may edit,
// edits its title in place; Salesperson assigns a proposal in place.
function salesColumns(edits: ReturnType<typeof useProposalEdits>): ColumnDef<SalesRow, unknown>[] {
  return [
    // named types; the client once, and no leading "· ".
    { id: "kind", header: "Type", accessorFn: (row) => salesKindLabels[row.kind], cell: ({ row }) => <T id={`sales.sales-tracker.kind.${row.original.kind}`}>{salesKindLabels[row.original.kind]}</T> },
    {
      id: "client", header: "Client / Record", accessorFn: (row) => clientRecord(row),
      cell: ({ row: { original: row } }) => row.kind === "proposal" && edits.canEdit
        ? <>{row.client.trim() && <><RecordBubble kind={bubbleKind(row)} to={path(row)}>{row.client}</RecordBubble>{" · "}</>}<EditableCell label="Proposal Title" row={row} edit="text" value={row.title}
          save={(_row, value) => edits.save(row.id, { title: value })} /></>
        : <RecordBubble kind={bubbleKind(row)} to={path(row)}>{clientRecord(row)}</RecordBubble>,
    },
    { id: "eventDate", header: "Event Date", accessorFn: (row) => row.eventDate ?? "", cell: ({ row }) => day(row.original.eventDate) },
    { id: "eventType", header: "Event Type", accessorFn: (row) => row.eventType || "—" },
    {
      id: "stage", header: "Stage", accessorFn: (row) => row.stage,
      cell: ({ row: { original: row } }) => row.kind === "proposal" && row.leadStatus ? <StatusPill status={row.leadStatus} /> : row.eventStatus ? <StatusPill status={row.eventStatus} /> : row.leadStatus ? <StatusPill status={row.leadStatus} /> : row.stage,
    },
    {
      id: "owner", header: "Salesperson", accessorFn: (row) => row.owner ?? "",
      cell: ({ row: { original: row } }) => row.kind === "proposal" && edits.canAssign
        ? <EditableCell label="Salesperson" row={row} edit="select" value={row.ownerId ?? ""}
          options={[{ value: "", label: "Unassigned" }, ...edits.people,
            ...(row.ownerId && !edits.people.some((person) => person.value === row.ownerId) ? [{ value: row.ownerId, label: row.owner ?? "" }] : [])]}
          save={(_row, value) => edits.save(row.id, { assignedSalespersonId: value || null })} />
        : row.owner ?? "—",
    },
    // The event's salespeople, read-only; a proposal keeps its own one
    // Salesperson (its writer) in the column before.
    {
      id: "eventSalespeople", header: "Event Salespeople", accessorFn: (row) => salespeopleText(row.eventSalespeople),
      cell: ({ row: { original: row } }) => <SalespeopleNames people={row.eventSalespeople} oneLine empty="—" />,
    },
    { id: "source", header: "Source", accessorFn: (row) => row.source ?? "—" },
    { id: "total", header: "Total", accessorFn: (row) => row.totalCents, cell: ({ row }) => dollars(row.original.totalCents), meta: { numeric: true } },
    { id: "balance", header: "Balance Due", accessorFn: (row) => row.balanceCents, cell: ({ row }) => dollars(row.original.balanceCents), meta: { numeric: true } },
    { id: "lastActivity", header: "Last Activity", accessorFn: (row) => row.lastActivity ?? "", cell: ({ row }) => day(row.original.lastActivity) },
    { id: "nextFollowUp", header: "Next Follow-Up", accessorFn: (row) => row.nextFollowUp ?? "", cell: ({ row }) => day(row.original.nextFollowUp) },
  ];
}
