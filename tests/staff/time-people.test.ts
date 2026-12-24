import { describe, expect, it } from "vitest";
import { timeReportView, type TimeReport } from "../../shared/time-tracking";
import { peopleCsvRows, peopleRows } from "../../shared/time-reports";

// The People view of Sales › Time Tracking, built in the browser from
// the report's workload (per user and kind of work), byRecord (per user and
// record) and byDay (per user and New York day) rows.
const ana = "a0000000-0000-4000-8000-000000000001";
const ben = "a0000000-0000-4000-8000-000000000002";
const cy = "a0000000-0000-4000-8000-000000000003";
const gala = "e0000000-0000-4000-8000-000000000001";
const menu = "b0000000-0000-4000-8000-000000000001";
const H = 3600;

const report: Pick<TimeReport, "workload" | "byRecord" | "byDay"> = {
  workload: [
    { userId: ana, userName: "Ana", activity: "lead_follow_up", seconds: 2 * H },
    { userId: ana, userName: "Ana", activity: "proposal_work", seconds: 3 * H },
    { userId: ana, userName: "Ana", activity: "general", seconds: H },
    { userId: ben, userName: "Ben", activity: "kitchen", seconds: 30 * 60 },
    { userId: cy, userName: "Cy", activity: "event_planning", seconds: 9 * H },
  ],
  byRecord: [
    { userId: ana, recordType: "proposal", recordId: menu, activity: "proposal_work", what: "Gala menu", seconds: 3 * H },
    { userId: ana, recordType: "event", recordId: gala, activity: "lead_follow_up", what: "Fall gala", seconds: 2 * H },
    { userId: ana, recordType: null, recordId: null, activity: "general", what: "General", seconds: H },
    { userId: ben, recordType: null, recordId: null, activity: "kitchen", what: "Kitchen", seconds: 30 * 60 },
    { userId: cy, recordType: "event", recordId: gala, activity: "event_planning", what: "Fall gala", seconds: 9 * H },
  ],
  byDay: [
    { userId: ana, date: "2026-12-01", seconds: 4 * H },
    { userId: ana, date: "2026-12-03", seconds: 2 * H },
    { userId: ben, date: "2026-12-02", seconds: 30 * 60 },
    { userId: cy, date: "2026-12-02", seconds: 5 * H },
    { userId: cy, date: "2026-12-04", seconds: 4 * H },
  ],
};

const sum = (rows: { seconds: number }[]) => rows.reduce((total, row) => total + row.seconds, 0);

describe("peopleRows", () => {
  const rows = peopleRows(report);

  it("has one row per person with their total, largest first", () => {
    expect(rows.map((row) => [row.name, row.seconds])).toEqual([
      ["Cy", 9 * H],
      ["Ana", 6 * H],
      ["Ben", 30 * 60],
    ]);
  });

  it("splits each total by kind of work, record and day, each adding up to it", () => {
    for (const row of rows) {
      expect(sum(row.kinds)).toBe(row.seconds);
      expect(sum(row.records)).toBe(row.seconds);
      expect(sum(row.days)).toBe(row.seconds);
      expect(row.kinds.reduce((total, kind) => total + kind.share, 0)).toBeCloseTo(1);
    }
    const ana = rows.find((row) => row.name === "Ana")!;
    expect(ana.kinds.map((kind) => [kind.activity, kind.share])).toEqual([
      ["proposal_work", 0.5],
      ["lead_follow_up", 2 / 6],
      ["general", 1 / 6],
    ]);
    expect(ana.records.map((record) => record.what)).toEqual(["Gala menu", "Fall gala", "General"]);
  });

  it("counts days active and lists the days newest first", () => {
    const ana = rows.find((row) => row.name === "Ana")!;
    expect(ana.days.map((day) => day.date)).toEqual(["2026-12-03", "2026-12-01"]);
    expect(rows.map((row) => row.days.length)).toEqual([2, 2, 1]);
  });

  it("has no rows for an empty range, and names someone without a name by id", () => {
    expect(peopleRows({ workload: [], byRecord: [], byDay: [] })).toEqual([]);
    const [row] = peopleRows({ workload: [{ userId: ana, activity: "general", seconds: 60 }], byRecord: [], byDay: [] });
    expect(row.name).toBe(ana);
  });

  it("splits each total into at most the four groups, adding up to it", () => {
    for (const row of rows) {
      expect(row.groups.length).toBeLessThanOrEqual(4);
      expect(sum(row.groups)).toBe(row.seconds);
    }
    const ana = rows.find((row) => row.name === "Ana")!;
    expect(ana.groups.map((group) => [group.group, group.seconds, group.share])).toEqual([
      ["sales", 5 * H, 5 / 6],
      ["other", H, 1 / 6],
    ]);
    // A group keeps the detailed kinds that make it up, longest first.
    expect(ana.groups[0].kinds).toEqual([
      { activity: "proposal_work", seconds: 3 * H },
      { activity: "lead_follow_up", seconds: 2 * H },
    ]);
    expect(rows.find((row) => row.name === "Cy")!.groups.map((group) => group.group)).toEqual(["planning"]);
  });

  it("exports one CSV row per person and kind of work, with its group", () => {
    expect(peopleCsvRows(rows)).toEqual([
      ["Cy", "Event Planning", "Event Prep", 9 * H],
      ["Ana", "Sales", "Proposal Work", 3 * H],
      ["Ana", "Sales", "Lead Follow-Up", 2 * H],
      ["Ana", "Other", "General", H],
      ["Ben", "Operations", "Kitchen", 30 * 60],
    ]);
  });
});

describe("timeReportView", () => {
  it("opens People by default and an old Summary link on By event", () => {
    expect(timeReportView(null)).toBe("people");
    expect(timeReportView("nonsense")).toBe("people");
    expect(timeReportView("summary")).toBe("by-event");
    expect(timeReportView("by-event")).toBe("by-event");
    expect(timeReportView("by-date")).toBe("by-date");
  });
});
