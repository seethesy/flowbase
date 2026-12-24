import { describe, expect, it } from "vitest";
import { cashFlowBy, cashFlowPeriods, cashFlowReportSchema, receivedSince, stillOwed, type CashFlowReport, type CashFlowUnit } from "../../shared/cash-flow";
import { paymentTotals, type ScheduleKind } from "../../shared/payments";
import { addLocalDays } from "../../shared/time";

// A Wednesday: its week is December 21 to 27.
const TODAY = "2026-12-23";
const uuid = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let n = 0;
const item = (dueDate: string, amountCents: number, kind: ScheduleKind = "balance") => ({ id: uuid((n += 1)), kind, label: "", dueDate, amountCents });
type Event = { items?: ReturnType<typeof item>[]; paid?: number; invoice?: number };

// The report of some events' schedules, as the server puts it together.
function reportOf(events: Event[], { today = TODAY, received = [] }: { today?: string; received?: CashFlowReport["received"] } = {}): CashFlowReport {
  const undated = { invoices: 0, cents: 0 };
  const installments = events.flatMap(({ items = [], paid = 0, invoice }, index) => {
    const owed = stillOwed(items, paid, invoice ?? null, today);
    if (owed.undatedCents) {
      undated.invoices += 1;
      undated.cents += owed.undatedCents;
    }
    return owed.installments.map((installment) => ({ ...installment, eventId: uuid(900 + index), eventTitle: `Synthetic event ${index}`, invoice: null }));
  });
  return cashFlowReportSchema.parse({ today, installments, received, undated });
}
const amounts = (by: CashFlowUnit, report: CashFlowReport) =>
  Object.fromEntries(cashFlowBy(by, report).groups.map((group) => [group.key, group.depositCents + group.balanceCents]).filter(([, cents]) => cents));

describe("what is still due", () => {
  it("adds up only what is left of a part-paid invoice, in the weeks it is due", () => {
    // $5,000 invoiced and scheduled, $2,000 paid.
    const report = reportOf([{
      items: [item("2026-11-01", 200_000, "deposit"), item("2026-12-26", 100_000), item("2026-12-30", 200_000)], paid: 200_000, invoice: 500_000,
    }]);
    const flow = cashFlowBy("week", report);
    expect(amounts("week", report)).toEqual({ "2026-12-21": 100_000, "2026-12-28": 200_000 });
    expect(flow.status).toEqual({ state: "value", value: 300_000, records: 2, leftOut: [] });
    expect([flow.dueCents, flow.overdueCents]).toEqual([300_000, 0]);
    expect(report.undated).toEqual({ invoices: 0, cents: 0 });
  });

  it("takes a partial payment off the installment it is spread to", () => {
    const [left] = reportOf([{ items: [item("2026-12-30", 100_000)], paid: 40_000 }]).installments;
    expect(left).toMatchObject({ amountCents: 100_000, remainingCents: 60_000 });
  });

  it("agrees with the event's own payments: the oldest due is covered first, and an overpaid event owes nothing", () => {
    const items = [item("2026-12-01", 100_000, "deposit"), item("2026-12-28", 200_000, "installment"), item("2027-01-11", 300_000)];
    for (const paid of [0, 50_000, 250_000, 600_000, 700_000]) {
      const totals = paymentTotals(items, paid, TODAY);
      const flow = cashFlowBy("week", reportOf([{ items, paid }]));
      expect(flow.installments.reduce((all, { remainingCents }) => all + remainingCents, 0), String(paid)).toBe(Math.max(totals.balanceCents, 0));
      expect(flow.overdueCents, String(paid)).toBe(totals.overdueCents);
    }
  });

  it("splits deposits from every other payment", () => {
    const report = reportOf([{ items: [item("2026-12-24", 100_000, "deposit"), item("2026-12-25", 200_000, "installment"), item("2026-12-26", 300_000)] }]);
    expect(cashFlowBy("week", report).groups[1]).toMatchObject({ key: "2026-12-21", depositCents: 100_000, balanceCents: 500_000 });
  });

  it("has nothing to show with no scheduled payment left, and says when later ones exist", () => {
    expect(cashFlowBy("week", reportOf([{ items: [item("2026-12-24", 100_000)], paid: 100_000 }]))).toMatchObject({ status: { state: "no_records", records: 0 }, later: 0 });
    const later = reportOf([{ items: [item("2027-03-10", 100_000)] }]);
    expect(cashFlowBy("week", later)).toMatchObject({ status: { state: "no_records" }, later: 1 });
    expect(cashFlowBy("month", later)).toMatchObject({ status: { state: "value", value: 100_000 }, later: 0 });
  });
});

describe("overdue", () => {
  it("holds a payment past its due date once, and no week or month does", () => {
    // Last week, and earlier in this one: both are past.
    const report = reportOf([{ items: [item("2026-12-16", 100_000), item("2026-12-22", 50_000)] }]);
    for (const by of ["week", "month"] as const) {
      const [overdue, ...periods] = cashFlowBy(by, report).groups;
      expect(overdue).toMatchObject({ key: "overdue", balanceCents: 150_000 });
      expect(overdue.installments).toHaveLength(2);
      expect(periods.flatMap(({ installments }) => installments)).toEqual([]);
    }
  });

  it("starts the day after the due date: due today is in this week", () => {
    const items = [item(TODAY, 100_000)];
    expect(amounts("week", reportOf([{ items }]))).toEqual({ "2026-12-21": 100_000 });
    expect(amounts("month", reportOf([{ items }]))).toEqual({ "2026-12-01": 100_000 });
    expect(amounts("week", reportOf([{ items }], { today: addLocalDays(TODAY, 1) }))).toEqual({ overdue: 100_000 });
  });
});

