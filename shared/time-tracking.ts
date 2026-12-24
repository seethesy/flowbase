import { z } from "zod";
import { id, timestamp } from "./schema-primitives";

// Automatic activity time tracking. The browser credits time while a
// Flowbase tab is visible and the user has typed or clicked within the idle cutoff,
// to the record on screen and an activity type derived from the screen.

// 5 minutes. The
// default until business settings load; Admin changes it there.
export const IDLE_CUTOFF_MS = 5 * 60_000;
// The browser sends at most one tracking request per this interval (free-tier limits).
export const FLUSH_INTERVAL_MS = 60_000;
// A single session can't be longer than this; anything longer is rejected.
export const MAX_SESSION_MS = 12 * 60 * 60_000;

export const activityTypeSchema = z.enum([
  "lead_follow_up",
  "client_work",
  "proposal_work",
  "event_planning",
  "beo_editing",
  // Time on a task page: Sales Managers prep, everyone else assigns.
  "prep",
  "assigning",
  "inventory",
  "kitchen",
  "general",
]);
export type ActivityType = z.infer<typeof activityTypeSchema>;
export const activityLabels: Record<ActivityType, string> = {
  lead_follow_up: "Lead Follow-Up",
  client_work: "Client Work",
  proposal_work: "Proposal Work",
  event_planning: "Event Prep",
  beo_editing: "BEO Editing",
  prep: "Prep",
  assigning: "Assigning",
  inventory: "Inventory",
  kitchen: "Kitchen",
  general: "General",
};

// Records time can be credited to. A BEO is credited while its own page is open
// (/events/<id>/beo/<beo id>).
export const trackedRecordTypeSchema = z.enum([
  "lead",
  "client",
  "proposal",
  "event",
  "beo",
  "task",
]);
export type TrackedRecordType = z.infer<typeof trackedRecordTypeSchema>;

// One stretch of active time on one screen. The browser picks the id and resends
// an open session with a later end, so a session is one row however often it's sent.
export const activitySessionInputSchema = z
  .object({
    id,
    startedAt: timestamp,
    endedAt: timestamp,
    recordType: trackedRecordTypeSchema.nullable().default(null),
    recordId: id.nullable().default(null),
    activity: activityTypeSchema,
  })
  .refine((s) => (s.recordType === null) === (s.recordId === null), {
    message: "A record needs both a type and an id.",
  })
  .refine(
    (s) => {
      const length = Date.parse(s.endedAt) - Date.parse(s.startedAt);
      return length >= 0 && length <= MAX_SESSION_MS;
    },
    {
      message: "A session must end after it starts and last at most 12 hours.",
    },
  );
export type ActivitySessionInput = z.input<typeof activitySessionInputSchema>;
export const activityRecordedSchema = z.object({
  recorded: z.number().int().nonnegative(),
});
// The most sessions one tracking request may carry, the open one included.
export const MAX_BATCH_SESSIONS = 100;
export const activityBatchSchema = z.object({
  sessions: z.array(activitySessionInputSchema).min(1).max(MAX_BATCH_SESSIONS),
});

// Reports. Dates are New York dates, inclusive; time is in seconds.
export const workloadRowSchema = z.object({
  userId: id,
  userName: z.string().optional(),
  activity: activityTypeSchema,
  seconds: z.number().int(),
});
export type WorkloadRow = z.infer<typeof workloadRowSchema>;
// Time per user and context (the record the time was credited to, or the kind
// of work when there was none) over the whole range, for the People view's By
// record split.
export const recordRowSchema = z.object({
  userId: id,
  recordType: trackedRecordTypeSchema.nullable(),
  recordId: id.nullable(),
  activity: activityTypeSchema,
  // What the time was on: the record's title (an event, proposal, task, client
  // or a BEO's event) or, with no record or one the viewer can't see, the kind of work.
  what: z.string(),
  seconds: z.number().int(),
});
export type RecordRow = z.infer<typeof recordRowSchema>;
// Time per user and New York day, for Days active and By day.
export const dayRowSchema = z.object({
  userId: id,
  date: z.string(),
  seconds: z.number().int(),
});
export type DayRow = z.infer<typeof dayRowSchema>;
// Time per New York day, user, record (none when the screen had none) and kind
// of work: the By date and By event views are built from these.
export const timeEntrySchema = z.object({
  date: z.string(),
  userId: id,
  recordType: trackedRecordTypeSchema.nullable(),
  recordId: id.nullable(),
  activity: activityTypeSchema,
  seconds: z.number().int(),
});
export type TimeEntry = z.infer<typeof timeEntrySchema>;
// A job: an event, or a lead that has no event yet.
export const jobTypeSchema = z.enum(["event", "lead"]);
export type JobType = z.infer<typeof jobTypeSchema>;
// Each record the entries name, as the viewer may see it: its title and the job
// it belongs to. An event's BEO and tasks belong to the event; a lead, its
// proposals and the tasks logged on it belong to the lead's event once it has
// one, else to the lead. A client, and a task on neither, belong to no job. A
// record the viewer can't open, or one since deleted, has no title and no job.
export const timeRecordSchema = z.object({
  recordType: trackedRecordTypeSchema,
  recordId: id,
  title: z.string().nullable(),
  jobType: jobTypeSchema.nullable(),
  jobId: id.nullable(),
  jobTitle: z.string().nullable(),
  // The event's date, or the date the lead asks for; null when it has none.
  jobDate: z.string().nullable(),
});
export type TimeRecord = z.infer<typeof timeRecordSchema>;
export const timeReportSchema = z.object({
  // "all" for Admin and Sales Manager; everyone else sees only their own time.
  scope: z.enum(["all", "own"]),
  workload: z.array(workloadRowSchema),
  // The People view's splits, each person's rows largest or newest first.
  byRecord: z.array(recordRowSchema),
  byDay: z.array(dayRowSchema),
  // Newest day first.
  entries: z.array(timeEntrySchema),
  records: z.array(timeRecordSchema),
});
// The report page's views, kept in the URL as ?view=.
// People is the default; an old ?view=summary link opens By event.
export const timeReportViews = ["people", "by-event", "by-date"] as const;
export type TimeReportView = (typeof timeReportViews)[number];
export const timeReportView = (value: string | null): TimeReportView =>
  value === "summary" ? "by-event" : timeReportViews.find((view) => view === value) ?? "people";
export type TimeReport = z.infer<typeof timeReportSchema>;
