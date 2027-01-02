import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { EmploymentType, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type {
  Task,
  TaskCreateManyResult,
  TaskSuggestions,
  TaskDashboard,
  TaskDashboardSection,
  TaskSummary,
  TaskTemplate,
  TaskView,
} from "../../../shared/tasks";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import { emitDueSoonTaskEvents, emitDueTaskEvents } from "../../../worker/records/tasks/tasks";

// Task lists, delegation, the dashboard and templates through
// the real API, jobs system and database.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const people = {
  admin: "c5900000-0000-4000-8000-000000000001",
  lead: "c5900000-0000-4000-8000-000000000002",
  manager: "c5900000-0000-4000-8000-000000000003",
  casey: "c5900000-0000-4000-8000-000000000004",
  pat: "c5900000-0000-4000-8000-000000000005",
  sam: "c5900000-0000-4000-8000-000000000006",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["lead", "admin", "full_time"],
  ["manager", "admin", "full_time"],
  ["casey", "staff", "full_time"],
  // Part-time: no communal list, own tasks only.
  ["pat", "staff", "part_time"],
  ["sam", "salesperson", "full_time"],
];
const signedInAs = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({
    withDb,
    resolveActor: async () => ({ userId: people[who], role: employmentType === "part_time" ? "part_time_staff" : role, employmentType }),
  });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
      env,
    );
  const send = async <T>(
    method: string,
    path: string,
    body?: unknown,
    status = method === "POST" ? 201 : 200,
  ) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (response.status === 204 ? null : await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const lead = signedInAs("lead");
const manager = signedInAs("manager");
const casey = signedInAs("casey");
const pat = signedInAs("pat");

let registry: JobRegistry;
const drain = async () => {
  for (let i = 0; i < 20; i += 1)
    if (!(await runDueJobs(db, registry, { env })).claimed) return;
};
const notificationsOf = (who: keyof typeof people) =>
  db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.userId, people[who]));
const titlesOf = async (who: keyof typeof people) =>
  (await notificationsOf(who)).map((n) => n.title).sort();

const tables = sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, task_views, task_create_requests, task_template_items, task_templates, task_comments, task_checklist_items, task_assignees, task_managers, tasks, sop_versions, sops, notifications, notification_preferences, settings, event_staff_slots, event_shifts, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs, staff_time_off, staff_usual_weeks, chat_messages, conversation_members, conversations, action_bar_pins, dashboard_layouts, users`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    directory.map(([name, role, employmentType], i) => ({
      id: people[name],
      email: `${name}@task-lists.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role: employmentType === "part_time" ? "part_time_staff" : role,
      mobile: `20255593${i}`,
      status: "active" as const,
    })),
  );
  registry = createJobRegistry({ emailProvider: () => undefined });
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const newTask = (body: Record<string, unknown>, as = admin) =>
  as.send<Task>("POST", "/api/tasks", "managerIds" in body || "overseerId" in body ? body : { ...body, managerIds: [] });
const list = (as: ReturnType<typeof signedInAs>, query = "") =>
  as.send<TaskSummary[]>("GET", `/api/tasks${query}`);
const ids = (tasks: { id: string }[]) => tasks.map((task) => task.id).sort();

const today = () => utcToBusinessTime(new Date()).date;
// An instant `days` from today at a New York wall-clock time.
const at = (days: number, time = "12:00") =>
  businessTimeToUtc(addLocalDays(today(), days), time).toISOString();
let clientId = "";
const newEvent = async (title: string, date: string, startTime = "18:00") => {
  if (!clientId)
    clientId = (
      await admin.send<Client>("POST", "/api/clients", {
        name: "Juniper & Co.",
        kind: "organization",
        contacts: [],
      })
    ).id;
  return admin.send<FlowEvent>("POST", "/api/events", {
    title,
    date,
    startTime,
    endTime: "23:00",
    clientId,
  });
};
beforeEach(() => {
  clientId = "";
});

