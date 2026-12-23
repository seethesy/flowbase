import { useDeletable } from "../../app/live-edit/deletable";
import { formatPhone } from "../../../shared/phone";
import { Dropdown } from "../../components/ui/Dropdown";
import { Allowed, usePermissions } from "../../app/permissions";
import { Fragment, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { CircleDot, UserRoundPlus } from "lucide-react";
import { formatBusinessDate } from "../../../shared/time";
import { formatCents } from "../../../shared/payments";
import { usePageSize } from "../../components/shared/page-size";
import { TablePager } from "../../components/shared/table-pager";
import { rememberRowCount } from "../../components/shared/loading";
import { useResource } from "../../app/useResource";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  leadsHeadingDefaultStatuses,
  leadsHeadingStatuses,
  leadOpens,
  leadStatusLabels,
  leadStatusSchema,
  type Lead,
  type LeadEvent,
  type LeadStatus,
  type LeadSummary,
} from "../../../shared/leads";
import { fieldDef } from "../../../shared/fields";
import { DELETE_COLUMN } from "../../../shared/layout";
import { RowDeleteButton } from "../../components/shared/row-delete";
import { leadsApi } from "../../services/leads";
import { loadEveryPage, useDebounced } from "../../app/paging";
import {
  PageHeader,
  Button,
  SearchInput,
  FilterBar,
  TablePlaceholder,
  useLoadingHold,
  useTableSelection,
  ColumnResizeHandle,
  DateTimeCell,
  fromRowControl,
  ErrorText,
  EmptyState,
  TableRefreshBar,
  TableScroll,
  cellContent,
  usePhone,
  RecordBubble,
  SelectionDropdown,
  SelectionMenu,
} from "../../components/shared";
import { rowLinkProps } from "../../components/shared/row-link";
import { useListLabels } from "../common/list-fields";
import "./leads.css";
import { NewLeadForm } from "./lead-entry";
import { overridesLeadStatus, useLeadStatusChange } from "./lead-status-change";
import { WarningTriangle } from "../events/record-warnings";
import {
  businessDate,
  LeadStatusBadge,
  leadTitle,
} from "./lead-shared";
import { SelectedSalespeople } from "./lead-selection";
import { leadClientName, leadHasWarnings, leadLabel } from "./lead-client";
import { T, useCopy, LabelT } from "../../app/copy";
import { copySlug } from "../../../shared/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { TableLayout } from "../../app/live-edit/table-layout";
import { TableCardHead } from "../../app/live-edit/table-title";
import { usePageLayout } from "../../app/live-edit/layout-state";
import { FilterItem } from "../../components/table-filters";
import { MultiFilter, TableActions, paramFilters } from "../../components/filter-row";
import { FieldLabel, FieldValue } from "../../components/layout-fields";
import { notesText, sortLeads } from "./lead-sort";
import { LeadSourceBubble } from "./lead-source-bubble";
import { SalespeopleNames, salespeopleText } from "../events/event-salesperson";

// A lead's one-line summary, with its labels editable.
// The lead table's key for its remembered row count.
const LEAD_TABLE = "leads.inbox.table";

export function SummaryLine({ lead }: { lead: LeadSummary }) {
  return (
    <>
      {[
        lead.source,
        businessDate(lead.receivedAt),
        <LabelT id="labels.pipeline-status" value={lead.status}>{leadStatusLabels[lead.status]}</LabelT>,
        salespeopleText(lead.salespeople) || <T id="lead-inbox.summary-line.unassigned">Unassigned</T>,
      ].map((part, index) => <Fragment key={index}>{index > 0 && " · "}{part}</Fragment>)}
    </>
  );
}

// A lead's event in the lead tables and cards: its record bubble, which opens
// the event, with the event's status pill (Canceled for the event of a lead
// that moved back or was lost). Nothing before the lead has an event.
export function LeadEventLink({ event }: { event: LeadEvent | null | undefined }) {
  if (!event) return null;
  return <span className="lead-event">
    <RecordBubble kind="event" id={event.id} draggable={false}>{event.name}</RecordBubble>
    <StatusPill status={event.status} />
  </span>;
}

// Finished isn't offered (the event moves there on its own), nor Closed (it
// follows Closing).
const bulkStatuses = leadStatusSchema.options.filter((value) => value !== "closed").map((value) => ({ value, label: leadStatusLabels[value] }));

