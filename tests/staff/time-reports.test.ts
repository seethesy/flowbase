import { describe, expect, it } from "vitest";
import { activityTypeSchema, type TimeEntry, type TimeRecord, type TimeReport } from "../../shared/time-tracking";
import {
  dateCsvRows,
  dateGroups,
  eventCsvRows,
  eventRows,
  groupSplit,
  peopleRows,
  proposalTotals,
  workGroupOf,
} from "../../shared/time-reports";

// Sales › Time Tracking's four groups of work, and the By date and By
// event views, built in the browser from the report's entries (per day,
// person, record and kind of work) and records (each record's title and job).
const H = 3600;
const M = 60;
const sky = "a1000000-0000-4000-8000-000000000001";
const evan = "a1000000-0000-4000-8000-000000000002";
const jamie = "a1000000-0000-4000-8000-000000000003";
// The Alder dinner: a lead that became an event, with two proposals, a BEO and tasks.
const alderLead = "b1000000-0000-4000-8000-000000000001";
const alderEvent = "b1000000-0000-4000-8000-000000000002";
const alderMenu = "b1000000-0000-4000-8000-000000000003";
const alderBar = "b1000000-0000-4000-8000-000000000004";
const alderBeo = "b1000000-0000-4000-8000-000000000005";
const alderTask = "b1000000-0000-4000-8000-000000000006";
const alderCall = "b1000000-0000-4000-8000-000000000007";
// The Brightside brunch: a lead with no event yet, and a proposal.
const brunchLead = "c1000000-0000-4000-8000-000000000001";
const brunchMenu = "c1000000-0000-4000-8000-000000000002";
// A client, a task on no event or lead, and an event the viewer can't open.
const client = "d1000000-0000-4000-8000-000000000001";
const looseTask = "d1000000-0000-4000-8000-000000000002";
const hiddenEvent = "d1000000-0000-4000-8000-000000000003";

const alder = { jobType: "event" as const, jobId: alderEvent, jobTitle: "Alder anniversary dinner", jobDate: "2027-01-09" };
const brunch = { jobType: "lead" as const, jobId: brunchLead, jobTitle: "Brightside brunch inquiry", jobDate: "2027-02-14" };
const none = { jobType: null, jobId: null, jobTitle: null, jobDate: null };
const records: TimeRecord[] = [
  { recordType: "lead", recordId: alderLead, title: "Alder anniversary inquiry", ...alder },
  { recordType: "event", recordId: alderEvent, title: "Alder anniversary dinner", ...alder },
  { recordType: "proposal", recordId: alderMenu, title: "Dinner menu", ...alder },
  { recordType: "proposal", recordId: alderBar, title: "Bar package", ...alder },
  { recordType: "beo", recordId: alderBeo, title: "BEO: Alder anniversary dinner", ...alder },
  { recordType: "task", recordId: alderTask, title: "Confirm florist", ...alder },
  { recordType: "task", recordId: alderCall, title: "Call back", ...alder },
  { recordType: "lead", recordId: brunchLead, title: "Brightside brunch inquiry", ...brunch },
  { recordType: "proposal", recordId: brunchMenu, title: "Brunch menu", ...brunch },
  { recordType: "client", recordId: client, title: "Harbor & Co.", ...none },
  { recordType: "task", recordId: looseTask, title: "Order linen", ...none },
  { recordType: "event", recordId: hiddenEvent, title: null, ...none },
];
const entry = (date: string, userId: string, record: [TimeEntry["recordType"], string] | null, activity: TimeEntry["activity"], seconds: number): TimeEntry =>
  ({ date, userId, recordType: record?.[0] ?? null, recordId: record?.[1] ?? null, activity, seconds });
const entries: TimeEntry[] = [
  entry("2026-12-16", sky, ["lead", alderLead], "lead_follow_up", 50 * M),
  entry("2026-12-16", sky, ["proposal", alderMenu], "proposal_work", 45 * M),
  entry("2026-12-16", sky, ["lead", brunchLead], "lead_follow_up", 35 * M),
  entry("2026-12-16", sky, ["event", alderEvent], "event_planning", 52 * M),
  entry("2026-12-16", sky, ["beo", alderBeo], "beo_editing", 30 * M),
  entry("2026-12-16", sky, null, "general", 38 * M),
  entry("2026-12-16", evan, ["task", alderTask], "assigning", 25 * M),
  entry("2026-12-16", evan, null, "inventory", 2 * H),
  entry("2026-12-16", jamie, ["client", client], "client_work", 20 * M),
  entry("2026-12-16", jamie, ["event", hiddenEvent], "event_planning", 15 * M),
  entry("2026-12-15", sky, ["proposal", alderBar], "proposal_work", 40 * M),
  entry("2026-12-15", sky, ["task", alderCall], "prep", 15 * M),
  entry("2026-12-15", evan, ["proposal", brunchMenu], "proposal_work", 35 * M),
  entry("2026-12-15", evan, ["task", looseTask], "assigning", 10 * M),
  entry("2026-12-15", evan, null, "kitchen", H),
];
// The workload the same sessions give: per person and kind of work.
const workload = Object.values(entries.reduce<Record<string, TimeReport["workload"][number]>>((all, row) => {
  const key = `${row.userId}:${row.activity}`;
  const name = { [sky]: "Sky Lee", [evan]: "Evan Park", [jamie]: "Jamie Reed" }[row.userId];
  all[key] = { userId: row.userId, userName: name, activity: row.activity, seconds: (all[key]?.seconds ?? 0) + row.seconds };
  return all;
}, {}));
const report = { workload, entries, records };
const sum = (rows: { seconds: number }[]) => rows.reduce((total, row) => total + row.seconds, 0);
const total = sum(entries);

