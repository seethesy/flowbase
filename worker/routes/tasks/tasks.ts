import { Hono } from "hono";
import { id as uuid } from "../../../shared/schema-primitives";
import {
  checklistItemInputSchema,
  checklistItemUpdateSchema,
  claimInputSchema,
  taskCommentInputSchema,
  taskFilterSchema,
  taskInputSchema,
  taskTemplateInputSchema,
  taskUpdateSchema,
  taskViewInputSchema,
  productionTaskTypes,
  taskBulkArchiveInputSchema,
  taskCreateManyInputSchema,
  type TaskDashboardSection,
} from "../../../shared/tasks";
import { requirePermission } from "../../auth";
import { enqueueJob } from "../../jobs/queue";
import {
  afterResponseDb,
  ApiError,
  archiveRoutes,
  idParam,
  pageRequest,
  queryParam,
  parseBody,
  recordRunner,
  sendPage,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  addChecklistItem,
  addComment,
  archiveChecklistItem,
  claimTask,
  dropTask,
  createTask,
  getTask,
  getTaskSummaries,
  listTasksPage,
  setTaskArchived,
  setTasksArchived,
  taskAssignments,
  managerDashboardTasks,
  taskDashboard,
  updateChecklistItem,
  updateTask,
} from "../../records/tasks/tasks";
import {
  archiveTaskTemplate,
  createTaskTemplate,
  getTaskSuggestions,
  getTaskTemplate,
  listTaskTemplates,
  updateTaskTemplate,
} from "../../records/tasks/task-templates";
import { createManyTasks } from "../../records/tasks/create-many";
import { createTaskView, deleteTaskView, listTaskViews } from "../../records/tasks/task-views";
import { productionScanJob } from "../../jobs/production-scan";
import { errorFields } from "../../errors";