// The columns Sales › Pipeline shows first, in order.
const pipelineFirstColumns = ["eventName", "name", "eventDate", "source", "salespeople", "proposalTotal", "status", "event"];

// The shared leads table. Each row is a lead and opens the lead's page. Each
// heading lists its own lead statuses: `statuses` are
// the ones its status filter offers, `shownByDefault` the ones listed while the
// filter is empty. The table goes in a page Block; `overlays` (drawers, the undo
// toast) go outside the page grid.
type LeadTableOptions = { heading: "leads" | "sales"; statuses: readonly LeadStatus[]; shownByDefault?: readonly LeadStatus[] };
export function useLeadTable({ heading, statuses, shownByDefault = statuses }: LeadTableOptions) {
  const searchPlaceholder = useCopy("leads.inbox.search-placeholder", "Search leads");
  const navigate = useNavigate();
  const phone = usePhone();
  const { actor } = usePermissions();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "";
  const source = params.get("sources") ?? "";
  const owner = params.get("owners") ?? "";
  const search = params.get("search") ?? "";
  const sort = params.get("sort") ?? "receivedAt";
  const direction = params.get("direction") === "asc" ? "asc" : "desc";
  const setParam = (key: string, value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }, { replace: true });
  // What Clear resets and a saved view keeps, from the address.
  const filters = paramFilters(["search", "status", "owners", "sources"], params, setParams);
  const changeSort = (key: string) => {
    const next = sort === key && direction === "asc" ? "desc" : "asc";
    setParams((previous) => {
      const updated = new URLSearchParams(previous);
      updated.set("sort", key);
      updated.set("direction", next);
      return updated;
    }, { replace: true });
  };
  // The Rows per page default an Admin set in the table's inspector.
  const tableDefault = usePageLayout(heading === "leads" ? "leads.inbox" : "sales.pipeline", [], null).doc?.tables["leads.inbox.table"]?.pageSize;
  const [pageSize, setPageSize] = usePageSize(heading === "leads" ? "leads.inbox" : "sales.pipeline", true, tableDefault);
  const [pageNumber, setPageNumber] = useState(1);
  useEffect(() => { setPageNumber(1); }, [status, source, owner, search, sort, direction]);
  const [error, setError] = useState("");
  const term = useDebounced(search.trim());
  const owners = useResource(["lead-owners"], leadsApi.owners);
  const listed = status || shownByDefault.join(",");
  // Every matching lead is loaded, so the sort runs in the browser
  // (lead-sort.ts), and other filters keep the rows on screen, dimmed, until
  // the new ones arrive.
  const view = ["leads", "table", heading, listed, source, owner, term];
  // While the selection's Salespeople panel is open its rows stay as they are:
  // in the same order, and not loaded again, so a change to the sorted column or
  // to what the filter lists never takes a selected lead away from the panel.
  const [panel, setPanel] = useState<{ view: string; ids: string[] } | null>(null);
  const held = panel?.view === view.join() ? panel.ids : null;
  const leads = useResource(view,
    () => loadEveryPage((cursor) =>
      leadsApi.list({
        status: listed, heading, source: source || undefined, assigned: owner || undefined,
        search: term || undefined }, cursor)),
    { keepPrevious: true, enabled: !held });
  const data = useMemo(() => {
    const sorted = sortLeads(leads.data ?? [], sort, direction);
    if (!held) return sorted;
    const place = new Map(held.map((id, index) => [id, index]));
    const at = (lead: Lead) => place.get(lead.id) ?? held.length;
    return [...sorted].sort((a, b) => at(a) - at(b));
  }, [leads.data, sort, direction, held]);
  const shown = data.slice((pageNumber - 1) * pageSize, pageNumber * pageSize);
  // The first load's placeholder, and the rows it shows for the next one.
  const firstLoad = useLoadingHold(!leads.data && !leads.error);
  useEffect(() => {
    if (leads.data && !firstLoad) rememberRowCount(LEAD_TABLE, shown.length);
  }, [leads.data, firstLoad, shown.length]);
  const listedSources = useListLabels("lead_source");
  const sources = [...new Set([...listedSources, ...data.map((lead) => lead.source), ...source.split(",")].filter((value) => value && value !== "none"))];
  const ownerOptions = [{ value: "unassigned", label: <T id="leads.inbox.owner.unassigned">Unassigned</T> },
    ...(owners.data ?? []).map((person) => ({ value: person.id, label: person.name }))];
  const sourceValues = source === "none" ? [] : source ? source.split(",") : sources;
  const ownerValues = owner === "none" ? [] : owner ? owner.split(",") : ownerOptions.map((person) => person.value);
  const changeMulti = (key: string, values: string[], all: string[]) => {
    if (values.includes("__all__")) { setParam(key, values.length - 1 === all.length ? "none" : ""); return; }
    // In the default All state, picking one option starts a focused selection.
    if (!params.has(key) && values.length === all.length - 1) {
      setParam(key, all.filter((value) => !values.includes(value)).join(","));
      return;
    }
    setParam(key, values.length === all.length ? "" : values.length ? values.join(",") : "none");
  };
  // A row's or the selection's status change is the lead page's: Lost asks to
  // confirm, Closing asks for a payment method, a move that makes the lead's
  // event says "Event created", and whoever may set any status on a lead
  // (Admin, its salespeople) does so here too.
  const statusChange = useLeadStatusChange({ onSaved: () => leads.reload(), onError: setError });
  const changeStatus = (lead: Lead, next: Lead["status"]) =>
    statusChange.change(lead, next, { override: overridesLeadStatus(actor, lead) });
  // selection: drag, Shift+click and Ctrl/Cmd+click select rows instead
  // of opening them.
  const deletable = useDeletable("lead", () => leads.reload());
  const selection = useTableSelection({
    ...deletable,
    actions: (ids, clear, fail) => <>
      <Allowed action="leads.assign">
        <SelectionMenu icon={UserRoundPlus} label={<T id="leads.selection.salespeople">Salespeople</T>} name="Salespeople">
          {() => <SelectedSalespeople leads={data.filter((lead) => ids.includes(lead.id))} people={owners.data ?? []} fail={fail}
            onOpen={() => setPanel({ view: view.join(), ids: data.map((lead) => lead.id) })}
            onClose={(changed) => { setPanel(null); if (changed) leads.reload(); }} />}
        </SelectionMenu>
      </Allowed>
      <SelectionDropdown icon={CircleDot} label={<T id="leads.selection.status">Status</T>} options={bulkStatuses} onChoose={async (value) => {
        const next = value as Lead["status"];
        const picked = data.filter((lead) => ids.includes(lead.id));
        const saved = await statusChange.changeMany(picked, next, { fail, override: (lead) => overridesLeadStatus(actor, lead) });
        if (!saved) return;
        // Leads that couldn't move stay selected, with the reason under the bar.
        if (saved.length === picked.length) clear();
        leads.reload();
      }} />
    </>,
  }, shown.map((lead) => lead.id));
  // A click anywhere on a row opens the lead (its event, once it has one), except on the Status cell and the
  // row's controls, including a dropdown menu they opened.
  const openRow = (lead: Lead, event: MouseEvent<HTMLTableRowElement>) => {
    if (fromRowControl(event) || (event.target as HTMLElement).closest(".lead-status-cell")) return;
    navigate(leadOpens(lead));
  };
  // The table's code columns remain configurable while row
  // selection and navigation use the same behavior for every visible column.
  // `slug` ends a heading's wording key when it isn't the heading's own words.
  const everyColumn: { key: string; heading: string; slug?: string; cell: (lead: Lead) => ReactNode }[] = [
    { key: "status", heading: "Status", cell: (lead) => <StatusSelect label={`Status for ${leadTitle(lead)}`} value={lead.status} onChange={(value) => void changeStatus(lead, value as Lead["status"])} /> },
    { key: "receivedAt", heading: "Created", cell: (lead) => businessDate(lead.receivedAt) },
    { key: "updatedAt", heading: "Last updated", cell: (lead) => businessDate(lead.updatedAt) },
    // The record's client (a bubble) when it has one, else the
    // person who inquired as a link, else nothing. Warnings are not words here:
    // the row is yellow and a triangle sits at its far left.
    { key: "name", heading: "Client", cell: (lead) => {
      if (lead.clientName && lead.convertedClientId) return <RecordBubble kind="client" id={lead.convertedClientId}>{lead.clientName}</RecordBubble>;
      const name = leadClientName(lead);
      return name ? <RecordBubble kind="lead" to={leadOpens(lead)} className="lead-client-link" draggable={false}>{name}</RecordBubble> : "";
    } },
    // What the lead asked for. A lead that gave no event name shows its event
    // type or "Inquiry", not the person's name again.
    { key: "eventName", heading: "Lead", slug: "event", cell: (lead) => leadLabel(lead) ?? <T id="leads.inbox.inquiry">Inquiry</T> },
    // The lead's event, once it has one: its bubble and status pill.
    { key: "event", heading: "Event", slug: "linked-event", cell: (lead) => lead.event ? <LeadEventLink event={lead.event} /> : "" },
    { key: "phone", heading: "Phone", cell: (lead) => formatPhone(lead.phone) || "—" },
    { key: "email", heading: "Email", cell: (lead) => lead.email || "—" },
    // The date the lead asked for, with its start time beneath it.
    { key: "eventDate", heading: "Time & Date", cell: (lead) =>
      !lead.eventDate ? "—" : lead.eventTime ? <DateTimeCell date={lead.eventDate} time={lead.eventTime} /> : formatBusinessDate(lead.eventDate) },
    { key: "notes", heading: "Notes", cell: (lead) => notesText(lead.notes) || "—" },
    { key: "source", heading: "Source", cell: (lead) => <LeadSourceBubble source={lead.source} url={lead.sourceLeadUrl} channel={lead.channel} /> },
    // Every salesperson as bubbles, two by name then "+N".
    { key: "salespeople", heading: "Salespeople", cell: (lead) => <SalespeopleNames people={lead.salespeople} oneLine empty="—" /> },
    { key: "latestProposal", heading: "Proposal", cell: (lead) => lead.latestProposal ? <RecordBubble kind="proposal" id={lead.latestProposal.id} draggable={false}>{lead.latestProposal.title}</RecordBubble> : "—" },
    // The lead's proposals' current versions added up (not the Lost ones).
    { key: "proposalTotal", heading: "Proposal total", cell: (lead) => lead.proposalTotalCents == null ? "—" : formatCents(lead.proposalTotalCents) },
    { key: "latestBeo", heading: "BEO", cell: (lead) => lead.latestBeo ? <RecordBubble kind="beo" to={`/events/${lead.latestBeo.eventId}/beo/${lead.latestBeo.id}`} draggable={false}><T id="leads.inbox.beo">BEO</T></RecordBubble> : "—" },
  ];
  // Sales › Pipeline opens with the columns a salesperson reads first; the
  // rest follow in the order Sales › Leads shows them. A table whose
  // columns were saved keeps its saved order.
  const leadColumns = heading === "sales"
    ? [...pipelineFirstColumns.flatMap((key) => everyColumn.filter((column) => column.key === key)), ...everyColumn.filter((column) => !pipelineFirstColumns.includes(column.key))]
    : everyColumn;
  const table = <>
      <FilterBar table="leads.inbox.table" state={filters}>
        <FilterItem id="search" name="Search">
          <SearchInput value={search} onChange={(value) => setParam("search", value)} placeholder={searchPlaceholder} copyId="leads.inbox.search-placeholder" />
        </FilterItem>
        <FilterItem id="owners" name="Owners">
        <Dropdown multiple checkboxes searchable variant="filter" aria-label="Owners" value={ownerValues}
          summary={owner === "" ? <T id="leads.inbox.all-owners">All owners</T> : ownerValues.length === 1 ? ownerOptions.find((option) => option.value === ownerValues[0])?.label : <T id="leads.inbox.owner-count" values={{ count: ownerValues.length }}>{"{count} owners"}</T>}
          options={[{ value: "__all__", label: ownerValues.length === ownerOptions.length ? <T id="leads.inbox.deselect-all">Deselect all</T> : <T id="leads.inbox.select-all">Select all</T> }, ...ownerOptions]}
          onValueChange={(values) => changeMulti("owners", values, ownerOptions.map((option) => option.value))} />
        </FilterItem>
        <FilterItem id="statuses" name="Statuses" keys={["status"]}>
        <MultiFilter label="Statuses" value={status ? status.split(",") : []} onChange={(values) => setParam("status", values.join(","))}
          options={statuses.map((value) => ({ value, label: leadStatusLabels[value] }))} />
        </FilterItem>
        <FilterItem id="sources" name="Sources">
        <Dropdown multiple checkboxes searchable variant="filter" aria-label="Sources" value={sourceValues}
          summary={source === "" ? <T id="leads.inbox.all-sources">All sources</T> : sourceValues.length === 1 ? sourceValues[0] : <T id="leads.inbox.source-count" values={{ count: sourceValues.length }}>{"{count} sources"}</T>}
          options={[{ value: "__all__", label: sourceValues.length === sources.length ? <T id="leads.inbox.deselect-all">Deselect all</T> : <T id="leads.inbox.select-all">Select all</T> }, ...sources.map((value) => ({ value, label: value }))]}
          onValueChange={(values) => changeMulti("sources", values, sources)} />
        </FilterItem>
        <span className="result-count"><T id="leads.inbox.lead-count" values={{ count: data.length }}>{"{count} leads"}</T></span>
      </FilterBar>
      <ErrorText message={error} />
      {statusChange.dialog}
      {selection.bar}
      {leads.error ? <ErrorText message={leads.error} /> : firstLoad ?
        <TablePlaceholder rowsKey={LEAD_TABLE} pageSize={pageSize} phone={phone} tableClassName="lead-pipeline-table"
          columns={[<span key="warnings" className="sr-only"><T id="leads.inbox.column.warnings">Warnings</T></span>,
            ...leadColumns.filter((column) => column.key !== DELETE_COLUMN || Boolean(deletable.onDelete)).map((column) => column.key === DELETE_COLUMN
              ? <T key={column.key} id="shared.data-table.column.delete">Delete</T>
              : <T key={column.key} id={`leads.inbox.column.${column.slug ?? copySlug(column.heading)}`}>{column.heading}</T>)]} /> : phone ?
        // On a phone each lead is a card: name, event, date, owner and status.
        <div className="table-card" aria-busy={leads.refreshing || undefined}>{leads.refreshing && <TableRefreshBar />}
          {shown.length ? <ul className="table-phone-cards">{shown.map((lead) => <LeadCard key={lead.id} lead={lead}
            open={() => navigate(leadOpens(lead))} />)}</ul> : <EmptyState />}
        </div> :
        <TableLayout tableKey="leads.inbox.table" title={heading === "sales" ? "Sales" : "Leads"} paged codeColumns={leadColumns.map((column) => ({ key: column.key, header: column.heading }))}>
          {(layout) => {
            // The Delete column only for a viewer who can delete leads.
            const visible: { key: string; width?: number }[] = (layout.custom ? layout.columns : leadColumns.map((column) => ({ key: column.key })))
              .filter((column) => column.key !== DELETE_COLUMN || Boolean(deletable.onDelete));
            const code = (key: string) => leadColumns.find((column) => column.key === key);
            return <>
              {layout.editor && <TableActions table="leads.inbox.table">{layout.editor}</TableActions>}
              <div className={["table-card", selection.dragging ? "is-selecting" : ""].filter(Boolean).join(" ")} tabIndex={0} onKeyDown={selection.onKeyDown}
                aria-busy={leads.refreshing || undefined}>{leads.refreshing && <TableRefreshBar />}<TableCardHead /><TableScroll><table className="lead-pipeline-table table-with-resize">
                <thead className={layout.headerHidden ? "sr-only" : undefined}><tr><th className="lead-warning-cell"><span className="sr-only"><T id="leads.inbox.column.warnings">Warnings</T></span></th>{visible.map((column) => {
                  const heading = code(column.key)?.heading;
                  const slug = code(column.key)?.slug ?? copySlug(heading ?? "");
                  const width = layout.personalWidths[column.key] ?? column.width;
                  return <th key={column.key} style={width ? { width, minWidth: width } : undefined} className={[layout.resize && "column-resizable", column.key === "proposalTotal" && "lead-number-cell"].filter(Boolean).join(" ") || undefined}
                    aria-sort={sort === column.key ? direction === "asc" ? "ascending" : "descending" : undefined}>
                    {column.key === DELETE_COLUMN ? <T id="shared.data-table.column.delete">Delete</T>
                      : <button type="button" className="lead-sort" onClick={() => changeSort(column.key)}>
                        {heading ? <T id={`leads.inbox.column.${slug}`}>{heading}</T> : <FieldLabel source="leads" field={column.key} />}
                        {sort === column.key && <span aria-hidden="true">{direction === "asc" ? " ↑" : " ↓"}</span>}
                      </button>}
                    {layout.resize && <ColumnResizeHandle label={heading ?? fieldDef("leads", column.key)?.label ?? column.key} onResize={(width) => layout.resize?.(column.key, width)} />}</th>;
                })}</tr></thead>
                <tbody {...selection.bodyProps}>{shown.map((lead, index) => {
                  const row = selection.rowProps(index);
                  return <tr key={lead.id} {...row}
                    className={[row.className, "lead-row", leadHasWarnings(lead) ? "lead-needs-review" : ""].filter(Boolean).join(" ")}
                    onClick={(event) => openRow(lead, event)}
                    onAuxClick={(event) => { if (event.button === 1 && !fromRowControl(event)) window.open(`#${leadOpens(lead)}`, "_blank", "noopener"); }}>
                    <td className="lead-warning-cell">{leadHasWarnings(lead) && <WarningTriangle warnings={lead.warnings ?? []}
                      footer={<T id="leads.inbox.open-to-dismiss">Open the record to dismiss.</T>} />}</td>
                    {visible.map((column) => <td key={column.key} className={column.key === "status" ? "lead-status-cell" : column.key === "notes" ? "lead-notes-cell" : column.key === "proposalTotal" ? "lead-number-cell" : undefined}>
                      {column.key === DELETE_COLUMN
                        ? deletable.onDelete && <RowDeleteButton name={lead.name} onDelete={() => selection.remove([lead.id])} />
                        : cellContent(code(column.key)?.cell(lead)) ?? <FieldValue source="leads" field={column.key} row={lead as unknown as Record<string, unknown>} />}
                    </td>)}
                  </tr>;
                })}</tbody>
              </table></TableScroll></div>
            </>;
          }}
        </TableLayout>}
      <TablePager pageIndex={pageNumber - 1} pageSize={pageSize} total={data.length}
        label={<T id="shared.data-table.items">items</T>}
        onPageSize={(size) => { setPageSize(size); setPageNumber(1); }}
        onPrevious={() => setPageNumber((page) => page - 1)}
        onNext={() => setPageNumber((page) => page + 1)} />
  </>;
  const overlays = <>
    {selection.toast}
  </>;
  return { table, overlays, reload: leads.reload };
}

