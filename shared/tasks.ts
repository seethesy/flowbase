import { z } from "zod";
import { id, text, timestamp } from "./schema-primitives";
import { addLocalDays, businessTimeToUtc, formatBusinessTime, isBusinessTime, utcToBusinessTime } from "./time";
import { isInternalEventType } from "./core-records";

// Task engine: one task model that every module uses (design principle
// 3). Kitchen, production and truck-loading tasks are rows of the same table with
// their own type, so they appear in the same task lists. Other modules create and
// update tasks through the service in worker/records/tasks/tasks.ts, never through
// tables of their own.

// None (shown "-") is the default; General, Delegated and Truck
// loading were retired and their tasks became none.
export const taskTypes = [
  "none",
  "sales",
  "core_team",
  "kitchen",
  "prep",
  "production",
  "misc",
] as const;
export const taskTypeSchema = z.enum(taskTypes);
export type TaskType = z.infer<typeof taskTypeSchema>;
export const taskTypeLabels: Record<TaskType, string> = {
  none: "-",
  sales: "Sales",
  core_team: "Core Team",
  kitchen: "Kitchen",
  prep: "Prep",
  production: "Production",
  misc: "Misc",
};
// The types the production overview and the production alerts read.
export const productionTaskTypes = ["production", "kitchen", "prep"] as const satisfies readonly TaskType[];

// awaiting_approval: a "needs approval" task its assignee finished,
// waiting for one of its managers (or an Admin) to approve it into done.
export const taskStatuses = ["todo", "in_progress", "blocked", "awaiting_approval", "done"] as const;
export const taskStatusSchema = z.enum(taskStatuses);
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export const taskStatusLabels: Record<TaskStatus, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  blocked: "Blocked",
  awaiting_approval: "Needs Approval",
  done: "Done",
};

export const taskPriorities = ["low", "normal", "high", "urgent"] as const;
export const taskPrioritySchema = z.enum(taskPriorities);
export type TaskPriority = z.infer<typeof taskPrioritySchema>;
export const taskPriorityLabels: Record<TaskPriority, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

// What a task can link to. A BEO has no table yet, so its id is stored as given.
export const taskLinkKeys = [
  "eventId",
  "clientId",
  "inventoryItemId",
  "beoId",
] as const;
export type TaskLinkKey = (typeof taskLinkKeys)[number];

const uniqueIds = (max: number, message: string) =>
  z
    .array(id)
    .max(max)
    .refine((values) => new Set(values).size === values.length, message);

const checklistLabel = text(300).min(1, "Enter a checklist item.");

export const taskInputSchema = z.object({
  title: text(200).min(1, "Enter a title."),
  description: text(5000).default(""),
  notes: text(5000).default(""),
  type: taskTypeSchema.default("none"),
  status: taskStatusSchema.default("todo"),
  // Finishing it takes a manager's approval.
  needsApproval: z.boolean().default(false),
  // Kept for older callers; no screen shows or sets it.
  priority: taskPrioritySchema.default("normal"),
  dueAt: timestamp.nullable().default(null),
  // False: due at the end of dueAt's day in New York, with no time.
  dueHasTime: z.boolean().default(true),
  assigneeIds: uniqueIds(20, "List each assignee once.").default([]),
  overseerId: id.nullable().default(null),
  managerIds: uniqueIds(20, "List each manager once.").optional(),
  eventId: id.nullable().default(null),
  // A task about a lead (a follow-up after a logged conversation).
  leadId: id.nullable().default(null),
  clientId: id.nullable().default(null),
  inventoryItemId: id.nullable().default(null),
  beoId: id.nullable().default(null),
  sopId: id.nullable().default(null),
  // The staff position expected to do it (template default), e.g. "Server".
  position: text(100).nullable().default(null),
  checklist: z.array(checklistLabel).max(100).default([]),
});
export type TaskInput = z.input<typeof taskInputSchema>;

// PATCH /api/tasks/<id>: any subset. Checklist items have their own routes.
export const taskUpdateSchema = z
  .object({
    title: text(200).min(1, "Enter a title."),
    description: text(5000),
    type: taskTypeSchema,
    status: taskStatusSchema,
    priority: taskPrioritySchema,
    needsApproval: z.boolean(),
    dueAt: timestamp.nullable(),
    // With dueAt: false makes it a date-only due. Left out, a new dueAt
    // has a time.
    dueHasTime: z.boolean(),
    assigneeIds: uniqueIds(20, "List each assignee once."),
    overseerId: id.nullable(),
    managerIds: uniqueIds(20, "List each manager once."),
    eventId: id.nullable(),
    leadId: id.nullable().optional(),
    clientId: id.nullable(),
    inventoryItemId: id.nullable(),
    beoId: id.nullable(),
    sopId: id.nullable(),
    position: text(100).nullable(),
  })
  .partial()
  .strict();
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