// Tasks, mounted at /api/tasks. Every write answers with the whole
// task. Tasks the user can't see answer 404. The dashboard, saved views
// and templates are registered before /:id.
export function taskRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const taskId = (c: AppContext) => idParam(c, "Task");
  const templateId = (c: AppContext) => idParam(c, "Task template");

  routes.get("/dashboard", requirePermission("tasks.read"), async (c) =>
    c.json(await record(c, (db, actor) => taskDashboard(db, actor))),
  );
  // All Tasks with a manager chosen (?managerId=), the one card; an id that names
  // nobody has no tasks.
  routes.get("/dashboard/all", requirePermission("tasks.read"), async (c) => {
    const managerId = uuid.safeParse(queryParam(c, "managerId"));
    if (!managerId.success) return c.json({ count: 0, tasks: [] } satisfies TaskDashboardSection);
    return c.json(await record(c, (db, actor) => managerDashboardTasks(db, actor, managerId.data)));
  });
  routes.get("/views", requirePermission("tasks.read"), async (c) =>
    c.json(await record(c, (db, actor) => listTaskViews(db, actor))),
  );
  routes.post("/views", requirePermission("tasks.read"), async (c) => {
    const input = await parseBody(c, taskViewInputSchema);
    return c.json(
      await record(c, (db, actor) => createTaskView(db, actor, input)),
      201,
    );
  });
  routes.post("/views/:id/archive", requirePermission("tasks.read"), async (c) => {
    const id = idParam(c, "View");
    await record(c, (db, actor) => deleteTaskView(db, actor, id));
    return c.body(null, 204);
  });
  routes.get("/templates", requirePermission("tasks.read"), async (c) =>
    c.json(await record(c, (db) => listTaskTemplates(db))),
  );
  routes.get("/templates/:id", requirePermission("tasks.read"), async (c) => {
    const id = templateId(c);
    return c.json(await record(c, (db) => getTaskTemplate(db, id)));
  });
  routes.post("/templates", requirePermission("tasks.templates"), async (c) => {
    const input = await parseBody(c, taskTemplateInputSchema);
    return c.json(
      await record(c, async (db, actor) => {
        const id = await db.transaction((tx) => createTaskTemplate(tx, actor, input));
        return getTaskTemplate(db, id);
      }),
      201,
    );
  });
  routes.put("/templates/:id", requirePermission("tasks.templates"), async (c) => {
    const id = templateId(c);
    const input = await parseBody(c, taskTemplateInputSchema);
    return c.json(
      await record(c, async (db, actor) => {
        await db.transaction((tx) => updateTaskTemplate(tx, actor, id, input));
        return getTaskTemplate(db, id);
      }),
    );
  });
  routes.post(
    "/templates/:id/archive",
    requirePermission("tasks.templates"),
    async (c) => {
      const id = templateId(c);
      await record(c, (db, actor) =>
        db.transaction((tx) => archiveTaskTemplate(tx, actor, id)),
      );
      return c.body(null, 204);
    },
  );
  // Generate tasks: what the matching templates suggest for one event
  // (?eventId=), and the template tasks it already has.
  routes.get("/suggestions", requirePermission("tasks.read"), async (c) => {
    const eventId = uuid.safeParse(queryParam(c, "eventId"));
    if (!eventId.success) throw new ApiError(404, "NOT_FOUND", "Event not found.");
    return c.json(await record(c, (db, actor) => getTaskSuggestions(db, actor, eventId.data)));
  });
  // Up to 50 tasks in one request and one transaction; the same requestId
  // again answers the first result. Production scans of the events are queued
  // after the response.
  routes.post("/many", requirePermission("tasks.write"), async (c) => {
    const input = await parseBody(c, taskCreateManyInputSchema);
    const { outcome, answer } = await record(c, async (db, actor) => {
      const outcome = await db.transaction((tx) => createManyTasks(tx, actor, input));
      return { outcome, answer: { created: await getTaskSummaries(db, actor, outcome.createdIds), skipped: outcome.skipped } };
    });
    if (outcome.scanEventIds.length && c.env?.HYPERDRIVE && options.withDb)
      await afterResponseDb(c, options.withDb,
        (db) => Promise.all(outcome.scanEventIds.map((eventId) => enqueueJob(db, productionScanJob(eventId)))),
        (error) => console.error(JSON.stringify({ event: "production_scan_enqueue_failed", requestId: c.get("requestId"), from: "tasks",
          ...errorFields(error) })));
    return c.json(answer);
  });

  // Many tasks archived (or restored) in one request and one
  // transaction. Their events' production scans are queued after the response.
  for (const [action, archived] of [["archive", true], ["restore", false]] as const)
    routes.post(`/${action}`, requirePermission("tasks.write"), async (c) => {
      const input = await parseBody(c, taskBulkArchiveInputSchema);
      const { done, skipped, eventIds } = await record(c, (db, actor) =>
        db.transaction((tx) => setTasksArchived(tx, actor, input.ids, archived)));
      if (eventIds.length && c.env?.HYPERDRIVE && options.withDb)
        await afterResponseDb(c, options.withDb,
          (db) => Promise.all(eventIds.map((eventId) => enqueueJob(db, productionScanJob(eventId)))),
          (error) => console.error(JSON.stringify({ event: "production_scan_enqueue_failed", requestId: c.get("requestId"), from: "tasks",
            ...errorFields(error) })));
      return c.json({ done, skipped });
    });

  routes.get("/", requirePermission("tasks.read"), async (c) => {
    const filter = taskFilterSchema.safeParse(c.req.query());
    if (!filter.success)
      throw new ApiError(400, "INVALID_REQUEST", "Invalid task filter.");
    return sendPage(
      c,
      await record(c, (db, actor) =>
        // The table's Search box; never part of a saved view.
        // sort=due lists the soonest due first (Team tasks).
        listTasksPage(db, actor, { ...filter.data, search: queryParam(c, "search") }, pageRequest(c), new Date(),
          queryParam(c, "sort") === "due" ? "due" : "newest"),
      ),
    );
  });
  routes.get("/:id", requirePermission("tasks.read"), async (c) => {
    const id = taskId(c);
    return c.json(await record(c, (db, actor) => getTask(db, actor, id)));
  });
  routes.get("/:id/assignments", requirePermission("tasks.read"), async (c) =>
    c.json(await record(c, (db, actor) => taskAssignments(db, actor, taskId(c)))),
  );
  routes.post("/", requirePermission("tasks.write"), async (c) => {
    const input = await parseBody(c, taskInputSchema);
    return c.json(
      await record(c, async (db, actor) => {
        const id = await db.transaction((tx) => createTask(tx, actor, input));
        if (c.env?.HYPERDRIVE && input.eventId && (productionTaskTypes as readonly string[]).includes(input.type))
          await enqueueJob(db, productionScanJob(input.eventId));
        return getTask(db, actor, id);
      }),
      201,
    );
  });
  // ?view=summary answers with the row a task list shows (no
  // comments, checklist or history), or 204 when the caller can no longer see it.
  routes.patch("/:id", requirePermission("tasks.write"), async (c) => {
    const id = taskId(c);
    const input = await parseBody(c, taskUpdateSchema);
    const summary = c.req.query("view") === "summary";
    const answer = await record(c, async (db, actor) => {
      await db.transaction((tx) => updateTask(tx, actor, id, input));
      return summary ? ((await getTaskSummaries(db, actor, [id]))[0] ?? null) : getTask(db, actor, id);
    });
    return answer ? c.json(answer) : c.body(null, 204);
  });
  routes.post("/:id/claim", requirePermission("tasks.write"), async (c) => {
    const id = taskId(c);
    const input = await parseBody(c, claimInputSchema);
    return c.json(
      await record(c, async (db, actor) => {
        await db.transaction((tx) => claimTask(tx, actor, id, input));
        return getTask(db, actor, id);
      }),
    );
  });
  // The task after the drop, or 204 when the caller can no longer see it (a
  // role limited to its own and unassigned tasks).
  routes.post("/:id/drop", requirePermission("tasks.write"), async (c) => {
    const id = taskId(c);
    const task = await record(c, async (db, actor) => {
      await db.transaction((tx) => dropTask(tx, actor, id));
      return getTask(db, actor, id).catch((cause: unknown) => {
        if (cause instanceof ApiError && cause.status === 404) return null;
        throw cause;
      });
    });
    return task ? c.json(task) : c.body(null, 204);
  });
  archiveRoutes(routes, record, { path: "/:id", what: "Task", guard: requirePermission("tasks.write"),
    set: (db, actor, id, archived) => db.transaction((tx) => setTaskArchived(tx, actor, id, archived)) });
  routes.post("/:id/checklist", requirePermission("tasks.write"), async (c) => {
    const id = taskId(c);
    const input = await parseBody(c, checklistItemInputSchema);
    return c.json(
      await record(c, async (db, actor) => {
        await db.transaction((tx) => addChecklistItem(tx, actor, id, input.label));
        return getTask(db, actor, id);
      }),
      201,
    );
  });
  routes.patch(
    "/:id/checklist/:itemId",
    requirePermission("tasks.write"),
    async (c) => {
      const id = taskId(c);
      const itemId = idParam(c, "Checklist item", "itemId");
      const input = await parseBody(c, checklistItemUpdateSchema);
      return c.json(
        await record(c, async (db, actor) => {
          await db.transaction((tx) =>
            updateChecklistItem(tx, actor, id, itemId, input),
          );
          return getTask(db, actor, id);
        }),
      );
    },
  );
  routes.post(
    "/:id/checklist/:itemId/archive",
    requirePermission("tasks.write"),
    async (c) => {
      const id = taskId(c);
      const itemId = idParam(c, "Checklist item", "itemId");
      return c.json(
        await record(c, async (db, actor) => {
          await db.transaction((tx) =>
            archiveChecklistItem(tx, actor, id, itemId),
          );
          return getTask(db, actor, id);
        }),
      );
    },
  );
  routes.post("/:id/comments", requirePermission("tasks.write"), async (c) => {
    const id = taskId(c);
    const input = await parseBody(c, taskCommentInputSchema);
    return c.json(
      await record(c, async (db, actor) => {
        await db.transaction((tx) => addComment(tx, actor, id, input.body));
        return getTask(db, actor, id);
      }),
      201,
    );
  });
  return routes;
}
