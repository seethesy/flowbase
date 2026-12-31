import { LayoutGrid } from "lucide-react";
import { LayoutHeader } from "../../app/live-edit/layout-deletion";
import { Dropdown } from "../../components/ui/Dropdown";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { dashboardApprovalsSchema, dashboardEventsSchema, dashboardLeadsSchema, dashboardStaffSchema, dashboardTasksSchema, type DashboardTasks, type HomeDashboard } from "../../../shared/home-dashboard";
import type { TaskSummary } from "../../../shared/tasks";
import { useAuth } from "../../app/auth";
import { optimistic } from "../../app/optimistic";
import { useResource } from "../../app/useResource";
import { Button, CardPlaceholder, PageHeader, RoleText, ErrorText, confirmDialog, useLoadingHold, usePhone } from "../../components/shared";
import { usePermissions } from "../../app/permissions";
import { leadScope } from "../../../shared/policy";
import { roleLabel } from "../../services/users";
import { request } from "../../services/core";
import { tasksApi } from "../../services/tasks";
import { T, useLiveEdit } from "../../app/copy";
import { usePageLayout } from "../../app/live-edit/layout-state";
import { Block, PageGrid, type GridParts } from "../../app/live-edit/page-grid";
import { blockVisible } from "../../../shared/block-visibility";
import { adminDashboardCards, dashboardColumnsOf, isLibraryCard, layoutCards, offeredPart, withUnoffered, type DashboardLayout } from "../../../shared/dashboard-layout";
import { dashboardLayoutApi } from "../../services/dashboard-layout";
import { DashboardColumns, DashboardCustomize } from "./dashboard-columns";
import { EventLines, FirstLines, LeadLines, StaffLines, TaskLines } from "./dashboard-lists";
import { allTasksRows, showsMyTasks } from "./dashboard-tasks";
import "./dashboard.css";

// The Dashboard before its first answer: the cards this person's role gets,
// each empty, so every card shows its header and a placeholder in its own box.
const awaiting = (seesLeads: boolean): HomeDashboard => ({
  myLeads: seesLeads ? [] : null, upcomingEvents: [], workingStaff: [], myTasks: [], allTasks: [], roles: [],
  hideCompletedTasksAfterDays: 7, approvalsWaiting: null,
});
// A card's body while the Dashboard loads: lines the size of its rows.
const CardLoading = () => <CardPlaceholder variant="list" lines={5} />;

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
  const phone = usePhone();
  const admin = usePageLayout(PAGE_KEY, [], null).doc;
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
  const all = allTasksRows(data, selectedRole, showsMyTasks({ admin, own: live.editing ? null : personal.data ?? null, role, phone }));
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
          {cardBody(leadsPart.error, leadsLoading, () => <FirstLines rows={data.myLeads ?? []} all={to("/leads")}>{(rows) => <LeadLines rows={rows} to={to} />}</FirstLines>)}</section></Block>}
        <Block id="my-tasks" name="My Tasks" w={6} h={12}><section className="dashboard-card dashboard-card--my-tasks"><LayoutHeader headerKey="my-tasks.title" name="My Tasks Header"><header><h2><T id="dashboard.home.my-tasks">My Tasks</T> {!tasksLoading && <span>{data.myTasks.filter((task) => task.status !== "done").length}</span>}</h2><Link to={to("/tasks?mine=true")}><T id="dashboard.home.view-all-tasks">View All</T></Link></header></LayoutHeader>
          {cardBody(tasksPart.error, tasksLoading, () => <FirstLines rows={data.myTasks} all={to("/tasks?mine=true")}>{(rows) => <TaskLines rows={rows} showAssignee={false} toggle={(task) => void toggle(task)} to={to} />}</FirstLines>)}</section></Block>
        {data.allTasks !== null && <Block id="all-tasks" name="All Tasks" w={6} h={12}><section className="dashboard-card dashboard-card--all-tasks"><LayoutHeader headerKey="all-tasks.title" name="All Tasks Header"><header><h2><T id="dashboard.home.all-tasks">All Tasks</T> {!tasksLoading && <span>{all.filter((row) => row.task.status !== "done").length}</span>}</h2><Dropdown multiple checkboxes searchable aria-label="Filter All Tasks By Role" value={selectedRole} placeholder={<T id="dashboard.home.all-roles">All Roles</T>} onValueChange={(values) => setParams(values.length ? { role: values.join(",") } : {})}
          options={data.roles.map((value) => ({ value, label: roleLabel(value), text: roleLabel(value) }))} />
        </header></LayoutHeader>{cardBody(tasksPart.error, tasksLoading, () => <FirstLines rows={all.map((row) => row.task)} all={to("/tasks/all")}>{(rows) => <TaskLines rows={rows} toggle={(task) => void toggle(task)} pickUp={(task) => void pickUp(task)} to={to} />}</FirstLines>)}</section></Block>}
        <Block id="upcoming-events" name="Upcoming Events" w={6} h={12}><section className="dashboard-card dashboard-card--events"><LayoutHeader headerKey="upcoming-events.title" name="Upcoming Events Header"><header><h2><T id="dashboard.home.upcoming-events">Upcoming Events</T></h2><Link to={to("/events/overview")}><T id="dashboard.home.view-all-events">View All</T></Link></header></LayoutHeader>

          {cardBody(eventsPart.error, eventsLoading, () => <FirstLines rows={data.upcomingEvents} all={to("/events/overview")}>{(rows) => <EventLines rows={rows} to={to} />}</FirstLines>)}</section></Block>
        <Block id="working-staff" name="Working Staff" w={6} h={12}><section className="dashboard-card dashboard-card--staff"><LayoutHeader headerKey="working-staff.title" name="Working Staff Header"><header><h2><T id="dashboard.home.working-staff">Working Staff</T></h2><Link to={to("/staff")}><T id="dashboard.home.view-all-staff">View All</T></Link></header></LayoutHeader>
          {cardBody(staffPart.error, staffLoading, () => <FirstLines rows={data.workingStaff} all={to("/staff")}>{(rows) => <StaffLines rows={rows} to={to} />}</FirstLines>)}</section></Block>
        </PageGrid>
      </div>
  </>;
}