export const checklistItemInputSchema = z.object({ label: checklistLabel });
export const checklistItemUpdateSchema = z
  .object({ label: checklistLabel, done: z.boolean() })
  .partial()
  .strict();
export type ChecklistItemUpdate = z.infer<typeof checklistItemUpdateSchema>;

export const taskCommentInputSchema = z.object({
  body: text(5000).min(1, "Write a comment."),
});

// A due date with no time means due at the end of that day in New York.
// It is stored as the day's last instant with dueHasTime false, so the due
// buckets, overdue and sorting by due need nothing else: it is due today all
// that day, overdue once the day ends, and after the same day's timed tasks.
export function endOfBusinessDay(date: string): Date {
  return new Date(businessTimeToUtc(addLocalDays(date, 1), "00:00").getTime() - 1);
}
// The stored due for a business date and a time ("" or null: date only).
export function dueOf(date: string, time?: string | null): { dueAt: string; dueHasTime: boolean } {
  return time
    ? { dueAt: businessTimeToUtc(date, time).toISOString(), dueHasTime: true }
    : { dueAt: endOfBusinessDay(date).toISOString(), dueHasTime: false };
}
// What the server stores for a given due: a date-only due moves to the end
// of its business day.
export function storedDueAt(dueAt: string | null, hasTime: boolean): Date | null {
  if (!dueAt) return null;
  return hasTime ? new Date(dueAt) : endOfBusinessDay(utcToBusinessTime(new Date(dueAt)).date);
}
// New task's Due chip: Today, Tomorrow, a picked date or None, with or
// without a time. Today and Tomorrow are New York days.
export type DueChoice = { kind: "today" | "tomorrow" | "none" } | { kind: "date"; date: string };
export function dueDateOf(choice: DueChoice, now: Date): string | null {
  const today = utcToBusinessTime(now).date;
  if (choice.kind === "none") return null;
  if (choice.kind === "today") return today;
  if (choice.kind === "tomorrow") return addLocalDays(today, 1);
  return "date" in choice ? choice.date : null;
}
export function quickDue(choice: DueChoice, time: string | null, now: Date): { dueAt: string | null; dueHasTime: boolean } {
  const date = dueDateOf(choice, now);
  return date ? dueOf(date, time) : { dueAt: null, dueHasTime: true };
}

// When a task is due, in business time (filter, dashboard):
// overdue = past its due time; today = later today; upcoming = after today, or no
// due date at all.
export const taskDueBuckets = ["overdue", "today", "upcoming"] as const;
export const taskDueBucketSchema = z.enum(taskDueBuckets);
export type TaskDueBucket = z.infer<typeof taskDueBucketSchema>;
export const taskDueBucketLabels: Record<TaskDueBucket, string> = {
  overdue: "Overdue",
  today: "Due Today",
  upcoming: "Upcoming",
};

// The instants that bound the buckets: now, and the start of tomorrow in New York.
export function dueBounds(now: Date) {
  const today = utcToBusinessTime(now).date;
  return { now, tomorrow: businessTimeToUtc(addLocalDays(today, 1), "00:00") };
}
export function dueBucket(dueAt: string | null, now: Date): TaskDueBucket {
  if (dueAt === null) return "upcoming";
  const due = Date.parse(dueAt);
  const { tomorrow } = dueBounds(now);
  if (due < now.getTime()) return "overdue";
  return due < tomorrow.getTime() ? "today" : "upcoming";
}

// How a task row looks in the task tables: done (pastel green, title
// struck through) wins over overdue (pastel red) and due today (pastel yellow).
export type TaskRowState = "done" | "overdue" | "today" | null;
export function taskRowState(task: { status: TaskStatus; dueAt: string | null }, now: Date): TaskRowState {
  if (task.status === "done") return "done";
  const bucket = dueBucket(task.dueAt, now);
  return bucket === "upcoming" ? null : bucket;
}

