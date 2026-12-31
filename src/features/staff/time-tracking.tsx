import { leadPath } from "../../../shared/leads";
import { proposalPath } from "../../../shared/proposals";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDays, ChevronRight, CircleEllipsis, Clock, Download, Package, TrendingUp, type LucideIcon } from "lucide-react";
import { DateFilter, paramFilters, TableActions } from "../../components/filter-row";
import type { ColumnDef } from "../../components/shared/table-features";
import {
  activityLabels,
  timeReportView,
  type RecordRow,
  type TimeReport,
  type TrackedRecordType,
} from "../../../shared/time-tracking";
import {
  dateCsvRows,
  dateGroups,
  eventCsvRows,
  eventRows,
  peopleCsvRows,
  peopleRows,
  workGroupLabels,
  workGroups,
  type DateLine,
  type EventRow,
  type GroupSplit,
  type PersonRow,
  type WorkGroup,
  type WorkLine,
} from "../../../shared/time-reports";
import { addLocalDays, formatBusinessDate, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";
import { csvDate, csvFileName, downloadCsv, toCsv } from "../../services/csv";
import { timeApi } from "../../services/time-tracking";
import { staffApi } from "../../services/staff";
import { Dropdown } from "../../components/ui/Dropdown";
import { placeHint } from "../../components/shared/add-form";
import { LoadMore } from "../../app/paging";
import { useBackState } from "../../app/back-state";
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
  TablePlaceholder,
  type RecordKind,
} from "../../components/shared";
import { useBusinessSettings } from "../../services/settings";
import "./time-tracking.css";

// Automatic activity time tracking: the notice that it's on, the
// Settings entry and the reports.

import { trackingNoticeText } from "../../components/TrackingNotice";
import { useCrmName } from "../../app/crm-name";
import { T, LabelT, Plural, useCopy } from "../../app/copy";
import { FilterItem, LayoutItem, LayoutRow } from "../../app/live-edit/layout-row";

// The time tracking section of the Settings screen.
export function TimeTrackingSettings() {
  const crmName = useCrmName();
  const idleMinutes = useBusinessSettings().defaults.idleCutoffMinutes;
  return (
    <Section title={<T id="time-tracking.time-tracking-settings.time-tracking">Time Tracking</T>} collapsible>
      <LayoutRow rowKey="time-tracking.status"><p>
        <strong><T id="time-tracking.time-tracking-settings.time-tracking-is-on">Time tracking is on.</T></strong> {trackingNoticeText(idleMinutes, crmName)}
      </p></LayoutRow>
      <LayoutRow rowKey="time-tracking.hint"><p>
        <T id="time-tracking.time-tracking-settings.time-is-credited-to-the">{"Time is credited to the lead, client, event, proposal or task on screen and to the kind of work the screen is for. Admin and Sales Managers see everyone's time in "}</T><Link to="/sales/time-tracking"><T id="time-tracking.time-tracking-settings.reports">Reports</T></Link><T id="time-tracking.time-tracking-settings.everyone-else-sees-only-their">; everyone else sees only their own.</T>
      </p></LayoutRow>
    </Section>
  );
}


const duration = (seconds: number) => {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
};
// Calendar days back from today in New York, whatever the day lengths.
const daysAgo = (days: number) =>
  addLocalDays(utcToBusinessTime(new Date()).date, -days);

// Hours with two decimals for the By date export.
const hours = (seconds: number) => (seconds / 3600).toFixed(2);
// The page a By record row's record opens, when it has one the viewer can see.
const recordPath = (row: Pick<RecordRow, "recordId" | "recordType" | "what" | "activity">) => {
  if (!row.recordId || row.what === activityLabels[row.activity]) return null;
  if (row.recordType === "event") return `/events/${row.recordId}`;
  if (row.recordType === "lead") return leadPath(row.recordId);
  if (row.recordType === "proposal") return proposalPath(row.recordId);
  if (row.recordType === "task") return `/tasks/${row.recordId}`;
  if (row.recordType === "client") return `/clients/${row.recordId}`;
  return null;
};
// The record bubble a By record row shows, for a record with a page.
const recordKind = (type: RecordRow["recordType"]): Exclude<RecordKind, "beo"> | null =>
  type === "event" || type === "lead" || type === "proposal" || type === "task" || type === "client" ? type : null;
