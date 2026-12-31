import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "../../app/use-navigate";
import type { ColumnDef } from "../../components/shared/table-features";
import type { ShiftRow } from "../../../shared/schedule";
import { formatBusinessDate, formatBusinessInstant, utcToBusinessTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useResource } from "../../app/useResource";
import { DataTable, EmptyState, ErrorText, PageHeader, RecordBubble, Section } from "../../components/shared";
import { useMediaQuery } from "../../components/shared/use-phone";
import { RoundCheck } from "../../components/ui/round-check";
import { StatusPill } from "../../components/ui/status-pill";
import { scheduleApi } from "../../services/schedule";
// The task tables' row colors.
import "../tasks/tasks.css";
import { AvailabilityCard } from "./availability";

// Staffing › My schedule, the first Staffing tab, for everyone who sees
// Staffing: My shifts (a row opens the event's Staff section) and My
// availability (usual week and Unavailable entries) side by side in two equal
// columns, stacked under 760px with My shifts first. The crew planner's
// staffing sheet is on the Schedule tab (schedule.tsx).

// Narrower than this, the two cards stack.
const STACKED = "(max-width: 760px)";

const dateLabel = formatBusinessDate;
const today = () => utcToBusinessTime(new Date()).date;
// Today's shifts and past ones get the task tables' row colors.
const rowState = (shift: ShiftRow, now: string) => (shift.date === now ? "today" : shift.date < now ? "done" : undefined);

function shiftColumns(): ColumnDef<ShiftRow, unknown>[] {
  return [
    { id: "date", header: "Date", accessorFn: (shift) => shift.date, cell: ({ row }) => dateLabel(row.original.date),
      meta: { csv: (shift) => formatBusinessDate(shift.date) } },
    // The event is a record bubble; the rest of the row opens its Staff section.
    { id: "event", header: "Event", accessorFn: (shift) => shift.eventName,
      cell: ({ row }) => <RecordBubble kind="event" id={row.original.eventId}>{row.original.eventName}</RecordBubble> },
    { id: "position", header: "Position", accessorFn: (shift) => shift.position },
    // The role's time as typed on the staffing sheet.
    { id: "time", header: "Time", accessorFn: (shift) => shift.time, cell: ({ row }) => row.original.time || "—" },
    { id: "start", header: "Start", accessorFn: (shift) => shift.startsAt, cell: ({ row }) => formatBusinessInstant(row.original.startsAt),
      meta: { csv: (shift) => formatBusinessInstant(shift.startsAt) } },
    { id: "end", header: "End", accessorFn: (shift) => shift.endsAt, cell: ({ row }) => formatBusinessInstant(row.original.endsAt),
      meta: { csv: (shift) => formatBusinessInstant(shift.endsAt) } },
    { id: "call", header: "Call Time", accessorFn: (shift) => shift.arrivesAt ?? "",
      cell: ({ row }) => formatBusinessInstant(row.original.arrivesAt) || "—",
      meta: { csv: (shift) => formatBusinessInstant(shift.arrivesAt) } },
    { id: "venue", header: "Venue", accessorFn: (shift) => [shift.venue, shift.address].filter(Boolean).join(", "),
      cell: ({ row }) => [row.original.venue, row.original.address].filter(Boolean).join(", ") || "—" },
    { id: "status", header: "Status", accessorFn: (shift) => shift.eventStatus,
      cell: ({ row }) => <StatusPill status={row.original.eventStatus} /> },
  ];
}

// The event's Staff section, with the trail.
const useOpenShift = () => {
  const navigate = useNavigate();
  return (shift: ShiftRow) => navigate(`/events/${shift.eventId}?tab=staff`);
};

function MyShifts() {
  const [past, setPast] = useState(false);
  const shifts = useResource(["schedule", "my-shifts", past], () => scheduleApi.myShifts(past));
  const open = useOpenShift();
  const now = today();
  return (
    <Section title={<T id="schedule.my-shifts.title">My Shifts</T>}
      action={<label className="checkbox-filter"><RoundCheck checked={past} onChange={(event) => setPast(event.target.checked)} /><T id="schedule.my-shifts.show-past">Show Past</T></label>}>
      {shifts.error ? <ErrorText message={shifts.error} /> : !shifts.data || shifts.data.length ? (
        <DataTable loading={!shifts.data} copyKey="staffing.schedule.my-shifts" exportName="my-shifts" data={shifts.data ?? []} columns={shiftColumns()}
          onRow={open} label={<T id="schedule.my-shifts.label">shifts</T>} labelOne={<T id="schedule.my-shifts.label-one">shift</T>}
          rowClassName={(shift) => { const state = rowState(shift, now); return state ? `task-row--${state}` : undefined; }} />
      ) : (
        <EmptyState icon={CalendarDays} title={past
          ? <T id="schedule.my-shifts.no-past">No past shifts.</T>
          : <T id="schedule.my-shifts.none">No upcoming shifts. Shifts you're assigned on an event's Staff section show here.</T>} />
      )}
    </Section>
  );
}

export function MySchedulePage() {
  const stacked = useMediaQuery(STACKED);
  return (
    <>
      <PageHeader pageKey="staffing.my-schedule" eyebrow={<T id="notes.schedule.eyebrow">Staffing</T>} title={<T id="schedule.my-schedule.title">My Schedule</T>} />
      <PageGrid pageKey="staffing.my-schedule" columns={stacked ? undefined : { columns: [["my-shifts"], ["time-off"]] }}>
        <Block id="my-shifts" name="My Shifts" h={14}><MyShifts /></Block>
        <Block id="time-off" name="My Availability" h={14}><AvailabilityCard title={<T id="schedule.time-off.title">My Availability</T>} /></Block>
      </PageGrid>
    </>
  );
}