describe("communal task list", () => {
  it("active staff without accounts may be assigned but receive no notification", async () => {
    const id = "c5900000-0000-4000-8000-000000000099";
    await db.insert(schema.users).values({ id, name: "Offline staff", email: "", mobile: "", role: "part_time_staff", status: "active", hasAccount: false });
    const task = await newTask({ title: "Prepare chairs", assigneeIds: [id] });
    expect(task.assignees.map((person) => person.id)).toEqual([id]);
    await drain();
    expect((await db.select().from(schema.notifications)).filter((notice) => notice.userId === id)).toEqual([]);
  });
  it("a manager filter finds a task with several managers", async () => {
    const task = await newTask({ title: "Check linens", managerIds: [people.manager, people.lead] });
    expect(ids(await list(manager, `?mine=true&overseerId=${people.manager}`))).toContain(task.id);
    expect(ids(await list(lead, `?mine=true&overseerId=${people.lead}`))).toContain(task.id);
    expect(ids(await list(pat, `?mine=true&overseerId=${people.pat}`))).not.toContain(task.id);
  });

  it("completion tells every active manager except the completer", async () => {
    const task = await newTask({ title: "Polish glasses", assigneeIds: [people.pat], managerIds: [people.manager, people.lead] });
    await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" });
    await drain();
    expect(await titlesOf("manager")).toContain("Task completed: Polish glasses");
    expect(await titlesOf("lead")).toContain("Task completed: Polish glasses");
    expect(await titlesOf("pat")).not.toContain("Task completed: Polish glasses");
  });

  it("deactivated managers stay on the task but stop receiving notifications", async () => {
    const task = await newTask({ title: "Count linens", assigneeIds: [people.pat], managerIds: [people.lead, people.manager] });
    await db.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, people.lead));
    await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" });
    await drain();
    expect(await titlesOf("lead")).not.toContain("Task completed: Count linens");
    expect(await titlesOf("manager")).toContain("Task completed: Count linens");
    expect((await admin.send<Task>("GET", `/api/tasks/${task.id}`)).managers.map((person) => person.id)).toContain(people.lead);
  });

  it("part-time staff see their own tasks and the open unassigned ones, not others'", async () => {
    const theirs = await newTask({ title: "Restock gloves", assigneeIds: [people.pat] });
    await newTask({ title: "Polish trays", assigneeIds: [people.casey] });
    const open = await newTask({ title: "Sweep the dock" });
    const finished = await newTask({ title: "Mop", status: "done" });
    expect(ids(await list(pat, "?type=none"))).toEqual(ids([theirs, open]));
    expect(ids(await list(pat, "?type=none&includeDone=true"))).toEqual(ids([theirs, open]));
    expect(ids(await list(pat, "?mine=true"))).toEqual([theirs.id]);
    expect(ids(await list(pat, "?unassigned=true"))).toEqual([open.id]);
    expect((await pat.call("GET", `/api/tasks/${finished.id}`)).status).toBe(404);
    expect(await list(casey)).toHaveLength(3);
  });

  it("claiming makes the user an assignee and tells nobody", async () => {
    const task = await newTask({ title: "Fold 200 napkins", overseerId: people.lead });
    await drain();
    const claimed = await casey.send<Task>("POST", `/api/tasks/${task.id}/claim`, {}, 200);
    expect(claimed.assignees).toEqual([{ id: people.casey, name: "Casey" }]);
    // Claiming again changes nothing.
    await casey.send<Task>("POST", `/api/tasks/${task.id}/claim`, {}, 200);
    await drain();
    expect(await db.select().from(schema.notifications)).toEqual([]);
    expect(await db.select().from(schema.smsOutbox).where(eq(schema.smsOutbox.userId, people.lead))).toEqual([]);
    expect(await db.select().from(schema.jobs).where(inArray(schema.jobs.type, ["event:task.claimed", "notification.email"]))).toEqual([]);
  });

  it("a viewer joins an assigned task without displacing its assignee", async () => {
    const task = await newTask({ title: "Hold the door", assigneeIds: [people.casey] });
    await drain();
    // Part-time staff can't even see it, and can't take it by id.
    expect((await pat.call("POST", `/api/tasks/${task.id}/claim`, {})).status).toBe(404);
    const taken = await manager.send<Task>("POST", `/api/tasks/${task.id}/claim`, {}, 200);
    expect(taken.assignees.map((person) => person.id).sort()).toEqual([people.casey, people.manager].sort());
    await drain();
    expect(await titlesOf("casey")).toEqual(["Task assigned: Hold the door"]);
  });

  it("part-time staff pick up an unassigned task and it joins their My tasks", async () => {
    const task = await newTask({ title: "Stack chairs", overseerId: people.lead });
    const picked = await pat.send<Task>(
      "POST",
      `/api/tasks/${task.id}/claim`,
      { unassignedOnly: true },
      200,
    );
    expect(picked.assignees).toEqual([{ id: people.pat, name: "Pat" }]);
    expect(ids(await list(pat, "?mine=true&assigneeId=" + people.pat))).toEqual([task.id]);
    await drain();
    expect(await titlesOf("lead")).toEqual([]);
  });

  it("two people may pick up together, and Drop removes only the caller", async () => {
    const task = await newTask({ title: "Carry ice" });
    const results = await Promise.all([
      manager.call("POST", `/api/tasks/${task.id}/claim`, { unassignedOnly: true }),
      casey.call("POST", `/api/tasks/${task.id}/claim`, { unassignedOnly: true }),
    ]);
    expect(results.map((response) => response.status).sort()).toEqual([200, 200]);
    expect((await admin.send<Task>("GET", `/api/tasks/${task.id}`)).assignees.map((person) => person.id).sort()).toEqual([people.manager, people.casey].sort());
    await casey.send<Task>("POST", `/api/tasks/${task.id}/drop`, {}, 200);
    expect((await admin.send<Task>("GET", `/api/tasks/${task.id}`)).assignees.map((person) => person.id)).toEqual([people.manager]);
    const history = await admin.send<{ action: string; actor: { id: string } | null }[]>("GET", `/api/tasks/${task.id}/assignments`);
    expect(history.map((entry) => entry.action).sort()).toEqual(["added", "added", "removed"]);
    expect(history.at(-1)?.actor?.id).toBe(people.casey);
  });

  it("Drop answers 204 when the caller can no longer see the task, and still drops", async () => {
    const task = await newTask({ title: "Wipe tables", assigneeIds: [people.pat, people.casey] });
    expect((await pat.call("POST", `/api/tasks/${task.id}/drop`, {})).status).toBe(204);
    expect((await admin.send<Task>("GET", `/api/tasks/${task.id}`)).assignees.map((person) => person.id)).toEqual([people.casey]);
  });

  it("refuses claims on done tasks and tasks the user can't see", async () => {
    const done = await newTask({ title: "Done already", status: "done" });
    expect((await casey.call("POST", `/api/tasks/${done.id}/claim`, {})).status).toBe(409);
    const other = await newTask({ title: "Casey's", assigneeIds: [people.casey] });
    expect((await pat.call("POST", `/api/tasks/${other.id}/claim`, {})).status).toBe(404);
  });

  it("completing a task works for the assignee and tells the overseer and creator", async () => {
    const task = await newTask(
      { title: "Wipe menus", assigneeIds: [people.pat], overseerId: people.lead },
      manager,
    );
    await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" }, 200);
    // Saving done again is not a second completion.
    await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" }, 200);
    await drain();
    expect(await titlesOf("lead")).toEqual(["Task completed: Wipe menus"]);
    expect(await titlesOf("manager")).toEqual(["Task completed: Wipe menus"]);
    expect((await notificationsOf("lead"))[0].body).toBe("Marked done by Pat.");
  });

  it("combines filters", async () => {
    const gala = await newEvent("Autumn gala", addLocalDays(today(), 10));
    const match = await newTask({
      title: "Gala centerpieces",
      type: "production",
      eventId: gala.id,
      assigneeIds: [people.casey],
      dueAt: at(3),
    });
    await newTask({ title: "Wrong type", type: "kitchen", eventId: gala.id, assigneeIds: [people.casey], dueAt: at(3) });
    await newTask({ title: "Wrong person", type: "production", eventId: gala.id, assigneeIds: [people.pat], dueAt: at(3) });
    await newTask({ title: "No event", type: "production", assigneeIds: [people.casey], dueAt: at(3) });
    await newTask({ title: "Overdue", type: "production", eventId: gala.id, assigneeIds: [people.casey], dueAt: at(-1) });
    await newTask({ title: "Done", type: "production", eventId: gala.id, assigneeIds: [people.casey], dueAt: at(3), status: "done" });
    const query = `?type=production&assigneeId=${people.casey}&eventId=${gala.id}&due=upcoming`;
    expect(ids(await list(casey, query))).toEqual([match.id]);
    expect(await list(casey, `${query}&includeDone=true`)).toHaveLength(2);
    expect((await list(casey, `?eventId=${gala.id}&due=overdue`)).map((t) => t.title)).toEqual(["Overdue"]);
    expect((await list(casey, "?unassigned=true")).length).toBe(0);
    expect((await casey.call("GET", "/api/tasks?due=someday")).status).toBe(400);
  });

  it("sort=due lists overdue first and no due date last, page by page", async () => {
    const later = await newTask({ title: "Iron tablecloths", dueAt: at(5) });
    const none = await newTask({ title: "Sort the spice shelf" });
    const overdue = await newTask({ title: "Return the van", dueAt: at(-2) });
    const soon = await newTask({ title: "Order ice", dueAt: at(1) });
    const titles = (rows: TaskSummary[]) => rows.map((task) => task.title);
    expect(titles(await list(admin, "?sort=due"))).toEqual([overdue, soon, later, none].map((task) => task.title));
    // Two at a time, the cursor carries the due order, the undated task included.
    const first = await admin.call("GET", "/api/tasks?sort=due&limit=2");
    expect(titles(await first.json() as TaskSummary[])).toEqual([overdue.title, soon.title]);
    const cursor = first.headers.get("X-Next-Cursor");
    expect(cursor).toBeTruthy();
    const second = await admin.send<TaskSummary[]>("GET", `/api/tasks?sort=due&limit=2&cursor=${encodeURIComponent(cursor!)}`);
    expect(titles(second)).toEqual([later.title, none.title]);
  });

  it("sort=due puts a date-only due after the same day's timed tasks", async () => {
    const date = addLocalDays(today(), 3);
    const dateOnly = await newTask({ title: "Write the run sheet", dueAt: at(3, "09:00"), dueHasTime: false });
    const evening = await newTask({ title: "Load the van", dueAt: at(3, "21:00") });
    const morning = await newTask({ title: "Pick up flowers", dueAt: at(3, "08:00") });
    const next = await newTask({ title: "Return linens", dueAt: at(4, "07:00") });
    expect(utcToBusinessTime(new Date(dateOnly.dueAt!)).date).toBe(date);
    const titles = (await list(admin, "?sort=due")).map((task) => task.title);
    expect(titles).toEqual([morning, evening, dateOnly, next].map((task) => task.title));
  });

  it("saves views per user", async () => {
    const view = await casey.send<TaskView>("POST", "/api/tasks/views", {
      name: "My production",
      filter: { type: "production", mine: "true", due: "today" },
    });
    expect(view).toMatchObject({
      name: "My production",
      filter: { type: "production", mine: "true", due: "today" },
    });
    await casey.send<TaskView>("POST", "/api/tasks/views", { name: "Kitchen", filter: { type: "kitchen" } });
    expect((await casey.send<TaskView[]>("GET", "/api/tasks/views")).map((v) => v.name)).toEqual([
      "My production",
      "Kitchen",
    ]);
    // Nobody else sees or deletes them.
    expect(await pat.send<TaskView[]>("GET", "/api/tasks/views")).toEqual([]);
    expect((await pat.call("POST", `/api/tasks/views/${view.id}/archive`)).status).toBe(404);
    expect(
      (await casey.call("POST", "/api/tasks/views", { name: "Bad", filter: { colour: "red" } })).status,
    ).toBe(400);
    expect((await casey.call("POST", `/api/tasks/views/${view.id}/archive`)).status).toBe(204);
    expect((await casey.send<TaskView[]>("GET", "/api/tasks/views")).map((v) => v.name)).toEqual([
      "Kitchen",
    ]);
  });
});

