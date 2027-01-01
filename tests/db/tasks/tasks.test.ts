import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, asc, eq, like, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { Task, TaskDashboard, TaskInput, TaskSummary } from "../../../shared/tasks";
import { completion } from "../../../shared/tasks";
import { createTask, emitDueTaskEvents, updateTask } from "../../../worker/records/tasks/tasks";
import { defaultBusinessDefaults } from "../../../shared/settings";
import { updateSetting } from "../../../worker/records/settings/settings";

// Task engine through the real API and database: one task model for
// every module, the service API, status rules, and auditing with
// task.assigned on assignee changes.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c5800000-0000-4000-8000-000000000001",
  lead: "c5800000-0000-4000-8000-000000000002",
  sam: "c5800000-0000-4000-8000-000000000003",
  pat: "c5800000-0000-4000-8000-000000000004",
  casey: "c5800000-0000-4000-8000-000000000005",
  gone: "c5800000-0000-4000-8000-000000000006",
  alex: "c5800000-0000-4000-8000-000000000007",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["lead", "admin", "full_time"],
  ["sam", "salesperson", "full_time"],
  // Part-time: sees only their own tasks and can't assign others.
  ["pat", "staff", "part_time"],
  ["casey", "staff", "full_time"],
  ["gone", "staff", "full_time"],
  ["alex", "staff", "part_time"],
];
const actorOf = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  return { userId: people[who], role: employmentType === "part_time" ? "part_time_staff" : role, employmentType };
};
const signedInAs = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => actorOf(who) });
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
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const lead = signedInAs("lead");
const sam = signedInAs("sam");
const pat = signedInAs("pat");
const casey = signedInAs("casey");
const alex = signedInAs("alex");

const tables = sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, task_comments, task_checklist_items, task_assignees, task_managers, tasks, notifications, notification_preferences, settings, event_staff_slots, event_shifts, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs, staff_time_off, staff_usual_weeks, chat_messages, conversation_members, conversations, action_bar_pins, dashboard_layouts, users`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    directory.map(([name, role, employmentType], i) => ({
      id: people[name],
      email: `${name}@tasks.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role: employmentType === "part_time" ? "part_time_staff" : role,
      mobile: `20255591${i}`,
      status: name === "gone" ? ("deactivated" as const) : ("active" as const),
    })),
  );
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const newTask = (input: TaskInput, as = admin) =>
  as.send<Task>("POST", "/api/tasks", "managerIds" in input || "overseerId" in input ? input : { ...input, managerIds: [] });
const assignedEvents = () =>
  db
    .select()
    .from(schema.jobs)
    .where(eq(schema.jobs.type, "event:task.assigned"));

