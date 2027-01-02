import { FilterItem } from "../../app/live-edit/layout-row";
import { ClipboardList, Plus, WandSparkles } from "lucide-react";
import { TrailBackLink } from "../../app/navigation-trail";
import { Dropdown } from "../../components/ui/Dropdown";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { taskDueBucketLabels, taskDueBuckets, taskFilterSchema, taskFilterValues, taskStatuses, taskStatusLabels, taskTypeLabels, taskTypes, type TaskFilter } from "../../../shared/tasks";
import { type FlowEvent } from "../../../shared/core-records";
import { taskScope } from "../../../shared/policy";
import { usePagedList, usePagedSearch } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, EmptyState, FilterBar, PageHeader, Section, ErrorText } from "../../components/shared";
import { tasksApi } from "../../services/tasks";
import { preparationApi } from "../../services/preparation";
import { Plural, T, useCopy } from "../../app/copy";
import { useChosenEvents, useEventSearch, type HeldEvent } from "../events/event-search";
import { NewTaskDrawer } from "./task-form";
import { useActiveStaff } from "./task-people";
import { TaskChecklist } from "./task-checklist";
import { TaskTable } from "./task-table";
import { GenerateTasksDialog, useTaskSuggestions } from "./generate-tasks";
import { filterStateSet, MultiFilter, SavedViewsMenu, type FilterState } from "../../components/filter-row";
import { RoundCheck } from "../../components/ui/round-check";
import "./tasks.css";

// Task lists: the communal list at /tasks/all with filters and
// saved views (its rows are the shared task table), and the event
// hub's Tasks section (a checklist, task-checklist.tsx). The dashboard at /tasks is in
// task-dashboard.tsx and the new-task form in task-form.tsx. The API enforces
// who sees what; these screens only hide what a person can't use.

const filterKeys = [
  "type",
  "status",
  "assigneeId",
  "overseerId",
  "eventId",
  "due",
  "unassigned",
  "mine",
  "includeDone",
] as const;

