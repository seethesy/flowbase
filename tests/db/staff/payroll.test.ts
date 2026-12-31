import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { payrollCsvRows, payrollTotals, staffHoursCsvRows, staffHoursTotals, type Earnings, type PastPaycheck, type PayrollView } from "../../../shared/compensation";
import type { PayException } from "../../../shared/staff-pay";
import { recentChangeLines, type RecentChange } from "../../../shared/recent-changes";
import {
  addEvent, addRate, as, askHours, audited, db, hoursOf, log, nextPeriod, notices, on, people, period, positionId, riley, setRate, setSchedule, setUp, staffHours, startAgain, submit,
  tearDown, typed, type Who,
} from "./pay-fixture";

// Compensation › Earnings, Staff Hours and Payroll through the real API and
// database: one period's hours, from correcting them to paying them.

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

const earnings = (who: Who, of = period) => as(who).send<Earnings>("GET", `/api/earnings?period=${of}`);
const past = (who: Who) => as(who).send<PastPaycheck[]>("GET", "/api/earnings/past");
const payroll = (of = period) => as("admin").send<PayrollView>("GET", `/api/payroll?period=${of}`);
const approve = (leaveOut = false, of = period) => as("admin").send<PayrollView>("POST", "/api/payroll/approve", { period: of, leaveOut });
const reopen = (reason: string, of = period) => as("admin").refused("POST", "/api/payroll/reopen", { period: of, reason });
const save = (who: Who, changes: object) => as("admin").send<{ saved: number }>("POST", "/api/staff-hours/save", { userId: people[who].id, ...changes });
const except = (exception: object) => as("admin").send<PayException>("POST", "/api/staff-pay/exceptions", exception);
// Hours that are approved already.
const worked = async (who: Who, date: string, start: string, end: string, position = "Server") => save(who, { add: [await typed({ date, start, end, position })] });

describe("Staff Hours", () => {
  it("lists everyone with hours or an event to confirm, with their status", async () => {
    await worked("drew", "2026-11-03", "09:00", "17:30");
    await log("casey", { date: "2026-11-10", start: "09:00", end: "17:30" });
    await submit("casey");
    await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "second" }, { position: "Server", name: "Walk-In Willa" }]);
    await askHours();
    const { people: listed, view } = await staffHours();
    expect(listed.map((person) => [person.name, person.status, person.rows.length, person.waiting.length])).toEqual([
      ["Casey Crew", "submitted", 1, 0], ["Drew Driver", "approved", 1, 0], ["Sidney Second", "not_submitted", 0, 1], ["Walk-In Willa", "not_submitted", 0, 1],
    ]);
    const totals = staffHoursTotals(view!.period, listed);
    expect(totals).toMatchObject({ hours: 1700, sent: 2, approved: 1, people: 4 });
    // The export has a line per row, adding up to the same hours.
    expect(staffHoursCsvRows(listed).reduce((sum, row) => sum + Number(row[4]) * 100, 0)).toBe(totals.hours);
  });

  it("saves several changes at once, approved, and tells the person once what changed and who did it", async () => {
    const rows = [
      await log("casey", { date: "2026-11-09", start: "09:00", end: "17:30" }), await log("casey", { date: "2026-11-10", start: "09:00", end: "17:30" }),
      await log("casey", { date: "2026-11-11", start: "09:00", end: "12:00" }),
    ];
    const shorter = async (index: number) => ({ id: rows[index].id, ...await typed({ date: rows[index].date, start: "09:00", end: "17:00" }) });
    expect(await save("casey", { change: [await shorter(0), await shorter(1)], remove: [rows[2].id] })).toEqual({ saved: 3 });
    const told = await notices("hours_changed");
    expect(told).toMatchObject([{ who: "Casey Crew", title: "Avery Admin Changed Your Hours" }]);
    expect(told[0].body.split("\n").sort()).toEqual([
      "Deleted: Nov 11, 2026, 9:00 AM to 12:00 PM, Server", "Nov 10, 2026, Server: Out: 5:30 PM → 5:00 PM", "Nov 9, 2026, Server: Out: 5:30 PM → 5:00 PM",
    ]);
    // The person reads it on their own Hours tab.
    expect((await hoursOf("casey")).rows).toMatchObject([
      { status: "approved", end: "17:00", change: { by: "Avery Admin", before: { end: "17:30" } } }, { status: "approved", end: "17:00" },
    ]);
    expect((await audited("hours_entry")).filter(({ by }) => by === people.admin.id).map(({ action }) => action).sort()).toEqual(["archive", "update", "update"]);
    // Their own hours tell nobody.
    await save("admin", { add: [await typed({ date: "2026-11-10", start: "09:00", end: "10:00" })] });
    expect(await notices("hours_changed")).toHaveLength(1);
  });

  it("saves nothing when one of the changes can't be saved", async () => {
    await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00" });
    const add = [await typed({ date: "2026-11-09", start: "09:00", end: "12:00" }), await typed({ date: "2026-11-10", start: "11:00", end: "13:00" })];
    expect((await as("admin").refused("POST", "/api/staff-hours/save", { userId: people.casey.id, add })).message).toBe("This overlaps 9:00 AM to 12:00 PM on Nov 10, 2026 (Server).");
    expect((await hoursOf("casey")).rows).toHaveLength(1);
  });

  it("takes no change once payroll is approved", async () => {
    await worked("casey", "2026-11-10", "09:00", "12:00");
    const [row] = (await hoursOf("casey")).rows;
    on("2026-11-18");
    await approve();
    const later = await typed({ date: "2026-11-10", start: "09:00", end: "13:00" });
    expect((await as("admin").refused("POST", "/api/staff-hours/save", { userId: people.casey.id, change: [{ id: row.id, ...later }] })).status).toBe(409);
    expect((await as("casey").refused("PATCH", `/api/hours/${row.id}`, later)).status).toBe(409);
    expect((await as("casey").refused("DELETE", `/api/hours/${row.id}`)).status).toBe(409);
    expect((await staffHours()).people).toMatchObject([{ name: "Casey Crew", rows: [{ id: row.id, paid: true, end: "12:00" }] }]);
  });
});