describe("weeks and months", () => {
  it("are this one and the five after it, over the end of a year", () => {
    expect(cashFlowPeriods("week", TODAY).map(({ from, to }) => `${from} ${to}`)).toEqual([
      "2026-12-21 2026-12-27", "2026-12-28 2027-01-03", "2027-01-04 2027-01-10", "2027-01-11 2027-01-17", "2027-01-18 2027-01-24", "2027-01-25 2027-01-31",
    ]);
    expect(cashFlowPeriods("month", TODAY).map(({ from, to }) => `${from} ${to}`)).toEqual([
      "2026-12-01 2026-12-31", "2027-01-01 2027-01-31", "2027-02-01 2027-02-28", "2027-03-01 2027-03-31", "2027-04-01 2027-04-30", "2027-05-01 2027-05-31",
    ]);
    // December 31 and January 1 share a week but not a month.
    const report = reportOf([{ items: [item("2026-12-31", 100_000), item("2027-01-01", 200_000)] }]);
    expect(amounts("week", report)).toEqual({ "2026-12-28": 300_000 });
    expect(amounts("month", report)).toEqual({ "2026-12-01": 100_000, "2027-01-01": 200_000 });
  });

  it("starts a week on Monday, on a Sunday and a Monday alike", () => {
    expect(cashFlowPeriods("week", "2026-12-27")[0].from).toBe("2026-12-21");
    expect(cashFlowPeriods("week", "2026-12-28")[0].from).toBe("2026-12-28");
  });

  it("add up to the same over the same days", () => {
    // An amount due every third day, from before today to past the last month.
    const items = Array.from({ length: 80 }, (_, index) => item(addLocalDays("2026-12-01", index * 3), 1_000 + index, index % 2 ? "deposit" : "balance"));
    const lastDay = cashFlowPeriods("week", TODAY).at(-1)!.to;
    // January 31, 2027 ends both the sixth week and the second month.
    expect(lastDay).toBe(cashFlowPeriods("month", TODAY)[1].to);
    const report = reportOf([{ items }]);
    const total = (by: CashFlowUnit, groups: number) =>
      cashFlowBy(by, report).groups.slice(0, groups).reduce((all, group) => all + group.depositCents + group.balanceCents, 0);
    expect(total("week", 7)).toBe(total("month", 3));
    expect(total("week", 7)).toBe(items.filter(({ dueDate }) => dueDate <= lastDay).reduce((all, { amountCents }) => all + amountCents, 0));
    expect(cashFlowBy("week", report).overdueCents).toBe(cashFlowBy("month", report).overdueCents);
  });
});

describe("what was received", () => {
  it("falls in this week or this month by the day it came in, is unknown elsewhere, and never changes what is due", () => {
    const events = [{ items: [item("2026-12-16", 50_000), item("2026-12-26", 100_000)] }];
    const received = [{ date: "2026-12-02", cents: 70_000 }, { date: "2026-12-20", cents: 5_000 }, { date: "2026-12-21", cents: 20_000 }, { date: TODAY, cents: 1_000 }];
    const [without, withThem] = [reportOf(events), reportOf(events, { received })];
    for (const [by, cents] of [["week", 21_000], ["month", 96_000]] as const) {
      const flow = cashFlowBy(by, withThem);
      expect(flow.receivedCents).toBe(cents);
      expect(flow.groups.map(({ receivedCents }) => receivedCents)).toEqual([null, cents, null, null, null, null, null]);
      expect(flow.status).toEqual(cashFlowBy(by, without).status);
      expect(amounts(by, withThem)).toEqual(amounts(by, without));
    }
  });

  it("is read from the start of this week or this month, whichever is earlier", () => {
    expect(receivedSince(TODAY)).toBe("2026-12-01");
    expect(receivedSince("2027-01-01")).toBe("2026-12-28");
  });
});

describe("an invoice that asks for more than the schedule", () => {
  it("has money due with no due date, less what was paid past the schedule", () => {
    const undated = (event: Event) => reportOf([event]).undated.cents;
    expect(undated({ invoice: 90_000 })).toBe(90_000);
    expect(undated({ invoice: 90_000, paid: 30_000 })).toBe(60_000);
    expect(undated({ items: [item("2026-12-26", 100_000)], invoice: 250_000 })).toBe(150_000);
    expect(undated({ items: [item("2026-12-26", 100_000)], invoice: 250_000, paid: 120_000 })).toBe(130_000);
    // The schedule asks for as much, or more: every amount has its date.
    expect(undated({ items: [item("2026-12-26", 100_000)], invoice: 100_000 })).toBe(0);
    expect(undated({ items: [item("2026-12-26", 100_000)], invoice: 80_000, paid: 10_000 })).toBe(0);
    expect(undated({ invoice: 90_000, paid: 95_000 })).toBe(0);
  });

  it("is counted apart, and never in a week or month", () => {
    const report = reportOf([{ invoice: 90_000 }, { items: [item("2026-12-26", 100_000)], invoice: 130_000 }]);
    expect(report.undated).toEqual({ invoices: 2, cents: 120_000 });
    expect(cashFlowBy("month", report).status).toMatchObject({ value: 100_000, records: 1 });
  });
});
