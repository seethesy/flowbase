import { describe, expect, it } from "vitest";
import {
  dueBucket,
  dueOf,
  endOfBusinessDay,
  offsetLabel,
  quickDue,
  taskRowState,
  taskFilterSchema,
  taskTemplateInputSchema,
  taskViewInputSchema,
  templateDueAt,
} from "../../shared/tasks";
import { taskFields } from "../../shared/fields/tasks";
import { withoutRemovedFields } from "../../shared/layout";
import { mayManageTask } from "../../shared/policy";
import { fieldText } from "../../src/components/layout-fields";

it("has no Priority field, and labels Assignee and Manager", () => {
  expect(taskFields.fields.some((field) => field.key === "priority")).toBe(false);
  expect(taskFields.fields.find((field) => field.key === "assignees")?.label).toBe("Assignee");
});

it("reads a saved layout that names Priority without it", () => {
  type Doc = Parameters<typeof withoutRemovedFields>[1];
  const card = {
    filters: [{ field: "priority", op: "is", value: "high" }, { field: "status", op: "is_not", value: "done" }],
    sort: { field: "priority", dir: "asc" },
    limit: 10,
    display: { type: "table", columns: [{ key: "title" }, { key: "priority" }, { key: "dueAt" }] },
  };
  const home = withoutRemovedFields("dashboard.home", { blocks: [{ kind: "builtin", id: "my-tasks", data: card }] } as unknown as Doc);
  expect(home.blocks[0]).toMatchObject({ data: {
    filters: [{ field: "status", op: "is_not", value: "done" }],
    sort: undefined,
    display: { columns: [{ key: "title" }, { key: "dueAt" }] },
  } });
  const custom = withoutRemovedFields("dashboard.home", { blocks: [{ kind: "card", id: "mine", card: { ...card, title: "Mine", source: { type: "list", list: "tasks" } } }] } as unknown as Doc);
  expect(custom.blocks[0]).toMatchObject({ card: { display: { columns: [{ key: "title" }, { key: "dueAt" }] } } });
  // Other lists keep a field of the same name.
  const proposals = withoutRemovedFields("dashboard.home", { blocks: [{ kind: "card", id: "p", card: { ...card, title: "P", source: { type: "list", list: "proposals" } } }] } as unknown as Doc);
  expect(proposals.blocks[0]).toMatchObject({ card: { sort: { field: "priority" } } });
  const page = withoutRemovedFields("tasks.detail", { blocks: [], glance: ["status", "priority", "dueAt"] } as unknown as Doc);
  expect(page.glance).toEqual(["status", "dueAt"]);
});

it("labels the saved overseer field Manager and renders every manager", () => {
  expect(taskFields.fields.find((field) => field.key === "overseer")?.label).toBe("Manager");
  expect(fieldText("tasks", "overseer", { overseer: [
    { id: "one", name: "First" }, { id: "two", name: "Second" },
  ] })).toBe("First, Second");
});

it("lets any listed manager manage a task", () => {
  const task = { createdBy: null, managerIds: ["one", "two"] };
  const actor = (userId: string) => ({ userId, role: "part_time_staff" as const });
  expect(mayManageTask(actor("one"), task)).toBe(true);
  expect(mayManageTask(actor("two"), task)).toBe(true);
  expect(mayManageTask(actor("other"), task)).toBe(false);
});

// The pure rules behind the task dashboard, saved views and
// task templates. Times are New York business time.

describe("dueBucket", () => {
  // 10:00 EDT on Oct 29, 2026.
  const now = new Date("2026-10-29T14:00:00.000Z");
  it("sorts by business day, not UTC day", () => {
    expect(dueBucket("2026-10-29T13:00:00.000Z", now)).toBe("overdue");
    expect(dueBucket("2026-10-29T15:00:00.000Z", now)).toBe("today");
    // 11:59 PM New York is already the 30th in UTC: still today.
    expect(dueBucket("2026-10-30T03:59:00.000Z", now)).toBe("today");
    expect(dueBucket("2026-10-30T04:00:00.000Z", now)).toBe("upcoming");
    expect(dueBucket(null, now)).toBe("upcoming");
  });
});

// A due date with no time means the end of that day in New York.
describe("date-only dues", () => {
  const due = dueOf("2026-10-29", "");
  it("is stored as the day's last instant, with no time", () => {
    expect(due).toEqual({ dueAt: "2026-10-30T03:59:59.999Z", dueHasTime: false });
    expect(endOfBusinessDay("2026-12-15").toISOString()).toBe("2026-12-16T04:59:59.999Z");
    expect(dueOf("2026-10-29", "15:00")).toEqual({ dueAt: "2026-10-29T19:00:00.000Z", dueHasTime: true });
  });

  it("is due today (yellow) at 11:00 PM New York time and overdue the next day", () => {
    const task = { status: "todo" as const, dueAt: due.dueAt };
    expect(taskRowState(task, new Date("2026-10-29T13:00:00.000Z"))).toBe("today");
    // 11:00 PM EDT.
    expect(taskRowState(task, new Date("2026-10-30T03:00:00.000Z"))).toBe("today");
    // Just past midnight in New York.
    expect(taskRowState(task, new Date("2026-10-30T04:00:00.000Z"))).toBe("overdue");
    expect(taskRowState(task, new Date("2026-10-28T20:00:00.000Z"))).toBeNull();
  });
});

