import { proposalPath } from "../../../shared/proposals";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, Download } from "lucide-react";
import { DateFilter, paramFilters, TableActions } from "../../components/filter-row";
import type { ColumnDef } from "@tanstack/react-table";
import {
  activityLabels,
  peopleCsvRows,
  peopleRows,
  timeReportView,
  type ActivityType,
  type DateRow,
  type EffortRow,
  type PersonRow,
  type ProposalEffortRow,
  type RecordRow,
} from "../../../shared/time-tracking";
import { addLocalDays, formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import { csvFileName, downloadCsv, toCsv } from "../../services/csv";
import { timeApi } from "../../services/time-tracking";
import { staffApi } from "../../services/staff";
import { Dropdown } from "../../components/ui/Dropdown";
import { useResource } from "../../app/useResource";
import {
  Button,
  DataTable,
  EmptyState,
  FilterBar,
  LoadingSkeleton,
  PageHeader,
  RecordBubble,
  Section,
  ErrorText,
  type RecordKind,
} from "../../components/shared";
import { useBusinessSettings } from "../../services/settings";
import "./time-tracking.css";

// Automatic activity time tracking: the notice that it's on, the
// Settings entry and the reports.

import { trackingNoticeText } from "../../components/TrackingNotice";
import { T, LabelT, Plural, useCopy } from "../../app/copy";
import { LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";

// The time tracking section of the Settings screen.
export function TimeTrackingSettings() {
  const idleMinutes = useBusinessSettings().defaults.idleCutoffMinutes;
  return (
    <Section title={<T id="time-tracking.time-tracking-settings.time-tracking">Time tracking</T>} collapsible>
      <LayoutRow rowKey="time-tracking.status"><p>
        <strong><T id="time-tracking.time-tracking-settings.time-tracking-is-on">Time tracking is on.</T></strong> {trackingNoticeText(idleMinutes)}
      </p></LayoutRow>
      <LayoutRow rowKey="time-tracking.hint"><p>
        <T id="time-tracking.time-tracking-settings.time-is-credited-to-the">{"Time is credited to the lead, client, event, proposal or task on screen and to the kind of work the screen is for. Admin and Sales Managers see everyone's time in "}</T><Link to="/sales/time-tracking"><T id="time-tracking.time-tracking-settings.reports">Reports</T></Link><T id="time-tracking.time-tracking-settings.everyone-else-sees-only-their">; everyone else sees only their own.</T>
      </p></LayoutRow>
    </Section>
  );
}

// The booking's booked total; a dash when none is recorded or the viewer
// may not see it.
const bookedTotal = (cents: number | null) =>
  cents === null
    ? "—"
    : (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const duration = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
};
// Calendar days back from today in New York, whatever the day lengths.
const daysAgo = (days: number) =>
  addLocalDays(utcToBusinessTime(new Date()).date, -days);

// Hours with two decimals for the By date table.
const hours = (seconds: number) => (seconds / 3600).toFixed(2);
// The page a By date or By record row's record opens, when it has one the
// viewer can see.
const recordPath = (row: Pick<RecordRow, "recordId" | "recordType" | "what" | "activity">) => {
  if (!row.recordId || row.what === activityLabels[row.activity]) return null;
  if (row.recordType === "event" || row.recordType === "lead") return `/events/${row.recordId}`;
  if (row.recordType === "proposal") return proposalPath(row.recordId);
  if (row.recordType === "task") return `/tasks/${row.recordId}`;
  if (row.recordType === "client") return `/clients/${row.recordId}`;
  return null;
};
// The record bubble a By record row shows, for a record with a page.
const recordKind = (type: RecordRow["recordType"]): Exclude<RecordKind, "beo"> | null =>
  type === "event" || type === "lead" ? "event" : type === "proposal" || type === "task" || type === "client" ? type : null;
const percent = (share: number) => `${Math.round(share * 100)}%`;
// Each kind of work's colour in the Split bars and the colour key (tokens.css).
const kindColor = (activity: ActivityType) => `var(--time-${activity.replace(/_/g, "-")})`;
const ALL_USERS = "__all__";
const isDate = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));

