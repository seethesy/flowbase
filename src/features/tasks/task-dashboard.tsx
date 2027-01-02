import { Check, ClipboardList, UserPlus, type LucideIcon } from "lucide-react";
import { Dropdown } from "../../components/ui/Dropdown";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useId, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { type TaskDashboard, type TaskDashboardSection, type TaskFilter, type TaskSummary } from "../../../shared/tasks";
import type { StaffMember } from "../../../shared/staff";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, EmptyState, PageHeader, Section, ErrorText } from "../../components/shared";
import { tasksApi } from "../../services/tasks";
import { T } from "../../app/copy";
import { NewTaskDrawer } from "./task-form";
import { useActiveStaff } from "./task-people";
import { peopleOptions } from "../../components/ui/people-picker";
import { TaskTable } from "./task-table";
import "./tasks.css";

// The task dashboard at /tasks: four task tables.

// A link to the task list showing exactly the tasks a dashboard section counts.
const listLink = (filter: TaskFilter) =>
  `/tasks/all?${new URLSearchParams(
    Object.entries(filter).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  ).toString()}`;

// A dashboard card's table: the shared task table, one column set for
// every card (an Admin picks and resizes it in live edit), with a link to the
// task list showing exactly the tasks the card counts.
function DashboardCard({
  title,
  label,
  section,
  filter,
  empty,
  icon = ClipboardList,
  onAdd,
  staff,
  onChanged,
  onError,
  actions,
  loading = false,
  failed,
  groups,
}: {
  // Its folds on a phone (TaskTable).
  groups: { card: string; target: string | null };
  // The card's first load: its table header with grey rows.
  loading?: boolean;
  // Why the card's own load failed.
  failed?: string;
  title: ReactNode;
  // The card's accessible name.
  label: string;
  section: TaskDashboardSection;
  filter: TaskFilter;
  // The card's empty line and icon, and New task when the card
  // holds tasks one adds (not the delegation and approval queues).
  empty: ReactNode;
  icon?: LucideIcon;
  onAdd?: () => void;
  staff: StaffMember[];
  onChanged: () => void;
  onError: (message: string) => void;
  actions?: (task: TaskSummary) => ReactNode;
}) {
  return (
    <div role="region" aria-label={label}>
      <Section title={title}
        action={section.count > 0 ? <Link to={listLink(filter)}><T id="task-lists.dashboard-group.view-all">View All</T></Link> : undefined}>
        {failed ? <ErrorText message={failed} /> : loading || section.tasks.length
          ? <TaskTable tasks={section.tasks} staff={staff} copyKey="tasks.dashboard.table" onChanged={onChanged} onError={onError} actions={actions} loading={loading} groups={groups} />
          : <EmptyState icon={icon} title={empty}
            action={onAdd && { label: <T id="task-lists.task-dashboard-page.new-task">New Task</T>, onClick: onAdd }} />}
      </Section>
    </div>
  );
}