const percent = (share: number) => `${Math.round(share * 100)}%`;
// Each group's colour and icon, the same in every view (tokens.css); its name
// always shows beside them, so colour is never the only cue.
const groupColor = (group: WorkGroup) => `var(--time-group-${group})`;
const groupIcons: Record<WorkGroup, LucideIcon> = {
  sales: TrendingUp,
  planning: CalendarDays,
  operations: Package,
  other: CircleEllipsis,
};
const ALL_USERS = "__all__";
const isDate = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
// By date shows this many days at a time, then Show more.
const DAYS_PER_PAGE = 7;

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
  // By date's person rows and By event's rows open in place too, several at
  // once; they stay open while the page is open (refreshes and the page
  // editor's redraw included), and Back brings them back.
  const [openKeys, setOpenKeys] = useBackState<string[]>("time-reports.open-rows", []);
  const opened = useMemo(() => new Set(openKeys), [openKeys]);
  const toggleOpened = (key: string) => setOpenKeys((current) =>
    current.includes(key) ? current.filter((open) => open !== key) : [...current, key]);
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
  const selectAll = useCopy("time-tracking.time-reports.select-all", "Select All");
  // One row per person with their total; Split is a bar in the four
  // groups of work.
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
      header: "Days Active",
    },
    {
      id: "split",
      header: "Split",
      enableSorting: false,
      enableGlobalFilter: false,
      meta: { numeric: false },
      cell: ({ row }) => <GroupBar groups={row.original.groups} />,
    },
  ];
  const data = report.data;
  const people = useMemo(() => (data ? peopleRows(data) : []), [data]);
  const days = useMemo(() => (data ? dateGroups(data) : []), [data]);
  const jobs = useMemo(() => (data ? eventRows(data) : []), [data]);
  const allSeconds = people.reduce((sum, person) => sum + person.seconds, 0);
  // By date pages by day; a new range or set of people starts again.
  const listKey = `${from}|${to}|${userIds.join(",")}`;
  const [shown, setShown] = useState({ listKey, days: DAYS_PER_PAGE });
  const shownDays = shown.listKey === listKey ? shown.days : DAYS_PER_PAGE;
  const exportPeople = () => downloadCsv(csvFileName("time by person"), toCsv(
    ["Person", "Group", "Kind of work", "Time"],
    peopleCsvRows(people).map(([name, group, kind, seconds]) => [name, group, kind, duration(seconds)]),
  ));
  const exportDates = () => data && downloadCsv(csvFileName("time by date"), toCsv(
    ["Date", "User", "Group", "Kind of work", "What", "Hours"],
    dateCsvRows(data).map(([date, user, group, kind, what, seconds]) => [csvDate(date), user, group, kind, what, hours(seconds)]),
  ));
  const exportEvents = () => downloadCsv(csvFileName("time by event"), toCsv(
    ["Event", "Date", "Record", "Work", "Time"],
    eventCsvRows(jobs).map(([event, date, record, work, seconds]) => [event, csvDate(date), record, work, duration(seconds)]),
  ));
  const exportButton = (onClick: () => void) => (
    <Button variant="outline" onClick={onClick}>
      <Download size={16} /><T id="time-tracking.time-reports.export-csv">Export CSV</T>
    </Button>
  );
  // By date's and By event's first load: their tables' own headings over
  // placeholder rows.
  const dateHeads = [
    "",
    <T key="person" id="time-tracking.time-reports.column.person">Person</T>,
    <T key="split" id="time-tracking.time-reports.column.split">Split</T>,
    <T key="total" id="time-tracking.time-reports.column.total">Total</T>,
  ];
  const eventHeads = [
    "",
    <T key="event" id="time-tracking.time-reports.column.event">Event</T>,
    <T key="people" id="time-tracking.time-reports.column.people">People</T>,
    <T key="split" id="time-tracking.time-reports.column.split">Split</T>,
    <T key="total" id="time-tracking.time-reports.column.total">Total</T>,
  ];
  // A range with no time says so, naming the range.
  const noTime = (
    <EmptyState icon={Clock}
      title={<T id="time-tracking.time-reports.no-time-in-range" values={{ from: formatBusinessDate(from), to: formatBusinessDate(to) }}>{"No time recorded from {from} to {to}"}</T>}
    />
  );
  // The report's filter row heads each view's card, with the groups'
  // colour key under it.
  const filterRow = (
    <>
      <FilterBar state={filters} actionsOf={`time-tracking.${view === "people" ? "people" : view}`}>
        {/* date pills, as on every list page. */}
        <FilterItem id="time-tracking.time-reports.from" name="From" keys={["from"]}>
          <DateFilter label={<T id="time-tracking.time-reports.from">From</T>} value={from} max={to}
            onChange={(e) => e.target.value && setParam("from", e.target.value)} />
        </FilterItem>
        <FilterItem id="time-tracking.time-reports.to" name="To" keys={["to"]}>
          <DateFilter label={<T id="time-tracking.time-reports.to">To</T>} value={to} min={from}
            onChange={(e) => e.target.value && setParam("to", e.target.value)} />
        </FilterItem>
        {/* only people who may see others' time get the Users filter.
            None chosen means everyone; Select all goes back to everyone. */}
        {everyone && (
          <FilterItem id="time-tracking.time-reports.all-users" name="Users" keys={["users"]}>
            <Dropdown
              multiple
              checkboxes
              searchable
              variant="filter"
              aria-label="Users"
              data-testid="time-report-users"
              value={userIds.length ? userIds : [ALL_USERS]}
              options={[{ value: ALL_USERS, label: selectAll }, ...userOptions]}
              summary={userIds.length ? undefined : <T id="time-tracking.time-reports.all-users">All Users</T>}
              onValueChange={(next) => {
                const picked = next.filter((value) => value !== ALL_USERS);
                const chose = next.includes(ALL_USERS) && userIds.length > 0;
                setParam("users", chose || picked.length === 0 ? null : picked.join(","));
              }}
            />
          </FilterItem>
        )}
        <LayoutItem id="time-tracking.time-reports.people-view" name="View">
          <span className="time-report-views" role="group" aria-label="View">
            <Button variant={view === "people" ? "default" : "outline"} aria-pressed={view === "people"}
              onClick={() => setParam("view", null)}>
              <T id="time-tracking.time-reports.people-view">People</T>
            </Button>
            <Button variant={view === "by-event" ? "default" : "outline"} aria-pressed={view === "by-event"}
              onClick={() => setParam("view", "by-event")}>
              <T id="time-tracking.time-reports.by-event-view">By Event</T>
            </Button>
            <Button variant={view === "by-date" ? "default" : "outline"} aria-pressed={view === "by-date"}
              onClick={() => setParam("view", "by-date")}>
              <T id="time-tracking.time-reports.by-date-view">By Date</T>
            </Button>
          </span>
        </LayoutItem>
      </FilterBar>
      <GroupKey />
    </>
  );
  const state = report.error ? <ErrorText message={report.error} /> : !data ? <LoadingSkeleton /> : null;
  return (
    <>
      {!embedded && <PageHeader pageKey="reports.time"
        title={<T id="time-tracking.time-reports.time-tracking">Time Tracking</T>}
        subtitle={
          data?.scope === "own"
            ? <T id="time-tracking.time-reports.your-own-active-time-in">{"Your own active time in {crmName}."}</T>
            : <T id="time-tracking.time-reports.active-time-in-flowbase-per">{"Active time in {crmName} per booking and per person."}</T>
        }
        eyebrow={<T id="time-tracking.time-reports.reports">Reports</T>}
      />}
      {/* the page and its sub-tab already say Time tracking. */}
      {embedded && <div><p className="settings-hint">{data?.scope === "own"
          ? <T id="time-tracking.time-reports.your-own-active-time-in">{"Your own active time in {crmName}."}</T>
          : <T id="time-tracking.time-reports.active-time-in-flowbase-per">{"Active time in {crmName} per booking and per person."}</T>}</p></div>}
      <PageGrid pageKey="reports.time">
      {view === "people" && (
      <Block id="people" name="Time By Person" h={16}>
          <Section title={<T id="time-tracking.time-reports.time-by-person">Time By Person</T>}>
            {filterRow}
            {state ?? (people.length ? (
              <>
                {/* one CSV row per person and kind of work, with its group. */}
                <TableActions table="time-tracking.people">{exportButton(exportPeople)}</TableActions>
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
                  label={<T id="time-tracking.time-reports.people">people</T>} labelOne={<T id="time-tracking.time-reports.people-one">person</T>}
                />
                <p className="time-people-total">
                  <Plural id="time-tracking.time-reports.people-count" count={people.length} one="{count} person" other="{count} people" />
                  {" · "}
                  <T id="time-tracking.time-reports.hours-in-all" values={{ hours: (allSeconds / 3600).toFixed(1) }}>{"{hours} hours in all"}</T>
                </p>
              </>
            ) : (
              <EmptyState icon={Clock}
                title={<T id="time-tracking.time-reports.no-time-recorded">No time recorded</T>}
              />
            ))}
          </Section>
      </Block>
      )}
      {view === "by-date" && (
      <Block id="by-date" name="Time By Date" h={16}>
          <Section title={<T id="time-tracking.time-reports.by-date">Time By Date</T>}>
            {filterRow}
            {report.error ? (
              <ErrorText message={report.error} />
            ) : !data ? (
              <TablePlaceholder tableClassName="time-report-table" rows={6} columns={dateHeads} />
            ) : days.length ? (
              <>
                <TableActions table="time-tracking.by-date">{exportButton(exportDates)}</TableActions>
                <DateTable days={days.slice(0, shownDays)} opened={opened} onToggle={toggleOpened} />
                <LoadMore
                  list={{ hasMore: shownDays < days.length, loadingMore: false, loadMore: () => setShown({ listKey, days: shownDays + DAYS_PER_PAGE }) }}
                  label={<T id="time-tracking.time-reports.show-more">Show More</T>}
                />
              </>
            ) : noTime}
          </Section>
      </Block>
      )}
      {view === "by-event" && (
      <Block id="effort" name="Time By Event" h={16}>
          <Section title={<T id="time-tracking.time-reports.time-by-event">Time By Event</T>}>
            {filterRow}
            {report.error ? (
              <ErrorText message={report.error} />
            ) : !data ? (
              <TablePlaceholder tableClassName="time-report-table" rows={6} columns={eventHeads} />
            ) : jobs.length ? (
              <>
                <TableActions table="time-tracking.by-event">{exportButton(exportEvents)}</TableActions>
                <EventTable rows={jobs} records={data.records} opened={opened} onToggle={toggleOpened} />
              </>
            ) : noTime}
          </Section>
      </Block>
      )}
      </PageGrid>
    </>
  );
}