describe("Earnings", () => {
  it("are the person's own, and count hours not approved yet apart", async () => {
    await worked("casey", "2026-11-03", "09:00", "14:00");
    await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00", position: "Bartender" });
    await worked("drew", "2026-11-03", "09:00", "19:00");
    await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }]);
    await askHours();
    const { pay, view, waiting } = await earnings("casey");
    expect(view?.period.paycheckDate).toBe("2026-11-20");
    expect(pay).toMatchObject({ hours: 800, totalCents: 10_000 + 8100, approvedCents: 10_000 });
    expect(waiting).toMatchObject([{ eventTitle: "Harbor Gala" }]);
    expect((await earnings("drew")).pay?.totalCents).toBe(20_000);
    // A person's page has nobody else's name or pay on it, whatever is asked for.
    expect(await (await as("casey").call("GET", `/api/earnings?period=${period}&userId=${people.drew.id}`)).text()).not.toMatch(/Drew|20000/);
  });

  it("follow a salary, an amount per event and an exception", async () => {
    await addRate(people.casey, null, 5_200_000, "salary");
    await addRate(people.drew, null, 25_000, "per_event");
    const event = await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }]);
    const at = async (who: Who, eventId: string | null) => save(who, { add: [await typed({ date: "2026-11-11", start: "14:00", end: "23:00", eventId })] });
    await at("casey", null);
    await at("drew", event.id);
    await at("second", event.id);
    await except({ userId: people.second.id, eventId: event.id, amountCents: 30_000, note: "Flat" });
    expect((await earnings("casey")).pay).toMatchObject({ hours: 900, totalCents: 200_000 });
    expect((await earnings("drew")).pay).toMatchObject({ hours: 900, totalCents: 25_000 });
    expect((await earnings("second")).pay).toMatchObject({ hours: 900, linesCents: 0, totalCents: 30_000, exceptions: [{ title: "Harbor Gala", amountCents: 30_000 }] });
    // A person's own hours never show a yearly amount.
    expect((await hoursOf("casey")).rows[0].rate).toMatchObject({ payType: "salary", rateCents: null });
  });
});

