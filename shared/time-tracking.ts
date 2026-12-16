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
  lead_follow_up: "Lead follow-up",
  client_work: "Client work",
  proposal_work: "Proposal work",
  event_planning: "Event prep",
  beo_editing: "BEO editing",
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
export const effortRowSchema = z.object({
  eventId: id,
  title: z.string(),
  date: z.string(),
  clientName: z.string(),
  // The booking's booked total: its payment schedule's total. Null when
  // no schedule is recorded, or when the viewer may not see the event's money.
  bookedTotalCents: z.number().int().nullable(),
  seconds: z.number().int(),
  people: z.number().int(),
});
export type EffortRow = z.infer<typeof effortRowSchema>;
// Time on each proposal; it also counts toward the row above of its lead's
// event, once the lead has one. `eventTitle` is that event's title, or the
// lead's while it has no event.
export const proposalEffortRowSchema = z.object({
  proposalId: id,
  title: z.string(),
  leadId: id,
  eventId: id.nullable(),
  eventTitle: z.string(),
  seconds: z.number().int(),
  people: z.number().int(),
});
export type ProposalEffortRow = z.infer<typeof proposalEffortRowSchema>;
export const workloadRowSchema = z.object({
  userId: id,
  userName: z.string().optional(),
  activity: activityTypeSchema,
  seconds: z.number().int(),
});
export type WorkloadRow = z.infer<typeof workloadRowSchema>;
// Time per New York day, user and context (the record the time was
// credited to, or the kind of work when there was none). Several sessions on the
// same day for the same user and context are one row with their total.
export const dateRowSchema = z.object({
  date: z.string(),
  userId: id,
  userName: z.string(),
  recordType: trackedRecordTypeSchema.nullable(),
  recordId: id.nullable(),
  activity: activityTypeSchema,
  // What the time was on: the record's title (an event, proposal, task, client
  // or a BEO's event) or, with no record or one the viewer can't see, the kind of work.
  what: z.string(),
  seconds: z.number().int(),
});
export type DateRow = z.infer<typeof dateRowSchema>;
// Time per user and context (the record, or the kind of work when
// there was none) over the whole range, for the People view's By record split.
export const recordRowSchema = dateRowSchema.omit({ date: true, userName: true });
export type RecordRow = z.infer<typeof recordRowSchema>;
// Time per user and New York day, for Days active and By day.
export const dayRowSchema = z.object({
  userId: id,
  date: z.string(),
  seconds: z.number().int(),
});
export type DayRow = z.infer<typeof dayRowSchema>;
export const timeReportSchema = z.object({
  // "all" for Admin and Sales Manager; everyone else sees only their own time.
  scope: z.enum(["all", "own"]),
  effort: z.array(effortRowSchema),
  proposals: z.array(proposalEffortRowSchema),
  workload: z.array(workloadRowSchema),
  // Newest day first.
  byDate: z.array(dateRowSchema),
  // The People view's splits, each person's rows largest or newest first.
  byRecord: z.array(recordRowSchema),
  byDay: z.array(dayRowSchema),
});
// The report page's views, kept in the URL as ?view=.
// People is the default; an old ?view=summary link opens By event.
export const timeReportViews = ["people", "by-event", "by-date"] as const;
export type TimeReportView = (typeof timeReportViews)[number];
export const timeReportView = (value: string | null): TimeReportView =>
  value === "summary" ? "by-event" : timeReportViews.find((view) => view === value) ?? "people";
export type TimeReport = z.infer<typeof timeReportSchema>;

// One row of the People view: a person's total for the range and how
// it splits by kind of work, by record and by New York day. Every split adds up
// to the total (all come from the same sessions).
export type PersonSplit = { seconds: number; share: number };
export type PersonRow = {
  userId: string;
  name: string;
  seconds: number;
  kinds: (PersonSplit & { activity: ActivityType })[];
  records: (PersonSplit & Omit<RecordRow, "userId" | "seconds">)[];
  days: (PersonSplit & { date: string })[];
};

const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

export function peopleRows(report: Pick<TimeReport, "workload" | "byRecord" | "byDay">): PersonRow[] {
  const people = new Map<string, PersonRow>();
  for (const row of report.workload) {
    const person = people.get(row.userId)
      ?? { userId: row.userId, name: row.userName ?? row.userId, seconds: 0, kinds: [], records: [], days: [] };
    person.seconds += row.seconds;
    person.kinds.push({ activity: row.activity, seconds: row.seconds, share: 0 });
    people.set(row.userId, person);
  }
  for (const { userId, seconds, ...record } of report.byRecord)
    people.get(userId)?.records.push({ ...record, seconds, share: 0 });
  for (const { userId, date, seconds } of report.byDay)
    people.get(userId)?.days.push({ date, seconds, share: 0 });
  const bySize = (a: { seconds: number }, b: { seconds: number }) => b.seconds - a.seconds;
  return [...people.values()].map((person) => ({
    ...person,
    kinds: person.kinds.sort(bySize).map((kind) => ({ ...kind, share: share(kind.seconds, person.seconds) })),
    records: person.records.sort(bySize).map((record) => ({ ...record, share: share(record.seconds, person.seconds) })),
    // Newest day first.
    days: person.days.sort((a, b) => b.date.localeCompare(a.date)).map((day) => ({ ...day, share: share(day.seconds, person.seconds) })),
  })).sort((a, b) => bySize(a, b) || a.name.localeCompare(b.name));
}

// The People view's CSV: one row per person and kind of work.
export function peopleCsvRows(rows: PersonRow[]): [string, string, number][] {
  return rows.flatMap((person) => person.kinds.map((kind): [string, string, number] =>
    [person.name, activityLabels[kind.activity], kind.seconds]));
}
