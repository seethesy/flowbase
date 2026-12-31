import { useMemo, useState } from "react";
import { ChevronRight, Clock, Download } from "lucide-react";
import { staffHoursCsvHeaders, staffHoursCsvRows, staffHoursTotals, type StaffHours, type StaffHoursPerson } from "../../../../shared/compensation";
import { hoursStatusLabels, hoursText, hoursTotals, shownStatuses, type PeriodView, type WeekTotal } from "../../../../shared/work-hours";
import { T, useCopy } from "../../../app/copy";
import { FilterItem, LayoutItem } from "../../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { MultiFilter, useFilterSet } from "../../../components/filter-row";
import { Button, DataTable, ErrorText, FilterBar, LoadingSkeleton, NoAccess, PageHeader, SearchInput, Section } from "../../../components/shared";
import type { ColumnDef } from "../../../components/shared/table-features";
import { staffHoursApi } from "../../../services/compensation";
import { csvFileName, downloadCsv, toCsv } from "../../../services/csv";
import { HoursStatusPill, OverPill, PayTile, PersonOf } from "./parts";
import { NoScheduleCard, PeriodPicker, usePeriodParam } from "./period-picker";
import { PersonHours } from "./person-hours";
import "./compensation.css";

// Compensation › Staff Hours: everyone's hours for a pay period, for people with the
// Staff Pay area. A person opens in place, to correct and approve their rows.
export function StaffHoursPage() {
  return usePermissions().can("staff.pay.read") ? <StaffHoursScreen />
    : <NoAccess title={<T id="compensation.staff-hours.denied">You don't have access to staff hours.</T>} backTo="/compensation/hours" />;
}

function StaffHoursScreen() {
  const [period, setPeriod] = usePeriodParam();
  const hours = useResource(["staff-hours", period ?? "now"], () => staffHoursApi.get(period), { keepPrevious: true });
  const { data } = hours;
  const list = usePeopleFilters(data);
  const view = data?.view;
  const exportCsv = () => view && downloadCsv(csvFileName(`staff-hours-${view.period.start}`), toCsv(staffHoursCsvHeaders, staffHoursCsvRows(list.people)));
  return <>
    <PageHeader pageKey="compensation.staff-hours" eyebrow={<T id="compensation.eyebrow">Compensation</T>} title={<T id="compensation.staff-hours.title">Staff Hours</T>}
      titleAside={<PeriodPicker view={view} onChange={setPeriod} />}>
      {view && <LayoutItem id="compensation.staff-hours.export" name="Export CSV">
        <Button variant="outline" disabled={!list.people.some((person) => person.rows.length)} onClick={exportCsv}><Download size={16} aria-hidden="true" /><T id="compensation.export">Export CSV</T></Button>
      </LayoutItem>}
    </PageHeader>
    <ErrorText message={hours.error} />
    <PageGrid pageKey="compensation.staff-hours">
      {(!data || view) && <Block id="totals" name="Totals" h={4}>{data && view ? <StaffTiles view={view} people={data.people} /> : <LoadingSkeleton compact />}</Block>}
      <Block id="staff-hours" name="Staff Hours" h={24}>
        {data && !view ? <NoScheduleCard title={<T id="compensation.staff-hours.staff">Staff</T>} />
          : <StaffTable key={view?.period.start} hours={data} list={list} loading={!data} onChanged={() => hours.reload()} />}
      </Block>
    </PageGrid>
  </>;
}

function StaffTiles({ view, people }: { view: PeriodView; people: readonly StaffHoursPerson[] }) {
  const totals = staffHoursTotals(view.period, people);
  const of = (count: number) => <T id="compensation.of-people" values={{ count, people: totals.people }}>{"{count} of {people}"}</T>;
  return <div className="pay-tiles" data-testid="staff-hours-totals">
    <PayTile label={<T id="compensation.total-hours">Total Hours</T>}>{hoursText(totals.hours)}</PayTile>
    <PayTile label={<T id="compensation.staff-hours.submitted">Submitted</T>}>{of(totals.sent)}</PayTile>
    <PayTile label={<T id="compensation.staff-hours.approved">Approved</T>}>{of(totals.approved)}</PayTile>
    <PayTile label={<T id="compensation.staff-hours.over">Weeks Over 40</T>}>{totals.over}</PayTile>
  </div>;
}

// The people the filters keep: a position or an event keeps whoever has hours for
// it, or still has to confirm them.
function usePeopleFilters(hours: StaffHours | undefined) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string[]>([]);
  const [position, setPosition] = useState<string[]>([]);
  const [event, setEvent] = useState<string[]>([]);
  const state = useFilterSet({ search: [search, setSearch, ""], status: [status, setStatus, []], position: [position, setPosition, []], event: [event, setEvent, []] });
  const all = useMemo(() => hours?.people ?? [], [hours]);
  const words = search.trim().toLowerCase();
  const people = useMemo(() => all.filter((person) => (!words || person.name.toLowerCase().includes(words))
    && (!status.length || status.includes(person.status))
    && (!position.length || positionsOf(person).some((name) => position.includes(name)))
    && (!event.length || eventsOf(person).some(({ id }) => event.includes(id)))), [all, words, status, position, event]);
  const positions = [...new Set(all.flatMap(positionsOf))].sort((a, b) => a.localeCompare(b));
  const events = [...new Map(all.flatMap(eventsOf).map(({ id, title }) => [id, title]))].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  return { people, state, search, setSearch, status, setStatus, position, setPosition, event, setEvent, positions, events };
}
const positionsOf = (person: StaffHoursPerson) => [...person.rows.map((row) => row.position), ...person.waiting.flatMap((card) => card.lines.map((line) => line.position))];
const eventsOf = (person: StaffHoursPerson) => [
  ...person.rows.flatMap((row) => (row.eventId ? [{ id: row.eventId, title: row.eventTitle ?? "" }] : [])),
  ...person.waiting.map((card) => ({ id: card.eventId, title: card.eventTitle })),
];