// A group's icon in its colour and its name.
function GroupName({ group }: { group: WorkGroup }) {
  const Icon = groupIcons[group];
  return (
    <span className="time-group-name">
      <Icon size={13} aria-hidden className="time-group-icon" style={{ color: groupColor(group) }} />
      <LabelT id="labels.time-group" value={group}>{workGroupLabels[group]}</LabelT>
    </span>
  );
}

// The colour key under the filter row: the four groups.
function GroupKey() {
  const label = useCopy("time-tracking.time-reports.kinds-of-work", "Kinds of Work");
  return (
    <ul className="time-group-key" aria-label={label}>
      {workGroups.map((group) => <li key={group}><GroupName group={group} /></li>)}
    </ul>
  );
}

// A split bar in the four groups. Hovering or focusing a group's part shows
// its total and the detailed kinds of work that make it up. The parts are
// drawn joined as one bar (data-joined, for the crowding check).
function GroupBar({ groups }: { groups: GroupSplit[] }) {
  return (
    <span className="time-group-bar" data-joined="">
      {groups.map((group) => <GroupSegment key={group.group} group={group} />)}
    </span>
  );
}

function GroupSegment({ group }: { group: GroupSplit }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const part = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPosition(null); return; }
    if (part.current && tip.current)
      setPosition(placeHint(part.current.getBoundingClientRect(),
        { width: tip.current.offsetWidth, height: tip.current.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }));
  }, [open]);
  const style: CSSProperties = position ? { left: position.left, top: position.top } : { left: 0, top: 0, visibility: "hidden" };
  const content = (
    <>
      <strong className="time-group-tip-head"><GroupName group={group.group} />{` · ${duration(group.seconds)}`}</strong>
      <span className="time-group-tip-kinds">
        {group.kinds.map((kind) => (
          <span key={kind.activity}>
            <LabelT id="labels.time-activity" value={kind.activity}>{activityLabels[kind.activity]}</LabelT>
            {` ${duration(kind.seconds)}`}
          </span>
        ))}
      </span>
    </>
  );
  return (
    <>
      <button ref={part} type="button" className="time-group-part"
        style={{ width: `${group.share * 100}%`, background: groupColor(group.group) }}
        aria-describedby={id}
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
        onClick={(event) => event.stopPropagation()}>
        <span className="sr-only"><GroupName group={group.group} />{` ${duration(group.seconds)}, ${percent(group.share)}`}</span>
      </button>
      {open
        ? createPortal(<span ref={tip} role="tooltip" id={id} className="hint-tip__text time-group-tip" data-open style={style}>{content}</span>, document.body)
        : <span role="tooltip" id={id} className="hint-tip__text time-group-tip">{content}</span>}
    </>
  );
}

