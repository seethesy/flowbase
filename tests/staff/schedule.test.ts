import { describe, expect, it } from "vitest";
import {
  changeLines,
  changesByPerson,
  collapsedRowSummary,
  defaultRoleTime,
  hasClockTime,
  matchPerson,
  NOTICE_QUIET_MS,
  otherBookings,
  peopleToNotify,
  roleChanges,
  roleIsFor,
  roleTimes,
  roleTimeText,
  roleWindow,
  type ShiftDetail,
} from "../../shared/schedule";

// Staffing › Schedule's pure rules: a new role's default time,
// the Person filter, a role's time window, the schedule notices' diff and
// quiet period, and a collapsed sheet row's summary.

describe("defaultRoleTime", () => {
  it("runs from the first phase's first time to the last phase's last time", () => {
    expect(defaultRoleTime(["7AM–10AM Early load-in", "10AM–2PM Set up", "2PM–3PM Breakdown"])).toBe("7AM–3PM");
  });
  it("reads minutes, hyphens, 'to' and lower case", () => {
    expect(defaultRoleTime(["6:30am - 9am Load", "4 to 5:45pm Strike"])).toBe("6:30AM–5:45PM");
  });
  it("fills a missing am/pm from the same phase", () => {
    expect(defaultRoleTime(["7–10AM Early load-in", "2–3PM Breakdown"])).toBe("7AM–3PM");
    // A start later on the clock than a PM end is in the morning.
    expect(defaultRoleTime(["11–2PM Lunch service"])).toBe("11AM–2PM");
  });
  it("takes a single time on its own", () => {
    expect(defaultRoleTime(["5PM Doors"])).toBe("5PM");
  });
  it("is blank with no phases or no readable time", () => {
    expect(defaultRoleTime([])).toBe("");
    expect(defaultRoleTime(["Early load-in", "Set up 2 tables"])).toBe("");
    expect(defaultRoleTime(["7AM–10AM Load", "Breakdown"])).toBe("");
  });
  it("doesn't read a number of things as a time", () => {
    expect(defaultRoleTime(["Set up 12 tables 9AM–11AM"])).toBe("9AM–11AM");
  });
});

const ian = { id: "11111111-1111-4111-8111-111111111111", name: "Ian Park" };
const john = { id: "22222222-2222-4222-8222-222222222222", name: "John Lee" };

describe("the Person filter", () => {
  it("counts a role a user fills for that user only", () => {
    expect(roleIsFor({ assigneeId: ian.id, personName: "" }, ian)).toBe(true);
    expect(roleIsFor({ assigneeId: ian.id, personName: "" }, john)).toBe(false);
  });
  it("counts a typed 'Ian or John' for both, by first or full name", () => {
    const role = { assigneeId: null, personName: "Ian or John" };
    expect(roleIsFor(role, ian)).toBe(true);
    expect(roleIsFor(role, john)).toBe(true);
    expect(roleIsFor({ assigneeId: null, personName: "Seb?" }, ian)).toBe(false);
    expect(roleIsFor({ assigneeId: null, personName: "ian park" }, ian)).toBe(true);
  });
  it("links a typed name only on an exact match", () => {
    expect(matchPerson("ian park", [ian, john])).toEqual(ian);
    expect(matchPerson("Ian", [ian, john])).toBeNull();
    expect(matchPerson("Ian or John", [ian, john])).toBeNull();
    expect(matchPerson("", [ian, john])).toBeNull();
  });
});

describe("roleWindow", () => {
  it("reads the stretch of the day a role's typed time covers", () => {
    expect(roleWindow("3PM–12AM")).toEqual([15 * 60, 24 * 60]);
    expect(roleWindow("7AM–3PM")).toEqual([7 * 60, 15 * 60]);
    expect(roleWindow("11–2PM")).toEqual([11 * 60, 14 * 60]);
    expect(roleWindow("4:30pm-11pm")).toEqual([16 * 60 + 30, 23 * 60]);
    // One time runs to midnight; past midnight stops there.
    expect(roleWindow("5PM")).toEqual([17 * 60, 24 * 60]);
    expect(roleWindow("6PM–1AM")).toEqual([18 * 60, 24 * 60]);
    expect(roleWindow("")).toBeNull();
    expect(roleWindow("Set up 2 tables")).toBeNull();
  });
});

describe("Schedule notices' diff", () => {
  const detail = (time: string): ShiftDetail => ({ date: "2026-12-12", position: "Server", time, eventTitle: "Fall gala" });
  it("is a new shift for the person assigned since", () => {
    expect(roleChanges(null, { userId: ian.id, detail: detail("4PM–11PM") }))
      .toEqual([[ian.id, { kind: "new", detail: detail("4PM–11PM") }]]);
  });
  it("is nothing when nothing changed", () => {
    expect(roleChanges({ userId: ian.id, detail: detail("4PM") }, { userId: ian.id, detail: detail("4PM") })).toEqual([]);
    expect(roleChanges(null, null)).toEqual([]);
  });
  it("is a change for the same person with a new time", () => {
    expect(roleChanges({ userId: ian.id, detail: detail("4PM") }, { userId: ian.id, detail: detail("5PM") }))
      .toEqual([[ian.id, { kind: "changed", detail: detail("5PM"), before: detail("4PM") }]]);
  });
  it("is a removal for the old person and a new shift for the new one", () => {
    const changes = changesByPerson([{ told: { userId: ian.id, detail: detail("4PM") }, current: { userId: john.id, detail: detail("4PM") } }]);
    expect(changes.get(ian.id)).toEqual([{ kind: "removed", detail: detail("4PM") }]);
    expect(changes.get(john.id)).toEqual([{ kind: "new", detail: detail("4PM") }]);
  });
  it("lists each change as a line", () => {
    expect(changeLines([{ kind: "new", detail: detail("4PM–11PM") }, { kind: "removed", detail: detail("") }]))
      .toEqual(["New: Fall gala, 2026-12-12, Server, 4PM–11PM", "Removed: Fall gala, 2026-12-12, Server"]);
  });
});