describe("service API", () => {
  it("rejects a non-Admin manager; a new task's Notes are its first Company note, which a save of the task leaves alone", async () => {
    expect((await admin.call("POST", "/api/tasks", { title: "Invalid manager", managerIds: [people.casey] })).status).toBe(400);
    const task = await newTask({ title: "Prepare room", description: "Follow the setup plan", notes: "Bring spare linens", assigneeIds: [people.pat], managerIds: [people.lead] });
    expect(task.notes).toBe("Bring spare linens");
    const notes = await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.taskId, task.id));
    expect(notes.map((note) => [note.title, note.space, note.source])).toEqual([["Task notes", "company", `task:${task.id}`]]);
    // Notes are no field of a task's save: they are changed through the notes.
    expect((await admin.call("PATCH", `/api/tasks/${task.id}`, { notes: "Overwritten" })).status).toBe(400);
    const edited = await admin.send<Task>("PATCH", `/api/tasks/${task.id}`, { description: "Follow the new plan" }, 200);
    expect(edited.description).toBe("Follow the new plan");
    expect(edited.notes).toBe("Bring spare linens");
    expect((await pat.send<Task>("GET", `/api/tasks/${task.id}`)).notes).toBe("Bring spare linens");
    // A task with no notes makes no note.
    const bare = await newTask({ title: "Stack chairs" });
    expect(bare.notes).toBe("");
    expect(await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.taskId, bare.id))).toEqual([]);
  });

  // Salesperson (and Technical, Sales Manager, Marketing) accounts
  // may manage tasks; a "needs approval" task its assignee finishes waits for a
  // manager, who approves it into done.
  it("a needs-approval task waits for its manager", async () => {
    const task = await newTask({ title: "Polish the urns", assigneeIds: [people.casey], managerIds: [people.sam], needsApproval: true });
    expect(task.needsApproval).toBe(true);
    const finished = await casey.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" }, 200);
    expect(finished.status).toBe("awaiting_approval");
    expect(finished.completedAt).toBeNull();
    expect((await casey.call("PATCH", `/api/tasks/${task.id}`, { status: "done" })).status).toBe(403);
    const waiting = await sam.send<TaskDashboard>("GET", "/api/tasks/dashboard");
    expect(waiting.needsApproval.tasks.map((row) => row.id)).toEqual([task.id]);
    expect((await admin.send<TaskDashboard>("GET", "/api/tasks/dashboard")).needsApproval.tasks.map((row) => row.id)).toEqual([task.id]);
    expect((await casey.send<TaskDashboard>("GET", "/api/tasks/dashboard")).needsApproval.tasks).toEqual([]);
    const approved = await sam.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" }, 200);
    expect(approved.status).toBe("done");
    expect(approved.completedBy?.id).toBe(people.sam);
    // A task without the flag completes as before.
    const plain = await newTask({ title: "Fold napkins", assigneeIds: [people.casey], managerIds: [people.sam] });
    expect((await casey.send<Task>("PATCH", `/api/tasks/${plain.id}`, { status: "done" }, 200)).status).toBe("done");
  });

  it("archive and restore retain assignees", async () => {
    const task = await newTask({ title: "Count plates", assigneeIds: [people.pat], managerIds: [people.lead] });
    expect((await pat.call("POST", `/api/tasks/${task.id}/archive`)).status).toBe(403);
    expect((await lead.call("POST", `/api/tasks/${task.id}/archive`)).status).toBe(200);
    expect((await admin.call("GET", `/api/tasks/${task.id}`)).status).toBe(404);
    expect((await lead.call("POST", `/api/tasks/${task.id}/restore`)).status).toBe(200);
    expect((await admin.send<Task>("GET", `/api/tasks/${task.id}`)).assignees.map((person) => person.id)).toEqual([people.pat]);
  });
  // A table's Delete is one request and one transaction; Undo too.
  it("archives and restores many tasks in one request, skipping those the caller may not delete", async () => {
    // Pat (part-time, no tasks.delegate) may delete only tasks Pat created or manages.
    const mine = await newTask({ title: "Fold napkins", assigneeIds: [people.pat] }, pat);
    const also = await newTask({ title: "Count forks", assigneeIds: [people.pat] }, pat);
    const theirs = await newTask({ title: "Polish urns", assigneeIds: [people.pat], managerIds: [people.admin] }, admin);
    const result = await pat.send<{ done: string[]; skipped: { id: string; name: string; reason: string }[] }>(
      "POST", "/api/tasks/archive", { ids: [mine.id, also.id, theirs.id] }, 200);
    expect(result.done.sort()).toEqual([mine.id, also.id].sort());
    expect(result.skipped).toMatchObject([{ id: theirs.id, name: "Polish urns" }]);
    expect((await admin.call("GET", `/api/tasks/${mine.id}`)).status).toBe(404);
    expect((await admin.call("GET", `/api/tasks/${theirs.id}`)).status).toBe(200);
    const archived = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityType, "task"), eq(schema.auditLog.action, "archive")));
    expect(archived.map((row) => row.entityId).sort()).toEqual([mine.id, also.id].sort());
    expect(archived.every((row) => Object.keys(row.changes).join() === "archivedAt")).toBe(true);

    const undone = await pat.send<{ done: string[] }>("POST", "/api/tasks/restore", { ids: [mine.id, also.id] }, 200);
    expect(undone.done.sort()).toEqual([mine.id, also.id].sort());
    expect((await admin.send<Task>("GET", `/api/tasks/${mine.id}`)).title).toBe("Fold napkins");
    expect((await lead.call("POST", "/api/tasks/archive", { ids: [] })).status).toBe(400);
  });

  // A list's edit answers with the row it shows, not the whole task.
  it("answers a list's edit with the task summary, and audits the change once", async () => {
    const task = await newTask({ title: "Stack chairs", assigneeIds: [people.casey], checklist: ["Rows of ten"] });
    await casey.send<Task>("POST", `/api/tasks/${task.id}/comments`, { body: "On it." });
    const summary = await casey.send<TaskSummary & { comments?: unknown }>("PATCH", `/api/tasks/${task.id}?view=summary`, { status: "done" }, 200);
    expect(summary).toMatchObject({ id: task.id, status: "done", checklistTotal: 1, completedBy: { id: people.casey } });
    expect(summary.comments).toBeUndefined();
    const [update] = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, task.id), eq(schema.auditLog.action, "update")));
    expect(Object.keys(update.changes).sort()).toEqual(["completedAt", "completedBy", "status"]);
    // A change of people records the people as saved.
    await admin.send<Task>("PATCH", `/api/tasks/${task.id}?view=summary`, { assigneeIds: [people.pat, people.casey] }, 200);
    const rows = await db.select().from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, task.id), eq(schema.auditLog.action, "update")))
      .orderBy(asc(schema.auditLog.createdAt));
    expect(rows.at(-1)?.changes).toEqual({
      assigneeIds: { before: [people.casey], after: [people.casey, people.pat].sort() },
    });
  });

  it("copies active Admins or configured people onto each new task", async () => {
    const first = await pat.send<Task>("POST", "/api/tasks", { title: "Set out glasses" });
    expect(first.managers.map((person) => person.id).sort()).toEqual([people.admin, people.lead].sort());
    await updateSetting(db, actorOf("admin"), "defaults", {
      ...defaultBusinessDefaults,
      defaultTaskManagers: { mode: "people", userIds: [people.admin, people.lead] },
    });
    const second = await pat.send<Task>("POST", "/api/tasks", { title: "Set out plates" });
    expect(second.managers.map((person) => person.id).sort()).toEqual([people.admin, people.lead].sort());
    expect(first.managers.map((person) => person.id).sort()).toEqual([people.admin, people.lead].sort());
  });

  it("every manager may edit and reassign, while a non-manager cannot", async () => {
    const task = await newTask({ title: "Lay tablecloths", assigneeIds: [people.alex], managerIds: [people.admin, people.lead] });
    expect((await alex.call("PATCH", `/api/tasks/${task.id}`, { title: "Changed" })).status).toBe(403);
    await admin.send<Task>("PATCH", `/api/tasks/${task.id}`, { assigneeIds: [people.sam] }, 200);
    const changed = await lead.send<Task>("PATCH", `/api/tasks/${task.id}`, { title: "Lay white tablecloths" });
    expect(changed.title).toBe("Lay white tablecloths");
    expect(changed.managers.map((person) => person.id).sort()).toEqual([people.admin, people.lead].sort());
  });

  it("creates a task with assignees, overseer, checklist and links, and audits it", async () => {
    const task = await newTask({
      title: "Polish the chafing dishes",
      description: "All twelve, before Friday.",
      type: "kitchen",
      priority: "high",
      dueAt: "2026-11-13T15:00:00.000Z",
      assigneeIds: [people.casey, people.pat],
      overseerId: people.lead,
      checklist: ["Soak", "Polish"],
    });
    expect(task).toMatchObject({
      title: "Polish the chafing dishes",
      type: "kitchen",
      status: "todo",
      priority: "high",
      dueAt: "2026-11-13T15:00:00.000Z",
      overseer: [{ id: people.lead, name: "Lead" }],
      managers: [{ id: people.lead, name: "Lead" }],
      creator: { id: people.admin, name: "Admin" },
      checklistDone: 0,
      checklistTotal: 2,
      completedAt: null,
      canManage: true,
    });
    expect(task.assignees.map((a) => a.id).sort()).toEqual([people.casey, people.pat].sort());
    expect(task.checklist.map((item) => item.label)).toEqual(["Soak", "Polish"]);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, task.id));
    expect(audit).toMatchObject({ entityType: "task", action: "create", createdBy: people.admin });
    expect(audit.changes.assigneeIds.after).toEqual([people.casey, people.pat].sort());
  });

  it("stores the default priority when a caller leaves it out", async () => {
    const task = await newTask({ title: "Fold napkins" });
    expect(task.priority).toBe("normal");
    const [row] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, task.id));
    expect(row.priority).toBe("normal");
  });

  it("saves a due date with no time as the end of that day in New York, and reads it back", async () => {
    // 2026-11-13 in New York ends at 05:00 UTC the next day (EST).
    const task = await newTask({ title: "Confirm rentals", dueAt: "2026-11-13T15:00:00.000Z", dueHasTime: false });
    expect(task).toMatchObject({ dueAt: "2026-11-14T04:59:59.999Z", dueHasTime: false });
    // A due with a time keeps it; a new dueAt alone has a time again.
    const timed = await admin.send<Task>("PATCH", `/api/tasks/${task.id}`, { dueAt: "2026-11-13T15:00:00.000Z" });
    expect(timed).toMatchObject({ dueAt: "2026-11-13T15:00:00.000Z", dueHasTime: true });
    // dueHasTime alone turns the current due into a date-only one.
    const dateOnly = await admin.send<Task>("PATCH", `/api/tasks/${task.id}`, { dueHasTime: false });
    expect(dateOnly).toMatchObject({ dueAt: "2026-11-14T04:59:59.999Z", dueHasTime: false });
    // Existing and API-created tasks have a time unless told otherwise.
    expect((await newTask({ title: "Count chairs", dueAt: "2026-11-13T15:00:00.000Z" })).dueHasTime).toBe(true);
  });

  it("rejects assignees who aren't active staff", async () => {
    const response = await admin.call("POST", "/api/tasks", {
      title: "Load truck 2",
      assigneeIds: [people.gone],
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain("active staff");
  });

  it("lets other modules create tasks in their own transaction; a rollback leaves no task", async () => {
    await expect(
      db.transaction(async (tx) => {
        await createTask(tx, null, {
          title: "Rolled back",
          description: "",
          type: "production",
          status: "todo",
          priority: "normal",
          dueAt: null,
          assigneeIds: [people.casey],
          overseerId: null,
          eventId: null,
          leadId: null,
          clientId: null,
          inventoryItemId: null,
          beoId: null,
          position: null,
          checklist: [],
        });
        throw new Error("rollback fixture");
      }),
    ).rejects.toThrow("rollback fixture");
    expect(await db.select().from(schema.tasks)).toEqual([]);
    expect(await assignedEvents()).toEqual([]);
  });
});

