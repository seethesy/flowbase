import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { businessTimeToUtc } from "../../../shared/time";
import type { HoursRow } from "../../../shared/work-hours";
import { sendHoursDue } from "../../../worker/records/staff/hours-notices";
import {
  addEvent, approvals, as, askHours, db, hoursOf, log, notices, on, people, period, positionId, setRate, setSchedule, setUp, startAgain, submit, tearDown, typed, withoutRate,
} from "./pay-fixture";

// Compensation › Hours through the real API and database: a person's own hours,
// and the ones they confirm after an event.

beforeAll(setUp);
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  on("2026-11-12");
  await startAgain();
  await setSchedule();
  await setRate("Server", 2000);
  await setRate("Bartender", 2700);
});
afterEach(() => { vi.useRealTimers(); });
afterAll(tearDown);

describe("a person's own hours", () => {
  it("are kept with the rate of their position, whatever rate or status the browser sends", async () => {
    const row = await as("casey").send<HoursRow>("POST", "/api/hours", { ...await typed({ date: "2026-11-10", start: "08:30", end: "14:40" }), rateCents: 9900, status: "approved" });
    expect(row).toMatchObject({ date: "2026-11-10", start: "08:30", end: "14:40", hours: 617, position: "Server", status: "not_submitted", nextDay: false, rate: { rateCents: 2000 } });
    await log("casey", { date: "2026-11-10", start: "15:00", end: "02:00", position: "Bartender" });
    const mine = await hoursOf("casey");
    expect(mine.rows.map((each) => [each.position, each.hours, each.nextDay, each.rate?.rateCents])).toEqual([["Server", 617, false, 2000], ["Bartender", 1100, true, 2700]]);
    expect(mine.view?.period).toEqual({ start: "2026-11-02", end: "2026-11-15", dueDate: "2026-11-17", paycheckDate: "2026-11-20" });
  });

  it("can't overlap, and the refusal names the row in the way", async () => {
    await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00" });
    expect(await as("casey").refused("POST", "/api/hours", await typed({ date: "2026-11-10", start: "11:30", end: "13:00", position: "Bartender" })))
      .toEqual({ status: 409, message: "This overlaps 9:00 AM to 12:00 PM on Nov 10, 2026 (Server)." });
    // The night before runs into this one.
    await log("casey", { date: "2026-11-08", start: "20:00", end: "02:00" });
    expect((await as("casey").refused("POST", "/api/hours", await typed({ date: "2026-11-09", start: "01:00", end: "03:00" }))).status).toBe(409);
    // Someone else's hours are never in the way.
    await log("drew", { date: "2026-11-10", start: "11:30", end: "13:00" });
  });

  it("are sent together, and go for approval again when a sent or approved row changes", async () => {
    const first = await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00" });
    await log("casey", { date: "2026-11-11", start: "09:00", end: "12:00" });
    expect(await submit("casey")).toEqual({ submitted: 2 });
    expect((await hoursOf("casey")).rows.map((row) => row.status)).toEqual(["submitted", "submitted"]);
    await as("manager").send("POST", "/api/hours/approvals/approve", { ids: [first.id] });
    // Saving it as it is changes nothing.
    await as("casey").send("PATCH", `/api/hours/${first.id}`, await typed({ date: "2026-11-10", start: "09:00", end: "12:00" }));
    expect((await hoursOf("casey")).rows[0].status).toBe("approved");
    await as("casey").send("PATCH", `/api/hours/${first.id}`, await typed({ date: "2026-11-10", start: "09:00", end: "13:00" }));
    expect((await hoursOf("casey")).rows[0]).toMatchObject({ status: "submitted", hours: 400 });
    await as("casey").send("DELETE", `/api/hours/${first.id}`);
    expect((await hoursOf("casey")).rows).toHaveLength(1);
  });

  it("are nobody else's to see, change or delete", async () => {
    const row = await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00" });
    expect((await hoursOf("drew")).rows).toEqual([]);
    for (const who of ["drew", "manager", "admin"] as const) {
      expect((await as(who).call("PATCH", `/api/hours/${row.id}`, await typed({ date: "2026-11-10", start: "09:00", end: "10:00" }))).status, who).toBe(404);
      expect((await as(who).call("DELETE", `/api/hours/${row.id}`)).status, who).toBe(404);
    }
  });

  it("have no periods until an Admin sets the pay schedule", async () => {
    await db.delete(schema.paySchedules);
    expect(await as("casey").send("GET", "/api/hours")).toMatchObject({ view: null, rows: [], cards: [] });
    expect((await as("casey").call("POST", "/api/hours/submit", { period, anyway: false })).status).toBe(409);
  });

  it("are reminded of once, on the day they are due, only while something is left to send", async () => {
    await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00" });
    await log("drew", { date: "2026-11-10", start: "09:00", end: "12:00" });
    await submit("drew");
    await addEvent("Harbor Gala", "2026-11-14", [{ position: "Server", who: "second" }, { position: "Server", name: "Walk-In Willa" }]);
    on("2026-11-15");
    await askHours();
    await sendHoursDue(db, "2026-11-16", new Date());
    expect(await notices("hours_due")).toEqual([]);
    await sendHoursDue(db, "2026-11-17", new Date());
    await sendHoursDue(db, "2026-11-17", new Date());
    const sent = await notices("hours_due");
    expect(sent.map(({ who }) => who).sort()).toEqual(["Casey Crew", "Sidney Second"]);
    expect(sent[0]).toMatchObject({ title: "Hours Are Due Today", link: `/compensation/hours?period=${period}` });
  });
});