// A lead as a phone card. The name opens the lead, as does a tap
// anywhere on the card; what it asked for, its date and the owner sit beneath
// it, then its event (bubble and status) on a line of its own once it has one.
function LeadCard({ lead, open }: { lead: Lead; open: () => void }) {
  return <li className="table-phone-card table-row-openable lead-phone-card" tabIndex={0} {...rowLinkProps(leadOpens(lead), open)}>
    <span className="phone-card-main">
      <RecordBubble kind="lead" to={leadOpens(lead)} className="lead-client-link" draggable={false}>{leadTitle(lead)}</RecordBubble>
      <span className="phone-card-meta">
        {lead.eventName && <span>{lead.eventName}</span>}
        {lead.eventDate && <span>{formatBusinessDate(lead.eventDate)}</span>}
        <span><SalespeopleNames people={lead.salespeople} empty={<T id="leads.inbox.owner.unassigned">Unassigned</T>} /></span>
      </span>
      {lead.event && <span className="lead-phone-event"><T id="leads.inbox.card.event">Event</T> <LeadEventLink event={lead.event} /></span>}
    </span>
    <LeadStatusBadge status={lead.status} />
  </li>;
}

// Sales › Leads: Inquiry and Pitching only; every
// later status, Lost included, is on Pipeline.
export function LeadInbox() {
  const [entering, setEntering] = useState(false);
  const leads = useLeadTable({ heading: "leads", statuses: leadsHeadingStatuses, shownByDefault: leadsHeadingDefaultStatuses });
  return <>
    {/* One table that never folds, so there is nothing for Collapse to do; a card an Admin adds has its own arrow. */}
    <PageHeader foldAll={false} pageKey="leads.inbox" title={<T id="leads.inbox.title">Leads</T>} subtitle={<T id="leads.inbox.subtitle">Every inquiry from every source, in one place.</T>} eyebrow={<T id="leads.inbox.eyebrow">Leads</T>}>
      <Allowed action="leads.create"><Button shortcut="new-lead" data-guide="leads.new-lead" data-usage="lead.new" onClick={() => setEntering(true)}><T id="leads.inbox.new-lead">New lead</T></Button></Allowed>
      <Button variant="outline" asChild><Link to="/leads/dashboard"><T id="leads.inbox.lead-dashboard">Lead dashboard</T></Link></Button>
    </PageHeader>
    <PageGrid pageKey="leads.inbox">
      <Block id="lead-table" name="Leads table" h={24}>{leads.table}</Block>
    </PageGrid>
    {entering && <NewLeadForm onClose={() => setEntering(false)} onCreated={() => leads.reload()} />}
    {leads.overlays}
  </>;
}