describe("one task list for every module", () => {
  it("lists kitchen, production and truck-loading tasks created by modules with tasks created in the app", async () => {
    const base = {
      description: "",
      status: "todo" as const,
      priority: "normal" as const,
      dueAt: null,
      assigneeIds: [people.casey],
      overseerId: null,
      eventId: null,
      leadId: null,
      clientId: null,
      inventoryItemId: null,
      beoId: null,
      position: null,
      checklist: [],
    };
    await db.transaction(async (tx) => {
      await createTask(tx, null, { ...base, title: "Prep 40 crab cakes", type: "kitchen" });
      await createTask(tx, null, { ...base, title: "Build the bar", type: "production" });
      await createTask(tx, null, { ...base, title: "Load linens", type: "prep" });
    });
    await newTask({ title: "Call the florist", assigneeIds: [people.casey] });
    const all = await casey.send<TaskSummary[]>("GET", "/api/tasks");
    expect(all.map((task) => [task.title, task.type, task.creator])).toEqual(
      expect.arrayContaining([
        ["Prep 40 crab cakes", "kitchen", null],
        ["Build the bar", "production", null],
        ["Load linens", "prep", null],
        ["Call the florist", "none", { id: people.admin, name: "Admin" }],
      ]),
    );
    expect(all).toHaveLength(4);
    const kitchen = await casey.send<TaskSummary[]>("GET", "/api/tasks?type=kitchen");
    expect(kitchen.map((task) => task.title)).toEqual(["Prep 40 crab cakes"]);
    const mine = await casey.send<TaskSummary[]>(
      "GET",
      `/api/tasks?mine=true&assigneeId=${people.casey}`,
    );
    expect(mine).toHaveLength(4);
  });

  it("filters by event and leaves done tasks out unless asked", async () => {
    const juniper = await sam.send<Client>("POST", "/api/clients", {
      name: "Juniper & Co.",
      kind: "organization",
      contacts: [],
    });
    const gala = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Autumn gala",
      date: "2026-11-14",
      startTime: "18:00",
      endTime: "23:00",
      clientId: juniper.id,
    });
    const linked = await newTask({ title: "Gala floor plan", eventId: gala.id }, sam);
    expect(linked).toMatchObject({ eventId: gala.id, eventTitle: "Autumn gala" });
    await newTask({ title: "Unrelated" }, sam);
    const done = await newTask({ title: "Already done", eventId: gala.id, status: "done" }, sam);
    expect(
      (await sam.send<TaskSummary[]>("GET", `/api/tasks?eventId=${gala.id}`)).map((t) => t.title),
    ).toEqual(["Gala floor plan"]);
    expect(
      (await sam.send<TaskSummary[]>("GET", `/api/tasks?eventId=${gala.id}&includeDone=true`)).map(
        (t) => t.id,
      ),
    ).toEqual([done.id, linked.id]);
    // Staff outside the event can't link a task to it.
    const refused = await casey.call("POST", "/api/tasks", { title: "Peek", eventId: gala.id });
    expect(refused.status).toBe(404);
  });
});

