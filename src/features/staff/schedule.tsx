import { CalendarDays, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { editsSchedule, type ShiftRow } from "../../../shared/schedule";
import { formatBusinessDate, formatBusinessInstant, utcToBusinessTime } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { DataTable, ErrorText, PageHeader, RecordBubble, Section, EmptyState } from "../../components/shared";
import { Button } from "../../components/ui/button";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { RoundCheck } from "../../components/ui/round-check";
import { StatusPill } from "../../components/ui/status-pill";
import { scheduleApi } from "../../services/schedule";
import { PinnedNoteBlock } from "../notes/notes-pages";
// The task tables' row colors.
import "../tasks/tasks.css";
import "./schedule.css";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { AvailabilityCard } from "./availability";
import { ScheduleAvailability } from "./schedule-availability";
import { ScheduleGrid } from "./schedule-grid";
import { StaffingSheet } from "./staffing-sheet";
import { useSheetRowFolds } from "./sheet-row-folds";

// Staffing › Schedule. Admin and Sales Manager plan the crew in the staffing
// sheet (List, a read-only View until Edit) or the week Grid,
// and see who can work in the Availability view. An
// assignment is live once saved, and the person is told automatically.
// Everyone has My shifts (a row opens the event's Staff
// section), My availability (usual week and Unavailable entries) and
// the pinned Notes card.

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
    { id: "call", header: "Call time", accessorFn: (shift) => shift.arrivesAt ?? "",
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
    <Section title={<T id="schedule.my-shifts.title">My shifts</T>}
      action={<label className="checkbox-filter"><RoundCheck checked={past} onChange={(event) => setPast(event.target.checked)} /><T id="schedule.my-shifts.show-past">Show past</T></label>}>
      {shifts.error ? <ErrorText message={shifts.error} /> : !shifts.data || shifts.data.length ? (
        <DataTable loading={!shifts.data} copyKey="staffing.schedule.my-shifts" exportName="my-shifts" data={shifts.data ?? []} columns={shiftColumns()}
          onRow={open} label={<T id="schedule.my-shifts.label">shifts</T>}
          rowClassName={(shift) => { const state = rowState(shift, now); return state ? `task-row--${state}` : undefined; }} />
      ) : (
        <EmptyState icon={CalendarDays} title={past
          ? <T id="schedule.my-shifts.no-past">No past shifts.</T>
          : <T id="schedule.my-shifts.none">No upcoming shifts. Shifts you're assigned on an event's Staff section show here.</T>} />
      )}
    </Section>
  );
}

type View = "list" | "grid" | "availability";

export function StaffingSchedulePage() {
  const { actor } = usePermissions();
  const editor = editsSchedule(actor);
  const [view, setView] = useState<View>("list");
  // The List opens in View every time; Edit isn't remembered.
  const [editing, setEditing] = useState(false);
  const listLabel = useCopy("schedule.view.list", "List");
  const gridLabel = useCopy("schedule.view.grid", "Grid");
  const availabilityLabel = useCopy("schedule.view.availability", "Availability");
  const editLabel = useCopy("schedule.edit.label", "Edit the schedule");
  const doneLabel = useCopy("schedule.edit.done-label", "Done editing the schedule");
  // ?event= comes from an event page's Open in Schedule.
  const [params] = useSearchParams();
  const focusEventId = params.get("event") ?? undefined;
  const folds = useSheetRowFolds();
  return (
    <>
      <PageHeader pageKey="staffing.schedule" eyebrow={<T id="notes.schedule.eyebrow">Staffing</T>} title={<T id="notes.schedule.title">Schedule</T>}>
        {editor && <LayoutItem id="schedule.view" name="List / Grid / Availability">
          <SegmentedControl label="View" value={view} onChange={(next) => { setView(next); setEditing(false); }}
            options={[{ value: "list", label: listLabel }, { value: "grid", label: gridLabel }, { value: "availability", label: availabilityLabel }]} />
        </LayoutItem>}
        {editor && view === "list" && <LayoutItem id="schedule.edit" name="Edit / Done">
          {editing
            ? <Button aria-label={doneLabel} onClick={() => setEditing(false)}><T id="schedule.edit.done">Done</T></Button>
            : <Button variant="outline" aria-label={editLabel} onClick={() => setEditing(true)}><T id="schedule.edit.button">Edit</T></Button>}
        </LayoutItem>}
      </PageHeader>
      <PageGrid pageKey="staffing.schedule">
        {editor && <Block id="staffing" name="Staffing" h={24}>
          <Section title={view === "list" ? <T id="schedule.staffing.title">Staffing sheet</T>
            : view === "grid" ? <T id="schedule.week.title">Week</T> : <T id="schedule.availability.title">Availability</T>}
            action={view === "list" && folds.listed.length > 0 ? <>
              {/* Every row the sheet lists now (after the person filter and Show past). */}
              <Button variant="outline" onClick={() => folds.set(folds.listed, true)}>
                <ChevronUp size={16} aria-hidden="true" /><T id="schedule.staffing.collapse-all">Collapse all</T>
              </Button>
              <Button variant="ghost" onClick={() => folds.set(folds.listed, false)}>
                <ChevronDown size={16} aria-hidden="true" /><T id="schedule.staffing.expand-all">Expand all</T>
              </Button>
            </> : undefined}>
            {view === "list" ? <StaffingSheet editing={editing} focusEventId={focusEventId} folds={folds} />
              : view === "grid" ? <ScheduleGrid /> : <ScheduleAvailability />}
          </Section>
        </Block>}
        <Block id="my-shifts" name="My shifts" h={14}><MyShifts /></Block>
        <Block id="time-off" name="My availability" h={14}><AvailabilityCard title={<T id="schedule.time-off.title">My availability</T>} /></Block>
        <Block id="pinned-note" name="Notes" h={12}><PinnedNoteBlock /></Block>
      </PageGrid>
    </>
  );
}