// Approve (done) or Send back (in progress) a finished task.
function ApprovalActions({ task, onChanged, onError }: { task: TaskSummary; onChanged: () => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const set = async (status: "done" | "in_progress") => {
    setBusy(true);
    onError("");
    try {
      await tasksApi.updateSummary(task.id, { status });
      onChanged();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="task-approval-actions">
      <Button disabled={busy} aria-label={`Approve ${task.title}`} onClick={() => void set("done")}>
        <T id="task-lists.approval-actions.approve">Approve</T>
      </Button>
      <Button variant="outline" disabled={busy} aria-label={`Send Back ${task.title}`} onClick={() => void set("in_progress")}>
        <T id="task-lists.approval-actions.send-back">Send Back</T>
      </Button>
    </span>
  );
}

// Quick-assign for "Needs delegation": pick a person, then Assign.
function QuickAssign({
  task,
  staff,
  onChanged,
  onError,
}: {
  task: TaskSummary;
  staff: { id: string; name: string }[];
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { actor } = usePermissions();
  const [person, setPerson] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="task-quick-assign"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!person || !actor) return;
        setBusy(true);
        onError("");
        try {
          await tasksApi.updateSummary(task.id, {
            assigneeIds: [person],
            ...(task.managers.length ? {} : { managerIds: [actor.userId] }),
          });
          onChanged();
        } catch (err) {
          onError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Dropdown
        aria-label={`Assign ${task.title} to`}
        value={person}
        onChange={(e) => setPerson(e.target.value)}
      >
        <option value="">Choose a person</option>
        {staff.map((member) => (
          <option key={member.id} value={member.id}>
            {member.name}
          </option>
        ))}
      </Dropdown>
      <Button type="submit" variant="outline" disabled={busy || !person}>
        <T id="task-lists.quick-assign.assign">Assign</T>
      </Button>
    </form>
  );
}

// The dashboard before its first answer: every card empty.
const noSection = { count: 0, tasks: [] };
const noTasksYet: TaskDashboard = {
  all: noSection, mine: noSection, managing: noSection, overdue: noSection, today: noSection, upcoming: noSection,
  overseeing: noSection, needsDelegation: null, needsApproval: noSection,
};

// /tasks: each person's home for their own work and the work they manage:
// All Tasks, My Tasks, Managing and, for those who triage, Needs
// Delegation. Done tasks stay for the Settings' "hide completed tasks after N
// days" (the API keeps them).
export function TaskDashboardPage() {
  const { actor } = usePermissions();
  const dashboard = useResource(["tasks", "dashboard"], () => tasksApi.dashboard());
  const staff = useActiveStaff();
  const [params, setParams] = useSearchParams();
  const manager = params.get("manager") ?? "";
  // ?task= names a task on the page. A phone opens the group it is folded in, in
  // the first card that has it.
  const task = params.get("task");
  // All Tasks for the chosen manager comes from a request of its own, so the other
  // cards stay as they are. An older copy isn't shown while its answer is on its way.
  const managed = useResource(["tasks", "dashboard", "managed-by", manager], () => tasksApi.dashboardManagedBy(manager),
    { enabled: Boolean(manager), skipOutdated: true });
  const managerHint = useId();
  const managerOptions = peopleOptions(staff, "managers").map((person) => ({ value: person.id, label: person.name, text: person.name }));
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  if (dashboard.error) return <ErrorText message={dashboard.error} />;
  // Until the first answer each card shows its table's header and grey rows.
  const loading = !dashboard.data || !actor;
  const data = dashboard.data ?? noTasksYet;
  const userId = actor?.userId ?? "";
  const all = (manager ? managed.data : data.all) ?? noSection;
  const answer = manager ? managed : dashboard;
  const allLoading = loading || answer.loading || (answer.refreshing && !all.tasks.length);
  const reload = () => {
    dashboard.reload();
    if (manager) managed.reload();
  };
  const holds = (section: TaskDashboardSection | null) => Boolean(task && section?.tasks.some((each) => each.id === task));
  const first = holds(all) ? "all-tasks" : holds(data.mine) ? "my-tasks" : holds(data.managing) ? "overseeing" : holds(data.needsDelegation) ? "needs-delegation" : "needs-approval";
  const groups = (card: string) => ({ card, target: card === first && !allLoading ? task : null });
  const card = { staff, onChanged: reload, onError: setError, loading };
  const add = () => setAdding(true);
  return (
    <>
      <PageHeader pageKey="tasks.dashboard" title={<T id="task-lists.task-dashboard-page.tasks">Tasks</T>} subtitle={<T id="task-lists.task-dashboard-page.your-tasks-and-the-ones">Your tasks and the ones you manage.</T>}>
        {/* a Manager filter for the All tasks card replaces the All tasks
            and Templates buttons (Templates stays at /tasks/templates). No
            label beside it: its empty choice reads "Any manager", and its
            hint shows on hover or focus. */}
        <span className="task-manager-filter">
          <Dropdown aria-label="Manager" aria-describedby={managerHint} value={manager} onValueChange={(value) => setParams(value ? { manager: value } : {})}
            options={[{ value: "", label: <T id="task-lists.task-dashboard-page.any-manager">Any Manager</T>, text: "Any Manager" }, ...managerOptions]} />
          <span role="tooltip" id={managerHint} className="task-manager-filter__tip"><T id="task-lists.task-dashboard-page.manager-hint">Shows the tasks this person manages.</T></span>
        </span>
        <Button shortcut="new-task" onClick={() => setAdding(true)} data-usage="task.new"><T id="task-lists.task-dashboard-page.new-task">New Task</T></Button>
      </PageHeader>
      <ErrorText message={error} />
      <PageGrid pageKey="tasks.dashboard">
        <Block id="all-tasks" name="All Tasks" h={16}>
          <DashboardCard {...card} loading={allLoading} failed={manager ? managed.error : undefined} groups={groups("all-tasks")} section={all} filter={manager ? { overseerId: manager, includeDone: "true" } : { includeDone: "true" }}
            label="All Tasks" title={<T id="task-lists.task-dashboard-page.all-tasks-card">All Tasks</T>}
            empty={<T id="task-lists.task-dashboard-page.no-tasks-yet">No tasks yet.</T>} onAdd={add} />
        </Block>
        <Block id="my-tasks" name="My Tasks" h={16}>
          <DashboardCard {...card} groups={groups("my-tasks")} section={data.mine} filter={{ assigneeId: userId, includeDone: "true" }}
            label="My Tasks" title={<T id="task-lists.task-dashboard-page.my-tasks">My Tasks</T>}
            empty={<T id="task-lists.task-dashboard-page.nothing-assigned-to-you">Nothing assigned to you.</T>} onAdd={add} />
        </Block>
        <Block id="overseeing" name="Managing" h={12}>
          <DashboardCard {...card} groups={groups("overseeing")} section={data.managing} filter={{ overseerId: userId, includeDone: "true" }}
            label="Managing" title={<T id="task-lists.task-dashboard-page.overseeing">Managing</T>}
            empty={<T id="task-lists.task-dashboard-page.you-don-t-oversee-any">{"You don't manage any open tasks."}</T>} onAdd={add} />
        </Block>
        {data.needsDelegation && (
          <Block id="needs-delegation" name="Needs Delegation" h={12}>
            <DashboardCard {...card} groups={groups("needs-delegation")} section={data.needsDelegation} filter={{ unassigned: "true" }}
              label="Needs Delegation" title={<T id="task-lists.task-dashboard-page.needs-delegation">Needs Delegation</T>}
              empty={<T id="task-lists.task-dashboard-page.every-task-coming-up-has">Every task coming up has someone on it.</T>} icon={UserPlus}
              actions={(task) => <QuickAssign task={task} staff={staff} onChanged={reload} onError={setError} />} />
          </Block>
        )}
        {/* finished "needs approval" tasks waiting for this person (Admin: all). */}
        <Block id="needs-approval" name="Needs Approval" h={12}>
          <DashboardCard {...card} groups={groups("needs-approval")} section={data.needsApproval} filter={{ status: "awaiting_approval" }}
            label="Needs Approval" title={<T id="task-lists.task-dashboard-page.needs-approval">Needs Approval</T>}
            empty={<T id="task-lists.task-dashboard-page.nothing-waiting-for-approval">Nothing is waiting for your approval.</T>} icon={Check}
            actions={(task) => <ApprovalActions task={task} onChanged={reload} onError={setError} />} />
        </Block>
      </PageGrid>
      {adding && (
        <NewTaskDrawer open onClose={() => setAdding(false)} onCreated={reload} />
      )}
    </>
  );
}