describe("status rules", () => {
  it("records who completed a task and when, and forgets it when reopened", async () => {
    const task = await newTask({ title: "Count napkins", assigneeIds: [people.pat] });
    const started = await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "in_progress" });
    expect(started).toMatchObject({ status: "in_progress", completedAt: null, completedBy: null });
    const done = await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" });
    expect(done.completedBy).toEqual({ id: people.pat, name: "Pat" });
    expect(Date.parse(done.completedAt!)).toBeGreaterThan(Date.now() - 60_000);
    // Saving done again keeps the original completion.
    const again = await admin.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "done" });
    expect(again).toMatchObject({ completedAt: done.completedAt, completedBy: done.completedBy });
    const reopened = await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "blocked" });
    expect(reopened).toMatchObject({ status: "blocked", completedAt: null, completedBy: null });
  });

  it("keeps when the status last changed, and only a status change moves it", async () => {
    const task = await newTask({ title: "Fold napkins", assigneeIds: [people.pat] });
    expect(Math.abs(Date.parse(task.statusChangedAt) - Date.parse(task.createdAt))).toBeLessThan(60_000);
    const started = await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "in_progress" });
    expect(Date.parse(started.statusChangedAt)).toBeGreaterThanOrEqual(Date.parse(task.statusChangedAt));
    const renamed = await admin.send<Task>("PATCH", `/api/tasks/${task.id}`, { title: "Fold the linen napkins" });
    expect(renamed.statusChangedAt).toBe(started.statusChangedAt);
    const same = await pat.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "in_progress" });
    expect(same.statusChangedAt).toBe(started.statusChangedAt);
  });

  it("applies the same rule as a pure function", () => {
    const now = new Date("2026-10-27T12:00:00.000Z");
    const open = { status: "todo" as const, completedAt: null, completedBy: null };
    expect(completion(open, "done", people.sam, now)).toEqual({
      completedAt: now,
      completedBy: people.sam,
    });
    const earlier = new Date("2026-10-26T12:00:00.000Z");
    const closed = { status: "done" as const, completedAt: earlier, completedBy: people.pat };
    expect(completion(closed, "done", people.sam, now)).toEqual({
      completedAt: earlier,
      completedBy: people.pat,
    });
    expect(completion(closed, "todo", people.sam, now)).toEqual({
      completedAt: null,
      completedBy: null,
    });
  });

  it("lets an assignee who can't manage the task change its status but not its details", async () => {
    const task = await newTask({ title: "Iron linens", assigneeIds: [people.pat] });
    expect((await pat.call("PATCH", `/api/tasks/${task.id}`, { title: "Skip it" })).status).toBe(403);
    expect((await pat.call("PATCH", `/api/tasks/${task.id}`, { status: "done" })).status).toBe(200);
    expect(
      (await pat.send<Task>("GET", `/api/tasks/${task.id}`)).canManage,
    ).toBe(false);
  });
});

