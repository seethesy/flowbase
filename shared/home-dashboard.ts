import { z } from "zod";
import { roleKeySchema } from "./access";
import { pipelineStatusSchema } from "./pipeline";
import { taskSummarySchema } from "./tasks";
import { leadWarningSchema } from "./leads";

// The Dashboard's built-in cards each load on their own, from
// /api/home/dashboard/<part>, so each fills as soon as its own data is in.
// /api/home/dashboard answers with every part at once.

// My Leads. Client is the record's client's name (clientId set), else the
// contact's name, else ""; warnings are the ones not dismissed. Null for
// people who can't see leads.
export const dashboardLeadsSchema = z.object({
  myLeads: z.object({ id: z.uuid(), client: z.string(), clientId: z.uuid().nullable().optional(), event: z.string(), eventId: z.uuid().nullable(), date: z.string().nullable(), status: pipelineStatusSchema,
    warnings: leadWarningSchema.array().optional() }).array().nullable(),
});
// My Tasks and All Tasks (with the roles All Tasks filters by).
export const dashboardTasksSchema = z.object({
  myTasks: taskSummarySchema.array(),
  allTasks: z.object({ task: taskSummarySchema, assigneeRoles: roleKeySchema.array() }).array().nullable(),
  roles: roleKeySchema.array(),
  hideCompletedTasksAfterDays: z.number().int(),
});
// Upcoming Events.
export const dashboardEventsSchema = z.object({
  upcomingEvents: z.object({ id: z.uuid(), date: z.iso.datetime(), event: z.string(), venue: z.string().nullable(), guests: z.number().nullable() }).array(),
});
// Working Staff.
export const dashboardStaffSchema = z.object({
  workingStaff: z.object({ id: z.uuid(), name: z.string(), position: z.string(), since: z.iso.datetime() }).array(),
});
// How many approval requests wait for this person's decision; null for
// people who can't see approvals.
export const dashboardApprovalsSchema = z.object({
  approvalsWaiting: z.number().int().nullable().default(null),
});

export const dashboardPartSchemas = {
  leads: dashboardLeadsSchema,
  tasks: dashboardTasksSchema,
  events: dashboardEventsSchema,
  staff: dashboardStaffSchema,
  approvals: dashboardApprovalsSchema,
};
export type DashboardPart = keyof typeof dashboardPartSchemas;
export const dashboardParts = Object.keys(dashboardPartSchemas) as DashboardPart[];
export const isDashboardPart = (value: string): value is DashboardPart => Object.hasOwn(dashboardPartSchemas, value);

export const homeDashboardSchema = dashboardLeadsSchema
  .extend(dashboardTasksSchema.shape)
  .extend(dashboardEventsSchema.shape)
  .extend(dashboardStaffSchema.shape)
  .extend(dashboardApprovalsSchema.shape);
export type HomeDashboard = z.infer<typeof homeDashboardSchema>;
export type DashboardLeads = z.infer<typeof dashboardLeadsSchema>;
export type DashboardTasks = z.infer<typeof dashboardTasksSchema>;
export type DashboardEvents = z.infer<typeof dashboardEventsSchema>;
export type DashboardStaff = z.infer<typeof dashboardStaffSchema>;