describe("Schedule notices' quiet period", () => {
  const detail = (time: string, position = "Server"): ShiftDetail => ({ date: "2026-12-12", position, time, eventTitle: "Fall gala" });
  const now = new Date("2026-12-07T12:00:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  it("waits 10 minutes after the person's last change", () => {
    expect(NOTICE_QUIET_MS).toBe(10 * 60_000);
    const roles = [
      { told: null, current: { userId: ian.id, detail: detail("4PM") }, changedAt: ago(15) },
      { told: null, current: { userId: ian.id, detail: detail("5PM", "Captain") }, changedAt: ago(3) },
    ];
    expect([...peopleToNotify(roles, now)]).toEqual([]);
    expect([...peopleToNotify(roles, ago(-7))]).toEqual([ian.id]);
  });
  it("groups every change of one person into one notice once they're quiet", () => {
    const roles = [
      { told: null, current: { userId: ian.id, detail: detail("4PM–11PM") }, changedAt: ago(12) },
      { told: null, current: { userId: ian.id, detail: detail("5PM", "Captain") }, changedAt: ago(11) },
    ];
    expect([...peopleToNotify(roles, now)]).toEqual([ian.id]);
    expect(changesByPerson(roles).get(ian.id)).toHaveLength(2);
  });
  it("finds nothing to tell when a change was undone", () => {
    expect([...peopleToNotify([{ told: null, current: null, changedAt: ago(20) }], now)]).toEqual([]);
    const same = { userId: ian.id, detail: detail("4PM") };
    expect([...peopleToNotify([{ told: same, current: same, changedAt: ago(20) }], now)]).toEqual([]);
  });
  it("tells someone handed a role together with the person who had it", () => {
    const handed = { told: { userId: ian.id, detail: detail("4PM") }, current: { userId: john.id, detail: detail("4PM") }, changedAt: ago(20) };
    // John has another change from a minute ago: Ian waits with him.
    const recent = { told: null, current: { userId: john.id, detail: detail("6PM", "Captain") }, changedAt: ago(1) };
    expect([...peopleToNotify([handed, recent], now)]).toEqual([]);
    expect(new Set(peopleToNotify([handed], now))).toEqual(new Set([ian.id, john.id]));
  });
});

describe("hasClockTime", () => {
  it("finds a clock time, so the migration keeps it in Time and moves notes", () => {
    for (const time of ["4PM–8PM", "3:30 pm", "10a–2p", "10a", "4PM–8:30PM", "7–10"]) expect(hasClockTime(time), time).toBe(true);
    for (const note of ["float", "lead", "1 more bartender needed", "set 2 tables", ""]) expect(hasClockTime(note), note).toBe(false);
  });
});

describe("a collapsed sheet row's summary", () => {
  const role = (name: string) => ({ name });
  it("counts the roles with someone, the same way as the open row, and is short while one has no one", () => {
    expect(collapsedRowSummary({ roles: [role("Ian Park"), role("Ian or John"), role("")], phases: [], internal: false }))
      .toMatchObject({ filled: 2, total: 3, short: true });
    expect(collapsedRowSummary({ roles: [role("Ian Park")], phases: [], internal: false })).toMatchObject({ filled: 1, total: 1, short: false });
    expect(collapsedRowSummary({ roles: [], phases: [], internal: false })).toMatchObject({ filled: 0, total: 0, short: false });
  });
  it("lists the event's phases, or none for an internal event, which says Internal instead", () => {
    const phases = ["3PM Setup", "6PM Service"];
    expect(collapsedRowSummary({ roles: [], phases, internal: false })).toMatchObject({ internal: false, phases });
    expect(collapsedRowSummary({ roles: [], phases, internal: true })).toMatchObject({ internal: true, phases: [] });
  });
});

describe("a role's time as a start and an end", () => {
  it("reads what was typed, and leaves an unreadable part empty", () => {
    expect(roleTimes("5PM–11PM")).toEqual({ start: "17:00", end: "23:00" });
    expect(roleTimes("6:30 to 9am")).toEqual({ start: "06:30", end: "09:00" });
    expect(roleTimes("3PM–12AM")).toEqual({ start: "15:00", end: "00:00" });
    expect(roleTimes("7AM")).toEqual({ start: "07:00", end: "" });
    expect(roleTimes("float")).toEqual({ start: "", end: "" });
  });
  it("writes them the way the Schedule shows a time, and reads them back", () => {
    expect(roleTimeText("17:00", "23:00")).toBe("5PM–11PM");
    expect(roleTimeText("00:30", "12:00")).toBe("12:30AM–12PM");
    expect(roleTimes(roleTimeText("00:30", "12:00"))).toEqual({ start: "00:30", end: "12:00" });
  });
});

describe("a role's bookings elsewhere", () => {
  it("leaves out the person's other roles on the same event", () => {
    const booking = (eventId: string) => ({ eventId, eventTitle: "Gala", shiftKind: "event_day" as const, startsAt: "2026-11-14T22:00:00.000Z", endsAt: "2026-11-15T04:00:00.000Z" });
    expect(otherBookings({ eventId: "a", conflicts: [booking("a"), booking("b")] })).toEqual([booking("b")]);
    expect(otherBookings({ eventId: "a" })).toEqual([]);
  });
});