// The kinds of record a line's time touched: "lead and proposal".
function RecordTypes({ types }: { types: TrackedRecordType[] }) {
  const and = useCopy("time-tracking.time-reports.and", "and");
  return (
    <span className="time-line-types">
      {types.map((type, index) => (
        <Fragment key={type}>
          {index > 0 && (index === types.length - 1 ? ` ${and} ` : ", ")}
          <LabelT id="labels.time-record" value={type}>{recordTypeNames[type]}</LabelT>
        </Fragment>
      ))}
    </span>
  );
}
const recordTypeNames: Record<TrackedRecordType, string> = {
  lead: "lead",
  proposal: "proposal",
  event: "event",
  beo: "BEO",
  task: "task",
  client: "client",
};

// A row that opens in place: the chevron button says whether it's open; a
// click anywhere on the row but a link opens it too.
function OpenRow({ open, label, onToggle, children, detail, span }: {
  open: boolean;
  label: string;
  // The columns after the chevron's, which the opened lines span.
  span: number;
  onToggle: () => void;
  children: ReactNode;
  detail: ReactNode;
}) {
  return (
    <>
      <tr className={open ? "time-open-row is-open" : "time-open-row"}
        onClick={(event) => { if (!(event.target as HTMLElement).closest("a")) onToggle(); }}>
        <td className="time-open-toggle">
          <button type="button" className="time-row-toggle" aria-expanded={open} aria-label={label}
            onClick={(event) => { event.stopPropagation(); onToggle(); }}>
            <ChevronRight size={14} aria-hidden className={open ? "time-person-chevron is-open" : "time-person-chevron"} />
          </button>
        </td>
        {children}
      </tr>
      {open && <tr className="time-open-detail"><td /><td colSpan={span}>{detail}</td></tr>}
    </>
  );
}