// New task's Due chip: Today, Tomorrow, a picked date or None, with or
// without a time, around midnight in New York.
describe("quickDue", () => {
  // 11:30 PM EST on Dec 15 is already Dec 16 in UTC.
  const lateNight = new Date("2026-12-16T04:30:00.000Z");
  it("reads Today and Tomorrow as New York days", () => {
    expect(quickDue({ kind: "today" }, null, lateNight)).toEqual({ dueAt: "2026-12-16T04:59:59.999Z", dueHasTime: false });
    expect(quickDue({ kind: "tomorrow" }, null, lateNight)).toEqual({ dueAt: "2026-12-17T04:59:59.999Z", dueHasTime: false });
    // Just after midnight it is the next day.
    expect(quickDue({ kind: "today" }, null, new Date("2026-12-16T05:30:00.000Z")).dueAt).toBe("2026-12-17T04:59:59.999Z");
  });

  it("adds a time when given, takes a picked date, and None has no due", () => {
    expect(quickDue({ kind: "today" }, "15:00", lateNight)).toEqual({ dueAt: "2026-12-15T20:00:00.000Z", dueHasTime: true });
    expect(quickDue({ kind: "date", date: "2027-01-04" }, null, lateNight)).toEqual({ dueAt: "2027-01-05T04:59:59.999Z", dueHasTime: false });
    expect(quickDue({ kind: "none" }, "15:00", lateNight)).toEqual({ dueAt: null, dueHasTime: true });
  });
});

describe("templateDueAt", () => {
  // Sept 17, 2026 at 6:00 PM EDT.
  const event = new Date("2026-09-17T22:00:00.000Z");
  it("uses the event's start time when the item has none", () => {
    expect(templateDueAt(event, { offsetDays: -14, time: null }).toISOString()).toBe(
      "2026-09-03T22:00:00.000Z",
    );
  });
  it("uses the item's own time", () => {
    expect(templateDueAt(event, { offsetDays: -1, time: "16:00" }).toISOString()).toBe(
      "2026-09-16T20:00:00.000Z",
    );
    expect(templateDueAt(event, { offsetDays: 2, time: "09:30" }).toISOString()).toBe(
      "2026-09-19T13:30:00.000Z",
    );
  });
  it("counts calendar days across a clock change", () => {
    // Nov 3, 2026 6:00 PM EST; three days before is Oct 31, still EDT.
    const after = new Date("2026-11-03T23:00:00.000Z");
    expect(templateDueAt(after, { offsetDays: -3, time: null }).toISOString()).toBe(
      "2026-10-31T22:00:00.000Z",
    );
  });
  it("moves a time skipped when clocks spring forward to the next hour", () => {
    // March 8, 2026: 2:30 AM doesn't happen in New York.
    const spring = new Date("2026-03-09T22:00:00.000Z");
    expect(templateDueAt(spring, { offsetDays: -1, time: "02:30" }).toISOString()).toBe(
      "2026-03-08T07:30:00.000Z",
    );
  });
});

describe("offsetLabel", () => {
  it("reads like the examples", () => {
    expect(offsetLabel({ offsetDays: -14, time: null })).toBe("T-14 days");
    expect(offsetLabel({ offsetDays: -1, time: "16:00" })).toBe("Day before 4:00 PM");
    expect(offsetLabel({ offsetDays: 0, time: "00:15" })).toBe("Event day 12:15 AM");
    expect(offsetLabel({ offsetDays: 3, time: "12:00" })).toBe("T+3 days 12:00 PM");
  });
});

describe("schemas", () => {
  it("accepts every list filter together and rejects unknown ones in a saved view", () => {
    expect(
      taskFilterSchema.parse({
        type: "kitchen",
        status: "todo",
        assigneeId: "c5900000-0000-4000-8000-000000000001",
        eventId: "c5900000-0000-4000-8000-000000000002",
        due: "today",
        mine: "true",
      }),
    ).toMatchObject({ type: "kitchen", due: "today" });
    expect(taskViewInputSchema.safeParse({ name: "Mine", filter: { colour: "red" } }).success).toBe(false);
    expect(taskViewInputSchema.safeParse({ name: " ", filter: {} }).success).toBe(false);
  });

  it("checks template links, times and items", () => {
    const item = { title: "Order balloons", offsetDays: -14 };
    expect(taskTemplateInputSchema.parse({ name: "Arch", items: [item] })).toMatchObject({
      sopUrl: null,
      items: [{ type: "production", time: null, position: null }],
    });
    for (const bad of [
      { name: "Arch", items: [] },
      { name: "Arch", sopUrl: "ftp://files.example/sop", items: [item] },
      { name: "Arch", items: [{ ...item, time: "4pm" }] },
      { name: "Arch", items: [{ ...item, offsetDays: 1.5 }] },
    ])
      expect(taskTemplateInputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
});
