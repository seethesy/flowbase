import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Approvals } from "../../../shared/hours-approvals";
import { sendHoursWaiting } from "../../../worker/records/staff/hours-notices";
import {
  addEvent, approvals, as, askHours, audited, db, hoursOf, log, notices, on, people, period, positionId, setRate, setSchedule, setUp, startAgain, submit, tearDown, withoutRate, type Who,
} from "./pay-fixture";

// Approving hours at the top of Compensation › Hours: a captain their event's
// team, Admins and Sales Managers what no captain can.

beforeAll(setUp);
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  on("2026-11-12");
  await startAgain();
  await setSchedule();
  await setRate("Server", 2000);
  await setRate("Catering Lead/Captain", 3000);
});
afterEach(() => { vi.useRealTimers(); });
afterAll(tearDown);

const captainSlot = { position: "Catering Lead/Captain", who: "captain" } as const;
const confirm = async (who: Who) => {
  const [card] = (await hoursOf(who)).cards;
  await as(who).send("POST", `/api/hours/cards/${card.id}/confirm`, { lines: card.lines.map(withoutRate) });
};
const names = (list: Approvals) => list.groups.map((group) => [group.eventTitle, group.rows.map((row) => row.name)]);
const edit = async (end: string) => ({ date: "2026-11-11", start: "14:00", end, positionId: await positionId("Server") });

it("shows the captain their team, and nobody else on the event anything", async () => {
  await addEvent("Harbor Gala", "2026-11-11", [captainSlot, { position: "Server", who: "casey" }, { position: "Server", who: "drew" }, { position: "Server", who: "second" }]);
  await askHours();
  for (const who of ["casey", "drew", "captain"] as const) await confirm(who);
  const list = await approvals("captain");
  expect(names(list)).toEqual([["Harbor Gala", ["Casey Crew", "Drew Driver"]]]);
  expect(list.groups[0]).toMatchObject({ captain: true, team: 3, confirmed: 2, waiting: [{ name: "Sidney Second", status: "open", canEnter: false }] });
  expect((await approvals("casey")).groups).toEqual([]);
  // The captain's own hours go to the Admins and Sales Managers, their team's don't.
  for (const who of ["admin", "manager"] as const) expect(names(await approvals(who)), who).toEqual([["Harbor Gala", ["Cameron Captain"]]]);
});