// By date: each day, newest first, with one row per person.
function DateTable({ days, opened, onToggle }: { days: ReturnType<typeof dateGroups>; opened: ReadonlySet<string>; onToggle: (key: string) => void }) {
  return (
    <div className="table-scroll">
      <table className="time-report-table" data-testid="time-by-date">
        <thead>
          <tr>
            <th aria-hidden />
            <th><T id="time-tracking.time-reports.column.person">Person</T></th>
            <th><T id="time-tracking.time-reports.column.split">Split</T></th>
            <th data-numeric><T id="time-tracking.time-reports.column.total">Total</T></th>
          </tr>
        </thead>
        {days.map((day) => (
          <tbody key={day.date} data-date={day.date}>
            <tr className="time-day-head">
              <th colSpan={4} scope="rowgroup">
                <strong>{formatBusinessWeekdayDate(day.date)}</strong>
                {" · "}
                <Plural id="time-tracking.time-reports.people-count" count={day.people.length} one="{count} person" other="{count} people" />
                {` · ${duration(day.seconds)}`}
              </th>
            </tr>
            {day.people.map((person) => (
              <OpenRow key={person.key} span={3} open={opened.has(person.key)} label={person.name} onToggle={() => onToggle(person.key)}
                detail={<DateLines lines={person.lines} />}>
                <td className="time-row-name">{person.name}</td>
                <td className="time-row-split"><GroupBar groups={person.groups} /></td>
                <td data-numeric className="time-row-total"><strong>{duration(person.seconds)}</strong></td>
              </OpenRow>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

// What a person worked on in a day: one line per job (or record) and group,
// longest first. A line's name opens its record.
function DateLines({ lines }: { lines: DateLine[] }) {
  return (
    <ul className="time-lines" data-testid="time-day-lines">
      {lines.map((line) => (
        <li key={line.key}>
          <span className="time-line-what">
            <GroupName group={line.group} />
            {" · "}
            {line.owner
              ? <RecordBubble kind={line.owner.type} id={line.owner.id}>{line.owner.title}</RecordBubble>
              : <T id="time-tracking.time-reports.not-tied-to-a-record">not tied to a record</T>}
            {line.owner && <RecordTypes types={line.recordTypes} />}
          </span>
          <span className="time-line-time">{duration(line.seconds)}</span>
        </li>
      ))}
    </ul>
  );
}

// By event: one row per job, largest first (or by date from the Event header),
// with time tied to no event or lead last.
type EventSort = "total" | "newest" | "oldest";
function EventTable({ rows, records, opened, onToggle }: {
  rows: EventRow[];
  records: TimeReport["records"];
  opened: ReadonlySet<string>;
  onToggle: (key: string) => void;
}) {
  const [sort, setSort] = useState<EventSort>("total");
  const noEvent = useCopy("time-tracking.time-reports.not-tied-to-an-event-or-lead", "Not tied to an event or lead");
  const titles = useMemo(() => new Map(records.map((record) => [`${record.recordType}:${record.recordId}`, record.title])), [records]);
  const sorted = sort === "total" ? rows : [...rows].sort((a, b) => {
    if (!a.job || !b.job) return Number(!a.job) - Number(!b.job);
    const order = (a.job.date ?? "").localeCompare(b.job.date ?? "");
    return sort === "newest" ? -order : order;
  });
  return (
    <div className="table-scroll">
      <table className="time-report-table" data-testid="time-by-event">
        <thead>
          <tr>
            <th aria-hidden />
            <th aria-sort={sort === "total" ? "none" : sort === "newest" ? "descending" : "ascending"}>
              <button type="button" className="time-sort" onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}>
                <T id="time-tracking.time-reports.column.event">Event</T>
              </button>
            </th>
            <th data-numeric><T id="time-tracking.time-reports.column.people">People</T></th>
            <th><T id="time-tracking.time-reports.column.split">Split</T></th>
            <th data-numeric aria-sort={sort === "total" ? "descending" : "none"}>
              <button type="button" className="time-sort" onClick={() => setSort("total")}>
                <T id="time-tracking.time-reports.column.total">Total</T>
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <OpenRow key={row.key} span={4} open={opened.has(row.key)} label={row.job?.title ?? noEvent} onToggle={() => onToggle(row.key)}
              detail={<EventLines row={row} titles={titles} />}>
              <td className="time-row-name">
                {row.job ? (
                  <>
                    <RecordBubble kind={row.job.type} id={row.job.id}>{row.job.title}</RecordBubble>
                    {row.job.date && <span className="time-row-date">{formatBusinessDate(row.job.date)}</span>}
                    {row.job.type === "lead" && <span className="time-row-tag"><T id="time-tracking.time-reports.lead-no-event-yet">Lead, no event yet</T></span>}
                  </>
                ) : <span className="time-row-none">{noEvent}</span>}
              </td>
              <td data-numeric><Plural id="time-tracking.time-reports.people-count" count={row.people} one="{count} person" other="{count} people" /></td>
              <td className="time-row-split"><GroupBar groups={row.groups} /></td>
              <td data-numeric className="time-row-total"><strong>{duration(row.seconds)}</strong></td>
            </OpenRow>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// An opened By event row: its linked work, one line each, adding up to the row.
// Each line opens its record, or the list of them on the job's page.
function EventLines({ row, titles }: { row: EventRow; titles: Map<string, string | null> }) {
  const jobPath = row.job ? `/${row.job.type === "event" ? "events" : "leads"}/${row.job.id}` : null;
  const line = (work: WorkLine) => {
    const [only] = work.recordIds;
    const many = work.recordIds.length > 1;
    const count = work.recordIds.length;
    switch (work.kind) {
      case "lead":
        return <RecordBubble kind="lead" id={only}><T id="time-tracking.time-reports.line.lead" values={{ name: titles.get(`lead:${only}`) ?? "" }}>{"Lead · {name}"}</T></RecordBubble>;
      case "proposals":
        return <RecordBubble kind="proposal" id={only} to={many && jobPath ? jobPath : proposalPath(only)}>
          <Plural id="time-tracking.time-reports.line.proposals" count={count} one="Proposals · {count} version" other="Proposals · {count} versions" />
        </RecordBubble>;
      case "event":
        return <RecordBubble kind="event" id={only}><T id="time-tracking.time-reports.line.event-page">Event Page</T></RecordBubble>;
      case "beo":
        return <RecordBubble kind="beo" to={!many && row.job ? `/events/${row.job.id}/beo/${only}` : jobPath ?? "/"}>
          <T id="time-tracking.time-reports.line.beo">BEO</T>
        </RecordBubble>;
      case "tasks":
        return <RecordBubble kind="task" id={only} to={many ? jobPath ?? "/tasks/all" : `/tasks/${only}`}>
          <T id="time-tracking.time-reports.line.tasks" values={{ count }}>{"Tasks · {count}"}</T>
        </RecordBubble>;
      case "clients":
        return <RecordBubble kind="client" id={only} to={many ? "/clients" : `/clients/${only}`}>
          <T id="time-tracking.time-reports.line.clients" values={{ count }}>{"Clients · {count}"}</T>
        </RecordBubble>;
      case "none":
      default:
        return <span className="time-row-none"><T id="time-tracking.time-reports.line.none">Not tied to a record</T></span>;
    }
  };
  return (
    <ul className="time-lines" data-testid="time-event-lines">
      {row.lines.map((work) => (
        <li key={work.kind} data-line={work.kind}>
          <span className="time-line-what">{line(work)}</span>
          <span className="time-line-time">{duration(work.seconds)}</span>
        </li>
      ))}
    </ul>
  );
}

// An opened People row: the person's time by kind of work (the
// default, in the four groups), by record or by New York day. Each split adds
// up to the row's total.
type SplitMode = "kind" | "record" | "day";

function PersonSplitView({ person, mode, onMode }: { person: PersonRow; mode: SplitMode; onMode: (mode: SplitMode) => void }) {
  const tab = (value: SplitMode, label: ReactNode) => (
    <button type="button" className={mode === value ? "is-on" : undefined} aria-pressed={mode === value} onClick={() => onMode(value)}>
      {label}
    </button>
  );
  return (
    <div className="time-split" data-testid="time-person-split">
      <span className="time-split-tabs" role="group" aria-label={`${person.name}: Split By`}>
        {tab("kind", <T id="time-tracking.time-reports.by-kind-of-work">By Kind of Work</T>)}
        {tab("record", <T id="time-tracking.time-reports.by-record">By Record</T>)}
        {tab("day", <T id="time-tracking.time-reports.by-day">By Day</T>)}
      </span>
      <table className="time-split-table">
        <tbody>
          {mode === "kind" && person.groups.map((group) => (
            <tr key={group.group}>
              <td>
                <GroupName group={group.group} />
                <span className="time-split-kinds">
                  {group.kinds.map((kind) => (
                    <span key={kind.activity}>
                      <LabelT id="labels.time-activity" value={kind.activity}>{activityLabels[kind.activity]}</LabelT>
                      {` ${duration(kind.seconds)}`}
                    </span>
                  ))}
                </span>
              </td>
              <td data-numeric>{duration(group.seconds)}</td>
              <td data-numeric>{percent(group.share)}</td>
              <td className="time-split-bar-cell"><span className="time-split-bar" style={{ width: `${group.share * 100}%`, background: groupColor(group.group) }} /></td>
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