type Listed = ReturnType<typeof usePeopleFilters>;
function StaffTable({ hours, list, loading, onChanged }: { hours: StaffHours | undefined; list: Listed; loading: boolean; onChanged: () => void }) {
  const edit = usePermissions().can("staff.pay.write") && !hours?.view?.approved;
  const [open, setOpen] = useState<readonly string[]>([]);
  const [error, setError] = useState("");
  const search = useCopy("compensation.staff-hours.search", "Search by Name");
  const toggle = (person: StaffHoursPerson) => setOpen((keys) => (keys.includes(person.key) ? keys.filter((key) => key !== person.key) : [...keys, person.key]));
  const approve = async (ids: string[]) => {
    setError("");
    try { await staffHoursApi.approve(ids); } catch (e) { setError((e as Error).message); }
    onChanged();
  };
  const period = hours?.view?.period;
  const totals = (person: StaffHoursPerson) => hoursTotals(period!, person.rows);
  const weeks = period ? hoursTotals(period, []).weeks : [];
  const columns: ColumnDef<StaffHoursPerson, unknown>[] = [
    { accessorKey: "name", header: "Name", meta: { opensRecord: true }, cell: ({ row }) => <PersonToggle person={row.original} open={open.includes(row.original.key)} onToggle={() => toggle(row.original)} /> },
    ...weeks.map((week, index): ColumnDef<StaffHoursPerson, unknown> => ({
      id: `week-${week.number}`, header: `Week ${week.number}`, meta: { numeric: true }, accessorFn: (person) => totals(person).weeks[index].hours,
      cell: ({ row }) => <WeekHours week={totals(row.original).weeks[index]} />,
    })),
    { id: "hours", header: "# of Hrs", meta: { numeric: true }, accessorFn: (person) => totals(person).hours, cell: ({ row }) => <strong>{hoursText(totals(row.original).hours)}</strong> },
    { id: "status", header: "Status", accessorFn: (person) => hoursStatusLabels[person.status], cell: ({ row }) => <HoursStatusPill status={row.original.status} waits /> },
    { id: "actions", header: "", enableSorting: false, cell: ({ row }) => (edit ? <ApprovePerson person={row.original} onApprove={(ids) => void approve(ids)} /> : null) },
  ];
  return <Section title={<T id="compensation.staff-hours.staff">Staff</T>}>
    <FilterBar state={list.state} actionsOf="compensation.staff-hours">
      <FilterItem id="compensation.staff-hours.search" name="Search" keys={["search"]}>
        <SearchInput value={list.search} onChange={list.setSearch} placeholder={search} copyId="compensation.staff-hours.search" />
      </FilterItem>
      <FilterItem id="compensation.staff-hours.status" name="Status" keys={["status"]}>
        <MultiFilter label="Status" options={shownStatuses.filter((status) => status !== "to_confirm").map((value) => ({ value, label: hoursStatusLabels[value] }))} value={list.status} onChange={list.setStatus} />
      </FilterItem>
      <FilterItem id="compensation.staff-hours.position" name="Position" keys={["position"]}>
        <MultiFilter label="Position" options={list.positions.map((value) => ({ value, label: value }))} value={list.position} onChange={list.setPosition} />
      </FilterItem>
      <FilterItem id="compensation.staff-hours.event" name="Event" keys={["event"]}>
        <MultiFilter label="Event" options={list.events} value={list.event} onChange={list.setEvent} />
      </FilterItem>
    </FilterBar>
    <ErrorText message={error} />
    {hours?.view?.approved && <p className="pay-quiet pay-card-note"><T id="compensation.staff-hours.locked">Payroll for this pay period is approved. Reopen it in Payroll to change hours.</T></p>}
    <DataTable copyKey="compensation.staff-hours" data={list.people} columns={columns} loading={loading} search={false} allRows onRow={toggle}
      label={<T id="compensation.staff-hours.people">people</T>} labelOne={<T id="compensation.staff-hours.people-one">person</T>}
      empty={{ icon: Clock, title: <T id="compensation.staff-hours.empty">Nobody has hours in this pay period yet.</T> }}
      phoneCard={(person) => <span className="pay-card">
        <span className="pay-card__row"><PersonToggle person={person} open={open.includes(person.key)} onToggle={() => toggle(person)} /><HoursStatusPill status={person.status} waits /></span>
        {totals(person).weeks.map((week) => <span key={week.number} className="pay-rows__line"><T id="compensation.week" values={{ number: week.number }}>{"Week {number}"}</T><WeekHours week={week} /></span>)}
        <span className="pay-rows__line"><T id="compensation.total-hours">Total Hours</T><strong>{hoursText(totals(person).hours)}</strong></span>
        {edit && <ApprovePerson person={person} onApprove={(ids) => void approve(ids)} />}
      </span>}
      rowDetail={(person) => (open.includes(person.key) && hours
        ? <PersonHours person={person} hours={hours} edit={edit} onApprove={(ids) => approve(ids)} onChanged={onChanged} />
        : null)} />
  </Section>;
}

function PersonToggle({ person, open, onToggle }: { person: StaffHoursPerson; open: boolean; onToggle: () => void }) {
  const label = useCopy("compensation.staff-hours.open", "{name}'s Hours", { name: person.name });
  return <span className="pay-person">
    <button type="button" className="pay-toggle" aria-expanded={open} aria-label={label} onClick={onToggle}><ChevronRight size={16} aria-hidden="true" /></button>
    <PersonOf person={person} />
  </span>;
}

const WeekHours = ({ week }: { week: WeekTotal }) => <span className="pay-week-hours">{hoursText(week.hours)}{week.over && <OverPill />}</span>;

// Once everything a person has is sent, their hours can be approved together.
function ApprovePerson({ person, onApprove }: { person: StaffHoursPerson; onApprove: (ids: string[]) => void }) {
  const label = useCopy("compensation.staff-hours.approve-person", "Approve {name}'s Hours", { name: person.name });
  const ids = person.rows.filter((row) => row.status !== "approved").map((row) => row.id);
  return person.status === "submitted" && ids.length > 0
    ? <Button variant="outline" aria-label={label} onClick={() => onApprove(ids)}><T id="compensation.approve.approve">Approve</T></Button>
    : null;
}
