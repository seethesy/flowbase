import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { editsSchedule } from "../../../shared/visibility";
import { T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { PageHeader, Section } from "../../components/shared";
import { Button } from "../../components/ui/button";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { PinnedNoteBlock } from "../notes/notes-pages";
import "./schedule.css";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { useScheduleAddress } from "./schedule-address";
import { ScheduleAvailability } from "./schedule-availability";
import { ScheduleGrid } from "./schedule-grid";
import { StaffingSheet } from "./staffing-sheet";
import { useSheetRowFolds } from "./sheet-row-folds";

// Staffing › Schedule, the crew planner's page: Admin and Sales Manager
// (who may edit the schedule) plan the crew in the staffing sheet (List, a
// read-only View until Edit) or the week Grid, and see who can work in the
// Availability view, beside the pinned Notes card. An assignment is live
// once saved, and the person is told automatically. Everyone else is sent
// to My schedule (my-schedule.tsx), which holds each person's own shifts and
// availability.

export function StaffingSchedulePage() {
  const { actor } = usePermissions();
  if (!editsSchedule(actor)) return <Navigate to="/staffing/my-schedule" replace />;
  return <SchedulePlanner />;
}

function SchedulePlanner() {
  const { view, setView, day, setDay } = useScheduleAddress();
  // The List opens in View every time; Edit isn't remembered.
  const [editing, setEditing] = useState(false);
  const listLabel = useCopy("schedule.view.list", "List");
  const gridLabel = useCopy("schedule.view.grid", "Grid");
  const availabilityLabel = useCopy("schedule.view.availability", "Availability");
  const editLabel = useCopy("schedule.edit.label", "Edit the Schedule");
  const doneLabel = useCopy("schedule.edit.done-label", "Done Editing the Schedule");
  // ?event= comes from an event page's Open in Schedule.
  const [params] = useSearchParams();
  const focusEventId = params.get("event") ?? undefined;
  const folds = useSheetRowFolds();
  return (
    <>
      <PageHeader pageKey="staffing.schedule" eyebrow={<T id="notes.schedule.eyebrow">Staffing</T>} title={<T id="notes.schedule.title">Schedule</T>}>
        <LayoutItem id="schedule.view" name="List / Grid / Availability">
          <SegmentedControl label="View" value={view} onChange={(next) => { setView(next); setEditing(false); }}
            options={[{ value: "list", label: listLabel }, { value: "grid", label: gridLabel }, { value: "availability", label: availabilityLabel }]} />
        </LayoutItem>
        {view === "list" && <LayoutItem id="schedule.edit" name="Edit / Done">
          {editing
            ? <Button aria-label={doneLabel} onClick={() => setEditing(false)}><T id="schedule.edit.done">Done</T></Button>
            : <Button variant="outline" aria-label={editLabel} onClick={() => setEditing(true)}><T id="schedule.edit.button">Edit</T></Button>}
        </LayoutItem>}
      </PageHeader>
      <PageGrid pageKey="staffing.schedule">
        <Block id="staffing" name="Staffing" h={24}>
          <Section title={view === "list" ? <T id="schedule.staffing.title">Staffing Sheet</T>
            : view === "grid" ? <T id="schedule.week.title">Week</T> : <T id="schedule.availability.title">Availability</T>}
            action={view === "list" && folds.listed.length > 0 ? <>
              {/* Every row the sheet lists now (after the person filter and Show past). */}
              <Button variant="outline" onClick={() => folds.set(folds.listed, true)}>
                <ChevronUp size={16} aria-hidden="true" /><T id="schedule.staffing.collapse-all">Collapse All</T>
              </Button>
              <Button variant="ghost" onClick={() => folds.set(folds.listed, false)}>
                <ChevronDown size={16} aria-hidden="true" /><T id="schedule.staffing.expand-all">Expand All</T>
              </Button>
            </> : undefined}>
            {view === "list" ? <StaffingSheet editing={editing} focusEventId={focusEventId} folds={folds} />
              : view === "grid" ? <ScheduleGrid day={day} onDay={setDay} /> : <ScheduleAvailability />}
          </Section>
        </Block>
        <Block id="pinned-note" name="Notes" h={12}><PinnedNoteBlock /></Block>
      </PageGrid>
    </>
  );
}
