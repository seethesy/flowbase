import { z } from "zod";
import {
  taskCreateManyResultSchema,
  taskDashboardSchema,
  taskDashboardSectionSchema,
  taskAssignmentSchema,
  taskBulkArchiveResultSchema,
  taskSchema,
  taskSummarySchema,
  taskSuggestionsSchema,
  taskTemplateSchema,
  taskViewSchema,
  type ChecklistItemUpdate,
  type ClaimInput,
  type TaskCreateManyInput,
  type TaskFilter,
  type TaskInput,
  type TaskTemplateInput,
  type TaskUpdate,
  type TaskViewInput,
} from "../../shared/tasks";
import { request, requestOrNone, requestPage } from "./core";
import { usageStep } from "../app/usage";

// Tasks. Every write answers with the whole task. The dashboard,
// saved views and templates live under it too.
const base = "/api/tasks";
const task = (id: string, action = "") =>
  `${base}/${encodeURIComponent(id)}${action && `/${action}`}`;
const template = (id: string, action = "") =>
  `${base}/templates/${encodeURIComponent(id)}${action && `/${action}`}`;
export const tasksApi = {
  // `search` is the table's Search box, sent beside the filters.
  // Sort "due" lists the soonest due first (overdue, then the rest).
  // `limit` is the rows in a page, when a list needs more than the usual.
  list: (filter: TaskFilter = {}, cursor?: string, search?: string, sort?: "due", limit?: number) => {
    const query = new URLSearchParams(
      Object.entries({ ...filter, ...(search ? { search } : {}), ...(sort ? { sort } : {}), ...(limit ? { limit: String(limit) } : {}), ...(cursor ? { cursor } : {}) }).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    ).toString();
    return requestPage(taskSummarySchema, query ? `${base}?${query}` : base);
  },
  dashboard: () => request(taskDashboardSchema, `${base}/dashboard`),
  // Its All Tasks card alone, with a manager chosen.
  dashboardManagedBy: (managerId: string) =>
    request(taskDashboardSectionSchema, `${base}/dashboard/all?${new URLSearchParams({ managerId }).toString()}`),
  get: (id: string) => request(taskSchema, task(id)),
  create: (input: TaskInput) =>
    request(taskSchema, base, "POST", input).then((task) => {
      usageStep("task.created", { kind: "task", id: task.id });
      return task;
    }),
  update: (id: string, input: TaskUpdate) =>
    request(taskSchema, task(id), "PATCH", input),
  // The row a list shows (no comments or checklist), or null when the
  // caller can no longer see the task.
  updateSummary: (id: string, input: TaskUpdate) =>
    requestOrNone(taskSummarySchema, `${task(id)}?view=summary`, "PATCH", input),
  claim: (id: string, input: ClaimInput = {}) =>
    request(taskSchema, task(id, "claim"), "POST", input),
  // Null when, once dropped, the caller can no longer see the task.
  drop: (id: string) => requestOrNone(taskSchema, task(id, "drop"), "POST", {}),
  assignments: (id: string) => request(taskAssignmentSchema.array(), task(id, "assignments")),
  setArchived: (id: string, archived: boolean) => request(z.object({ id: z.string(), archived: z.boolean() }),
    task(id, archived ? "archive" : "restore"), "POST", {}),
  // Many tasks in one request.
  setManyArchived: (ids: string[], archived: boolean) =>
    request(taskBulkArchiveResultSchema, `${base}/${archived ? "archive" : "restore"}`, "POST", { ids }),
  addChecklistItem: (id: string, label: string) =>
    request(taskSchema, task(id, "checklist"), "POST", { label }),
  updateChecklistItem: (id: string, itemId: string, input: ChecklistItemUpdate) =>
    request(
      taskSchema,
      task(id, `checklist/${encodeURIComponent(itemId)}`),
      "PATCH",
      input,
    ),
  addComment: (id: string, body: string) =>
    request(taskSchema, task(id, "comments"), "POST", { body }),
  views: () => request(taskViewSchema.array(), `${base}/views`),
  saveView: (input: TaskViewInput) =>
    request(taskViewSchema, `${base}/views`, "POST", input),
  deleteView: (id: string) =>
    request(
      z.null(),
      `${base}/views/${encodeURIComponent(id)}/archive`,
      "POST",
      {},
    ),
  templates: () => request(taskTemplateSchema.array(), `${base}/templates`),
  createTemplate: (input: TaskTemplateInput) =>
    request(taskTemplateSchema, `${base}/templates`, "POST", input),
  updateTemplate: (id: string, input: TaskTemplateInput) =>
    request(taskTemplateSchema, template(id), "PUT", input),
  archiveTemplate: (id: string) =>
    request(z.null(), template(id, "archive"), "POST", {}),
  // Generate tasks: what the templates suggest for the event.
  suggestions: (eventId: string) =>
    request(taskSuggestionsSchema, `${base}/suggestions?eventId=${encodeURIComponent(eventId)}`),
  // Several tasks in one request: all or none; the same requestId again
  // returns the first answer. createTasksTogether wraps it for screens.
  createMany: (input: TaskCreateManyInput) =>
    request(taskCreateManyResultSchema, `${base}/many`, "POST", input),
};