export function TimeReports({ embedded = false }: { embedded?: boolean } = {}) {
  // Dates, users and the view live in the URL so a link reproduces the view.
  const [params, setParams] = useSearchParams();
  const from = isDate(params.get("from")) ? params.get("from")! : daysAgo(29);
  const to = isDate(params.get("to")) ? params.get("to")! : daysAgo(0);
  const userIds = (params.get("users") ?? "").split(",").filter(Boolean);
  // People is the default; an old ?view=summary link opens By event.
  const view = timeReportView(params.get("view"));
  // The People rows open in place, several at once, each on one of its splits.
  const [openRows, setOpenRows] = useState<ReadonlyMap<string, SplitMode>>(new Map());
  const toggleRow = (userId: string) => setOpenRows((current) => {
    const next = new Map(current);
    if (next.has(userId)) next.delete(userId); else next.set(userId, "kind");
    return next;
  });
  const setSplit = (userId: string, mode: SplitMode) => setOpenRows((current) => new Map(current).set(userId, mode));
  // Clear goes back to the last 30 days and everyone.
  const filters = paramFilters(["from", "to", "users"], params, setParams);
  const setParam = (key: string, value: string | null) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const report = useResource(
    ["time-report", from, to, userIds.join(",")],
    () => timeApi.report({ from, to, userIds: userIds.join(",") || undefined }),
    { keepPrevious: true },
  );
  const everyone = report.data?.scope === "all";
  const staff = useResource(["staff", "time-report", String(everyone)], () => everyone ? staffApi.list() : Promise.resolve([]), { reference: true });
  // Everyone who may have tracked time, staff without accounts included, plus
  // anyone in the report the staff list doesn't name.
  const userOptions = [
    ...(staff.data ?? []).map((member) => ({ value: member.id, label: member.name || member.email })),
    ...(report.data?.workload ?? [])
      .filter((row) => !(staff.data ?? []).some((member) => member.id === row.userId))
      .map((row) => ({ value: row.userId, label: row.userName ?? row.userId })),
  ].filter((option, index, all) => all.findIndex((other) => other.value === option.value) === index)
    .sort((a, b) => a.label.localeCompare(b.label));
  const selectAll = useCopy("time-tracking.time-reports.select-all", "Select all");
  const dateColumns: ColumnDef<DateRow, unknown>[] = [
    { accessorKey: "date", header: "Date" },
    { accessorKey: "userName", header: "User" },
    {
      accessorKey: "what",
      header: "What",
      cell: ({ row }) => {
        const path = recordPath(row.original);
        const kind = recordKind(row.original.recordType);
        return path && kind ? <RecordBubble kind={row.original.recordType === "lead" ? "lead" : kind} id={row.original.recordId!} to={path}>{row.original.what}</RecordBubble> : row.original.what;
      },
    },
    {
      accessorKey: "seconds",
      header: "Hours",
      cell: (c) => hours(c.row.original.seconds),
      meta: { csv: (row) => hours(row.seconds) },
    },
  ];
  const effortColumns: ColumnDef<EffortRow, unknown>[] = [
    {
      accessorKey: "title",
      header: "Event",
      cell: (c) => (
        <RecordBubble kind="event" id={c.row.original.eventId}>
          {c.row.original.title}
        </RecordBubble>
      ),
    },
    { accessorKey: "date", header: "Date" },
    { accessorKey: "clientName", header: "Client" },
    {
      accessorKey: "bookedTotalCents",
      header: "Booked total",
      cell: (c) => bookedTotal(c.row.original.bookedTotalCents),
      meta: { csv: (row) => bookedTotal(row.bookedTotalCents) },
    },
    { accessorKey: "people", header: "People" },
    {
      accessorKey: "seconds",
      header: "Time",
      cell: (c) => duration(c.row.original.seconds),
      meta: { csv: (row) => duration(row.seconds) },
    },
  ];
  // A proposal's time also counts toward its event's row above.
  const proposalColumns: ColumnDef<ProposalEffortRow, unknown>[] = [
    {
      accessorKey: "title",
      header: "Proposal",
      cell: (c) => (
        <RecordBubble kind="proposal" id={c.row.original.proposalId}>
          {c.row.original.title}
        </RecordBubble>
      ),
    },
    { accessorKey: "eventTitle", header: "Event" },
    { accessorKey: "people", header: "People" },
    {
      accessorKey: "seconds",
      header: "Time",
      cell: (c) => duration(c.row.original.seconds),
      meta: { csv: (row) => duration(row.seconds) },
    },
  ];
  // One row per person with their total; Split is a bar coloured by
  // kind of work.
  const peopleColumns: ColumnDef<PersonRow, unknown>[] = [
    {
      id: "person",
      accessorFn: (row) => row.name,
      header: "Person",
      cell: ({ row }) => (
        <span className="time-person">
          <ChevronRight size={14} aria-hidden className={openRows.has(row.original.userId) ? "time-person-chevron is-open" : "time-person-chevron"} />
          <RecordBubble kind="person" id={row.original.userId}>{row.original.name}</RecordBubble>
        </span>
      ),
    },
    {
      id: "total",
      accessorFn: (row) => row.seconds,
      header: "Total",
      cell: (c) => <strong>{duration(c.row.original.seconds)}</strong>,
    },
    {
      id: "days",
      accessorFn: (row) => row.days.length,
      header: "Days active",
    },
    {
      id: "split",
      header: "Split",
      enableSorting: false,
      enableGlobalFilter: false,
      meta: { numeric: false },
      cell: ({ row }) => <KindBar kinds={row.original.kinds} />,
    },
  ];
  const data = report.data;
  const people = useMemo(() => (data ? peopleRows(data) : []), [data]);
  const shownKinds = [...new Set(people.flatMap((person) => person.kinds.map((kind) => kind.activity)))]
    .sort((a, b) => Object.keys(activityLabels).indexOf(a) - Object.keys(activityLabels).indexOf(b));
  const allSeconds = people.reduce((sum, person) => sum + person.seconds, 0);
  const exportPeople = () => downloadCsv(csvFileName("time by person"), toCsv(
    ["Person", "Kind of work", "Time"],
    peopleCsvRows(people).map(([name, kind, seconds]) => [name, kind, duration(seconds)]),
  ));
  // The report's filter row heads its first table, Time by date or
  // Effort per booking.
  const filterRow = (
      <FilterBar state={filters} actionsOf={`time-tracking.${view === "people" ? "people" : view}`}>
        {/* date pills, as on every list page. */}
        <DateFilter label={<T id="time-tracking.time-reports.from">From</T>} value={from} max={to}
          onChange={(e) => e.target.value && setParam("from", e.target.value)} />
        <DateFilter label={<T id="time-tracking.time-reports.to">To</T>} value={to} min={from}
          onChange={(e) => e.target.value && setParam("to", e.target.value)} />
        {/* only people who may see others' time get the Users filter.
            None chosen means everyone; Select all goes back to everyone. */}
        {everyone && (
          <Dropdown
            multiple
            checkboxes
            searchable
            variant="filter"
            aria-label="Users"
            data-testid="time-report-users"
            value={userIds.length ? userIds : [ALL_USERS]}
            options={[{ value: ALL_USERS, label: selectAll }, ...userOptions]}
            summary={userIds.length ? undefined : <T id="time-tracking.time-reports.all-users">All users</T>}
            onValueChange={(next) => {
              const picked = next.filter((value) => value !== ALL_USERS);
              const chose = next.includes(ALL_USERS) && userIds.length > 0;
              setParam("users", chose || picked.length === 0 ? null : picked.join(","));
            }}
          />
        )}
        <span className="time-report-views" role="group" aria-label="View">
          <Button variant={view === "people" ? "default" : "outline"} aria-pressed={view === "people"}
            onClick={() => setParam("view", null)}>
            <T id="time-tracking.time-reports.people-view">People</T>
          </Button>
          <Button variant={view === "by-event" ? "default" : "outline"} aria-pressed={view === "by-event"}
            onClick={() => setParam("view", "by-event")}>
            <T id="time-tracking.time-reports.by-event-view">By event</T>
          </Button>
          <Button variant={view === "by-date" ? "default" : "outline"} aria-pressed={view === "by-date"}
            onClick={() => setParam("view", "by-date")}>
            <T id="time-tracking.time-reports.by-date-view">By date</T>
          </Button>
        </span>
      </FilterBar>
  );
  return (
    <>
      {!embedded && <PageHeader pageKey="reports.time"
        title={<T id="time-tracking.time-reports.time-tracking">Time tracking</T>}
        subtitle={
          data?.scope === "own"
            ? <T id="time-tracking.time-reports.your-own-active-time-in">Your own active time in Flowbase.</T>
            : <T id="time-tracking.time-reports.active-time-in-flowbase-per">Active time in Flowbase per booking and per person.</T>
        }
        eyebrow={<T id="time-tracking.time-reports.reports">Reports</T>}
      />}
      {/* the page and its sub-tab already say Time tracking. */}
      {embedded && <div><p className="settings-hint">{data?.scope === "own"
          ? <T id="time-tracking.time-reports.your-own-active-time-in">Your own active time in Flowbase.</T>
          : <T id="time-tracking.time-reports.active-time-in-flowbase-per">Active time in Flowbase per booking and per person.</T>}</p></div>}
      <PageGrid pageKey="reports.time">
      {view === "people" && (
      <Block id="people" name="Time by person" h={16}>
          <Section title={<T id="time-tracking.time-reports.time-by-person">Time by person</T>}
            action={shownKinds.length ? <LayoutItem id="time-tracking.kind-key" name="Colour key"><KindKey kinds={shownKinds} /></LayoutItem> : undefined}>
            {filterRow}
            {report.error ? (
              <ErrorText message={report.error} />
            ) : !data ? (
              <LoadingSkeleton />
            ) : people.length ? (
              <>
                {/* one CSV row per person and kind of work. */}
                <TableActions table="time-tracking.people">
                  <Button variant="outline" onClick={exportPeople}>
                    <Download size={16} /><T id="time-tracking.time-reports.export-csv">Export CSV</T>
                  </Button>
                </TableActions>
                <DataTable copyKey="time-tracking.time-reports" tableKey="time-tracking.people"
                  data={people}
                  columns={peopleColumns}
                  onRow={(row) => toggleRow(row.userId)}
                  rowDetail={(row) => {
                    const mode = openRows.get(row.userId);
                    return mode ? <PersonSplitView person={row} mode={mode} onMode={(next) => setSplit(row.userId, next)} /> : null;
                  }}
                  allRows
                  search={false}
                  label={<T id="time-tracking.time-reports.people">people</T>}
                />
                <p className="time-people-total">
                  <Plural id="time-tracking.time-reports.people-count" count={people.length} one="{count} person" other="{count} people" />
                  {" · "}
                  <T id="time-tracking.time-reports.hours-in-all" values={{ hours: (allSeconds / 3600).toFixed(1) }}>{"{hours} hours in all"}</T>
                </p>
              </>
            ) : (
              <EmptyState
                title={<T id="time-tracking.time-reports.no-time-recorded">No time recorded</T>}
                description={<T id="time-tracking.time-reports.active-time-in-this-range">Active time in this range shows here.</T>}
              />
            )}
          </Section>
      </Block>
      )}
      {view === "by-date" && (
      <Block id="by-date" name="Time by date" h={16}>
          <Section title={<T id="time-tracking.time-reports.by-date">Time by date</T>}>
            {filterRow}
            {report.error ? (
              <ErrorText message={report.error} />
            ) : !data ? (
              <LoadingSkeleton />
            ) : data.byDate.length ? (
              <DataTable copyKey="time-tracking.time-reports" tableKey="time-tracking.by-date"
                data={data.byDate}
                columns={dateColumns}
                label={<T id="time-tracking.time-reports.rows">rows</T>}
                exportName="time by date"
              />
            ) : (
              <EmptyState
                title={<T id="time-tracking.time-reports.no-time-recorded">No time recorded</T>}
                description={<T id="time-tracking.time-reports.active-time-in-this-range">Active time in this range shows here.</T>}
              />
            )}
          </Section>
      </Block>
      )}
      {view === "by-event" && (
      <Block id="effort" name="Effort per booking" h={16}>
          <Section title={<T id="time-tracking.time-reports.effort-per-booking">Effort per booking</T>}>
            {filterRow}
            {report.error ? (
              <ErrorText message={report.error} />
            ) : !data ? (
              <LoadingSkeleton />
            ) : data.effort.length ? (
              <DataTable copyKey="time-tracking.time-reports" tableKey="time-tracking.by-event"
                data={data.effort}
                columns={effortColumns}
                label={<T id="time-tracking.time-reports.events">events</T>}
                exportName="time by event"
              />
            ) : (
              <EmptyState
                title={<T id="time-tracking.time-reports.no-event-time-yet">No event time yet</T>}
                description={<T id="time-tracking.time-reports.time-spent-on-an-event">Time spent on an event, its proposals and its tasks in this range shows here.</T>}
              />
            )}
          </Section>
      </Block>
      )}
          {view === "by-event" && data && data.proposals.length > 0 && (
            <Block id="proposals" name="Effort per proposal" h={12}>
            <Section title={<T id="time-tracking.time-reports.effort-per-proposal">Effort per proposal</T>}>
              <DataTable copyKey="time-tracking.time-reports" tableKey="time-tracking.by-proposal"
                data={data.proposals}
                columns={proposalColumns}
                label={<T id="time-tracking.time-reports.proposals">proposals</T>}
                exportName="time by proposal"
              />
            </Section>
            </Block>
          )}
      </PageGrid>
    </>
  );
}