// The filters in the URL, so dashboard links, the back button and saved views
// all show the same list. Unknown values are dropped.
function filterFrom(params: URLSearchParams): TaskFilter {
  const raw = Object.fromEntries(
    filterKeys.flatMap((key) => {
      const value = params.get(key);
      return value ? [[key, value]] : [];
    }),
  );
  const parsed = taskFilterSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

// /tasks/all: the communal list. Roles limited to their own tasks see
// those plus the open unassigned tasks.
export function TaskList() {
  const managerFilterLabel = useCopy("task-lists.task-list.manager-filter", "Manager");
  const { actor } = usePermissions();
  const [params, setParams] = useSearchParams();
  const staff = useActiveStaff();
  const events = useEventSearch();
  const anotherEvent = useCopy("tasks.task-detail.another-event", "Another Event");
  const views = useResource(["tasks", "views"], () => tasksApi.views());
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  // Everyone opens the list; roles limited to their own tasks also see the open
  // unassigned ones, which they can pick up.
  const communal = actor ? taskScope(actor) === "all" : false;
  const filter: TaskFilter = filterFrom(params);
  const key = JSON.stringify(filter);
  const chosenEvents = useChosenEvents(taskFilterValues(filter.eventId), events);
  const eventOption = (event: HeldEvent) => {
    const day = events.day(event);
    return { value: event.id, label: `${event.title}${day ? ` (${day})` : ""}` };
  };
  // The table's Search box searches every task on the server; it is
  // not part of the URL or a saved view.
  const { search, term } = usePagedSearch();
  // Soonest due first, so overdue tasks lead.
  const list = usePagedList(["tasks", "list", key, term], (cursor) =>
    tasksApi.list(filter, cursor, term, "due"),
  );
  const setFilter = (next: TaskFilter) => {
    const clean = Object.fromEntries(
      Object.entries(next).filter((entry): entry is [string, string] => !!entry[1]),
    );
    setParams(new URLSearchParams(clean), { replace: true });
  };
  // filterFrom checks the value when the URL is read back.
  const change = (field: keyof TaskFilter, value: string) =>
    setFilter({ ...filter, [field]: value || undefined } as TaskFilter);
  // Key order aside: the server may hand a saved filter back with its keys
  // in another order than the address reads them.
  const sorted = (value: TaskFilter) => JSON.stringify(Object.entries(value).filter(([, v]) => v != null && v !== "").sort(([a], [b]) => a.localeCompare(b)));
  const matchingView = views.data?.find((view) => sorted(view.filter) === sorted(filterFrom(params)));
  const changeList = (field: "type" | "status" | "overseerId" | "eventId", values: string[]) =>
    setFilter({ ...filter, [field]: values.join(",") || undefined });
  // What Clear resets; the saved views are the server's.
  const filters: FilterState = {
    value: filter,
    empty: {},
    apply: (value) => setFilter(filterFrom(new URLSearchParams(Object.entries(value).filter((entry): entry is [string, string] => Boolean(entry[1]))))),
  };
  // The same Saved views menu as Leads, still kept on the server.
  const savedViews = (
    <SavedViewsMenu views={views.data ?? []} current={matchingView?.id}
      onPick={(id) => {
        // A view saved a moment ago isn't in the list until it reloads: keep
        // the filters it was saved from.
        const view = views.data?.find((option) => option.id === id);
        if (view) setFilter(view.filter);
      }}
      onSave={async (name) => {
        setError("");
        try {
          const view = await tasksApi.saveView({ name: name.trim().slice(0, 80), filter: filterFrom(params) });
          views.reload();
          return view.id;
        } catch (err) {
          setError((err as Error).message);
        }
      }}
      onDelete={async (id) => {
        setError("");
        try {
          await tasksApi.deleteView(id);
          views.reload();
        } catch (err) {
          setError((err as Error).message);
        }
      }} />
  );
  return (
    <>
      <TrailBackLink to="/tasks">
        <T id="task-lists.task-list.tasks">← Tasks</T>
      </TrailBackLink>
      <PageHeader pageKey="tasks.all"
        title={communal ? <T id="task-lists.task-list.team-tasks">Team Tasks</T> : <T id="task-lists.task-list.all-tasks">All Tasks</T>}
        subtitle={
          communal
            ? <T id="task-lists.task-list.every-open-task-on-the">Every open task on the team. Claim one to take it on.</T>
            : <T id="task-lists.task-list.your-tasks-and-the-open">{"Your tasks and the open unassigned ones. Pick one up to take it on."}</T>
        }
      >
        <Button shortcut="new-task" onClick={() => setAdding(true)}><T id="task-lists.task-list.new-task">New Task</T></Button>
      </PageHeader>
      <ErrorText message={error} />
      <PageGrid pageKey="tasks.all">
      <Block id="list" name="Task List" h={24}>
      {/* the filters sit in the task table; its server-kept saved
          views are on the right of the filter row. */}
      <FilterBar table="tasks.all.table" state={filters} savedViews={savedViews}>
        <FilterItem id="mine" name="Whose Tasks">
          <Dropdown
            aria-label="Whose Tasks"
            value={filter.mine ?? ""}
            onChange={(e) => change("mine", e.target.value)}
          >
            <option value="">Everyone's</option>
            <option value="true">Mine</option>
          </Dropdown>
        </FilterItem>
        <FilterItem id="type" name="Type">
          <MultiFilter label="Type" value={taskFilterValues(filter.type)} onChange={(values) => changeList("type", values)}
            options={taskTypes.map((option) => ({ value: option, label: taskTypeLabels[option] }))} />
        </FilterItem>
        <FilterItem id="assignee" name="Assignee" keys={["assigneeId", "unassigned"]}>
          <MultiFilter label="Assignee"
            value={[...(filter.unassigned ? ["none"] : []), ...taskFilterValues(filter.assigneeId)]}
            onChange={(values) => setFilter({
              ...filter,
              assigneeId: values.filter((value) => value !== "none").join(",") || undefined,
              unassigned: values.includes("none") ? "true" : undefined,
            })}
            options={[{ value: "none", label: "Unassigned" }, ...staff.map((member) => ({ value: member.id, label: member.name }))]} />
        </FilterItem>
        <FilterItem id="manager" name="Manager" keys={["overseerId"]}>
          <MultiFilter label={managerFilterLabel} value={taskFilterValues(filter.overseerId)} onChange={(values) => changeList("overseerId", values)}
            options={staff.map((member) => ({ value: member.id, label: member.name }))} />
        </FilterItem>
        <FilterItem id="event" name="Event" keys={["eventId"]}>
          <MultiFilter label="Event" value={taskFilterValues(filter.eventId)} {...events.asks(eventOption)}
            onChange={(values) => { chosenEvents.keep(values); changeList("eventId", values); }}
            options={[
              // The chosen ones the list doesn't offer, such as a Canceled event.
              ...chosenEvents.held.map(({ id, event }) => (event ? eventOption(event) : { value: id, label: event === null ? anotherEvent : "…" })),
              ...events.first.map(eventOption),
            ]} />
        </FilterItem>
        <FilterItem id="due" name="Due">
          <Dropdown
            aria-label="Due"
            value={filter.due ?? ""}
            onChange={(e) => change("due", e.target.value)}
          >
            <option value="">Any Due Date</option>
            {taskDueBuckets.map((option) => (
              <option key={option} value={option}>
                {taskDueBucketLabels[option]}
              </option>
            ))}
          </Dropdown>
        </FilterItem>
        {/* None chosen: the open tasks, and the done ones with Include done. */}
        <FilterItem id="status" name="Status">
          <MultiFilter label="Status" value={taskFilterValues(filter.status)} onChange={(values) => changeList("status", values)}
            options={taskStatuses.map((option) => ({ value: option, label: taskStatusLabels[option] }))} />
        </FilterItem>
        {!filter.status && (
          <FilterItem id="include-done" name="Include Done" keys={["includeDone"]}>
            <label className="checkbox-filter">
              <RoundCheck checked={Boolean(filter.includeDone)} onChange={(e) => change("includeDone", e.target.checked ? "true" : "")} />
              <T id="task-lists.task-list.include-done">Include Done</T>
            </label>
          </FilterItem>
        )}
      </FilterBar>
      {list.error ? (
        <ErrorText message={list.error} />
      ) : !list.data || list.data.length || term || search.value || list.refreshing || filterStateSet(filters) ? (
        // The same task table as the Tasks subtab's cards (its header and
        // grey rows on the first load). With a search or a filter it stays,
        // so it says no tasks match and offers Clear filters.
        <div role="region" aria-label="Tasks">
          <TaskTable tasks={list.data ?? []} staff={staff} copyKey="tasks.all.table" onChanged={list.reload} onError={setError} paging={list} search={search} />
        </div>
      ) : (
        <EmptyState icon={ClipboardList} title={<T id="task-lists.task-list.no-tasks">No tasks yet.</T>}
          action={{ label: <T id="task-lists.task-list.new-task">New Task</T>, onClick: () => setAdding(true) }} />
      )}
      </Block>
      </PageGrid>
      {adding && (
        <NewTaskDrawer open onClose={() => setAdding(false)} onCreated={list.reload} />
      )}
    </>
  );
}

// One page holds every task of any usual event, so the card's "1 of 5 Done"
// counts them all.
const EVENT_TASKS_PAGE = 500;

// What the event's Tasks card shows: the tasks this person sees, the pull lists
// its warning reads, the staff to assign and, on an event with no tasks, the
// count of what the templates suggest. Staff load only once the event has tasks
// or someone reaches the row that adds one, so an event without them makes no
// extra request.
export function useEventTasks(event: Pick<FlowEvent, "id">) {
  const { actor, can } = usePermissions();
  const communal = actor ? taskScope(actor) === "all" : false;
  const filter: TaskFilter = {
    eventId: event.id,
    includeDone: "true",
    ...(communal ? {} : { mine: "true" as const }),
  };
  const [adding, setAdding] = useState(false);
  const list = usePagedList(["tasks", "event", event.id, communal], (cursor) => tasksApi.list(filter, cursor, undefined, "due", EVENT_TASKS_PAGE));
  const pull = useResource(["event-pull-list", event.id], () => preparationApi.pullList(event.id));
  const staff = useActiveStaff(adding || Boolean(list.data?.length));
  const suggested = useTaskSuggestions(event.id, can("tasks.write") && list.data?.length === 0);
  return { list, pull, staff, wantStaff: () => setAdding(true), suggested };
}

// What an event with no tasks shows: that it has none, how many the templates
// suggest and, where it is offered here, Generate.
export function EventTasksEmpty({ suggested, onGenerate }: {
  suggested: { count: number; templates: number } | undefined;
  onGenerate?: () => void;
}) {
  return (
    <EmptyState icon={ClipboardList}
      title={<>
        <T id="task-lists.event-tasks-section.no-tasks-yet">No tasks yet</T>
        {suggested && suggested.count > 0 && <span className="task-empty__suggested">
          <T id="task-lists.event-tasks-section.suggested-count" values={{
            tasks: <Plural id="task-lists.event-tasks-section.suggested-tasks" count={suggested.count} one="{count} suggested task" other="{count} suggested tasks" />,
            templates: <Plural id="task-lists.event-tasks-section.suggested-templates" count={suggested.templates} one="{count} template" other="{count} templates" />,
          }}>{"{tasks} from {templates} match this event."}</T>
        </span>}
      </>}
      action={onGenerate && { label: <T id="task-lists.event-tasks-section.generate-tasks">Generate Tasks</T>, onClick: onGenerate }} />
  );
}

// The event hub's Tasks section: the event's tasks, adding one, and Generate
// tasks (what the matching task templates suggest, created only once ticked).
export function EventTasksSection({ event }: { event: FlowEvent }) {
  const { can } = usePermissions();
  const { list, pull, staff, wantStaff, suggested } = useEventTasks(event);
  const tbdPullLines = pull.data?.lists.flatMap((each) => each.lines).filter((line) => line.tbd) ?? [];
  const [adding, setAdding] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const writes = can("tasks.write");
  return (
    <Section
      title={<T id="task-lists.event-tasks-section.tasks">Tasks</T>}
      action={
        <span className="task-section-actions">
          {writes && <Button variant="outline" onClick={() => setGenerating(true)}>
            <WandSparkles size={14} aria-hidden="true" /><T id="task-lists.event-tasks-section.generate">Generate</T>
          </Button>}
          <Button onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden="true" /><T id="task-lists.event-tasks-section.add-task">Add Task</T>
          </Button>
        </span>
      }
    >
      <ErrorText message={error} />
      {tbdPullLines.length > 0 && <p role="alert" className="warning-message">
        <T id="task-lists.event-tasks-section.production-list-pull-quantity-tbd">{"Production list: pull quantity TBD for "}</T>{tbdPullLines.map((line) => line.name).join(", ")}.
      </p>}
      {list.data?.filter((task) => task.type === "production" && task.status !== "done" && !task.assignees.length)
        .map((task) => <p key={task.id} role="alert" className="warning-message">
          {task.title.toLowerCase().includes("balloon arch")
            ? <T id="task-lists.event-tasks-section.who-is-building-the-balloon">Who is building the balloon arch?</T>
            : <T id="task-lists.event-tasks-section.who-is-assigned-to" values={{ title: task.title }}>{"Who is assigned to {title}?"}</T>}
        </p>)}
      {list.data?.length === 0 && !list.error && (
        <EventTasksEmpty suggested={suggested.data} onGenerate={writes ? () => setGenerating(true) : undefined} />
      )}
      {list.error ? <ErrorText message={list.error} />
        : <TaskChecklist eventId={event.id} list={list} staff={staff} onNeedStaff={wantStaff} onError={setError} />}
      {generating && (
        <GenerateTasksDialog event={event} onClose={() => setGenerating(false)}
          onCreated={() => { list.reload(); suggested.reload(); }} />
      )}
      {/* Mounted only when open: its staff and event pickers load nothing until then. */}
      {adding && (
        <NewTaskDrawer
          open
          onClose={() => setAdding(false)}
          onCreated={list.reload}
          eventId={event.id}
          eventTitle={event.title}
        />
      )}
    </Section>
  );
}