describe("All tasks search", () => {
  it("searches the task, its event, people, status and type, case and accent insensitive, but not priority", async () => {
    const event = await newEvent("Zoë's Garden Party", addLocalDays(today(), 5));
    const chairs = await newTask({ title: "Stack chairs", assigneeIds: [people.casey] });
    const linens = await newTask({ title: "Iron linens", eventId: event.id });
    const dessert = await newTask({ title: "Whip CRÈME brûlée", priority: "urgent" });
    const deposit = await newTask({ title: "Collect 50% deposit", managerIds: [people.manager] });
    expect(ids(await list(admin, "?search=chairs"))).toEqual([chairs.id]);
    expect(ids(await list(admin, "?search=ZOE"))).toEqual([linens.id]);
    expect(ids(await list(admin, "?search=creme%20brulee"))).toEqual([dessert.id]);
    expect(ids(await list(admin, "?search=casey"))).toEqual([chairs.id]);
    expect(ids(await list(admin, "?search=manag"))).toEqual([deposit.id]);
    expect(await list(admin, "?search=urgent")).toEqual([]);
    expect(ids(await list(admin, "?search=50%25"))).toEqual([deposit.id]);
    expect(await list(admin, "?search=nothing%20like%20this")).toEqual([]);
    // With the other filters, and never part of a saved view.
    expect(ids(await list(admin, "?search=chairs&mine=true"))).toEqual([chairs.id]);
    expect(ids(await list(admin, "?search=chairs&unassigned=true"))).toEqual([]);
  });

  it("a Salesperson's search gets only tasks their role can see", async () => {
    const sam = signedInAs("sam");
    const event = await newEvent("Marigold gala", addLocalDays(today(), 5));
    const linens = await newTask({ title: "Iron linens", eventId: event.id });
    const polish = await newTask({ title: "Polish trays", assigneeIds: [people.casey] });
    // The Admin finds the task by its event; the Salesperson, who can't open
    // that event, doesn't, though the task itself is on their list.
    expect(ids(await list(admin, "?search=marigold"))).toEqual([linens.id]);
    expect(await list(sam, "?search=marigold")).toEqual([]);
    expect(ids(await list(sam, "?search=linens"))).toEqual([linens.id]);
    // Part-time staff never find another person's task.
    expect(ids(await list(casey, "?search=polish"))).toEqual([polish.id]);
    expect(await list(pat, "?search=polish")).toEqual([]);
  });
});

