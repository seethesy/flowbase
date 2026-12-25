import { CalendarDays, ClipboardList, LayoutGrid, UserPlus, Users, type LucideIcon } from "lucide-react";
import { LayoutHeader } from "../../app/live-edit/layout-deletion";
import { Dropdown } from "../../components/ui/Dropdown";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { dashboardApprovalsSchema, dashboardEventsSchema, dashboardLeadsSchema, dashboardStaffSchema, dashboardTasksSchema, type DashboardTasks, type HomeDashboard } from "../../../shared/home-dashboard";
import type { Role } from "../../../shared/access";
import { leadPath } from "../../../shared/leads";
import { taskRowState, type TaskSummary } from "../../../shared/tasks";
import { useAuth } from "../../app/auth";
import { optimistic } from "../../app/optimistic";
import { useResource } from "../../app/useResource";
import { Button, CardPlaceholder, EmptyState, PageHeader, RoleText, ErrorText, RecordBubble, confirmDialog, useLoadingHold } from "../../components/shared";
import { usePermissions } from "../../app/permissions";
import { leadScope } from "../../../shared/policy";
import { WarningTriangle } from "../events/record-warnings";
import { RoundCheck } from "../../components/ui/round-check";
import { StatusPill } from "../../components/ui/status-pill";
import { roleLabel } from "../../services/users";
import { request } from "../../services/core";
import { tasksApi } from "../../services/tasks";
import { T, useLiveEdit } from "../../app/copy";
import { Block, PageGrid, type GridParts } from "../../app/live-edit/page-grid";
import { blockVisible } from "../../../shared/block-visibility";
import { adminDashboardCards, dashboardColumnsOf, isLibraryCard, layoutCards, offeredPart, withUnoffered, type DashboardLayout } from "../../../shared/dashboard-layout";
import { dashboardLayoutApi } from "../../services/dashboard-layout";
import { DashboardColumns, DashboardCustomize } from "./dashboard-columns";
import "./dashboard.css";
import { formatBusinessDate, formatBusinessInstant } from "../../../shared/time";

const day = (value: string | null) => value ? formatBusinessDate(value) : "—";
const time = formatBusinessInstant;

// A card with no rows says so in one line.
// The Dashboard before its first answer: the cards this person's role gets,
// each empty, so every card shows its header and a placeholder in its own box.
const awaiting = (seesLeads: boolean): HomeDashboard => ({
  myLeads: seesLeads ? [] : null, upcomingEvents: [], workingStaff: [], myTasks: [], allTasks: [], roles: [],
  hideCompletedTasksAfterDays: 7, approvalsWaiting: null,
});
// A card's body while the Dashboard loads: lines the size of its rows.
const CardLoading = () => <CardPlaceholder variant="list" lines={5} />;

const Empty = ({ icon, children }: { icon: LucideIcon; children: ReactNode }) => <EmptyState icon={icon} title={children} />;

function TaskRows({ rows, toggle, href, eventHref, pickUp, showAssignee = true }: { rows: TaskSummary[]; toggle: (task: TaskSummary) => void; href: (id: string) => string; eventHref: (id: string) => string; pickUp?: (task: TaskSummary) => void; showAssignee?: boolean }) {
  const now = new Date();
  if (!rows.length) return <Empty icon={ClipboardList}><T id="dashboard.home.no-tasks">No tasks here.</T></Empty>;
  return <ul className="dashboard-task-list">{rows.map((task) => <li key={task.id} className={task.status === "done" ? "completed" : ""}>
    <RoundCheck aria-label={`${task.status === "done" ? "Reopen" : "Complete"} ${task.title}`} checked={task.status === "done"} onChange={() => toggle(task)} />
    <span><RecordBubble kind="task" id={task.id} to={href(task.id)}>{task.title}</RecordBubble><small>{showAssignee && <>{task.assignees.map((person) => person.name).join(", ") || <T id="dashboard.home.unassigned">Unassigned</T>} · </>}{task.eventTitle && task.eventId ? <RecordBubble kind="event" id={task.eventId} to={eventHref(task.eventId)}>{task.eventTitle}</RecordBubble> : task.eventTitle ?? <T id="dashboard.home.no-event">No event</T>}</small></span>
    {pickUp && task.status !== "done" && task.assignees.length === 0 && <Button variant="outline" aria-label={`Pick Up ${task.title}`} onClick={() => pickUp(task)}><T id="dashboard.home.pick-up">Pick Up</T></Button>}
    {/* an overdue task says so, in the warning colour. */}
    {taskRowState(task, now) === "overdue"
      ? <time className="dashboard-task-due--overdue"><T id="dashboard.home.overdue">Overdue</T> · {day(task.dueAt)}</time>
      : <time>{day(task.dueAt)}</time>}
  </li>)}</ul>;
}

