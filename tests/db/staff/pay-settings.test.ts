import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import type { PayRates, PositionPay, StaffRate } from "../../../shared/pay-rates";
import type { PaySettingsSchedule } from "../../../shared/pay-periods";
import { recentChangeLines, type RecentChange } from "../../../shared/recent-changes";
import type { StaffMember } from "../../../shared/staff";
import { recentChanges } from "../../../worker/records/settings/recent-changes";
import { payBook, rateIn } from "../../../worker/records/staff/pay-rates";
import { periodScope } from "../../../worker/records/staff/pay-schedule";
import { as, db, people, positionId, riley, setUp, startAgain, tearDown } from "./pay-fixture";

// Company Settings › Compensation through the real API and database: position
// rates, people's own rates and the pay schedule.

const rates = () => as("admin").send<PayRates>("GET", "/api/pay-settings/rates");
const position = async (label: string) => (await rates()).positions.find((each) => each.name === label)!;
const setRate = async (label: string, rateCents: number | null) =>
  as("admin").send<PositionPay>("PATCH", `/api/pay-settings/positions/${await positionId(label)}`, { rateCents });
const addRate = async (person: { id: string }, label: string | null, rateCents: number, payType = "hourly") =>
  as("admin").send<StaffRate>("POST", "/api/pay-settings/staff-rates", { userId: person.id, payType, positionId: label ? await positionId(label) : null, rateCents });
const on = (day: string) => vi.setSystemTime(new Date(`${day}T16:00:00Z`));
const history = async () => (await as("admin").send<{ rows: RecentChange[] }>("GET", "/api/settings/history?kind=pay")).rows;
const paid = async (person: { id: string; name: string }, label: string, day: string) =>
  rateIn(await payBook(db), { userId: person.id, name: person.name }, await positionId(label), day)?.rateCents ?? null;

beforeAll(setUp);
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  on("2026-06-01");
  await startAgain();
});
afterEach(() => { vi.useRealTimers(); });
afterAll(tearDown);

describe("position rates", () => {
  it("start without a rate, with the captain's position alone approving hours, and keep what an Admin sets", async () => {
    const before = await rates();
    expect(before.positions.length).toBeGreaterThan(3);
    expect(before.positions.every((each) => each.rateCents === null)).toBe(true);
    expect(before.positions.filter((each) => each.approvesHours).map((each) => each.name)).toEqual(["Catering Lead/Captain"]);
    const id = await positionId("Event Coordinator");
    await as("admin").send("PATCH", `/api/pay-settings/positions/${id}`, { approvesHours: true, color: "teal", rateCents: 3000 });
    expect(await position("Event Coordinator")).toEqual({ id, name: "Event Coordinator", rateCents: 3000, color: "teal", approvesHours: true });
    expect((await rates()).positions.filter((each) => each.approvesHours)).toHaveLength(2);
  });

  it("change from the day they are set, and a day keeps the rate it had", async () => {
    await setRate("Server", 2000);
    on("2026-06-10");
    await setRate("Server", 2250);
    // A second change the same day replaces the first.
    await setRate("Server", 2300);
    expect(await paid(people.casey, "Server", "2026-06-09")).toBe(2000);
    expect(await paid(people.casey, "Server", "2026-06-10")).toBe(2300);
    expect(await db.select().from(schema.positionRates)).toHaveLength(2);
    // Taking it away leaves the days it counted.
    on("2026-06-20");
    await setRate("Server", null);
    expect((await position("Server")).rateCents).toBeNull();
    expect(await paid(people.casey, "Server", "2026-06-19")).toBe(2300);
    expect(await paid(people.casey, "Server", "2026-06-20")).toBeNull();
  });

  it("follow their position when it is renamed", async () => {
    await setRate("Driver", 2200);
    const id = await positionId("Driver");
    await as("admin").send("PATCH", `/api/settings/values/${id}`, { label: "Truck Driver" });
    try {
      expect(await position("Truck Driver")).toMatchObject({ id, rateCents: 2200 });
      expect((await payBook(db)).positions.find((each) => each.id === id)?.formerNames).toEqual(["Driver"]);
    } finally {
      await as("admin").send("PATCH", `/api/settings/values/${id}`, { label: "Driver" });
    }
  });
});