describe("visibility and delegation", () => {
  it("shows part-time staff only the tasks they're on, and full-time staff every task", async () => {
    const theirs = await newTask({ title: "Pat's task", assigneeIds: [people.pat] });
    const other = await newTask({ title: "Casey's task", assigneeIds: [people.casey] });
    // Part-time staff get their own tasks plus open unassigned ones, none here.
    expect((await pat.send<TaskSummary[]>("GET", "/api/tasks")).map((t) => t.id)).toEqual([theirs.id]);
    expect((await pat.send<TaskSummary[]>("GET", "/api/tasks?mine=true")).map((t) => t.id)).toEqual([theirs.id]);
    expect((await pat.call("GET", `/api/tasks/${other.id}`)).status).toBe(404);
    expect((await casey.send<TaskSummary[]>("GET", "/api/tasks")).map((t) => t.id)).toEqual([
      other.id,
      theirs.id,
    ]);
  });

  it("lets only managers and full-time staff assign tasks to other people", async () => {
    const own = await newTask({ title: "Restock gloves", assigneeIds: [people.pat] }, pat);
    expect(own.creator).toEqual({ id: people.pat, name: "Pat" });
    const refused = await pat.call("POST", "/api/tasks", {
      title: "Casey, do this",
      assigneeIds: [people.casey],
    });
    expect(refused.status).toBe(403);
    expect(
      (await pat.call("PATCH", `/api/tasks/${own.id}`, { overseerId: people.casey })).status,
    ).toBe(403);
    // The creator manages their own task: details and self-assignment are fine.
    expect(
      (await pat.send<Task>("PATCH", `/api/tasks/${own.id}`, { title: "Restock nitrile gloves" })).title,
    ).toBe("Restock nitrile gloves");
    // A full-time staff member delegates.
    const delegated = await newTask(
      { title: "Pat, restock the bar", type: "core_team", assigneeIds: [people.pat], overseerId: people.admin },
      casey,
    );
    expect(delegated.managers).toEqual([{ id: people.admin, name: "Admin" }]);
  });
});

