import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { Role } from "../../../shared/access";
import type { CompletedTasks } from "../../../shared/completed-tasks";
import type { Task } from "../../../shared/tasks";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";

// A person's completed tasks through the real API and database: what counts,
// and who may read it. Invented people and tasks only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const people = {
  admin: ["10090000-0000-4000-8000-000000000001", "admin"],
  manager: ["10090000-0000-4000-8000-000000000002", "sales_manager"],
  seller: ["10090000-0000-4000-8000-000000000003", "salesperson"],
  tech: ["10090000-0000-4000-8000-000000000004", "technical"],
  server: ["10090000-0000-4000-8000-000000000005", "staff"],
  engineer: ["10090000-0000-4000-8000-000000000006", "software_engineer"],
} as const satisfies Record<string, readonly [string, Role]>;
type Who = keyof typeof people;
const idOf = (who: Who) => people[who][0];
const ids = Object.values(people).map(([id]) => id);

const call = (who: Who, method: string, path: string, body?: unknown) => {
  const [userId, role] = people[who];
  return createApp({ withDb, resolveActor: async () => ({ userId, role }), loadPolicy: true }).request(path, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  }, env);
};
const completed = async (viewer: Who, of: Who) => {
  const response = await call(viewer, "GET", `/api/staff/${idOf(of)}/completed-tasks`);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as CompletedTasks;
};
const status = async (viewer: Who, of: Who) => (await call(viewer, "GET", `/api/staff/${idOf(of)}/completed-tasks`)).status;
const finish = async (title: string, input: { assigneeIds: string[]; managerIds: string[] }) => {
  const made = await call("admin", "POST", "/api/tasks", { title, ...input });
  expect(made.status, await made.clone().text()).toBe(201);
  const task = (await made.json()) as Task;
  expect((await call("admin", "PATCH", `/api/tasks/${task.id}`, { status: "done" })).status).toBe(200);
  return task.id;
};
const finishedOn = async (title: string, completedAt: Date, more: Partial<typeof schema.tasks.$inferInsert> = {}) => {
  const [task] = await db.insert(schema.tasks).values({ title, status: "done", completedAt, createdBy: idOf("admin"), ...more }).returning();
  await db.insert(schema.taskAssignees).values({ taskId: task.id, userId: idOf("server") });
};

const clear = async () => {
  await db.execute(sql`truncate table truck_assignments, task_comments, task_checklist_items, task_assignees, task_managers, tasks, role_permissions, audit_log, ingest_receipts, jobs`);
  await db.delete(schema.users).where(inArray(schema.users.id, ids));
  invalidatePolicy();
  setPolicyMatrix(null);
};
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await clear();
  await db.insert(schema.users).values(Object.entries(people).map(([name, [id, role]], at) => ({
    id, role, email: `${name}@completed.example`, name: `${name} Example`, mobile: `20255594${at}0`, status: "active" as const,
  })));
});
afterAll(async () => {
  await clear();
  await client.end();
});

it("counts a task assigned to the person and done today in all three periods, and not one they only manage", async () => {
  await finish("Order linens", { assigneeIds: [idOf("server")], managerIds: [idOf("admin")] });
  await finish("Check the order", { assigneeIds: [idOf("seller")], managerIds: [idOf("admin")] });
  expect(await completed("admin", "server")).toMatchObject({
    counts: { week: 1, month: 1, all: 1 },
    recent: [{ title: "Order linens", completedAt: expect.any(String), record: null }],
  });
  // The Admin managed both and was assigned neither.
  expect(await completed("admin", "admin")).toMatchObject({ counts: { week: 0, month: 0, all: 0 }, recent: [] });
});

it("leaves out open, deleted and taken-over tasks, and lists the newest five first", async () => {
  const day = 24 * 60 * 60_000;
  for (let ago = 7; ago >= 1; ago -= 1) await finishedOn(`Task ${ago}`, new Date(Date.now() - (40 + ago) * day));
  await finishedOn("Deleted", new Date(), { archivedAt: new Date() });
  await finishedOn("Reopened", new Date(), { status: "todo", completedAt: null });
  const taken = await finish("Taken over", { assigneeIds: [idOf("server")], managerIds: [] });
  await db.update(schema.taskAssignees).set({ archivedAt: new Date() }).where(sql`${schema.taskAssignees.taskId} = ${taken}`);
  const { counts, recent } = await completed("admin", "server");
  expect(counts).toEqual({ week: 0, month: 0, all: 7 });
  expect(recent.map((task) => task.title)).toEqual(["Task 1", "Task 2", "Task 3", "Task 4", "Task 5"]);
});

it("the person reads their own; a role without the permission is refused someone else's", async () => {
  await finish("Order linens", { assigneeIds: [idOf("server")], managerIds: [] });
  expect((await completed("server", "server")).counts.all).toBe(1);
  expect(await status("seller", "server")).toBe(403);
  expect(await status("tech", "server")).toBe(403);
  expect(await status("server", "seller")).toBe(403);
  expect((await call("admin", "GET", "/api/staff/10090000-0000-4000-8000-0000000000ff/completed-tasks")).status).toBe(404);
});

it("a Sales Manager reads anyone's until a Software Engineer turns Completed Tasks off, then only their own", async () => {
  expect(await status("manager", "server")).toBe(200);
  const saved = await call("engineer", "PUT", "/api/permissions", {
    matrix: { ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, completed_tasks: "none" }, salesperson: { ...defaultMatrix.salesperson, completed_tasks: "read" } },
  });
  expect(saved.status, await saved.clone().text()).toBe(200);
  expect(await status("manager", "server")).toBe(403);
  expect(await status("manager", "manager")).toBe(200);
  // Turned on for another role, it opens there.
  expect(await status("seller", "server")).toBe(200);
});
