import { z } from "zod";
import { roleKeySchema } from "./access";
import { usageStatusSchema, type UsageStep } from "./app-usage";
import { localDate } from "./schema-primitives";

// The App analytics reports (GET /api/app-usage/report, Software Engineer
// only). They describe the work, never the people: no answer carries a person, a person
// code or a session, and a figure built from fewer than USAGE_MIN_PEOPLE
// people is replaced by "few_people".

// ?from=&to= (New York dates, inclusive; the last 30 days by default) and
// ?role=<role key>.
export const usageReportQuerySchema = z.object({
  from: localDate.optional(),
  to: localDate.optional(),
  role: roleKeySchema.optional(),
}).refine((query) => !query.from || !query.to || query.from <= query.to, "The start date must come first.");
export type UsageReportQuery = z.infer<typeof usageReportQuerySchema>;

// A workflow runs from its start step to its end step on the same job. A
// run with no end step within WORKFLOW_ABANDON_DAYS days is abandoned.
export const usageWorkflows = {
  qualify: { label: "Qualify an inquiry", start: "lead.inquiry-opened", end: "lead.first-response" },
  proposal: { label: "Build and send a proposal", start: "proposal.created", end: "proposal.sent" },
  beo: { label: "Prepare a BEO", start: "beo.opened", end: "beo.saved" },
  staffing: { label: "Staff an event", start: "staffing.opened", end: "staff.assigned" },
} as const satisfies Record<string, { label: string; start: UsageStep; end: UsageStep }>;
export type UsageWorkflow = keyof typeof usageWorkflows;
export const usageWorkflowKeys = Object.keys(usageWorkflows) as UsageWorkflow[];
export const WORKFLOW_ABANDON_DAYS = 7;

// The journey from inquiry to a booked job, read from each lead's status
// history, so a step counts however it happened (a screen, a proposal's
// move, the lead's event).
export const journeySteps = ["inquiry", "first_response", "proposal_sent", "closing", "closed"] as const;
export type JourneyStep = (typeof journeySteps)[number];
export const journeyStepLabels: Record<JourneyStep, string> = {
  inquiry: "Inquiry",
  first_response: "First response",
  proposal_sent: "Proposal sent",
  closing: "Closing",
  closed: "Closed",
};

// Working hours for "working hours" figures: Monday to Friday, 9 AM to 5 PM
// New York time.
export const WORKING_DAY = { start: "09:00", end: "17:00" } as const;

// Steps two or three apart within this many minutes on the same job count
// as one sequence.
export const SEQUENCE_GAP_MINUTES = 30;
// A sequence is listed once at least this many runs of it are seen.
export const SEQUENCE_MIN_TIMES = 10;

// A figure, or why it isn't shown: built from too few people, or needing
// the detailed events, which are kept 30 days.
const cell = <S extends z.ZodType>(value: S) => z.discriminatedUnion("state", [
  z.object({ state: z.literal("ok"), value }),
  z.object({ state: z.literal("few_people") }),
  z.object({ state: z.literal("detail_only") }),
]);
export type UsageCell<T> = { state: "ok"; value: T } | { state: "few_people" } | { state: "detail_only" };

// median is null when no job booked in the range has any usage; change is
// against the range of the same length just before, null when that range
// is older than the detail kept.
const medianWithChange = z.object({ median: z.number().nullable(), change: z.number().nullable() });

export const usageReportSchema = z.object({
  from: localDate,
  to: localDate,
  role: z.string().nullable(),
  collection: usageStatusSchema,
  // detail: the last 30 days, from the events; totals: an older range, from
  // the daily totals.
  source: z.enum(["detail", "totals"]),
  // empty: no usage in the range; few_people: the range (and role) covers
  // fewer than USAGE_MIN_PEOPLE people, so nothing else is answered.
  status: z.enum(["ok", "empty", "few_people"]),
  headline: z.object({
    // Milliseconds of active time, median per job booked in the range.
    activePerJob: cell(medianWithChange),
    clicksPerJob: cell(medianWithChange),
    // Working hours from a lead's arrival to its first response.
    firstResponseHours: cell(z.number().nullable()),
    errors: cell(z.object({ count: z.number().int(), top: z.object({ name: z.string(), count: z.number().int() }).nullable() })),
  }).nullable(),
  journey: z.array(z.object({
    step: z.enum(journeySteps),
    // Leads that reached the step, and the median hours from the step before.
    figure: cell(z.object({ leads: z.number().int(), medianHours: z.number().nullable() })),
  })).nullable(),
  workflows: z.array(z.object({
    workflow: z.enum(usageWorkflowKeys as [UsageWorkflow, ...UsageWorkflow[]]),
    completed: cell(z.number().int()),
    abandoned: cell(z.number().int()),
    medianActiveMs: cell(z.number().nullable()),
    medianClicks: cell(z.number().nullable()),
    repeatsPerRun: cell(z.number().nullable()),
    errors: cell(z.number().int()),
  })).nullable(),
  automation: z.object({
    available: z.boolean(),
    rows: z.array(z.object({
      // Step names (shared/app-usage.ts usageStepLabels), in order.
      sequence: z.array(z.string()).min(2).max(3),
      times: z.number().int(),
      // How often its first step happened.
      of: z.number().int(),
      medianMs: z.number(),
      totalMs: z.number(),
    })),
  }).nullable(),
});
export type UsageReport = z.infer<typeof usageReportSchema>;
