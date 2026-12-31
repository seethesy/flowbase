import { describe, expect, it } from "vitest";
import {
  payrollCsvHeaders, payrollCsvRows, payrollTotals, staffHoursCsvHeaders, staffHoursCsvRows, staffHoursTotals, type PayrollPerson, type StaffHoursPerson,
} from "../../shared/compensation";
import { payFor, type PayRow } from "../../shared/pay-run";
import type { HoursRow, PeriodView, ShownStatus } from "../../shared/work-hours";

const period = { start: "2026-11-02", end: "2026-11-15", dueDate: "2026-11-17", paycheckDate: "2026-11-20" };
const hoursRow = (date: string, hours: number, of: Partial<HoursRow> = {}): HoursRow => ({
  id: "row", date, start: "09:00", end: "17:30", nextDay: false, hours, positionId: "server", position: "Server", eventId: null, eventTitle: null,
  status: "submitted", note: "", change: null, carried: false, paid: false, rate: { payType: "hourly", rateCents: 2000, color: "blue", scope: "company" }, ...of,
});
const person = (name: string, status: ShownStatus, rows: HoursRow[]): StaffHoursPerson => ({ key: name, userId: null, name, status, rows, waiting: [] });

describe("Staff Hours", () => {
  const team = [
    person("Casey Crew", "submitted", [hoursRow("2026-11-02", 3825), hoursRow("2026-11-09", 4350)]),
    person("Drew Driver", "approved", [hoursRow("2026-11-03", 850, { status: "approved", eventTitle: "Harbor Gala" })]),
    person("Riley Runner", "not_submitted", []),
  ];
  it("adds up everyone's hours, who sent theirs and the weeks over 40", () => {
    expect(staffHoursTotals(period, team)).toMatchObject({ hours: 9025, over: 1, sent: 2, approved: 1, people: 3 });
  });
  it("exports a line per row, with the hours on screen", () => {
    const rows = staffHoursCsvRows(team);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toEqual(["Drew Driver", "Nov 3, 2026", "9:00 AM", "5:30 PM", "8.50", "Server", "20.00", "Harbor Gala", "Approved"]);
    expect(rows.every((row) => row.length === staffHoursCsvHeaders.length)).toBe(true);
    expect(rows.reduce((sum, row) => sum + Number(row[4]), 0)).toBeCloseTo(90.25);
  });
});

describe("Payroll", () => {
  const worked = (position: string, hours: number, rateCents: number, of: Partial<PayRow> = {}): PayRow => ({
    hours, positionId: position, position, color: "blue", eventId: null, eventTitle: null, approved: true, rate: { payType: "hourly", rateCents, scope: "company" }, ...of,
  });
  const paid = (name: string, status: PayrollPerson["status"], pay: Partial<Parameters<typeof payFor>[0]>): PayrollPerson =>
    ({ key: name, userId: null, name, status, over: false, pay: payFor({ rows: [], exceptions: [], replacedEvents: new Set(), salaryCents: null, ...pay }) });
  const people = [
    paid("Casey Crew", "submitted", { rows: [worked("Server", 617, 1555), worked("Bartender", 333, 2700)] }),
    paid("Drew Driver", null, { exceptions: [{ id: "one", eventId: null, eventTitle: null, project: "Deck Build", date: "2026-11-05", amountCents: 7500, note: "Flat" }] }),
    paid("Sidney Second", null, { salaryCents: 5_200_000 }),
  ];
  it("totals everyone's lines and exceptions, and counts the people whose hours wait", () => {
    const totals = payrollTotals(people);
    expect(totals.totalCents).toBe(people.reduce((sum, each) => sum + each.pay.totalCents, 0));
    expect(totals).toMatchObject({ hours: 950, exceptionCents: 7500, notApproved: 1 });
  });
  it("exports a line per rate and per exception, and the amounts add up to the total", () => {
    const view: PeriodView = { period, previous: null, next: null, current: period.start, choices: [period], approved: false };
    const rows = payrollCsvRows({ view, people });
    expect(rows.map((row) => row.slice(0, 7))).toEqual([
      ["Casey Crew", "Bartender", "Hourly", "27.00", "3.33", "89.91", ""], ["Casey Crew", "Server", "Hourly", "15.55", "6.17", "95.94", ""],
      ["Drew Driver", "", "Pay Exception", "", "", "75.00", "Deck Build"], ["Sidney Second", "", "Salary", "52000.00", "", "2000.00", ""],
    ]);
    expect(rows[0].slice(-2)).toEqual(["Nov 2 – Nov 15, 2026", "Nov 20, 2026"]);
    expect(rows.every((row) => row.length === payrollCsvHeaders.length)).toBe(true);
    expect(Math.round(rows.reduce((sum, row) => sum + Number(row[5]) * 100, 0))).toBe(payrollTotals(people).totalCents);
  });
});
