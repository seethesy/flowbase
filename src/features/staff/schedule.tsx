import { useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { editsSchedule } from "../../../shared/visibility";
import { T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { PageHeader, Section, UnsavedLeaveGuard } from "../../components/shared";
import { SegmentedControl } from "../../components/ui/segmented-control";
import "./schedule.css";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { ScheduleAvailability } from "./schedule-availability";
import { ScheduleGrid } from "./schedule-grid";
import { sheetHeadingActions, useSheetEditing } from "./sheet-editing";
import { StaffingSheet } from "./staffing-sheet";
import { useSheetRowFolds } from "./sheet-row-folds";

// Staffing › Schedule, the crew planner's page: Admin and Sales Manager
// (who may edit the schedule) plan the crew in the staffing sheet (List, whose
// selected rows open for editing) or the week Grid, and see who can work in the
// Availability view. An assignment is live
// once saved, and the person is told automatically. Everyone else is sent
// to My schedule (my-schedule.tsx), which holds each person's own shifts and
// availability.

type View = "list" | "grid" | "availability";

export function StaffingSchedulePage() {
  const { actor } = usePermissions();
  if (!editsSchedule(actor)) return <Navigate to="/staffing/my-schedule" replace />;
  return <SchedulePlanner />;
}

function SchedulePlanner() {
  const [view, setView] = useState<View>("list");
  const listLabel = useCopy("schedule.view.list", "List");
  const gridLabel = useCopy("schedule.view.grid", "Grid");
  const availabilityLabel = useCopy("schedule.view.availability", "Availability");
  // ?event= comes from an event page's Open in Schedule.
  const [params] = useSearchParams();
  const focusEventId = params.get("event") ?? undefined;
  const folds = useSheetRowFolds();
  const editing = useSheetEditing(folds);
  // The other views have no rows to edit: leaving the List drops the selection,
  // and what was typed once the person agrees.
  const show = async (next: View) => {
    if (next === view || !(await editing.cancel())) return;
    editing.focused();
    setView(next);
  };
  return (
    <>
      {editing.drafts.length > 0 && <UnsavedLeaveGuard dirty={editing.dirty} />}
      <PageHeader pageKey="staffing.schedule" eyebrow={<T id="notes.schedule.eyebrow">Staffing</T>} title={<T id="notes.schedule.title">Schedule</T>}>
        <LayoutItem id="schedule.view" name="List / Grid / Availability">
          <SegmentedControl label="View" value={view} onChange={(next) => void show(next)}
            options={[{ value: "list", label: listLabel }, { value: "grid", label: gridLabel }, { value: "availability", label: availabilityLabel }]} />
        </LayoutItem>
      </PageHeader>
      <PageGrid pageKey="staffing.schedule">
        <Block id="staffing" name="Staffing" h={24}>
          <Section title={view === "list" ? <T id="schedule.staffing.title">Staffing Sheet</T>
            : view === "grid" ? <T id="schedule.week.title">Week</T> : <T id="schedule.availability.title">Availability</T>}
            action={view === "list" ? sheetHeadingActions({ editing, folds }) : undefined}>
            {view === "list" ? <StaffingSheet editing={editing} focusEventId={focusEventId} folds={folds} />
              : view === "grid" ? <ScheduleGrid /> : <ScheduleAvailability />}
          </Section>
        </Block>
      </PageGrid>
    </>
  );
}
