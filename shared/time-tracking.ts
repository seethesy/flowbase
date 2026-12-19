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

// The four groups the report shows kinds of work in. Stored time keeps its
// detailed kind, so a kind can move to another group without losing history.
export const workGroups = ["sales", "planning", "operations", "other"] as const;
export type WorkGroup = (typeof workGroups)[number];
export const workGroupLabels: Record<WorkGroup, string> = {
  sales: "Sales",
  planning: "Event planning",
  operations: "Operations",
  other: "Other",
};
const groupOfKind: Partial<Record<ActivityType, WorkGroup>> = {
  lead_follow_up: "sales",
  client_work: "sales",
  proposal_work: "sales",
  event_planning: "planning",
  beo_editing: "planning",
  prep: "planning",
  assigning: "planning",
  inventory: "operations",
  kitchen: "operations",
  general: "other",
};
// A kind with no group yet counts under Other.
export const workGroupOf = (activity: string): WorkGroup =>
  groupOfKind[activity as ActivityType] ?? "other";

// Time split into the four groups, in their fixed order, each with the
// detailed kinds that make it up (longest first). Only groups with time.
export type GroupSplit = {
  group: WorkGroup;
  seconds: number;
  share: number;
  kinds: { activity: ActivityType; seconds: number }[];
};
const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
const bySize = (a: { seconds: number }, b: { seconds: number }) => b.seconds - a.seconds;
export function groupSplit(rows: { activity: ActivityType; seconds: number }[]): GroupSplit[] {
  const total = rows.reduce((sum, row) => sum + row.seconds, 0);
  return workGroups.flatMap((group) => {
    const kinds = new Map<ActivityType, number>();
    for (const row of rows)
      if (workGroupOf(row.activity) === group) kinds.set(row.activity, (kinds.get(row.activity) ?? 0) + row.seconds);
    const seconds = [...kinds.values()].reduce((sum, value) => sum + value, 0);
    if (!kinds.size) return [];
    return [{
      group,
      seconds,
      share: share(seconds, total),
      kinds: [...kinds].map(([activity, time]) => ({ activity, seconds: time })).sort(bySize),
    }];
  });
}

// One row of the People view: a person's total for the range and how
// it splits by kind of work (in the four groups), by record and by New York
// day. Every split adds up to the total (all come from the same sessions).
export type PersonSplit = { seconds: number; share: number };
export type PersonRow = {
  userId: string;
  name: string;
  seconds: number;
  kinds: (PersonSplit & { activity: ActivityType })[];
  groups: GroupSplit[];
  records: (PersonSplit & Omit<RecordRow, "userId" | "seconds">)[];
  days: (PersonSplit & { date: string })[];
};

export function peopleRows(report: Pick<TimeReport, "workload" | "byRecord" | "byDay">): PersonRow[] {
  const people = new Map<string, PersonRow>();
  for (const row of report.workload) {
    const person = people.get(row.userId)
      ?? { userId: row.userId, name: row.userName ?? row.userId, seconds: 0, kinds: [], groups: [], records: [], days: [] };
    person.seconds += row.seconds;
    person.kinds.push({ activity: row.activity, seconds: row.seconds, share: 0 });
    people.set(row.userId, person);
  }
  for (const { userId, seconds, ...record } of report.byRecord)
    people.get(userId)?.records.push({ ...record, seconds, share: 0 });
  for (const { userId, date, seconds } of report.byDay)
    people.get(userId)?.days.push({ date, seconds, share: 0 });
  return [...people.values()].map((person) => ({
    ...person,
    kinds: person.kinds.sort(bySize).map((kind) => ({ ...kind, share: share(kind.seconds, person.seconds) })),
    groups: groupSplit(person.kinds),
    records: person.records.sort(bySize).map((record) => ({ ...record, share: share(record.seconds, person.seconds) })),
    // Newest day first.
    days: person.days.sort((a, b) => b.date.localeCompare(a.date)).map((day) => ({ ...day, share: share(day.seconds, person.seconds) })),
  })).sort((a, b) => bySize(a, b) || a.name.localeCompare(b.name));
}

// The People view's CSV: one row per person and kind of work, with the
// kind's group.
export function peopleCsvRows(rows: PersonRow[]): [string, string, string, number][] {
  return rows.flatMap((person) => person.kinds.map((kind): [string, string, string, number] =>
    [person.name, workGroupLabels[workGroupOf(kind.activity)], activityLabels[kind.activity], kind.seconds]));
}