describe("Payroll", () => {
  it("owes what every Earnings page says, exceptions included, and exports the same amounts", async () => {
    await worked("casey", "2026-11-03", "08:30", "14:40");
    await worked("casey", "2026-11-04", "09:00", "12:20", "Bartender");
    await log("drew", { date: "2026-11-10", start: "09:00", end: "17:30" });
    await addRate(riley, null, 5_200_000, "salary");
    await except({ userId: people.drew.id, project: "Warehouse move", payDate: "2026-11-05", amountCents: 7500 });
    const view = await payroll();
    const totals = payrollTotals(view.people);
    const each = [...await Promise.all((["casey", "drew"] as const).map(async (who) => (await earnings(who)).pay!.totalCents)), 200_000];
    expect(totals.totalCents).toBe(each.reduce((sum, cents) => sum + cents, 0));
    expect(totals).toMatchObject({ exceptionCents: 7500, notApproved: 1 });
    expect(view.people.map((person) => [person.name, person.status])).toEqual([["Casey Crew", "approved"], ["Drew Driver", "not_submitted"], ["Riley Runner", null]]);
    expect(Math.round(payrollCsvRows(view).reduce((sum, row) => sum + Number(row[5]) * 100, 0))).toBe(totals.totalCents);
  });

  it("isn't approved before the period's last day, or with a position nobody set a rate for", async () => {
    await worked("casey", "2026-11-03", "09:00", "12:00", "Driver");
    expect((await as("admin").refused("POST", "/api/payroll/approve", { period, leaveOut: true })).message).toBe("This period ends on Nov 15, 2026. Approve its payroll then.");
    on("2026-11-18");
    expect((await payroll()).notReady.missingRates).toEqual(["Driver (Casey Crew)"]);
    expect(await as("admin").refused("POST", "/api/payroll/approve", { period, leaveOut: true })).toEqual({ status: 409, message: "Set a pay rate first for Driver (Casey Crew)." });
    await setRate("Driver", 2200);
    expect((await approve()).people).toMatchObject([{ name: "Casey Crew", pay: { totalCents: 6600 } }]);
  });

  it("leaves out what isn't approved, which the next period pays with the day it was worked", async () => {
    await worked("casey", "2026-11-03", "09:00", "14:00");
    const late = await log("casey", { date: "2026-11-10", start: "09:00", end: "12:00" });
    await log("drew", { date: "2026-11-11", start: "09:00", end: "12:00" });
    await submit("drew");
    await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "second" }]);
    await askHours();
    on("2026-11-18");
    expect((await payroll()).notReady).toEqual({ notSubmitted: ["Casey Crew"], notConfirmed: ["Sidney Second"], notApproved: ["Drew Driver"], missingRates: [] });
    expect((await as("admin").refused("POST", "/api/payroll/approve", { period })).status).toBe(409);
    const approved = await approve(true);
    expect(approved.people.map((person) => [person.name, person.pay.totalCents])).toEqual([["Casey Crew", 10_000]]);
    expect(approved.approved).toMatchObject({ by: "Avery Admin", locked: false });
    // The hours left out, and hours added for those days later, are the next period's.
    await log("casey", { date: "2026-11-12", start: "09:00", end: "10:00" });
    expect((await hoursOf("casey", nextPeriod)).rows).toMatchObject([{ id: late.id, date: "2026-11-10", carried: true }, { date: "2026-11-12", carried: true }]);
    expect((await staffHours(nextPeriod)).people.map((person) => person.name)).toEqual(["Casey Crew", "Drew Driver", "Sidney Second"]);
    // Everyone paid is told once, with the paycheck's date.
    expect(await notices("payroll_approved")).toMatchObject([{ who: "Casey Crew", title: "Paycheck Approved", body: "Your pay for Nov 2 – Nov 15, 2026 is approved. Your paycheck comes on Nov 20, 2026." }]);
  });

  it("keeps an approved period as it was paid, whatever changes later", async () => {
    await worked("casey", "2026-11-03", "09:00", "14:00", "Driver");
    await setRate("Driver", 2200);
    await except({ userId: people.casey.id, project: "Warehouse move", payDate: "2026-11-05", amountCents: 7500 });
    on("2026-11-18");
    const before = await approve();
    const driver = await positionId("Driver");
    await setRate("Driver", 9900);
    await as("admin").send("PATCH", `/api/staff/${people.casey.id}`, { name: "Casey Crewe" });
    await db.update(schema.listValues).set({ archivedAt: new Date() }).where(eq(schema.listValues.id, driver));
    try {
      const after = await payroll();
      expect(after.people).toEqual(before.people);
      expect(after.people).toMatchObject([{ name: "Casey Crew", pay: { totalCents: 11_000 + 7500, lines: [{ position: "Driver", rateCents: 2200 }] } }]);
      expect((await earnings("casey")).pay).toEqual(before.people[0].pay);
      expect(await past("casey")).toMatchObject([{ start: period, end: "2026-11-15", paycheckDate: "2026-11-20", hours: 500, totalCents: 18_500 }]);
      expect(await past("drew")).toEqual([]);
      const [exception] = await as("admin").send<PayException[]>("GET", `/api/staff-pay/exceptions?period=${period}`);
      expect((await as("admin").refused("PATCH", `/api/staff-pay/exceptions/${exception.id}`, { amountCents: 1 })).status).toBe(409);
    } finally {
      await db.update(schema.listValues).set({ archivedAt: null }).where(eq(schema.listValues.id, driver));
    }
  });

  it("opens again with a reason, not under a later approved period, and the history has both totals", async () => {
    await worked("casey", "2026-11-03", "09:00", "14:00");
    await worked("casey", "2026-11-17", "09:00", "10:00");
    on("2026-11-30");
    await approve();
    await approve(false, nextPeriod);
    expect((await payroll()).approved?.locked).toBe(true);
    expect(await reopen("Wrong rate")).toEqual({ status: 409, message: "A later period's payroll is approved. Reopen that one first." });
    expect((await reopen("Wrong rate", nextPeriod)).status).toBe(200);
    expect((await reopen(" ")).status).toBe(400);
    expect((await reopen("Forgot an hour")).status).toBe(200);
    expect(await past("casey")).toEqual([]);
    const [row] = (await hoursOf("casey")).rows;
    await save("casey", { change: [{ id: row.id, ...await typed({ date: "2026-11-03", start: "09:00", end: "15:00" }) }] });
    expect((await approve()).people[0].pay.totalCents).toBe(12_000);
    const { rows } = await as("admin").send<{ rows: RecentChange[] }>("GET", "/api/settings/history?kind=pay");
    const lines = rows.filter((entry) => entry.subject.includes("Nov 2")).map((entry) => recentChangeLines(entry).join("; ")).reverse();
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("$100.00");
    expect(lines[1]).toContain("Forgot an hour");
    expect(lines[2]).toContain("$120.00");
  });

  it("is one approval when two Admins approve at once", async () => {
    await worked("casey", "2026-11-03", "09:00", "14:00");
    on("2026-11-18");
    const both = await Promise.all((["admin", "engineer"] as const).map(async (who) => as(who).call("POST", "/api/payroll/approve", { period, leaveOut: false })));
    expect(both.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await db.select().from(schema.payrolls)).toHaveLength(1);
    expect(await notices("payroll_approved")).toHaveLength(1);
  });

  it("pays an amount per event once, in the period that approved it first", async () => {
    await addRate(people.casey, null, 25_000, "per_event");
    const event = await addEvent("Harbor Gala", "2026-11-11", [{ position: "Server", who: "casey" }]);
    await save("casey", { add: [await typed({ date: "2026-11-11", start: "14:00", end: "18:00", eventId: event.id })] });
    const rest = await log("casey", { date: "2026-11-11", start: "18:00", end: "23:00", position: "Bartender", eventId: event.id });
    on("2026-11-18");
    expect((await approve(true)).people[0].pay.totalCents).toBe(25_000);
    await as("admin").send("POST", "/api/staff-hours/approve", { ids: [rest.id] });
    expect((await earnings("casey", nextPeriod)).pay).toMatchObject({ hours: 500, totalCents: 0 });
  });
});