describe("audited changes and task.assigned", () => {
  it("emits task.assigned with the people added and removed, and nothing for other changes", async () => {
    const task = await newTask({ title: "Set tables", assigneeIds: [people.casey] }, lead);
    let emitted = await assignedEvents();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].payload).toEqual({
      entityId: task.id,
      addedUserIds: [people.casey],
      removedUserIds: [],
      actorId: people.lead,
    });
    await lead.send<Task>("PATCH", `/api/tasks/${task.id}`, { status: "in_progress", priority: "high" });
    expect(await assignedEvents()).toHaveLength(1);
    // Same people in another order: not a change.
    await lead.send<Task>("PATCH", `/api/tasks/${task.id}`, { assigneeIds: [people.casey] });
    expect(await assignedEvents()).toHaveLength(1);
    const moved = await lead.send<Task>("PATCH", `/api/tasks/${task.id}`, {
      assigneeIds: [people.pat, people.sam],
    });
    expect(moved.assignees.map((a) => a.id).sort()).toEqual([people.pat, people.sam].sort());
    emitted = await assignedEvents();
    expect(emitted).toHaveLength(2);
    expect(emitted.map((job) => job.payload)).toContainEqual({
      entityId: task.id,
      addedUserIds: [people.pat, people.sam],
      removedUserIds: [people.casey],
      actorId: people.lead,
    });
    // Casey no longer sees it as theirs; Pat (part-time) now does.
    expect((await pat.send<TaskSummary[]>("GET", "/api/tasks?mine=true")).map((t) => t.id)).toEqual([task.id]);
  });

  it("records every change in the task's history, checklist and comments included", async () => {
    const task = await newTask({ title: "Fold napkins", assigneeIds: [people.casey], checklist: ["Swan fold"] });
    await casey.send<Task>("PATCH", `/api/tasks/${task.id}/checklist/${task.checklist[0].id}`, {
      done: true,
    });
    const withItem = await casey.send<Task>("POST", `/api/tasks/${task.id}/checklist`, {
      label: "Count 120",
    });
    expect(withItem.checklist).toMatchObject([
      { label: "Swan fold", done: true, doneBy: { id: people.casey, name: "Casey" } },
      { label: "Count 120", done: false, doneBy: null },
    ]);
    const commented = await casey.send<Task>("POST", `/api/tasks/${task.id}/comments`, {
      body: "Swans take longer than expected.",
    });
    expect(commented.comments).toMatchObject([
      { body: "Swans take longer than expected.", author: { id: people.casey, name: "Casey" } },
    ]);
    await admin.send<Task>("PATCH", `/api/tasks/${task.id}`, { dueAt: "2026-11-01T14:00:00.000Z" });
    const rows = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, task.id))
      .orderBy(asc(schema.auditLog.createdAt));
    const changes = rows.map((row) => [row.action, Object.keys(row.changes).sort()]);
    expect(changes).toEqual([
      ["create", expect.arrayContaining(["title", "assigneeIds", "checklist"])],
      ["update", ["checklist"]],
      ["update", ["checklist"]],
      ["update", ["dueAt"]],
    ]);
    const [comment] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityType, "task_comment"));
    expect(comment).toMatchObject({ action: "create", createdBy: people.casey });
    const history = rows.map((row) => row.changes) as HistoryEntry["changes"][];
    expect(history[1].checklist).toEqual({
      before: [{ label: "Swan fold", done: false }],
      after: [{ label: "Swan fold", done: true }],
    });
  });

  it("lets the system update a task it doesn't own and audits it with no actor", async () => {
    const task = await newTask({ title: "Return rentals" });
    await db.transaction((tx) => updateTask(tx, null, task.id, { assigneeIds: [people.casey] }));
    const [row] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, task.id), eq(schema.auditLog.action, "update")));
    expect(row.createdBy).toBeNull();
    expect((await assignedEvents()).map((job) => job.payload)).toContainEqual({
      entityId: task.id,
      addedUserIds: [people.casey],
      removedUserIds: [],
      actorId: null,
    });
  });
});