// The job an entry's time belongs to (an event, or a lead with no event
// yet), or the record itself when it belongs to none (a client, a task on
// neither), or nothing: time on no record, or on one the viewer can't open.
type Owner = { key: string; type: JobType | "client" | "task" | null; id: string | null; title: string | null; date: string | null };
const NOTHING: Owner = { key: "none", type: null, id: null, title: null, date: null };
const recordKey = (type: string, id: string) => `${type}:${id}`;
function ownerOf(entry: TimeEntry, records: Map<string, TimeRecord>): Owner {
  if (!entry.recordType || !entry.recordId) return NOTHING;
  const record = records.get(recordKey(entry.recordType, entry.recordId));
  if (!record || record.title === null) return NOTHING;
  if (record.jobType && record.jobId)
    return { key: recordKey(record.jobType, record.jobId), type: record.jobType, id: record.jobId, title: record.jobTitle, date: record.jobDate };
  if (record.recordType === "client" || record.recordType === "task")
    return { key: recordKey(record.recordType, record.recordId), type: record.recordType, id: record.recordId, title: record.title, date: null };
  return NOTHING;
}
const recordMap = (records: TimeRecord[]) =>
  new Map(records.map((record) => [recordKey(record.recordType, record.recordId), record]));
const recordOrder: TrackedRecordType[] = ["lead", "proposal", "event", "beo", "task", "client"];

// By date: each New York day (newest first) with one row per person (largest
// first), and in each row what they worked on, one line per job (or record)
// and group, longest first. Lines add up to the person's row, rows to the day.
export type DateLine = {
  key: string;
  group: WorkGroup;
  // The job or record the time was on; null for time not tied to a record.
  owner: { type: JobType | "client" | "task"; id: string; title: string } | null;
  // The kinds of record touched, in a fixed order: "lead and proposal".
  recordTypes: TrackedRecordType[];
  seconds: number;
};
export type DatePerson = { key: string; userId: string; name: string; seconds: number; groups: GroupSplit[]; lines: DateLine[] };
export type ReportDay = { date: string; seconds: number; people: DatePerson[] };
export function dateGroups(report: Pick<TimeReport, "workload" | "entries" | "records">): ReportDay[] {
  const names = new Map(report.workload.map((row) => [row.userId, row.userName ?? row.userId]));
  const records = recordMap(report.records);
  const days = new Map<string, Map<string, TimeEntry[]>>();
  for (const entry of report.entries) {
    const day = days.get(entry.date) ?? new Map<string, TimeEntry[]>();
    day.set(entry.userId, [...(day.get(entry.userId) ?? []), entry]);
    days.set(entry.date, day);
  }
  return [...days].sort(([a], [b]) => b.localeCompare(a)).map(([date, byUser]) => {
    const people = [...byUser].map(([userId, entries]): DatePerson => {
      const lines = new Map<string, DateLine>();
      for (const entry of entries) {
        const owner = ownerOf(entry, records);
        const group = workGroupOf(entry.activity);
        const key = `${owner.key}|${group}`;
        const line = lines.get(key) ?? {
          key, group, recordTypes: [], seconds: 0,
          owner: owner.type && owner.id ? { type: owner.type, id: owner.id, title: owner.title ?? "" } : null,
        };
        line.seconds += entry.seconds;
        if (line.owner && entry.recordType && !line.recordTypes.includes(entry.recordType)) line.recordTypes.push(entry.recordType);
        lines.set(key, line);
      }
      return {
        key: `${date}:${userId}`,
        userId,
        name: names.get(userId) ?? userId,
        seconds: entries.reduce((sum, entry) => sum + entry.seconds, 0),
        groups: groupSplit(entries),
        lines: [...lines.values()]
          .map((line) => ({ ...line, recordTypes: recordOrder.filter((type) => line.recordTypes.includes(type)) }))
          .sort((a, b) => bySize(a, b) || Number(!a.owner) - Number(!b.owner) || (a.owner?.title ?? "").localeCompare(b.owner?.title ?? "")),
      };
    }).sort((a, b) => bySize(a, b) || a.name.localeCompare(b.name));
    return { date, seconds: people.reduce((sum, person) => sum + person.seconds, 0), people };
  });
}

