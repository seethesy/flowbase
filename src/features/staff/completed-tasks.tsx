import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, CircleCheck } from "lucide-react";
import { completedOn, completedPeriods, recentIn, type CompletedPeriod } from "../../../shared/completed-tasks";
import { T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { RecordBubble } from "../../components/shared/record-bubble";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { staffApi } from "../../services/staff";
import "./completed-tasks.css";

// The staff page's Completed Tasks card (block completed-tasks): how many tasks
// the person has finished, and the newest of the period the heading's switch
// picks. Shown to the person and to roles with the Completed Tasks permission.
export function CompletedTasksCard({ id }: { id: string }) {
  const completed = useResource(["completed-tasks", id], () => staffApi.completedTasks(id));
  const [period, setPeriod] = useState<CompletedPeriod>("month");
  const names: Record<CompletedPeriod, string> = {
    week: useCopy("staff.completed-tasks.week", "This Week"),
    month: useCopy("staff.completed-tasks.month", "This Month"),
    all: useCopy("staff.completed-tasks.all", "All Time"),
  };
  const data = completed.data;
  const shown = data ? recentIn(data, period) : [];
  return (
    <Section title={<T id="staff.completed-tasks.title">Completed Tasks</T>} action={
      <LayoutItem id="staff.completed-tasks.period" name="Period">
        <SegmentedControl quiet label="Completed Tasks Shown" value={period} onChange={setPeriod}
          options={completedPeriods.map((value) => ({ value, label: names[value] }))} />
      </LayoutItem>
    }>
      <LayoutItem id="staff.completed-tasks.body" name="Completed Tasks Body"><div className="completed-tasks">
        <ErrorText message={completed.error} />
        {!data && !completed.error && <LoadingSkeleton compact />}
        {data && <>
          <ul className="completed-tasks__counts" aria-label="Completed Tasks Counted">
            {completedPeriods.map((each) => <li key={each}><span className="field-label">{names[each]}</span><strong>{data.counts[each].toLocaleString("en-US")}</strong></li>)}
          </ul>
          {shown.length === 0
            ? <p className="muted"><T id="staff.completed-tasks.none">No completed tasks in this period.</T></p>
            : (
              <ul className="completed-tasks__list" aria-label="Completed Tasks">
                {shown.map((task) => (
                  <li key={task.id}>
                    <CircleCheck size={16} aria-hidden="true" />
                    <span className="completed-tasks__task">
                      <span>{task.title}</span>
                      {task.record && <RecordBubble kind={task.record.kind} id={task.record.id} oneLine>{task.record.title}</RecordBubble>}
                    </span>
                    {task.completedAt && <time dateTime={task.completedAt} className="muted">{completedOn(task.completedAt)}</time>}
                  </li>
                ))}
              </ul>
            )}
          {data.counts.all > 0 && (
            <Link className="completed-tasks__all tap-target" to={`/tasks/all?assigneeId=${encodeURIComponent(id)}&status=done`}>
              <T id="staff.completed-tasks.view-all" values={{ count: data.counts.all.toLocaleString("en-US") }}>{"View All {count} in Tasks"}</T>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          )}
        </>}
      </div></LayoutItem>
    </Section>
  );
}