const PAGE_KEY = "dashboard.home";
// Every card the Dashboard's code has, shown or not this time.
const CARD_IDS = ["approvals", "my-leads", "my-tasks", "all-tasks", "upcoming-events", "working-staff"];

// The Dashboard's own arrangement with no saved Admin layout
// (dashboard.css), as columns: Waiting for your approval on top of the first.
function codeColumns(cards: readonly string[], hasLeads: boolean, hasAll: boolean): string[][] {
  const [left, right] = hasLeads
    ? hasAll ? [["my-leads", "upcoming-events", "working-staff"], ["my-tasks", "all-tasks"]] : [["my-leads", "upcoming-events"], ["my-tasks", "working-staff"]]
    : hasAll ? [["my-tasks", "all-tasks"], ["upcoming-events", "working-staff"]] : [["my-tasks", "working-staff"], ["upcoming-events"]];
  const placed = new Set(["approvals", ...left, ...right]);
  return [["approvals", ...left, ...cards.filter((id) => !placed.has(id))], right];
}

export function Dashboard() {
  const role = useAuth()?.user.role;
  const live = useLiveEdit();
  // The person's own arrangement (null: the Admin's layout) and Customize.
  const personal = useResource(["home", "dashboard-layout"], () => dashboardLayoutApi.get());
  const [customizing, setCustomizing] = useState(false);
  // The cards of other pages, asked for only to add one or to draw one.
  const library = useResource(["home", "dashboard-cards"], () => dashboardLayoutApi.cards(),
    { enabled: customizing || Boolean(personal.data && layoutCards(personal.data).some(isLibraryCard)) });
  const libraryIds = library.data && new Set(library.data.map((card) => card.id));
  const [saving, setSaving] = useState(false);
  const [customizeError, setCustomizeError] = useState("");
  const leaveCustomize = () => { setCustomizing(false); setCustomizeError(""); };
  const [params, setParams] = useSearchParams();
  const selectedRole = (params.get("role") ?? "").split(",").filter(Boolean);
  // Each built-in card loads its own part, so each fills as soon as its data is in.
  const leadsPart = useResource(["home", "dashboard", role, "leads"], () => request(dashboardLeadsSchema, "/api/home/dashboard/leads"));
  const tasksKey = ["home", "dashboard", role, "tasks"];
  const tasksPart = useResource(tasksKey, () => request(dashboardTasksSchema, "/api/home/dashboard/tasks"));
  const eventsPart = useResource(["home", "dashboard", role, "events"], () => request(dashboardEventsSchema, "/api/home/dashboard/events"));
  const staffPart = useResource(["home", "dashboard", role, "staff"], () => request(dashboardStaffSchema, "/api/home/dashboard/staff"));
  const approvalsPart = useResource(["home", "dashboard", role, "approvals"], () => request(dashboardApprovalsSchema, "/api/home/dashboard/approvals"));
  const [error, setError] = useState("");
  const to = (path: string) => `${path}${path.includes("?") ? "&" : "?"}fromDashboard=1${selectedRole.length ? `&dashboardRole=${encodeURIComponent(selectedRole.join(","))}` : ""}`;
  const toggle = async (task: TaskSummary) => {
    const status = task.status === "done" ? "todo" : "done";
    const completedAt = status === "done" ? new Date().toISOString() : null;
    const updated = (row: TaskSummary): TaskSummary => row.id === task.id ? { ...row, status, completedAt } : row;
    setError("");
    try {
      await optimistic({
        queries: { queryKey: tasksKey, exact: true },
        apply: (data) => {
          const now = data as DashboardTasks;
          return { ...now, myTasks: now.myTasks.map(updated), allTasks: now.allTasks?.map((row) => ({ ...row, task: updated(row.task) })) ?? null };
        },
        save: () => tasksApi.updateSummary(task.id, { status }),
        queue: `task:${task.id}`,
      });
    } catch (cause) { setError((cause as Error).message); }
  };
  // Anyone can pick up an unassigned task; it then shows under My Tasks.
  const pickUp = async (task: TaskSummary) => {
    setError("");
    try { await tasksApi.claim(task.id, { unassignedOnly: true }); }
    catch (cause) { setError((cause as Error).message); }
    tasksPart.reload();
  };
  const { actor } = usePermissions();
  // The person's own layout waits for its first load (a failed load
  // shows the Admin's layout).
  const ownLoading = personal.data === undefined && !personal.error;
  // Until its part and the layout answer, a card shows its header over a
  // placeholder; each card fills on its own.
  const leadsLoading = useLoadingHold((!leadsPart.data || ownLoading) && !leadsPart.error);
  const tasksLoading = useLoadingHold((!tasksPart.data || ownLoading) && !tasksPart.error);
  const eventsLoading = useLoadingHold((!eventsPart.data || ownLoading) && !eventsPart.error);
  const staffLoading = useLoadingHold((!staffPart.data || ownLoading) && !staffPart.error);
  const loading = ownLoading || leadsLoading || tasksLoading || eventsLoading || staffLoading;
  const waiting = awaiting(Boolean(actor && leadScope(actor) !== "none"));
  const data: HomeDashboard = {
    ...waiting,
    ...(!leadsLoading && leadsPart.data),
    ...(!tasksLoading && tasksPart.data),
    ...(!eventsLoading && eventsPart.data),
    ...(!staffLoading && staffPart.data),
    ...(!ownLoading && approvalsPart.data),
  };
  // A card's body: its error, its placeholder while it loads, then its rows.
  const cardBody = (failed: string | null | undefined, busy: boolean, content: () => ReactNode) =>
    failed ? <ErrorText message={failed} /> : busy ? <CardLoading /> : content();
  const all = data?.allTasks?.filter((row) => !selectedRole.length || selectedRole.some((value) => row.assigneeRoles.includes(value as Role))) ?? [];
  const save = async (layout: DashboardLayout) => {
    setSaving(true);
    setCustomizeError("");
    try {
      personal.replace(await dashboardLayoutApi.save(layout));
      leaveCustomize();
    } catch (cause) {
      setCustomizeError((cause as Error).message);
      // A card may have gone since the list loaded.
      if (layoutCards(layout).some(isLibraryCard)) library.reload();
    }
    finally { setSaving(false); }
  };
  const reset = async () => {
    const ok = await confirmDialog({
      title: <T id="dashboard.home.customize.reset-title">Reset your Dashboard?</T>,
      body: <T id="dashboard.home.customize.reset-body">Your Dashboard goes back to the layout everyone else sees.</T>,
      confirmLabel: <T id="dashboard.home.customize.reset-confirm">Reset</T>,
    });
    if (!ok) return;
    setSaving(true);
    setCustomizeError("");
    try {
      await dashboardLayoutApi.reset();
      personal.replace(null);
      leaveCustomize();
    } catch (cause) { setCustomizeError((cause as Error).message); }
    finally { setSaving(false); }
  };
  // The cards as this person arranged them, or Customize. Only cards
  // their role sees (and the code drew this time) are drawn or offered; the
  // others keep their places when they save.
  const shelf = { cards: library.data ?? null, error: library.error ?? null };
  const arrange = (parts: GridParts) => {
    const offered = (id: string) => {
      // Another page's card, until the list says this person can't use it.
      if (isLibraryCard(id)) return !libraryIds || libraryIds.has(id);
      const block = parts.doc.blocks.find((each) => each.id === id);
      return Boolean(block && blockVisible(PAGE_KEY, block, parts.role) && (block.kind !== "builtin" || parts.content.has(id)));
    };
    const cards = adminDashboardCards(parts.saved ? parts.doc : null, CARD_IDS);
    const base: DashboardLayout = personal.data ?? {
      columns: parts.saved ? dashboardColumnsOf(parts.doc, cards) : codeColumns(cards, data?.myLeads !== null, data?.allTasks !== null),
      hidden: [],
    };
    if (customizing)
      return <DashboardCustomize pageKey={PAGE_KEY} parts={parts} start={offeredPart(base, offered)} library={shelf} offered={offered} saving={saving} error={customizeError}
        onDone={(layout) => void save(offeredPart(withUnoffered(layout, base, offered), (id) => !isLibraryCard(id) || offered(id)))} onCancel={leaveCustomize} onReset={() => void reset()} />;
    return <DashboardColumns pageKey={PAGE_KEY} parts={parts} layout={offeredPart(base, offered)} library={shelf} />;
  };
  const own = !live.editing && (customizing || Boolean(personal.data));
  return <>
    <PageHeader pageKey="dashboard.home" title={<T id="dashboard.home.title">Dashboard</T>} subtitle={role ? <RoleText role={role} /> : ""}>
      {!customizing && <Button variant="outline" onClick={() => setCustomizing(true)} disabled={loading}><LayoutGrid size={16} aria-hidden="true" /><T id="dashboard.home.customize">Customize</T></Button>}
    </PageHeader>
    {error && <p role="alert">{error}</p>}
    <div className={`dashboard-cards ${data.myLeads === null ? "dashboard-cards--no-leads" : ""} ${data.allTasks === null ? "dashboard-cards--no-all" : ""}`}>
        <PageGrid pageKey="dashboard.home" arrange={own ? arrange : undefined}>
        {/* approvers see how many requests wait for them, linking to Inventory › Order › Approvals. */}
        {!!data.approvalsWaiting && <Block id="approvals" name="Waiting for Your Approval" w={12} h={4}><section className="dashboard-card dashboard-card--approvals" aria-label="Waiting for Your Approval"><LayoutHeader headerKey="approvals.title" name="Waiting for Your Approval Header"><header><h2><T id="dashboard.home.waiting-for-your-approval">Waiting for Your Approval</T> <span data-testid="approvals-waiting">{data.approvalsWaiting}</span></h2><Link to={to("/inventory/order/approvals")}><T id="dashboard.home.review-approvals">Review</T></Link></header></LayoutHeader>
          <p className="muted"><T id="dashboard.home.approvals-hint">Order lists and profile changes that need your decision.</T></p></section></Block>}
        {data.myLeads !== null && <Block id="my-leads" name="My Leads" w={6} h={12}><section className="dashboard-card dashboard-card--leads"><LayoutHeader headerKey="my-leads.title" name="My Leads Header"><header><h2><T id="dashboard.home.my-leads">My Leads</T> {!leadsLoading && <span>{data.myLeads.length}</span>}</h2><Link to={to("/leads")}><T id="dashboard.home.view-all-leads">View All</T></Link></header></LayoutHeader>
          {cardBody(leadsPart.error, leadsLoading, () => <div className="dashboard-card__scroll"><table className="dashboard-leads"><thead><tr><th className="lead-warning-cell"><span className="sr-only"><T id="dashboard.home.warnings">Warnings</T></span></th><th><T id="dashboard.home.client">Client</T></th><th><T id="dashboard.home.event">Event</T></th><th><T id="dashboard.home.date">Date</T></th><th><T id="dashboard.home.status">Status</T></th></tr></thead><tbody>{(data.myLeads ?? []).map((lead) => <tr key={lead.id} className={lead.warnings?.length ? "lead-needs-review" : undefined}>
            {/* the Leads table's rules: a triangle and a yellow row for a
                warning, the client as a bubble, else the person as a link, else nothing. */}
            <td className="lead-warning-cell">{!!lead.warnings?.length && <WarningTriangle warnings={lead.warnings}
              footer={<T id="dashboard.home.open-to-dismiss">Open the record to dismiss.</T>} />}</td>
            <td>{lead.clientId ? <RecordBubble kind="client" id={lead.clientId}>{lead.client}</RecordBubble>
              : lead.client ? <RecordBubble kind="lead" id={lead.id} to={to(leadPath(lead.id, lead.eventId))}>{lead.client}</RecordBubble> : null}</td><td>{lead.event && lead.eventId ? <RecordBubble kind="event" id={lead.eventId} to={to(`/events/${lead.eventId}`)}>{lead.event}</RecordBubble> : lead.event || "—"}</td><td>{day(lead.date)}</td><td><StatusPill status={lead.status} /></td>
          </tr>)}</tbody></table>{!data.myLeads?.length && <Empty icon={UserPlus}><T id="dashboard.home.no-leads">No open leads assigned to you.</T></Empty>}</div>)}</section></Block>}
        <Block id="my-tasks" name="My Tasks" w={6} h={12}><section className="dashboard-card dashboard-card--my-tasks"><LayoutHeader headerKey="my-tasks.title" name="My Tasks Header"><header><h2><T id="dashboard.home.my-tasks">My Tasks</T> {!tasksLoading && <span>{data.myTasks.filter((task) => task.status !== "done").length}</span>}</h2><Link to={to("/tasks?mine=true")}><T id="dashboard.home.view-all-tasks">View All</T></Link></header></LayoutHeader>
          {cardBody(tasksPart.error, tasksLoading, () => <div className="dashboard-card__scroll"><TaskRows rows={data.myTasks} showAssignee={false} toggle={(task) => void toggle(task)} href={(id) => to(`/tasks/${id}`)} eventHref={(id) => to(`/events/${id}`)} /></div>)}</section></Block>
        {data.allTasks !== null && <Block id="all-tasks" name="All Tasks" w={6} h={12}><section className="dashboard-card dashboard-card--all-tasks"><LayoutHeader headerKey="all-tasks.title" name="All Tasks Header"><header><h2><T id="dashboard.home.all-tasks">All Tasks</T> {!tasksLoading && <span>{all.filter((row) => row.task.status !== "done").length}</span>}</h2><Dropdown multiple checkboxes searchable aria-label="Filter All Tasks By Role" value={selectedRole} placeholder={<T id="dashboard.home.all-roles">All Roles</T>} onValueChange={(values) => setParams(values.length ? { role: values.join(",") } : {})}
          options={data.roles.map((value) => ({ value, label: roleLabel(value), text: roleLabel(value) }))} />
        </header></LayoutHeader>{cardBody(tasksPart.error, tasksLoading, () => <div className="dashboard-card__scroll"><TaskRows rows={all.map((row) => row.task)} toggle={(task) => void toggle(task)} pickUp={(task) => void pickUp(task)} href={(id) => to(`/tasks/${id}`)} eventHref={(id) => to(`/events/${id}`)} /></div>)}</section></Block>}
        <Block id="upcoming-events" name="Upcoming Events" w={6} h={12}><section className="dashboard-card dashboard-card--events"><LayoutHeader headerKey="upcoming-events.title" name="Upcoming Events Header"><header><h2><T id="dashboard.home.upcoming-events">Upcoming Events</T></h2><Link to={to("/events/overview")}><T id="dashboard.home.view-all-events">View All</T></Link></header></LayoutHeader>

          {cardBody(eventsPart.error, eventsLoading, () => <div className="dashboard-card__scroll"><table><thead><tr><th><T id="dashboard.home.event-date">Date</T></th><th><T id="dashboard.home.event-name">Event</T></th><th><T id="dashboard.home.venue">Venue</T></th><th><T id="dashboard.home.guests">Guests</T></th></tr></thead><tbody>{data.upcomingEvents.map((event) => <tr key={event.id}>
            <td>{day(event.date)}</td><td><RecordBubble kind="event" id={event.id} to={to(`/events/${event.id}`)}>{event.event}</RecordBubble></td><td>{event.venue ?? "—"}</td><td>{event.guests ?? "—"}</td>
          </tr>)}</tbody></table>{!data.upcomingEvents.length && <Empty icon={CalendarDays}><T id="dashboard.home.no-upcoming-events">No upcoming events.</T></Empty>}</div>)}</section></Block>
        <Block id="working-staff" name="Working Staff" w={6} h={12}><section className="dashboard-card dashboard-card--staff"><LayoutHeader headerKey="working-staff.title" name="Working Staff Header"><header><h2><T id="dashboard.home.working-staff">Working Staff</T></h2><Link to={to("/staff")}><T id="dashboard.home.view-all-staff">View All</T></Link></header></LayoutHeader>
          {cardBody(staffPart.error, staffLoading, () => <div className="dashboard-card__scroll"><table><thead><tr><th><T id="dashboard.home.staff-name">Name</T></th><th><T id="dashboard.home.position">Position</T></th><th><T id="dashboard.home.since">Since</T></th></tr></thead><tbody>{data.workingStaff.map((person, index) => <tr key={`${person.id}:${index}`}>
            <td><RecordBubble kind="person" id={person.id} to={to(`/staff/${person.id}`)}>{person.name}</RecordBubble></td><td>{person.position}</td><td>{time(person.since)}</td>
          </tr>)}</tbody></table>{!data.workingStaff.length && <Empty icon={Users}><T id="dashboard.home.no-working-staff">No one is working right now.</T></Empty>}</div>)}</section></Block>
        </PageGrid>
      </div>
  </>;
}