describe("the four groups of work", () => {
  it("puts each stored kind in its group, and a kind with no group yet under Other", () => {
    expect(Object.fromEntries(activityTypeSchema.options.map((kind) => [kind, workGroupOf(kind)]))).toEqual({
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
    });
    expect(workGroupOf("catering_tasting")).toBe("other");
  });

  it("keeps every person's total, and the detailed kinds beneath each group", () => {
    const rows = peopleRows({ workload, byRecord: [], byDay: [] });
    for (const row of rows) {
      expect(sum(row.groups)).toBe(sum(workload.filter((kind) => kind.userId === row.userId)));
      expect(row.groups.flatMap((group) => group.kinds).sort((a, b) => a.activity.localeCompare(b.activity)))
        .toEqual(row.kinds.map(({ activity, seconds }) => ({ activity, seconds })).sort((a, b) => a.activity.localeCompare(b.activity)));
    }
    // The groups only read the stored kinds; they never change them.
    expect(workload.map((row) => row.activity).sort()).toEqual([...new Set(entries.map((row) => `${row.userId}:${row.activity}`))]
      .map((key) => key.split(":")[1]).sort());
  });

  it("orders the groups Sales, Event planning, Operations, Other and leaves out empty ones", () => {
    const split = groupSplit([
      { activity: "general", seconds: 10 },
      { activity: "kitchen", seconds: 20 },
      { activity: "lead_follow_up", seconds: 30 },
    ]);
    expect(split.map((group) => group.group)).toEqual(["sales", "operations", "other"]);
    expect(split.map((group) => group.share)).toEqual([0.5, 1 / 3, 1 / 6]);
  });
});

describe("dateGroups", () => {
  const days = dateGroups(report);

  it("lists each day newest first with its people count and total", () => {
    expect(days.map((day) => [day.date, day.people.length, day.seconds])).toEqual([
      ["2026-12-16", 3, sum(entries.filter((row) => row.date === "2026-12-16"))],
      ["2026-12-15", 2, sum(entries.filter((row) => row.date === "2026-12-15"))],
    ]);
    expect(days[0].people.map((person) => person.name)).toEqual(["Sky Lee", "Evan Park", "Jamie Reed"]);
    expect(sum(days)).toBe(total);
  });

  it("splits each person's day in at most four groups, adding up to the row", () => {
    for (const person of days.flatMap((day) => day.people)) {
      expect(person.groups.length).toBeLessThanOrEqual(4);
      expect(sum(person.groups)).toBe(person.seconds);
      expect(sum(person.lines)).toBe(person.seconds);
    }
    for (const day of days) expect(sum(day.people)).toBe(day.seconds);
  });

  it("opens a row onto one line per job and group, longest first, with the kinds of record touched", () => {
    const sky16 = days[0].people[0];
    expect(sky16.lines.map((line) => [line.group, line.owner?.title ?? null, line.recordTypes, line.seconds])).toEqual([
      ["planning", "Alder anniversary dinner", ["event", "beo"], 82 * M],
      ["sales", "Alder anniversary dinner", ["lead", "proposal"], 95 * M],
      ["other", null, [], 38 * M],
      ["sales", "Brightside brunch inquiry", ["lead"], 35 * M],
    ].sort((a, b) => (b[3] as number) - (a[3] as number)));
    expect(sky16.lines.find((line) => line.owner?.title === "Brightside brunch inquiry")!.owner).toEqual({ type: "lead", id: brunchLead, title: "Brightside brunch inquiry" });
  });

  it("reads time with no record, or on a record the viewer can't open, as not tied to a record", () => {
    const jamie16 = days[0].people.find((person) => person.userId === jamie)!;
    expect(jamie16.lines.map((line) => [line.group, line.owner?.type ?? null, line.seconds])).toEqual([
      ["sales", "client", 20 * M],
      ["planning", null, 15 * M],
    ]);
    const evan16 = days[0].people.find((person) => person.userId === evan)!;
    expect(evan16.lines.map((line) => [line.group, line.owner?.title ?? null])).toEqual([
      ["operations", null],
      ["planning", "Alder anniversary dinner"],
    ]);
  });

  it("has no days for a range with no time", () => {
    expect(dateGroups({ workload: [], entries: [], records: [] })).toEqual([]);
  });

  it("exports one CSV row per day, person, record and kind of work, with its group", () => {
    const csv = dateCsvRows(report);
    expect(csv).toHaveLength(entries.length);
    expect(csv[0]).toEqual(["2026-12-16", "Sky Lee", "Sales", "Lead Follow-Up", "Alder anniversary inquiry", 50 * M]);
    // A record the viewer can't open reads as the kind of work.
    expect(csv.find((row) => row[1] === "Jamie Reed" && row[3] === "Event Prep")![4]).toBe("Event Prep");
  });
});