// By event: one row per job with all the time spent on it, largest first, and a
// last row for time tied to no event or lead (a client, a task on neither, no
// record, or a record the viewer can't open). No time counts in two rows, so the
// rows add up to the range's total.
export const workLineKinds = ["lead", "proposals", "event", "beo", "tasks", "clients", "none"] as const;
export type WorkLineKind = (typeof workLineKinds)[number];
export type WorkLine = { kind: WorkLineKind; seconds: number; recordIds: string[] };
export type EventRow = {
  key: string;
  // Null for the last row, time tied to no event or lead.
  job: { type: JobType; id: string; title: string; date: string | null } | null;
  people: number;
  seconds: number;
  groups: GroupSplit[];
  // In workLineKinds order, only those with time; they add up to the row.
  lines: WorkLine[];
};
const lineOfRecord: Record<TrackedRecordType, WorkLineKind> = {
  lead: "lead",
  proposal: "proposals",
  event: "event",
  beo: "beo",
  task: "tasks",
  client: "clients",
};
type RowParts = { job: EventRow["job"]; entries: TimeEntry[]; lines: Map<WorkLineKind, { seconds: number; ids: Set<string> }> };
export function eventRows(report: Pick<TimeReport, "entries" | "records">): EventRow[] {
  const records = recordMap(report.records);
  const rows = new Map<string, RowParts>();
  for (const entry of report.entries) {
    const owner = ownerOf(entry, records);
    const job = (owner.type === "event" || owner.type === "lead") && owner.id
      ? { type: owner.type, id: owner.id, title: owner.title ?? "", date: owner.date }
      : null;
    const key = job ? owner.key : "none";
    const row: RowParts = rows.get(key) ?? { job, entries: [], lines: new Map() };
    row.entries.push(entry);
    // Time on a record the viewer can't open reads as not tied to a record.
    const kind: WorkLineKind = owner === NOTHING || !entry.recordType ? "none" : lineOfRecord[entry.recordType];
    const line = row.lines.get(kind) ?? { seconds: 0, ids: new Set<string>() };
    line.seconds += entry.seconds;
    if (kind !== "none" && entry.recordId) line.ids.add(entry.recordId);
    row.lines.set(kind, line);
    rows.set(key, row);
  }
  return [...rows].map(([key, row]): EventRow => ({
    key,
    job: row.job,
    people: new Set(row.entries.map((entry) => entry.userId)).size,
    seconds: row.entries.reduce((sum, entry) => sum + entry.seconds, 0),
    groups: groupSplit(row.entries),
    lines: workLineKinds.flatMap((kind) => {
      const line = row.lines.get(kind);
      return line ? [{ kind, seconds: line.seconds, recordIds: [...line.ids] }] : [];
    }),
  })).sort((a, b) => Number(!a.job) - Number(!b.job) || bySize(a, b) || (a.job?.title ?? "").localeCompare(b.job?.title ?? ""));
}

// Time per proposal the viewer can open, largest first, with the job it
// counts toward (the operational reports' list).
export type ProposalTotal = { proposalId: string; title: string; jobTitle: string; people: number; seconds: number };
export function proposalTotals(report: Pick<TimeReport, "entries" | "records">): ProposalTotal[] {
  const records = recordMap(report.records);
  const totals = new Map<string, ProposalTotal & { users: Set<string> }>();
  for (const entry of report.entries) {
    if (entry.recordType !== "proposal" || !entry.recordId) continue;
    const record = records.get(recordKey("proposal", entry.recordId));
    if (!record?.title) continue;
    const total = totals.get(entry.recordId)
      ?? { proposalId: entry.recordId, title: record.title, jobTitle: record.jobTitle ?? "", people: 0, seconds: 0, users: new Set<string>() };
    total.seconds += entry.seconds;
    total.users.add(entry.userId);
    totals.set(entry.recordId, total);
  }
  return [...totals.values()]
    .map(({ users, ...total }) => ({ ...total, people: users.size }))
    .sort((a, b) => bySize(a, b) || a.title.localeCompare(b.title));
}

// The By event CSV: one row per event (or lead) and linked piece of work.
export const workLineLabels: Record<WorkLineKind, string> = {
  lead: "Lead",
  proposals: "Proposals",
  event: "Event page",
  beo: "BEO",
  tasks: "Tasks",
  clients: "Clients",
  none: "Not tied to a record",
};
export const NO_EVENT_LABEL = "Not tied to an event or lead";
export function eventCsvRows(rows: EventRow[]): [string, string, string, string, number][] {
  return rows.flatMap((row) => row.lines.map((line): [string, string, string, string, number] => [
    row.job?.title ?? NO_EVENT_LABEL,
    row.job?.date ?? "",
    row.job ? (row.job.type === "event" ? "Event" : "Lead, no event yet") : "",
    line.recordIds.length > 1 ? `${workLineLabels[line.kind]} (${line.recordIds.length})` : workLineLabels[line.kind],
    line.seconds,
  ]));
}

// The By date CSV: one row per day, person, record and kind of work, with the
// kind's group. A record the viewer can't open reads as the kind of work.
export function dateCsvRows(report: Pick<TimeReport, "workload" | "entries" | "records">): [string, string, string, string, string, number][] {
  const names = new Map(report.workload.map((row) => [row.userId, row.userName ?? row.userId]));
  const records = recordMap(report.records);
  return report.entries.map((entry) => [
    entry.date,
    names.get(entry.userId) ?? entry.userId,
    workGroupLabels[workGroupOf(entry.activity)],
    activityLabels[entry.activity],
    (entry.recordType && entry.recordId ? records.get(recordKey(entry.recordType, entry.recordId))?.title : null)
      ?? activityLabels[entry.activity],
    entry.seconds,
  ]);
}