describe("task delegation", () => {
  it("a delegated task shows on the assignee's and the overseer's lists", async () => {
    const task = await newTask(
      {
        title: "Iron tablecloths",
        type: "core_team",
        assigneeIds: [people.pat, people.casey],
        overseerId: people.lead,
        dueAt: at(2),
      },
      lead,
    );
    for (const who of [pat, casey]) {
      const dashboard = await who.send<TaskDashboard>("GET", "/api/tasks/dashboard");
      expect(ids(dashboard.upcoming.tasks)).toEqual([task.id]);
    }
    const forLead = await lead.send<TaskDashboard>("GET", "/api/tasks/dashboard");
    expect(ids(forLead.overseeing.tasks)).toEqual([task.id]);
    expect(forLead.upcoming.count).toBe(0);
    expect(ids(await list(lead, `?mine=true&overseerId=${people.lead}`))).toEqual([task.id]);
    // Part-time staff can't delegate to others.
    expect(
      (await pat.call("POST", "/api/tasks", { title: "Casey, do this", assigneeIds: [people.casey] })).status,
    ).toBe(403);
  });

  it("an overdue task tells the assignee and the overseer once", async () => {
    await newTask(
      { title: "Return linens", assigneeIds: [people.pat], overseerId: people.lead, dueAt: at(-1) },
      lead,
    );
    await drain();
    expect(await emitDueTaskEvents(db)).toBe(1);
    await drain();
    expect(await emitDueTaskEvents(db)).toBe(0);
    await drain();
    const overdue = (await db.select().from(schema.notifications)).filter((n) => n.type === "task_due");
    expect(overdue.map((n) => n.userId).sort()).toEqual([people.lead, people.pat].sort());
    expect(overdue[0].title).toBe("Task overdue: Return linens");
  });

  it("tells assignees when a task is due within a day, once", async () => {
    const soon = await newTask(
      { title: "Confirm florist", assigneeIds: [people.casey], overseerId: people.lead, dueAt: at(0, "23:59") },
      lead,
    );
    await newTask({ title: "Next Week", assigneeIds: [people.casey], dueAt: at(7) }, lead);
    await newTask({ title: "Nobody on it", dueAt: at(0, "23:59") }, lead);
    await drain();
    const emitted = await emitDueSoonTaskEvents(db);
    // 23:59 today may already have passed when the suite runs just before midnight.
    expect(emitted).toBe(Date.parse(soon.dueAt!) > Date.now() ? 1 : 0);
    expect(await emitDueSoonTaskEvents(db)).toBe(0);
    await drain();
    const dueSoon = (await db.select().from(schema.notifications)).filter((n) => n.type === "task_due_soon");
    expect(dueSoon.map((n) => n.userId)).toEqual(emitted ? [people.casey] : []);
  });

  it("reassigning tells both the old and the new assignees", async () => {
    const task = await newTask(
      { title: "Count chairs", assigneeIds: [people.pat], overseerId: people.lead },
      lead,
    );
    await drain();
    const moved = await lead.send<Task>("PATCH", `/api/tasks/${task.id}`, {
      assigneeIds: [people.casey],
    }, 200);
    expect(ids(moved.assignees)).toEqual([people.casey]);
    await drain();
    expect(await titlesOf("pat")).toEqual(["Task assigned: Count chairs", "Task reassigned: Count chairs"]);
    expect(await titlesOf("casey")).toEqual(["Task assigned: Count chairs"]);
    // Pat no longer sees it.
    expect((await pat.call("GET", `/api/tasks/${task.id}`)).status).toBe(404);
  });
});

