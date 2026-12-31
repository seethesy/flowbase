import { describe, expect, it } from "vitest";
import { lineHoursText, lineProblems, slotLine, slotLines, differsFrom, type AssignedSlot, type EventHoursLine } from "../../shared/event-hours";
import { clockSpan } from "../../shared/schedule";
import { businessTimeToUtc } from "../../shared/time";

const server = { id: "00000000-0000-4000-8000-000000000001", name: "Server", archived: false, formerNames: ["Waiter"] };
const bartender = { id: "00000000-0000-4000-8000-000000000002", name: "Bartender", archived: false, formerNames: [] };
const positions = [server, bartender];
const slot = (of: Partial<AssignedSlot> = {}): AssignedSlot => ({
  position: "Server", timeText: "", startsAt: businessTimeToUtc("2026-11-05", "14:00"), endsAt: businessTimeToUtc("2026-11-05", "23:00"), ...of,
});
const line = (start: string, end: string, of: Partial<EventHoursLine> = {}): EventHoursLine =>
  ({ date: "2026-11-05", start, end, positionId: server.id, position: "Server", ...of });

describe("the times typed on a role", () => {
  it.each([
    ["2PM–11PM", "14:00", "23:00"],
    ["7PM–2AM", "19:00", "02:00"],
    ["7PM–2", "19:00", "02:00"],
    ["10AM–6", "10:00", "18:00"],
    ["7–3PM", "07:00", "15:00"],
    ["11–2PM", "11:00", "14:00"],
    ["10–2AM", "22:00", "02:00"],
    ["12–8PM", "12:00", "20:00"],
    ["17:00–23:30", "17:00", "23:30"],
    ["9:30–17:00", "09:30", "17:00"],
    ["7AM", "07:00", ""],
    ["7–3", "", ""],
    ["after dinner", "", ""],
  ])("%s", (typed, start, end) => {
    expect(clockSpan(typed)).toEqual({ start, end });
  });
});

describe("a card's lines", () => {
  it("start as the shift's times and the position they were assigned", () => {
    const filled = slotLine(slot(), positions);
    expect(filled).toEqual(line("14:00", "23:00"));
    expect(lineHoursText(filled)).toBe("9.00");
  });
  it("take the time typed on the role over the shift's, past midnight too", () => {
    expect(slotLine(slot({ timeText: "4PM–1AM" }), positions)).toMatchObject({ start: "16:00", end: "01:00" });
    expect(lineHoursText(slotLine(slot({ timeText: "4PM–1AM" }), positions))).toBe("9.00");
  });
  it("are empty when the role's time can't be read, and can't be confirmed until both are given", () => {
    const empty = slotLine(slot({ timeText: "after dinner" }), positions);
    expect(empty).toMatchObject({ start: "", end: "" });
    expect(lineProblems([empty])).toMatchObject([{ field: "start" }]);
    expect(lineProblems([{ ...empty, start: "18:00" }])).toMatchObject([{ field: "end" }]);
    expect(lineProblems([{ ...empty, start: "18:00", end: "21:00" }])).toEqual([]);
  });
  it("are one per position, in the order they start", () => {
    const lines = slotLines([slot({ position: "Bartender", timeText: "7PM–11PM" }), slot({ timeText: "2PM–7PM" })], positions);
    expect(lines.map((each) => [each.position, each.start])).toEqual([["Server", "14:00"], ["Bartender", "19:00"]]);
    expect(lineProblems(lines)).toEqual([]);
  });
  it("find a renamed position, and ask for one the list doesn't have", () => {
    expect(slotLine(slot({ position: "Waiter" }), positions)).toMatchObject({ positionId: server.id, position: "Server" });
    const unknown = slotLine(slot({ position: "Juggler" }), positions);
    expect(unknown).toMatchObject({ positionId: null, position: "Juggler" });
    expect(lineProblems([unknown])).toMatchObject([{ field: "position" }]);
  });
  it("can't overlap each other", () => {
    expect(lineProblems([line("14:00", "19:00"), line("18:30", "23:00", { positionId: bartender.id })]))
      .toEqual([{ line: 1, field: "start", message: "This overlaps 2:00 PM to 7:00 PM on Nov 5, 2026 (Server)." }]);
  });
  it("say when a time is not the scheduled one", () => {
    expect(differsFrom(line("14:00", "23:40"), line("14:00", "23:00"))).toBe(true);
    expect(differsFrom(line("14:00", "23:00"), line("14:00", "23:00"))).toBe(false);
    expect(differsFrom(line("14:00", "23:00"), null)).toBe(false);
  });
});