describe("an event's hours", () => {
  const card = async (who: "casey" | "drew" | "second" = "casey") => (await hoursOf(who)).cards[0];
  const lines = async (who: "casey" | "drew" = "casey") => (await card(who)).lines.map(withoutRate);

  it("start as the schedule had them, a line per position with its rate", async () => {
    await addEvent("Harbor Gala", "2026-11-11", [
      { position: "Server", who: "casey" }, { position: "Server", who: "drew", timeText: "2PM–6PM" }, { position: "Bartender", who: "drew", timeText: "6PM–11PM" },
      { position: "Server", who: "second", timeText: "after dinner" },
    ]);
    expect(await askHours()).toBe(3);
    expect(await card()).toMatchObject({ eventTitle: "Harbor Gala", date: "2026-11-11", lines: [{ start: "14:00", end: "23:00", position: "Server", rate: { rateCents: 2000 } }] });
    expect((await card("drew")).lines.map((line) => [line.position, line.start, line.end, line.rate?.rateCents])).toEqual([["Server", "14:00", "18:00", 2000], ["Bartender", "18:00", "23:00", 2700]]);
    expect((await card("second")).lines).toMatchObject([{ start: "", end: "" }]);
    // They count nowhere until they are confirmed.
    expect((await hoursOf("casey")).rows).toEqual([]);
  });

  it("go to the captain as they were confirmed, and wait until both times are given", async () => {
    await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }, { position: "Catering Lead/Captain", who: "captain" }]);
    await askHours();
    const [line] = await lines();
    const { id } = await card();
    const confirm = (more: object[]) => as("casey").refused("POST", `/api/hours/cards/${id}/confirm`, { lines: more });
    expect((await confirm([{ ...line, end: "" }])).status).toBe(400);
    expect((await confirm([line, { ...line, start: "22:00", end: "23:30", position: "Bartender", positionId: await positionId("Bartender") }])).status).toBe(400);
    await as("casey").send("POST", `/api/hours/cards/${id}/confirm`, { lines: [{ ...line, end: "23:40" }] });
    expect((await hoursOf("casey")).rows).toMatchObject([{ hours: 967, status: "submitted", eventTitle: "Harbor Gala" }]);
    expect((await approvals("captain")).groups[0].rows).toMatchObject([{ name: "Casey Crew", hours: 967, end: "23:40", scheduled: { start: "14:00", end: "23:00" } }]);
    expect((await as("casey").call("POST", `/api/hours/cards/${id}/confirm`, { lines: [line] })).status).toBe(409);
  });

  it("leave nothing when the person didn't work, which their captain sees", async () => {
    await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }, { position: "Catering Lead/Captain", who: "captain" }]);
    await askHours();
    // Nobody else answers for someone with an account.
    expect((await as("drew").call("POST", `/api/hours/cards/${(await card()).id}/not-worked`)).status).toBe(404);
    await as("casey").send("POST", `/api/hours/cards/${(await card()).id}/not-worked`);
    expect(await hoursOf("casey")).toMatchObject({ rows: [], cards: [] });
    expect((await approvals("captain")).groups[0].waiting).toMatchObject([{ name: "Casey Crew", status: "not_worked" }]);
  });

  it("are asked for before the rest is sent, once each", async () => {
    await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00" });
    await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }]);
    await askHours();
    expect(await as("casey").refused("POST", "/api/hours/submit", { period, anyway: false }))
      .toEqual({ status: 409, message: "Confirm your hours for Harbor Gala first, or send the rest." });
    expect((await hoursOf("casey")).rows[0].status).toBe("not_submitted");
    expect(await submit("casey", true)).toEqual({ submitted: 1 });
    expect((await hoursOf("casey")).cards).toHaveLength(1);
  });

  it("are asked of everyone assigned once the event is over, and of nobody twice", async () => {
    const event = await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }, { position: "Server", name: "Walk-In Willa" }]);
    await addEvent("Canceled Lunch", "2026-11-11", [{ position: "Server", who: "drew" }], { status: "canceled" });
    await addEvent("Before Hours", "2026-11-11", [{ position: "Server", who: "drew" }], { asksHours: false });
    // Its shift runs until 2 AM of the day after.
    await addEvent("Late Party", "2026-11-12", [{ position: "Server", who: "drew" }], { start: "18:00", end: "02:00" });
    expect(await askHours()).toBe(2);
    expect(await askHours()).toBe(0);
    // Added afterward.
    await event.add([{ position: "Server", who: "second" }]);
    expect(await askHours()).toBe(1);
    expect((await notices("hours_confirm")).map(({ who, title }) => [who, title])).toEqual([["Casey Crew", "Confirm Your Event Hours"], ["Sidney Second", "Confirm Your Event Hours"]]);
    on("2026-11-13");
    expect(await askHours()).toBe(1);
    // Canceled after it was asked about.
    await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, event.id));
    expect((await hoursOf("casey")).cards).toEqual([]);
  });

  it("follow a changed schedule until the person changes or confirms them", async () => {
    const event = await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }, { position: "Server", who: "drew" }, { position: "Server", who: "second" }]);
    await askHours();
    await as("casey").send("PUT", `/api/hours/cards/${(await card()).id}`, { lines: [{ ...(await lines())[0], start: "15:00" }] });
    await as("drew").send("POST", `/api/hours/cards/${(await card("drew")).id}/confirm`, { lines: await lines("drew") });
    await db.update(schema.eventShifts).set({ startsAt: businessTimeToUtc("2026-11-11", "13:00") }).where(eq(schema.eventShifts.id, event.shiftId));
    expect((await card()).lines[0].start).toBe("15:00");
    expect((await hoursOf("drew")).rows[0].start).toBe("14:00");
    expect((await card("second")).lines[0].start).toBe("13:00");
    // Taken off the event, there is nothing left to ask.
    await db.update(schema.eventStaffSlots).set({ archivedAt: new Date() }).where(eq(schema.eventStaffSlots.assigneeId, people.second.id));
    expect((await hoursOf("second")).cards).toEqual([]);
  });
});