describe("people's own rates", () => {
  it("count before the company's: the position's, then All Positions", async () => {
    await setRate("Server", 2000);
    await setRate("Bartender", 2700);
    await addRate(people.casey, "Server", 2200);
    await addRate(people.casey, null, 2400);
    await addRate(riley, "Bartender", 2900);
    expect(await paid(people.casey, "Server", "2026-06-02")).toBe(2200);
    expect(await paid(people.casey, "Bartender", "2026-06-02")).toBe(2400);
    expect(await paid(riley, "Bartender", "2026-06-02")).toBe(2900);
    expect(await paid(riley, "Server", "2026-06-02")).toBe(2000);
    expect((await rates()).staff.map((rate) => [rate.staffName, rate.positionName, rate.rateCents])).toEqual([
      ["Casey Crew", null, 2400], ["Casey Crew", "Server", 2200], ["Riley Runner", "Bartender", 2900],
    ]);
  });

  it("change from the day they are set and go from the day they are removed", async () => {
    await setRate("Server", 2000);
    const first = await addRate(people.casey, "Server", 2200);
    on("2026-06-10");
    const second = await as("admin").send<StaffRate>("PATCH", `/api/pay-settings/staff-rates/${first.id}`, { rateCents: 2500 });
    expect(second.id).not.toBe(first.id);
    expect(await paid(people.casey, "Server", "2026-06-09")).toBe(2200);
    expect(await paid(people.casey, "Server", "2026-06-10")).toBe(2500);
    on("2026-06-15");
    await as("admin").send("DELETE", `/api/pay-settings/staff-rates/${second.id}`);
    expect(await paid(people.casey, "Server", "2026-06-14")).toBe(2500);
    expect(await paid(people.casey, "Server", "2026-06-15")).toBe(2000);
    expect((await rates()).staff).toEqual([]);
  });

  it("refuse a second rate for the same position and a salary for one position", async () => {
    await addRate(people.casey, "Server", 2200);
    const server = await positionId("Server");
    const again = await as("admin").refused("POST", "/api/pay-settings/staff-rates", { userId: people.casey.id, payType: "hourly", positionId: server, rateCents: 2300 });
    expect(again).toEqual({ status: 409, message: "Casey Crew already has a rate for Server. Change that one." });
    const salary = await as("admin").refused("POST", "/api/pay-settings/staff-rates", { userId: people.drew.id, payType: "salary", positionId: server, rateCents: 5_200_000 });
    expect(salary.status).toBe(400);
    expect((await addRate(people.drew, null, 5_200_000, "salary")).payType).toBe("salary");
  });

  it("show on the person's page only to people with the Staff Pay area", async () => {
    await addRate(people.casey, null, 2400);
    await addRate(people.casey, "Bartender", 2900);
    const member = await as("engineer").send<StaffMember>("GET", `/api/staff/${people.casey.id}`);
    expect(member).toMatchObject({ payRate: "$24.00 / hr, $29.00 / hr (Bartender)" });
    expect(await (await as("manager").call("GET", `/api/staff/${people.casey.id}`)).text()).not.toMatch(/payType|payRate|24\.00/);
  });
});

it("writes one history entry per change with the old and the new amount, which only people with the Staff Pay area see", async () => {
  await setRate("Server", 2000);
  await setRate("Server", 2100);
  const rate = await addRate(people.casey, "Bartender", 2900);
  await as("admin").send("PATCH", `/api/pay-settings/staff-rates/${rate.id}`, { rateCents: 3000 });
  // The same amount again is no change.
  await as("admin").send("PATCH", `/api/pay-settings/staff-rates/${rate.id}`, { rateCents: 3000 });
  await as("admin").send("DELETE", `/api/pay-settings/staff-rates/${rate.id}`);
  await as("admin").send("PUT", "/api/pay-settings/schedule", { firstDay: "2026-11-02", dueDays: 2, paycheckDays: 5 });
  expect((await history()).reverse().map((row) => [row.subject, row.action, row.actorName, recentChangeLines(row)])).toEqual([
    ["Position Pay Rate: Server", "changed", "Avery Admin", ["Rate: — → $20.00"]],
    ["Position Pay Rate: Server", "changed", "Avery Admin", ["Rate: $20.00 → $21.00"]],
    ["Staff Pay Rate: Casey Crew", "added", "Avery Admin", ["Pay Type: Hourly", "Position: Bartender", "Rate: $29.00"]],
    ["Staff Pay Rate: Casey Crew", "changed", "Avery Admin", ["Rate: $29.00 → $30.00"]],
    ["Staff Pay Rate: Casey Crew", "deleted", "Avery Admin", ["Rate: $30.00 → —"]],
    ["Pay Schedule", "changed", "Avery Admin",
      ["First Day of a Pay Period: — → Nov 2, 2026", "Hours Due (Days After It Ends): — → 2", "Paycheck Date (Days After It Ends): — → 5"]],
  ]);
  // A role given Company Settings without Staff Pay is told nothing about it.
  const seen = await recentChanges(db, { userId: people.manager.id, role: "sales_manager" });
  expect(seen.rows.filter((row) => row.kind === "pay")).toEqual([]);
});