// The task page's Pick up / Drop button, and the task tables' icons (which
// offer Pick Up only while nobody holds the task): an
// assignee may drop an open task; anyone else who may write tasks picks it up
// (joining the other assignees). A done task offers neither.
export function claimButton(
  task: { status: TaskStatus; assignees: { id: string }[] },
  userId: string | null,
  mayWrite: boolean,
): "pick-up" | "drop" | null {
  if (!userId || task.status === "done") return null;
  if (task.assignees.some((person) => person.id === userId)) return "drop";
  return mayWrite ? "pick-up" : null;
}

// GET /api/tasks filters. Every given filter applies. Without mine=true this is
// the communal list; roles limited to their own tasks also see the open
// unassigned ones.
// Type, status, assignee, manager and event take several values,
// "a,b", any of which matches; one value is still one value.
const anyOf = (schema: z.ZodType<string>) =>
  z.string().refine((value) => value.split(",").every((each) => schema.safeParse(each).success), "Invalid filter value.");
export const taskFilterValues = (value: string | undefined): string[] => value ? [...new Set(value.split(","))] : [];
export const taskFilterSchema = z.object({
  type: anyOf(taskTypeSchema).optional(),
  status: anyOf(taskStatusSchema).optional(),
  assigneeId: anyOf(id).optional(),
  overseerId: anyOf(id).optional(),
  eventId: anyOf(id).optional(),
  // The tasks linked to these leads.
  leadId: anyOf(id).optional(),
  due: taskDueBucketSchema.optional(),
  // Tasks with nobody assigned.
  unassigned: z.enum(["true"]).optional(),
  // Tasks this user is assigned to, oversees or created.
  mine: z.enum(["true"]).optional(),
  // Done tasks are left out unless status=done or includeDone=true.
  includeDone: z.enum(["true"]).optional(),
});
export type TaskFilter = z.infer<typeof taskFilterSchema>;

// POST /api/tasks/:id/claim. unassignedOnly is what Pick up sends: fail with 409
// if someone holds the task by then, instead of taking it over.
export const claimInputSchema = z.object({
  unassignedOnly: z.boolean().optional(),
});
export type ClaimInput = z.infer<typeof claimInputSchema>;

// POST /api/tasks/archive and /api/tasks/restore, many tasks in one
// request (a table's Delete and its Undo; at most a table's bulk limit). The
// answer names the tasks now archived (or restored) and those skipped, with why.
export const taskBulkArchiveInputSchema = z.object({ ids: z.array(id).min(1).max(100) }).strict();
export const taskBulkArchiveResultSchema = z.object({
  done: z.array(id),
  skipped: z.array(z.object({ id, name: z.string(), reason: z.string() })),
});
export type TaskBulkArchiveResult = z.infer<typeof taskBulkArchiveResultSchema>;

// Saved views: a name and a set of filters, kept per user.
export const taskViewFilterSchema = taskFilterSchema.strict();
export const taskViewInputSchema = z.object({
  name: text(80).min(1, "Name the view."),
  filter: taskViewFilterSchema,
});
export type TaskViewInput = z.infer<typeof taskViewInputSchema>;
export const taskViewSchema = taskViewInputSchema.extend({
  id,
  createdAt: timestamp,
});
export type TaskView = z.infer<typeof taskViewSchema>;
export const MAX_TASK_VIEWS = 30;

const person = z.object({ id, name: z.string() });
export type TaskPerson = z.infer<typeof person>;

export const checklistItemSchema = z.object({
  id,
  label: z.string(),
  done: z.boolean(),
  doneAt: timestamp.nullable(),
  doneBy: person.nullable(),
});
export type ChecklistItem = z.infer<typeof checklistItemSchema>;

export const taskCommentSchema = z.object({
  id,
  body: z.string(),
  author: person.nullable(),
  createdAt: timestamp,
});
export type TaskComment = z.infer<typeof taskCommentSchema>;