describe("eventRows", () => {
  const rows = eventRows(report);
  const row = (title: string) => rows.find((each) => each.job?.title === title)!;

  it("counts an event's lead, proposals, event page, BEO and tasks once each in its row", () => {
    const dinner = row("Alder anniversary dinner");
    expect(dinner.job).toEqual({ type: "event", id: alderEvent, title: "Alder anniversary dinner", date: "2027-01-09" });
    expect(dinner.lines.map((line) => [line.kind, line.seconds, line.recordIds.length])).toEqual([
      ["lead", 50 * M, 1],
      ["proposals", 85 * M, 2],
      ["event", 52 * M, 1],
      ["beo", 30 * M, 1],
      ["tasks", 40 * M, 2],
    ]);
    expect(dinner.seconds).toBe(257 * M);
    expect(sum(dinner.lines)).toBe(dinner.seconds);
    expect(dinner.people).toBe(2);
  });

  it("gives a lead with no event yet its own row, with its lead and proposal time", () => {
    const lead = row("Brightside brunch inquiry");
    expect(lead.job?.type).toBe("lead");
    expect(lead.lines.map((line) => [line.kind, line.seconds])).toEqual([["lead", 35 * M], ["proposals", 35 * M]]);
    // Once its event is made, the same time shows under the event and the lead row goes.
    const booked = records.map((record) => (record.jobId === brunchLead
      ? { ...record, jobType: "event" as const, jobId: "c1000000-0000-4000-8000-000000000009", jobTitle: "Brightside brunch", jobDate: "2027-02-14" }
      : record));
    const after = eventRows({ entries, records: booked });
    expect(after.find((each) => each.job?.type === "lead")).toBeUndefined();
    expect(after.find((each) => each.job?.title === "Brightside brunch")!.seconds).toBe(70 * M);
  });

  it("gathers time tied to no event or lead in a last row", () => {
    const last = rows[rows.length - 1];
    expect(last.job).toBeNull();
    expect(last.lines.map((line) => [line.kind, line.seconds])).toEqual([
      ["tasks", 10 * M],
      ["clients", 20 * M],
      ["none", 38 * M + 2 * H + 15 * M + H],
    ]);
    expect(sum(last.lines)).toBe(last.seconds);
  });

  it("counts no time in two rows: the rows add up to the range's total", () => {
    expect(sum(rows)).toBe(total);
    expect(sum(rows)).toBe(sum(peopleRows({ workload, byRecord: [], byDay: [] })));
    // Largest first, the last row last.
    expect(rows.map((each) => each.job?.title ?? null)).toEqual(["Alder anniversary dinner", "Brightside brunch inquiry", null]);
    for (const each of rows) expect(sum(each.groups)).toBe(each.seconds);
  });

  it("has no rows for a range with no time", () => {
    expect(eventRows({ entries: [], records: [] })).toEqual([]);
  });

  it("exports one CSV row per event and linked piece of work", () => {
    expect(eventCsvRows(rows).slice(0, 6)).toEqual([
      ["Alder anniversary dinner", "2027-01-09", "Event", "Lead", 50 * M],
      ["Alder anniversary dinner", "2027-01-09", "Event", "Proposals (2)", 85 * M],
      ["Alder anniversary dinner", "2027-01-09", "Event", "Event Page", 52 * M],
      ["Alder anniversary dinner", "2027-01-09", "Event", "BEO", 30 * M],
      ["Alder anniversary dinner", "2027-01-09", "Event", "Tasks (2)", 40 * M],
      ["Brightside brunch inquiry", "2027-02-14", "Lead, no event yet", "Lead", 35 * M],
    ]);
    expect(eventCsvRows(rows).at(-1)).toEqual(["Not tied to an event or lead", "", "", "Not tied to a record", 38 * M + 2 * H + 15 * M + H]);
  });
});

describe("proposalTotals", () => {
  it("totals each proposal the viewer can open, with the job it counts toward", () => {
    expect(proposalTotals(report)).toEqual([
      { proposalId: alderMenu, title: "Dinner menu", jobTitle: "Alder anniversary dinner", people: 1, seconds: 45 * M },
      { proposalId: alderBar, title: "Bar package", jobTitle: "Alder anniversary dinner", people: 1, seconds: 40 * M },
      { proposalId: brunchMenu, title: "Brunch menu", jobTitle: "Brightside brunch inquiry", people: 1, seconds: 35 * M },
    ]);
  });
});