describe("the pay schedule", () => {
  const schedule = { firstDay: "2026-11-02", dueDays: 2, paycheckDays: 5 };
  const save = (input: object) => as("admin").send<PaySettingsSchedule>("PUT", "/api/pay-settings/schedule", input);
  const work = (day: string) => db.insert(schema.hoursEntries).values({
    userId: people.casey.id, workDate: day, startsAt: new Date(`${day}T17:00:00Z`), endsAt: new Date(`${day}T21:00:00Z`), position: "Server", status: "not_submitted",
  });

  it("starts unset, and gives everyone the period's dates once it is saved", async () => {
    expect(await as("admin").send("GET", "/api/pay-settings/schedule")).toEqual({ schedule: null, versions: [], changeFrom: null });
    expect(await periodScope(db)).toBeNull();
    expect((await save(schedule)).schedule).toEqual(schedule);
    expect((await periodScope(db, "2026-11-15"))?.period).toEqual({ start: "2026-11-02", end: "2026-11-15", dueDate: "2026-11-17", paycheckDate: "2026-11-20" });
    expect((await periodScope(db, "2026-11-16"))?.period.start).toBe("2026-11-16");
  });

  it("moves only the periods without hours, and makes the one before the new first day longer", async () => {
    await save(schedule);
    await work("2026-11-10");
    const changed = await save({ firstDay: "2026-11-23", dueDays: 1, paycheckDays: 4 });
    expect(changed.changeFrom).toBe("2026-11-16");
    expect((await periodScope(db, "2026-11-10"))?.period).toEqual({ start: "2026-11-02", end: "2026-11-15", dueDate: "2026-11-17", paycheckDate: "2026-11-20" });
    expect((await periodScope(db, "2026-11-16"))?.period).toEqual({ start: "2026-11-16", end: "2026-12-06", dueDate: "2026-12-07", paycheckDate: "2026-12-10" });
    expect((await periodScope(db, "2026-12-07"))?.period.start).toBe("2026-12-07");
  });

  it("replaces the whole schedule while nobody has hours", async () => {
    await save(schedule);
    await save({ ...schedule, firstDay: "2026-11-09" });
    expect((await periodScope(db, "2026-11-08"))?.period).toMatchObject({ start: "2026-10-26", end: "2026-11-08" });
    expect(await db.select().from(schema.paySchedules).where(isNull(schema.paySchedules.archivedAt))).toHaveLength(1);
  });

  it("refuses a paycheck before the hours are due", async () => {
    expect(await as("admin").refused("PUT", "/api/pay-settings/schedule", { ...schedule, dueDays: 3, paycheckDays: 2 }))
      .toEqual({ status: 400, message: "The paycheck can't come before hours are due." });
  });
});

it("refuses every read and write to people without the Staff Pay area", async () => {
  const server = await positionId("Server");
  const rate = await addRate(people.casey, "Server", 2200);
  for (const who of ["tech", "manager", "casey"] as const) {
    const calls: [string, string, object?][] = [
      ["GET", "/api/pay-settings/rates"], ["GET", "/api/pay-settings/schedule"],
      ["PATCH", `/api/pay-settings/positions/${server}`, { rateCents: 1 }],
      ["POST", "/api/pay-settings/staff-rates", { userId: people.casey.id, payType: "hourly", positionId: null, rateCents: 1 }],
      ["PATCH", `/api/pay-settings/staff-rates/${rate.id}`, { rateCents: 1 }], ["DELETE", `/api/pay-settings/staff-rates/${rate.id}`],
      ["PUT", "/api/pay-settings/schedule", { firstDay: "2026-11-02", dueDays: 2, paycheckDays: 5 }],
    ];
    for (const [method, path, body] of calls) expect((await as(who).call(method, path, body)).status, `${who} ${method} ${path}`).toBe(403);
  }
  expect(await db.select().from(schema.staffRates).where(and(eq(schema.staffRates.rateCents, 2200), isNull(schema.staffRates.archivedAt)))).toHaveLength(1);
});