// An opened People row: the person's time by kind of work (the
// default), by record or by New York day. Each split adds up to the row's total.
type SplitMode = "kind" | "record" | "day";

function KindBar({ kinds }: { kinds: PersonRow["kinds"] }) {
  return (
    <span className="time-kind-bar" role="img"
      aria-label={kinds.map((kind) => `${activityLabels[kind.activity]} ${percent(kind.share)}`).join(", ")}>
      {kinds.map((kind) => (
        <i key={kind.activity} style={{ width: `${kind.share * 100}%`, background: kindColor(kind.activity) }}
          title={`${activityLabels[kind.activity]}: ${duration(kind.seconds)}`} />
      ))}
    </span>
  );
}

function KindKey({ kinds }: { kinds: ActivityType[] }) {
  return (
    <span className="time-kind-key">
      {kinds.map((activity) => (
        <span key={activity}>
          <i className="time-kind-dot" style={{ background: kindColor(activity) }} aria-hidden />
          <LabelT id="labels.time-activity" value={activity}>{activityLabels[activity]}</LabelT>
        </span>
      ))}
    </span>
  );
}

function PersonSplitView({ person, mode, onMode }: { person: PersonRow; mode: SplitMode; onMode: (mode: SplitMode) => void }) {
  const tab = (value: SplitMode, label: ReactNode) => (
    <button type="button" className={mode === value ? "is-on" : undefined} aria-pressed={mode === value} onClick={() => onMode(value)}>
      {label}
    </button>
  );
  return (
    <div className="time-split" data-testid="time-person-split">
      <span className="time-split-tabs" role="group" aria-label={`${person.name}: split by`}>
        {tab("kind", <T id="time-tracking.time-reports.by-kind-of-work">By kind of work</T>)}
        {tab("record", <T id="time-tracking.time-reports.by-record">By record</T>)}
        {tab("day", <T id="time-tracking.time-reports.by-day">By day</T>)}
      </span>
      <table className="time-split-table">
        <tbody>
          {mode === "kind" && person.kinds.map((kind) => (
            <tr key={kind.activity}>
              <td>
                <i className="time-kind-dot" style={{ background: kindColor(kind.activity) }} aria-hidden />
                <LabelT id="labels.time-activity" value={kind.activity}>{activityLabels[kind.activity]}</LabelT>
              </td>
              <td data-numeric>{duration(kind.seconds)}</td>
              <td data-numeric>{percent(kind.share)}</td>
              <td className="time-split-bar-cell"><span className="time-split-bar" style={{ width: `${kind.share * 100}%` }} /></td>
            </tr>
          ))}
          {mode === "record" && person.records.map((record) => {
            const path = recordPath(record);
            const kind = recordKind(record.recordType);
            return (
              <tr key={`${record.recordType}:${record.recordId ?? record.activity}`}>
                <td>{path && kind ? <RecordBubble kind={kind} id={record.recordId!} to={path}>{record.what}</RecordBubble> : record.what}</td>
                <td data-numeric>{duration(record.seconds)}</td>
                <td data-numeric>{percent(record.share)}</td>
              </tr>
            );
          })}
          {mode === "day" && person.days.map((day) => (
            <tr key={day.date}>
              <td>{formatBusinessDate(day.date)}</td>
              <td data-numeric>{duration(day.seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