describe("task dashboard", () => {
  it("sorts my tasks into overdue, today and upcoming, and counts match the lists", async () => {
    const overdue = await newTask({ title: "Late", assigneeIds: [people.casey], dueAt: at(-2) });
    const later = await newTask({ title: "Later", assigneeIds: [people.casey], dueAt: at(5) });
    const undated = await newTask({ title: "Someday", assigneeIds: [people.casey] });
    const done = await newTask({ title: "Done", assigneeIds: [people.casey], dueAt: at(-2), status: "done" });
    await newTask({ title: "Someone else's", assigneeIds: [people.pat], dueAt: at(-2) });
    const dashboard = await casey.send<TaskDashboard>("GET", "/api/tasks/dashboard");
    expect(ids(dashboard.overdue.tasks)).toEqual(expect.arrayContaining([overdue.id, done.id]));
    expect(ids(dashboard.mine.tasks)).toEqual(expect.arrayContaining([overdue.id, done.id, later.id, undated.id]));
    expect(dashboard.mine.tasks.every((task) => ["overdue", "today", "upcoming"].includes(task.dueBucket))).toBe(true);
    // Soonest due first; no due date last.
    expect(dashboard.upcoming.tasks.map((t) => t.id)).toEqual([later.id, undated.id]);
    expect(dashboard.needsDelegation).toBeNull();
    for (const due of ["overdue", "today", "upcoming"] as const) {
      const section = dashboard[due];
      const listed = await list(casey, `?mine=true&assigneeId=${people.casey}&due=${due}&includeDone=true`);
      expect(section.count, due).toBe(listed.length);
      expect(ids(section.tasks), due).toEqual(ids(listed));
    }
    const overseeing = await list(casey, `?mine=true&overseerId=${people.casey}`);
    expect(dashboard.overseeing.count).toBe(overseeing.length);
  });

  it("keeps completed tasks for the configured dashboard window", async () => {
    const recent = await newTask({ title: "Recent", assigneeIds: [people.casey], status: "done" });
    const old = await newTask({ title: "Old", assigneeIds: [people.casey], status: "done" });
    await db.update(schema.tasks).set({ completedAt: new Date(Date.now() - 8 * 86_400_000) }).where(eq(schema.tasks.id, old.id));
    await db.update(schema.tasks).set({ completedAt: new Date(Date.now() - 3 * 86_400_000) }).where(eq(schema.tasks.id, recent.id));
    const dashboard = await casey.send<TaskDashboard>("GET", "/api/tasks/dashboard");
    expect(ids(dashboard.mine.tasks)).toContain(recent.id);
    expect(ids(dashboard.mine.tasks)).not.toContain(old.id);
    expect(ids(dashboard.all.tasks)).toContain(recent.id);
    expect(ids(dashboard.all.tasks)).not.toContain(old.id);
  });

  it("lists unassigned tasks on events in the next 14 days under Needs delegation for managers", async () => {
    const soon = await newEvent("Harvest dinner", addLocalDays(today(), 5));
    const far = await newEvent("Winter ball", addLocalDays(today(), 20));
    const past = await newEvent("Last week's lunch", addLocalDays(today(), -7));
    const kitchen = await newTask({ title: "Prep 80 crab cakes", type: "kitchen", eventId: soon.id });
    const production = await newTask({ title: "Build the bar", type: "production", eventId: soon.id });
    const loose = await newTask({ title: "Order ice", dueAt: at(3) });
    await newTask({ title: "Assigned", eventId: soon.id, assigneeIds: [people.casey] });
    await newTask({ title: "Too far out", eventId: far.id });
    await newTask({ title: "Already happened", eventId: past.id });
    await newTask({ title: "Due next month", dueAt: at(30) });
    await newTask({ title: "Done", eventId: soon.id, status: "done" });
    for (const who of [admin, manager, lead]) {
      const dashboard = await who.send<TaskDashboard>("GET", "/api/tasks/dashboard");
      expect(ids(dashboard.needsDelegation!.tasks)).toEqual(
        [kitchen.id, production.id, loose.id].sort(),
      );
      expect(dashboard.needsDelegation!.count).toBe(3);
    }
    // Staff and salespeople don't get the section.
    expect((await casey.send<TaskDashboard>("GET", "/api/tasks/dashboard")).needsDelegation).toBeNull();
    // Quick-assign takes it off the list.
    await manager.send<Task>("PATCH", `/api/tasks/${kitchen.id}`, { assigneeIds: [people.casey] }, 200);
    const after = await manager.send<TaskDashboard>("GET", "/api/tasks/dashboard");
    expect(after.needsDelegation!.count).toBe(2);
    // The unassigned list holds at least what the section counts.
    const unassigned = await list(manager, "?unassigned=true");
    expect(ids(unassigned)).toEqual(expect.arrayContaining(ids(after.needsDelegation!.tasks)));
  });

  describe("All Tasks with a manager chosen", () => {
    const managed = (who: ReturnType<typeof signedInAs>, managerId: string) =>
      who.send<TaskDashboardSection>("GET", `/api/tasks/dashboard/all?managerId=${managerId}`);
    // Open tasks of one manager, the first due `from` days from today and each next
    // one an hour later; answers their ids in that order.
    const tasksOf = async (managerId: string, howMany: number, from: number) => {
      const first = new Date(at(from)).getTime();
      const rows = await db.insert(schema.tasks).values(Array.from({ length: howMany }, (_, n) => (
        { title: `Task ${n + 1}`, dueAt: new Date(first + n * 3_600_000) }))).returning({ id: schema.tasks.id, dueAt: schema.tasks.dueAt });
      await db.insert(schema.taskManagers).values(rows.map((row) => ({ taskId: row.id, userId: managerId })));
      return rows.sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime()).map((row) => row.id);
    };

    it("looks through every task, and holds the one card: the fifty due first and how many there are", async () => {
      const early = await tasksOf(people.manager, 60, 1);
      const late = await tasksOf(people.lead, 14, 10);
      const few = await managed(admin, people.lead);
      expect(Object.keys(few).sort()).toEqual(["count", "tasks"]);
      expect(few.count).toBe(14);
      expect(few.tasks.map((task) => task.id)).toEqual(late);
      expect(ids(await list(admin, `?overseerId=${people.lead}&includeDone=true`))).toEqual([...late].sort());
      const many = await managed(admin, people.manager);
      expect(many.count).toBe(60);
      expect(many.tasks.map((task) => task.id)).toEqual(early.slice(0, 50));
      expect(ids(await list(admin, `?overseerId=${people.manager}&includeDone=true`))).toEqual([...early].sort());
    });

    it("gives a person who sees only their own and unassigned tasks those alone", async () => {
      const own = await newTask({ title: "Pat's", assigneeIds: [people.pat], managerIds: [people.manager] });
      const free = await newTask({ title: "Nobody's", managerIds: [people.manager] });
      const other = await newTask({ title: "Casey's", assigneeIds: [people.casey], managerIds: [people.manager] });
      await newTask({ title: "Pat's for another manager", assigneeIds: [people.pat], managerIds: [people.lead] });
      expect(ids((await managed(pat, people.manager)).tasks)).toEqual([own.id, free.id].sort());
      expect((await managed(pat, people.manager)).count).toBe(2);
      expect(ids((await managed(admin, people.manager)).tasks)).toEqual([own.id, free.id, other.id].sort());
    });

    it("leaves out a task completed longer ago than the setting allows, which Team Tasks still lists", async () => {
      const completed = async (title: string, days: number) => {
        const task = await newTask({ title, managerIds: [people.lead], status: "done" });
        await db.update(schema.tasks).set({ completedAt: new Date(Date.now() - days * 86_400_000) }).where(eq(schema.tasks.id, task.id));
        return task.id;
      };
      const yesterday = await completed("Yesterday's", 1);
      const old = await completed("Last week's", 8);
      expect((await managed(admin, people.lead)).tasks.map((task) => task.id)).toEqual([yesterday]);
      expect(ids(await list(admin, `?overseerId=${people.lead}&includeDone=true`))).toEqual([yesterday, old].sort());
    });

    it("has no tasks for an id that names nobody", async () => {
      await newTask({ title: "Count the chairs", managerIds: [people.lead] });
      for (const nobody of ["nobody", "", `${people.lead},${people.manager}`, "c5900000-0000-4000-8000-0000000000ff"])
        expect(await managed(admin, nobody), nobody).toEqual({ count: 0, tasks: [] });
    });
  });
});