it("keeps everyone's hours and pay from people without the Staff Pay area", async () => {
  await worked("casey", "2026-11-03", "09:00", "14:00");
  const exception = await except({ userId: people.casey.id, project: "Warehouse move", amountCents: 7500 });
  const [row] = (await hoursOf("casey")).rows;
  const calls: [string, string, object?][] = [
    ["GET", "/api/staff-hours"], ["POST", "/api/staff-hours/save", { userId: people.casey.id, remove: [row.id] }], ["POST", "/api/staff-hours/approve", { ids: [row.id] }],
    ["GET", "/api/payroll"], ["POST", "/api/payroll/approve", { period, leaveOut: true }], ["POST", "/api/payroll/reopen", { period, reason: "Mine" }],
    ["GET", "/api/staff-pay/exceptions"], ["POST", "/api/staff-pay/exceptions", { userId: people.tech.id, project: "Mine", amountCents: 1 }],
    ["PATCH", `/api/staff-pay/exceptions/${exception.id}`, { amountCents: 1 }], ["DELETE", `/api/staff-pay/exceptions/${exception.id}`],
  ];
  for (const who of ["tech", "manager", "captain", "casey"] as const)
    for (const [method, path, body] of calls) expect((await as(who).call(method, path, body)).status, `${who} ${method} ${path}`).toBe(403);
  // A Software Engineer reads both, as an Admin does.
  expect((await staffHours(period, "engineer")).people).toHaveLength(1);
});