it("sends a captain and a Sales Manager no rate and no amount", async () => {
  await addEvent("Harbor Gala", "2026-11-11", [captainSlot, { position: "Server", who: "casey" }]);
  await askHours();
  await confirm("casey");
  await confirm("captain");
  for (const who of ["captain", "manager"] as const) {
    const answer = await (await as(who).call("GET", "/api/hours/approvals")).text();
    expect(answer, who).toContain('"hours":900');
    expect(answer, who).not.toMatch(/rate|cents|amount|pay(?!roll|")/i);
  }
});

it("approves the confirmed lines at once and leaves the rest", async () => {
  await addEvent("Harbor Gala", "2026-11-11", [
    captainSlot, ...(["casey", "drew", "second", "tech"] as const).map((who) => ({ position: "Server", who })), { position: "Server", who: "engineer" }, { position: "Server", name: "Walk-In Willa" },
  ]);
  await askHours();
  for (const who of ["casey", "drew", "second", "tech"] as const) await confirm(who);
  const [group] = (await approvals("captain")).groups;
  expect(group).toMatchObject({ team: 6, confirmed: 4 });
  expect(await as("captain").send("POST", "/api/hours/approvals/approve", { ids: group.rows.map((row) => row.id) })).toEqual({ approved: 4 });
  expect((await approvals("captain")).groups[0]).toMatchObject({ rows: [], waiting: [{ name: "Ellis Engineer" }, { name: "Walk-In Willa" }] });
  // An approval without a change tells nobody.
  expect(await notices("hours_changed")).toEqual([]);
});

it("gives Admins and Sales Managers the hours no captain can approve", async () => {
  await addEvent("No Captain", "2026-11-11", [{ position: "Server", who: "casey" }]);
  await askHours();
  await confirm("casey");
  await log("drew", { date: "2026-11-10", start: "09:00", end: "12:00" });
  await submit("drew");
  for (const who of ["admin", "manager"] as const) expect(names(await approvals(who)), who).toEqual([["No Captain", ["Casey Crew"]], [null, ["Drew Driver"]]]);
  expect((await approvals("captain")).groups).toEqual([]);
});

it("lets nobody but an Admin approve their own hours", async () => {
  const own = async (who: Who) => {
    const row = await log(who, { date: "2026-11-10", start: "09:00", end: "12:00" });
    await submit(who);
    return row.id;
  };
  const [manager, admin] = [await own("manager"), await own("admin")];
  expect((await approvals("manager")).groups.flatMap((group) => group.rows.map((row) => row.id))).not.toContain(manager);
  expect(await as("manager").refused("POST", "/api/hours/approvals/approve", { ids: [manager] })).toEqual({ status: 403, message: "Someone else approves your own hours." });
  expect((await as("manager").call("PATCH", `/api/hours/approvals/${manager}`, { ...await edit("15:00"), date: "2026-11-10" })).status).toBe(403);
  await as("admin").send("POST", "/api/hours/approvals/approve", { ids: [manager, admin] });
  expect((await hoursOf("manager")).rows[0].status).toBe("approved");
  expect((await hoursOf("admin")).rows[0].status).toBe("approved");
  // A server can't approve a teammate's, whatever they send.
  const drew = await own("drew");
  expect((await as("casey").call("POST", "/api/hours/approvals/approve", { ids: [drew] })).status).toBe(403);
});

describe("a captain's correction", () => {
  let row: string;
  beforeEach(async () => {
    await addEvent("Harbor Gala", "2026-11-11", [captainSlot, { position: "Server", who: "casey" }], { end: "17:30" });
    await askHours();
    await confirm("casey");
    row = (await approvals("captain")).groups[0].rows[0].id;
  });

  it("approves the line with the new times and tells the person both", async () => {
    await as("captain").send("PATCH", `/api/hours/approvals/${row}`, await edit("17:00"));
    const [mine] = (await hoursOf("casey")).rows;
    expect(mine).toMatchObject({ status: "approved", end: "17:00", change: { kind: "changed", by: "Cameron Captain", before: { end: "17:30" }, after: { end: "17:00" } } });
    expect(await notices("hours_changed")).toMatchObject([{ who: "Casey Crew", title: "Cameron Captain Changed Your Hours", body: "Nov 11, 2026, Server: Out: 5:30 PM → 5:00 PM" }]);
    expect((await audited("hours_entry")).at(-1)).toEqual({ action: "update", by: people.captain.id });
  });

  it("goes back to the person with a note, and to the same captain once it is sent again", async () => {
    expect((await as("captain").call("POST", `/api/hours/approvals/${row}/send-back`, { note: " " })).status).toBe(400);
    await as("captain").send("POST", `/api/hours/approvals/${row}/send-back`, { note: "You left at 5" });
    expect((await hoursOf("casey")).rows[0]).toMatchObject({ status: "sent_back", note: "You left at 5" });
    expect(await notices("hours_changed")).toMatchObject([{ title: "Cameron Captain Sent Your Hours Back", body: "Nov 11, 2026, 2:00 PM to 5:30 PM, Server (Harbor Gala)\nYou left at 5" }]);
    expect((await approvals("captain")).groups).toEqual([]);
    expect(await submit("casey")).toEqual({ submitted: 1 });
    expect(names(await approvals("captain"))).toEqual([["Harbor Gala", ["Casey Crew"]]]);
    expect((await hoursOf("casey")).rows[0]).toMatchObject({ status: "submitted", note: "" });
  });

  it("is one approval when two people approve at once", async () => {
    const before = (await audited("hours_entry")).length;
    const both = await Promise.all((["captain", "admin"] as const).map((who) => as(who).send<{ approved: number }>("POST", "/api/hours/approvals/approve", { ids: [row] })));
    expect(both.map(({ approved }) => approved).sort()).toEqual([0, 1]);
    expect(await audited("hours_entry")).toHaveLength(before + 1);
  });
});

it("lets a captain enter the hours of someone without an account, approved as they are saved", async () => {
  await addEvent("Harbor Gala", "2026-11-11", [captainSlot, { position: "Server", name: "Walk-In Willa" }, { position: "Server", who: "casey" }]);
  await askHours();
  const { waiting } = (await approvals("captain")).groups[0];
  const [willa, casey] = ["Walk-In Willa", "Casey Crew"].map((name) => waiting.find((person) => person.name === name)!);
  expect([willa.canEnter, casey.canEnter]).toEqual([true, false]);
  await as("captain").send("POST", `/api/hours/approvals/cards/${willa.cardId}/confirm`, { lines: willa.lines });
  // Someone with an account confirms their own.
  expect((await as("captain").call("POST", `/api/hours/approvals/cards/${casey.cardId}/confirm`, { lines: casey.lines })).status).toBe(404);
  expect((await as("captain").call("GET", `/api/staff-hours?period=${period}`)).status).toBe(403);
  const staff = await as("admin").send<{ people: { name: string; userId: string | null; status: string; rows: { hours: number }[] }[] }>("GET", `/api/staff-hours?period=${period}`);
  expect(staff.people.find((person) => person.name === "Walk-In Willa")).toMatchObject({ userId: null, status: "approved", rows: [{ hours: 900 }] });
});

it("tells an approver once a day while hours wait for them", async () => {
  await addEvent("Harbor Gala", "2026-11-11", [captainSlot, { position: "Server", who: "casey" }]);
  await askHours();
  await sendHoursWaiting(db, "2026-11-12", new Date());
  expect(await notices("hours_waiting")).toEqual([]);
  await confirm("casey");
  await sendHoursWaiting(db, "2026-11-12", new Date());
  await sendHoursWaiting(db, "2026-11-12", new Date());
  expect(await notices("hours_waiting")).toMatchObject([{ who: "Cameron Captain", title: "Hours to Approve", body: "1 line of hours waits for you." }]);
  await sendHoursWaiting(db, "2026-11-13", new Date());
  expect(await notices("hours_waiting")).toHaveLength(2);
});
