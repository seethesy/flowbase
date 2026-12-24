import { useMemo, useState } from "react";
import { WandSparkles } from "lucide-react";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { Button, ErrorText } from "../../components/shared";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { GenerateTasksDialog } from "../tasks/generate-tasks";
import { TaskChecklist, type ChecklistView } from "../tasks/task-checklist";
import { checklistRows } from "../tasks/task-checklist-rows";
import { EventTasksEmpty, useEventTasks } from "../tasks/task-lists";
import { ActionPopup } from "./action-popup";

// The pinned event's tasks over the page: the checklist of its Tasks card, for
// the tasks this person sees there, as the open, the done or all of them.
export function TasksPopup({ eventId, title, onClose }: { eventId: string; title: string; onClose: () => void }) {
  const event = { id: eventId, title };
  const { can } = usePermissions();
  const { list, staff, wantStaff, suggested } = useEventTasks(event);
  const [view, setView] = useState<ChecklistView>("open");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const { open, done } = useMemo(() => checklistRows(list.data ?? []), [list.data]);
  // "+": more tasks than one page holds.
  const counted = (count: number) => ({ count: list.data ? `${count}${list.hasMore ? "+" : ""}` : "–" });
  const openLabel = useCopy("home.tasks-popup.open", "Open · {count}", counted(open.length));
  const doneLabel = useCopy("home.tasks-popup.done", "Done · {count}", counted(done.length));
  const allLabel = useCopy("home.tasks-popup.all", "All · {count}", counted(open.length + done.length));
  const writes = can("tasks.write");
  return (
    <ActionPopup name={<T id="home.tasks-popup.name">Tasks</T>} event={title} className="tasks-popup" onClose={onClose}
      aside={<SegmentedControl quiet label="Tasks Shown" value={view} onChange={setView}
        options={[{ value: "open", label: openLabel }, { value: "done", label: doneLabel }, { value: "all", label: allLabel }]} />}
      generate={writes && <Button variant="outline" onClick={() => setGenerating(true)}>
        <WandSparkles size={14} aria-hidden="true" /><T id="home.tasks-popup.generate">Generate Tasks</T>
      </Button>}>
      <ErrorText message={error} />
      {list.error ? <ErrorText message={list.error} /> : <>
        {list.data?.length === 0 && <EventTasksEmpty suggested={suggested.data} />}
        <TaskChecklist eventId={eventId} list={list} staff={staff} view={view} onNeedStaff={wantStaff} onError={setError} />
      </>}
      {generating && (
        <GenerateTasksDialog event={event} onClose={() => setGenerating(false)}
          onCreated={() => { list.reload(); suggested.reload(); }} />
      )}
    </ActionPopup>
  );
}