describe("task.due", () => {
  it("emits one task.due per open task and due time, and repeats nothing on the next scan", async () => {
    const now = new Date("2026-11-02T15:00:00.000Z");
    const due = await newTask({ title: "Due now", dueAt: "2026-11-02T14:00:00.000Z" });
    await newTask({ title: "Later", dueAt: "2026-11-03T14:00:00.000Z" });
    await newTask({ title: "Done", status: "done", dueAt: "2026-11-02T10:00:00.000Z" });
    await newTask({ title: "Long overdue", dueAt: "2026-10-01T10:00:00.000Z" });
    expect(await emitDueTaskEvents(db, now)).toBe(1);
    expect(await emitDueTaskEvents(db, now)).toBe(0);
    const jobs = await db
      .select()
      .from(schema.jobs)
      .where(like(schema.jobs.idempotencyKey, "event:task.due:%"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      type: "event:task.due",
      payload: { entityId: due.id },
      idempotencyKey: `event:task.due:${due.id}:${Date.parse("2026-11-02T14:00:00.000Z")}`,
    });
    // Moving the due time announces it again when the new time comes.
    await admin.send<Task>("PATCH", `/api/tasks/${due.id}`, { dueAt: "2026-11-02T16:00:00.000Z" });
    expect(await emitDueTaskEvents(db, now)).toBe(0);
    expect(await emitDueTaskEvents(db, new Date("2026-11-02T16:05:00.000Z"))).toBe(1);
  });
});