export const taskSummarySchema = z.object({
  id,
  title: z.string(),
  type: taskTypeSchema,
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  needsApproval: z.boolean(),
  dueAt: timestamp.nullable(),
  // False: a due date with no time (dueAt is that day's last instant).
  dueHasTime: z.boolean(),
  assignees: z.array(person),
  // The historical field key remains for Admin-saved layouts.
  overseer: z.array(person),
  managers: z.array(person),
  creator: person.nullable(),
  eventId: id.nullable(),
  // Null when the event is gone or the viewer can't open it.
  eventTitle: z.string().nullable(),
  // The lead the task is about, and its name when the viewer can open it.
  leadId: id.nullable().optional(),
  leadTitle: z.string().nullable().optional(),
  // The event's business date, when it has one (glance sub-line).
  eventDate: z.string().nullable(),
  clientId: id.nullable(),
  inventoryItemId: id.nullable(),
  beoId: id.nullable(),
  sopId: id.nullable(),
  position: z.string().nullable(),
  // The template item it was created from, if any.
  templateItemId: id.nullable(),
  checklistDone: z.number().int(),
  checklistTotal: z.number().int(),
  // Who marked the task done, and when (null until it is done).
  completedAt: timestamp.nullable(),
  completedBy: person.nullable(),
  // When the status last changed.
  statusChangedAt: timestamp,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type TaskSummary = z.infer<typeof taskSummarySchema>;

export const taskSchema = taskSummarySchema.extend({
  description: z.string(),
  notes: z.string(),
  checklist: z.array(checklistItemSchema),
  comments: z.array(taskCommentSchema),
  // May change the details, assignees and managers (mayManageTask).
  canManage: z.boolean(),
});
export const taskAssignmentSchema = z.object({
  id: z.string(), user: person, action: z.enum(["added", "removed"]), actor: person.nullable(), at: timestamp,
});
export type Task = z.infer<typeof taskSchema>;

// Status rules: a task records who completed it and when as it moves to done,
// and forgets both when it is reopened. Any status may follow any other.
export function completion(
  before: { status: TaskStatus; completedAt: Date | null; completedBy: string | null },
  status: TaskStatus,
  by: string | null,
  now: Date,
): { completedAt: Date | null; completedBy: string | null } {
  if (status !== "done") return { completedAt: null, completedBy: null };
  if (before.status === "done")
    return { completedAt: before.completedAt, completedBy: before.completedBy };
  return { completedAt: now, completedBy: by };
}

// Task dashboard: each section's count is the number of tasks matching
// it, and its tasks are the first DASHBOARD_SECTION_SIZE of them, soonest due first.
export const DASHBOARD_SECTION_SIZE = 50;
// "Needs delegation" covers events starting in the next 14 days.
export const NEEDS_DELEGATION_DAYS = 14;
export const taskDashboardSectionSchema = z.object({
  count: z.number().int().min(0),
  tasks: z.array(taskSummarySchema.extend({ dueBucket: taskDueBucketSchema })),
});
export type TaskDashboardSection = z.infer<typeof taskDashboardSectionSchema>;
export const taskDashboardSchema = z.object({
  all: taskDashboardSectionSchema,
  mine: taskDashboardSectionSchema,
  managing: taskDashboardSectionSchema,
  overdue: taskDashboardSectionSchema,
  today: taskDashboardSectionSchema,
  upcoming: taskDashboardSectionSchema,
  overseeing: taskDashboardSectionSchema,
  // Null for people who don't delegate from the dashboard (mayTriageTasks).
  needsDelegation: taskDashboardSectionSchema.nullable(),
  // Finished "needs approval" tasks this person approves (Admin: all).
  needsApproval: taskDashboardSectionSchema,
});
export type TaskDashboard = z.infer<typeof taskDashboardSchema>;

// Task templates: reusable sets of tasks with due dates relative to the
// event. An item is due offsetDays from the event's date (negative = before), at
// its own time of day, or at the event's start time when it has none. "T-14 days"
// is offsetDays -14 with no time; "day before 4:00 PM" is -1 at 16:00.
const timeOfDay = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time like 16:00.");
const httpUrl = z
  .string()
  .max(2000)
  .url("Enter a full web address.")
  .refine((value) => /^https?:\/\//i.test(value), "Use an http or https link.");
// Who a task suggested from a template item goes to: nobody (it waits under
// Needs delegation), one named person, or every salesperson on the event.
export const taskTemplateAssignTo = ["nobody", "person", "salespeople"] as const;
export type TaskTemplateAssignTo = (typeof taskTemplateAssignTo)[number];
export const taskTemplateItemInputSchema = z.object({
  // Kept on update so tasks made from the item stay matched to their item.
  id: id.optional(),
  title: text(200).min(1, "Enter a task title."),
  type: taskTypeSchema.default("production"),
  offsetDays: z.number().int().min(-365).max(365),
  time: timeOfDay.nullable().default(null),
  position: text(100).nullable().default(null),
  assignTo: z.enum(taskTemplateAssignTo).default("nobody"),
  assigneeId: id.nullable().default(null),
}).refine((item) => item.assignTo !== "person" || item.assigneeId, {
  message: "Pick who gets this task.",
  path: ["assigneeId"],
});
export type TaskTemplateItemInput = z.input<typeof taskTemplateItemInputSchema>;
// The proposal line kinds a task template can match (drink lines
// aren't among them).
export const taskTemplateLineKinds = ["menu", "rental", "decor", "service", "supply"] as const;
// Which events a template suggests its tasks for (Generate tasks): none,
// every client event, or the event types it lists. Nothing is created until
// someone creates the suggestions.
export const taskTemplateAutoAdd = ["off", "all", "types"] as const;
export type TaskTemplateAutoAdd = (typeof taskTemplateAutoAdd)[number];
export const taskTemplateInputSchema = z.object({
  name: text(120).min(1, "Name the template."),
  sopUrl: httpUrl.nullable().default(null),
  sopId: id.nullable().default(null),
  matchCatalogId: id.nullable().default(null),
  matchLineKind: z.enum(taskTemplateLineKinds).nullable().default(null),
  autoAdd: z.enum(taskTemplateAutoAdd).default("off"),
  autoEventTypes: z.array(text(100).min(1)).max(50).default([]),
  items: z
    .array(taskTemplateItemInputSchema)
    .min(1, "Add at least one task.")
    .max(100),
}).refine((input) => input.autoAdd !== "types" || input.autoEventTypes.length > 0, {
  message: "Pick at least one event type.",
  path: ["autoEventTypes"],
});
export type TaskTemplateInput = z.input<typeof taskTemplateInputSchema>;
export const taskTemplateItemSchema = z.object({
  id,
  title: z.string(),
  type: taskTypeSchema,
  offsetDays: z.number().int(),
  time: z.string().nullable(),
  position: z.string().nullable(),
  assignTo: z.enum(taskTemplateAssignTo),
  assigneeId: id.nullable(),
});
export type TaskTemplateItem = z.infer<typeof taskTemplateItemSchema>;
export const taskTemplateSchema = z.object({
  id,
  name: z.string(),
  sopUrl: z.string().nullable(),
  sopId: id.nullable(),
  matchCatalogId: id.nullable(),
  matchLineKind: z.enum(taskTemplateLineKinds).nullable(),
  autoAdd: z.enum(taskTemplateAutoAdd),
  autoEventTypes: z.array(z.string()),
  items: z.array(taskTemplateItemSchema),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type TaskTemplate = z.infer<typeof taskTemplateSchema>;
const sameType = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
// Whether a template is suggested for an event of this type. All events
// means client events: an internal event matches only a template that lists the
// Internal type. A Service offering or Proposal line type match narrows either
// choice to events whose mapped proposal has it. Off never matches.
export function matchesProductionTemplate(
  template: Pick<TaskTemplate, "autoAdd" | "autoEventTypes" | "matchCatalogId" | "matchLineKind">,
  eventType: string,
  lines: readonly { catalogId: string | null; kind: string }[],
) {
  if (template.autoAdd === "off") return false;
  if (template.autoAdd === "all" && isInternalEventType(eventType)) return false;
  if (template.autoAdd === "types" && !template.autoEventTypes.some((type) => sameType(type, eventType))) return false;
  return (!template.matchCatalogId || lines.some((line) => line.catalogId === template.matchCatalogId)) &&
    (!template.matchLineKind || lines.some((line) => line.kind === template.matchLineKind));
}
// The people a task made from the item goes to: the named person while they
// are active, or the event's salespeople; nobody otherwise.
export function templateItemAssignees(
  item: Pick<TaskTemplateItem, "assignTo" | "assigneeId">,
  eventSalespeople: readonly string[],
  isActive: (userId: string) => boolean,
): string[] {
  const wanted = item.assignTo === "person" && item.assigneeId ? [item.assigneeId]
    : item.assignTo === "salespeople" ? [...new Set(eventSalespeople)] : [];
  return wanted.filter(isActive);
}
// Generate tasks: what the templates whose rule matches an event suggest
// for it. Each suggestion is a template item the event has no task for yet,
// due as the template works it out from the event's date and going to the
// item's assignee. The template tasks the event already has (archived ones
// too) are listed apart: they are never offered again.
export const taskSuggestionSchema = z.object({
  templateItemId: id,
  title: z.string(),
  notes: z.string(),
  type: taskTypeSchema,
  position: z.string().nullable(),
  // Null when the event's date is still to be decided.
  dueAt: timestamp.nullable(),
  assignees: z.array(person),
});
export type TaskSuggestion = z.infer<typeof taskSuggestionSchema>;
export const taskSuggestionGroupSchema = z.object({
  templateId: id,
  templateName: z.string(),
  suggestions: z.array(taskSuggestionSchema),
});
export type TaskSuggestionGroup = z.infer<typeof taskSuggestionGroupSchema>;
export const taskSuggestionsSchema = z.object({
  eventId: id,
  groups: z.array(taskSuggestionGroupSchema),
  alreadyOn: z.array(z.object({
    taskId: id,
    templateItemId: id,
    title: z.string(),
    templateName: z.string(),
    status: taskStatusSchema,
    archived: z.boolean(),
  })),
  // The open suggestions, and how many templates they come from.
  count: z.number().int().min(0),
  templates: z.number().int().min(0),
});
export type TaskSuggestions = z.infer<typeof taskSuggestionsSchema>;

// Several tasks in one request (Generate tasks, Add several tasks): at
// most MAX_TASKS_PER_REQUEST rows, created together or not at all. Each row
// belongs to an event, a lead or nothing; a row made from a template item
// names it and needs its event. requestId is made by the browser once per
// press of Create, so sending it again returns the first answer.
export const MAX_TASKS_PER_REQUEST = 50;
export const taskManyRowSchema = z.object({
  title: text(200).min(1, "Enter a title."),
  notes: text(5000).default(""),
  dueAt: timestamp.nullable().default(null),
  dueHasTime: z.boolean().default(true),
  assigneeIds: uniqueIds(20, "List each assignee once.").default([]),
  managerIds: uniqueIds(20, "List each manager once.").optional(),
  eventId: id.nullable().default(null),
  leadId: id.nullable().default(null),
  templateItemId: id.nullable().default(null),
}).refine((row) => !(row.eventId && row.leadId), { message: "Choose an event or a lead, not both.", path: ["leadId"] })
  .refine((row) => !row.templateItemId || row.eventId, { message: "A suggested task needs its event.", path: ["eventId"] });
export type TaskManyRow = z.input<typeof taskManyRowSchema>;
export const taskCreateManyInputSchema = z.object({
  requestId: id,
  // Each row is checked on its own, so the answer can name every bad one.
  rows: z.array(z.unknown()).min(1, "Add at least one task.").max(MAX_TASKS_PER_REQUEST, `Create at most ${MAX_TASKS_PER_REQUEST} tasks at once.`),
}).strict();
export type TaskCreateManyInput = { requestId: string; rows: TaskManyRow[] };
// A row the server refused (400 INVALID_ROWS lists them under `rows`).
export const taskRowErrorSchema = z.object({ row: z.number().int().min(0), field: z.string(), message: z.string() });
export type TaskRowError = z.infer<typeof taskRowErrorSchema>;
export const taskCreateManyResultSchema = z.object({
  created: z.array(taskSummarySchema),
  // Rows not created because their template item is already on the event.
  skipped: z.array(z.object({ row: z.number().int().min(0), title: z.string(), reason: z.string() })),
});
export type TaskCreateManyResult = z.infer<typeof taskCreateManyResultSchema>;

// "T-14 days", "Day before 4:00 PM", "Event day", "2 days after 9:00 AM".
export function offsetLabel(item: { offsetDays: number; time: string | null }) {
  const days = Math.abs(item.offsetDays);
  const day =
    item.offsetDays === 0
      ? "Event day"
      : item.offsetDays === -1
        ? "Day before"
        : item.offsetDays === 1
          ? "Day after"
          : item.offsetDays < 0
            ? `T-${days} days`
            : `T+${days} days`;
  if (!item.time) return day;
  return `${day} ${formatBusinessTime(item.time)}`;
}

// When an item is due for an event starting at eventStartsAt. A time that
// doesn't happen on that date (clocks spring forward) moves to the next hour.
export function templateDueAt(
  eventStartsAt: Date,
  item: { offsetDays: number; time: string | null },
): Date {
  const start = utcToBusinessTime(eventStartsAt);
  const date = addLocalDays(start.date, item.offsetDays);
  const time = item.time ?? start.time;
  if (isBusinessTime(date, time)) return businessTimeToUtc(date, time);
  const [hour, minute] = time.split(":").map(Number);
  return businessTimeToUtc(
    date,
    `${String(hour + 1).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
  );
}
