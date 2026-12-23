import { Check, Circle, SquareArrowOutUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { TaskSummary } from "../../../shared/tasks";
import { formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import { useResource } from "../../app/useResource";
import { T } from "../../app/copy";
import { AppDialog, Button, ErrorText, LoadingSkeleton, RecordBubble } from "../../components/shared";
import { tasksApi } from "../../services/tasks";
import { taskChips } from "./task-checklist-rows";
import { TaskDueText } from "./task-due-text";
import { TaskStatusPill } from "./task-status";
import "./task-checklist.css";

// A task read over the page it is listed on: what its row shows at once, then
// its notes, description and checklist once they load. A part with nothing in
// it isn't shown. It changes nothing: Open Task goes to the task's page.

function Part({ title, children }: { title: ReactNode; children: ReactNode }) {
  return <section className="task-dialog__part"><h3 className="field-label">{title}</h3>{children}</section>;
}
const People = ({ people, onOpen }: { people: TaskSummary["assignees"]; onOpen: () => void }) => (
  <span className="task-dialog__people">
    {people.map((person) => <RecordBubble key={person.id} kind="person" id={person.id} onClick={onOpen}>{person.name}</RecordBubble>)}
  </span>
);

export function TaskDialog({ task: row, onClose }: { task: TaskSummary; onClose: () => void }) {
  const detail = useResource(["tasks", row.id], () => tasksApi.get(row.id));
  const task = detail.data ?? row;
  const chips = taskChips(task, new Date(), true);
  const made = formatBusinessDate(utcToBusinessTime(new Date(task.createdAt)).date);
  return (
    <AppDialog open size="md" className="task-dialog" title={task.title} onClose={onClose} actions={<>
      <span className="task-dialog__hint"><T id="tasks.dialog.to-change">To change this task, open it.</T></span>
      <Button variant="outline" asChild><Link to={`/tasks/${task.id}`} onClick={onClose}>
        <SquareArrowOutUpRight size={14} aria-hidden="true" /><T id="tasks.dialog.open">Open Task</T>
      </Link></Button>
      <Button onClick={onClose}><T id="tasks.dialog.close">Close</T></Button>
    </>}>
      <div className="task-dialog__chips"><TaskStatusPill status={task.status} /><TaskDueText chips={chips} /></div>
      {(task.assignees.length > 0 || task.managers.length > 0 || task.eventId) && <div className="task-dialog__facts">
        {task.assignees.length > 0 && <Part title={<T id="tasks.task-detail.assigned-to">Assignee</T>}><People people={task.assignees} onOpen={onClose} /></Part>}
        {task.managers.length > 0 && <Part title={<T id="tasks.task-detail.overseer">Manager</T>}><People people={task.managers} onOpen={onClose} /></Part>}
        {task.eventId && <Part title={<T id="tasks.task-detail.event">Event</T>}>
          {task.eventTitle ? <RecordBubble kind="event" id={task.eventId} onClick={onClose}>{task.eventTitle}</RecordBubble>
            : <T id="tasks.task-detail.another-event">Another event</T>}
        </Part>}
      </div>}
      <ErrorText message={detail.error} />
      {!detail.data && !detail.error && <LoadingSkeleton />}
      {detail.data?.notes && <Part title={<T id="tasks.task-detail.notes">Notes</T>}><p className="task-notes">{detail.data.notes}</p></Part>}
      {detail.data?.description && <Part title={<T id="tasks.task-detail.description">Description</T>}><p className="task-notes">{detail.data.description}</p></Part>}
      {detail.data && detail.data.checklist.length > 0 && <Part title={<T id="tasks.dialog.checklist">Checklist</T>}>
        <ul className="task-dialog__checklist">
          {detail.data.checklist.map((item) => <li key={item.id}>
            {item.done
              ? <><Check size={14} aria-hidden="true" /><s>{item.label}</s><span className="sr-only"><T id="tasks.dialog.item-done">Done</T></span></>
              : <><Circle size={14} aria-hidden="true" /><span>{item.label}</span></>}
          </li>)}
        </ul>
      </Part>}
      <p className="task-dialog__made">
        {task.creator
          ? <T id="tasks.dialog.created-by" values={{ name: task.creator.name, date: made }}>{"Created by {name} on {date}"}</T>
          : <T id="tasks.dialog.created" values={{ date: made }}>{"Created on {date}"}</T>}
      </p>
    </AppDialog>
  );
}