const balloonArch = {
  name: "Balloon arch (Large)",
  autoAdd: "all",
  sopUrl: "https://docs.example/sop/balloon-arch",
  items: [
    { title: "Order balloons", type: "production", offsetDays: -14, time: null, position: "Production Lead" },
    { title: "Inflate and build the frame", type: "production", offsetDays: -1, time: "16:00" },
    { title: "Install the arch", type: "production", offsetDays: 0, time: "10:00" },
  ],
};

// Generate tasks: an event's suggestions, then the ticked ones created
// together, as the event page sends them.
const suggestions = (as: ReturnType<typeof signedInAs>, eventId: string) =>
  as.send<TaskSuggestions>("GET", `/api/tasks/suggestions?eventId=${eventId}`);
const generate = async (eventId: string) => {
  const found = await suggestions(manager, eventId);
  return manager.send<TaskCreateManyResult>("POST", "/api/tasks/many", {
    requestId: crypto.randomUUID(),
    rows: found.groups.flatMap((group) => group.suggestions).map((each) => ({
      title: each.title, notes: each.notes, dueAt: each.dueAt, assigneeIds: each.assignees.map((person) => person.id),
      eventId, templateItemId: each.templateItemId,
    })),
  }, 200);
};

describe("task templates", () => {
  it("carries a library SOP into tasks created from a template", async () => {
    const sop = await manager.send<{ id: string }>("POST", "/api/sops", {
      title: "Load vehicles", category: "Production", content: { type: "doc", content: [{ type: "paragraph" }] },
    });
    await manager.send<TaskTemplate>("POST", "/api/tasks/templates", {
      ...balloonArch, sopId: sop.id,
    });
    const wedding = await newEvent("Garden wedding", "2026-09-17", "18:00");
    const applied = await generate(wedding.id);
    expect(applied.created).toHaveLength(3);
    expect(applied.created.every((task) => task.sopId === sop.id)).toBe(true);
    const task = await manager.send<Task>("GET", `/api/tasks/${applied.created[0].id}`);
    expect(task.sopId).toBe(sop.id);
  });
  it("lets managers keep templates and everyone read them", async () => {
    expect((await casey.call("POST", "/api/tasks/templates", balloonArch)).status).toBe(403);
    const template = await manager.send<TaskTemplate>("POST", "/api/tasks/templates", balloonArch);
    expect(template.items.map((item) => [item.title, item.offsetDays, item.time, item.position])).toEqual([
      ["Order balloons", -14, null, "Production Lead"],
      ["Inflate and build the frame", -1, "16:00", null],
      ["Install the arch", 0, "10:00", null],
    ]);
    expect((await casey.send<TaskTemplate[]>("GET", "/api/tasks/templates")).map((t) => t.name)).toEqual([
      "Balloon arch (Large)",
    ]);
    expect((await lead.call("POST", "/api/tasks/templates", balloonArch)).status).toBe(409);
    expect(
      (await lead.call("POST", "/api/tasks/templates", { ...balloonArch, name: "Bad", sopUrl: "javascript:alert(1)" })).status,
    ).toBe(400);
    expect(
      (await lead.call("POST", "/api/tasks/templates", { ...balloonArch, name: "Bad", items: [{ title: "x", offsetDays: 0, time: "25:00" }] })).status,
    ).toBe(400);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, template.id));
    expect(audit).toMatchObject({ entityType: "task_template", action: "create" });
  });

  it("suggests Balloon arch (Large) for an event on 9/17 with the right due dates, and creates them so", async () => {
    await manager.send<TaskTemplate>("POST", "/api/tasks/templates", balloonArch);
    const wedding = await newEvent("Garden wedding", "2026-09-17", "18:00");
    const result = await generate(wedding.id);
    expect(result.skipped).toEqual([]);
    expect(
      result.created.map((task) => [task.title, task.dueAt, task.eventId, task.position, task.assignees]),
    ).toEqual([
      // T-14 days at the event's start time (EDT, UTC-4).
      ["Order balloons", "2026-09-03T22:00:00.000Z", wedding.id, "Production Lead", []],
      // The day before at 4:00 PM.
      ["Inflate and build the frame", "2026-09-16T20:00:00.000Z", wedding.id, null, []],
      ["Install the arch", "2026-09-17T14:00:00.000Z", wedding.id, null, []],
    ]);
    const task = await manager.send<Task>("GET", `/api/tasks/${result.created[0].id}`);
    expect(task).toMatchObject({ type: "production", notes: `SOP: ${balloonArch.sopUrl}` });
  });

  it("suggests nothing that exists, even archived, and only what's new", async () => {
    const template = await manager.send<TaskTemplate>("POST", "/api/tasks/templates", balloonArch);
    const wedding = await newEvent("Garden wedding", "2026-09-17");
    const first = await generate(wedding.id);
    expect(first.created).toHaveLength(3);
    expect((await suggestions(manager, wedding.id)).count).toBe(0);
    // Someone removed a task they didn't need: it isn't suggested again.
    await manager.call("POST", `/api/tasks/${first.created[2].id}/archive`);
    expect((await suggestions(manager, wedding.id)).count).toBe(0);
    // A task added to the template is the only one suggested.
    await manager.send<TaskTemplate>(
      "PUT",
      `/api/tasks/templates/${template.id}`,
      {
        ...balloonArch,
        items: [
          ...template.items,
          { title: "Pack the pump", type: "prep", offsetDays: -1, time: "08:00" },
        ],
      },
      200,
    );
    const added = await generate(wedding.id);
    expect(added.created.map((task) => [task.title, task.type])).toEqual([["Pack the pump", "prep"]]);
    const onEvent = await db.select().from(schema.tasks).where(eq(schema.tasks.eventId, wedding.id));
    expect(onEvent).toHaveLength(4);
    // Another event gets its own set.
    const brunch = await newEvent("Sunday brunch", "2026-09-20", "10:00");
    expect((await generate(brunch.id)).created).toHaveLength(4);
  });

  it("suggests only to people who can open the event, and nothing from an archived template", async () => {
    const template = await manager.send<TaskTemplate>("POST", "/api/tasks/templates", balloonArch);
    const wedding = await newEvent("Garden wedding", "2026-09-17");
    // A full-time staff member isn't on this event's roster.
    expect((await casey.call("GET", `/api/tasks/suggestions?eventId=${wedding.id}`)).status).toBe(404);
    await manager.send(
      "POST",
      `/api/tasks/templates/${template.id}/archive`,
      undefined,
      204,
    );
    expect((await suggestions(manager, wedding.id)).count).toBe(0);
  });
});
