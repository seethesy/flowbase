import { describe, expect, it } from "vitest";
import {
  allocatePayments,
  dollarsToCents,
  formatCents,
  looksLikeCardNumber,
  parsePaymentLine,
  paymentHistory,
  paymentInputSchema,
  paymentTotals,
  scheduleItemInputSchema,
  type Payment,
  type ScheduleItem,
} from "../../shared/payments";

// Payment schedule and log rules and the overdue and reminder rules,
// all in integer cents. Dates are New York calendar dates, so the
// "fake clock" is just the `today` argument.

const item = (id: string, amountCents: number, dueDate: string) => ({
  id,
  amountCents,
  dueDate,
});

describe("payment totals", () => {
  it("shows a $3,500 balance on a $5,000 total with a $1,500 deposit", () => {
    const totals = paymentTotals(
      [item("deposit", 150_000, "2026-10-01"), item("balance", 350_000, "2026-11-07")],
      150_000,
      "2026-10-15",
    );
    expect(totals.totalCents).toBe(500_000);
    expect(totals.paidCents).toBe(150_000);
    expect(totals.balanceCents).toBe(350_000);
    expect(formatCents(totals.balanceCents)).toBe("$3,500.00");
    expect(totals.overdueCount).toBe(0);
  });

  it("goes negative when the client has paid more than the schedule", () => {
    const totals = paymentTotals([item("a", 10_000, "2026-10-01")], 12_500, "2026-10-15");
    expect(totals.balanceCents).toBe(-2_500);
  });

  it("is all zeros with nothing scheduled or paid", () => {
    expect(paymentTotals([], 0, "2026-10-15")).toMatchObject({
      totalCents: 0,
      paidCents: 0,
      balanceCents: 0,
      overdueCount: 0,
      overdueCents: 0,
    });
  });
});

describe("paymentHistory", () => {
  const scheduled = (id: string, kind: ScheduleItem["kind"], amountCents: number, dueDate: string, paidCents = 0): ScheduleItem =>
    ({ id, kind, label: "", amountCents, dueDate, paidCents, remainingCents: amountCents - paidCents, overdue: false, fromProposal: false });
  const received = (id: string, amountCents: number, receivedOn: string, recordedAt = `${receivedOn}T15:00:00.000Z`): Payment =>
    ({ id, method: "check", amountCents, receivedOn, reference: "", note: "", recordedBy: null, recordedAt });

  it("lists payments and what is still owed by date, each payment with what it went to", () => {
    const schedule = [
      scheduled("deposit", "deposit", 1_500, "2026-10-01", 1_500),
      scheduled("second", "installment", 2_000, "2026-11-01", 500),
      scheduled("rest", "balance", 1_500, "2026-12-01"),
    ];
    const { rows, paid } = paymentHistory({ schedule, payments: [received("later", 1_000, "2026-11-15"), received("first", 1_000, "2026-09-20")] });
    expect(rows.map((row) => [row.type, row.id, row.date, row.type === "received" ? row.covers.map((item) => item.id) : row.item.remainingCents])).toEqual([
      ["received", "first", "2026-09-20", ["deposit"]],
      ["scheduled", "second", "2026-11-01", 1_500],
      ["received", "later", "2026-11-15", ["deposit", "second"]],
      ["scheduled", "rest", "2026-12-01", 1_500],
    ]);
    expect(paid.map((item) => item.id)).toEqual(["deposit"]);
  });

  it("keeps a payment that covers nothing scheduled, and the day's payments in the order they were recorded", () => {
    const { rows } = paymentHistory({ schedule: [], payments: [received("b", 200, "2026-09-20", "2026-09-21T10:00:00.000Z"), received("a", 100, "2026-09-20", "2026-09-20T10:00:00.000Z")] });
    expect(rows.map((row) => [row.id, row.type === "received" && row.covers])).toEqual([["a", []], ["b", []]]);
    expect(paymentHistory({ schedule: [], payments: [] })).toEqual({ rows: [], paid: [] });
  });
});

describe("allocatePayments", () => {
  it("applies money to the earliest due items first", () => {
    const allocated = allocatePayments(
      [item("a", 100, "2026-10-01"), item("b", 200, "2026-11-01"), item("c", 300, "2026-12-01")],
      250,
      "2026-10-15",
    );
    expect(allocated.map((i) => i.paidCents)).toEqual([100, 150, 0]);
    expect(allocated.map((i) => i.remainingCents)).toEqual([0, 50, 300]);
  });

  it("flags past-due items with money still owed as overdue", () => {
    const allocated = allocatePayments(
      [item("a", 100, "2026-10-01"), item("b", 200, "2026-10-10"), item("c", 300, "2026-10-15")],
      100,
      "2026-10-15",
    );
    expect(allocated.map((i) => i.overdue)).toEqual([false, true, false]);
  });

  it("does not flag a paid item, even long past its date", () => {
    const [paid] = allocatePayments([item("a", 100, "2026-01-01")], 100, "2026-10-15");
    expect(paid.overdue).toBe(false);
  });

  it("is not overdue on the due date itself", () => {
    const [due] = allocatePayments([item("a", 100, "2026-10-15")], 0, "2026-10-15");
    expect(due.overdue).toBe(false);
  });
});

describe("payment input", () => {
  const base = { method: "zelle", amountCents: 150_000, receivedOn: "2026-10-01" };

  it("rejects a full card number in the reference", () => {
    for (const reference of [
      "4242424242424242",
      "4242 4242 4242 4242",
      "4242-4242-4242-4242",
      "card 4242 4242 4242 4242 ok",
    ]) {
      const result = paymentInputSchema.safeParse({ ...base, reference });
      expect(result.success, reference).toBe(false);
    }
  });

  it("accepts a last-4 or a confirmation code", () => {
    for (const reference of ["", "last4 4242", "ZEL-8841", "check #1042", "CONF 12345678"]) {
      expect(paymentInputSchema.safeParse({ ...base, reference }).success, reference).toBe(true);
    }
  });

  it("detects card-length digit runs only", () => {
    expect(looksLikeCardNumber("4242424242424242")).toBe(true);
    expect(looksLikeCardNumber("4242")).toBe(false);
    expect(looksLikeCardNumber("123456789012")).toBe(false);
  });

  it("requires a positive whole number of cents and a known method", () => {
    expect(paymentInputSchema.safeParse({ ...base, amountCents: 0 }).success).toBe(false);
    expect(paymentInputSchema.safeParse({ ...base, amountCents: -5 }).success).toBe(false);
    expect(paymentInputSchema.safeParse({ ...base, amountCents: 10.5 }).success).toBe(false);
    expect(paymentInputSchema.safeParse({ ...base, method: "bitcoin" }).success).toBe(false);
  });

  it("accepts every method the business takes", () => {
    for (const method of ["card", "zelle", "ach", "wire", "check", "cash"])
      expect(paymentInputSchema.safeParse({ ...base, method }).success, method).toBe(true);
  });
});

describe("schedule item input", () => {
  it("needs a kind, a positive amount and a due date", () => {
    const ok = { kind: "deposit", amountCents: 150_000, dueDate: "2026-10-01" };
    expect(scheduleItemInputSchema.safeParse(ok).success).toBe(true);
    expect(scheduleItemInputSchema.safeParse({ ...ok, kind: "tip" }).success).toBe(false);
    expect(scheduleItemInputSchema.safeParse({ ...ok, amountCents: 0 }).success).toBe(false);
    expect(scheduleItemInputSchema.safeParse({ ...ok, dueDate: "10/01/2026" }).success).toBe(false);
  });
});

describe("dollars and lines", () => {
  it("converts dollars to whole cents without float drift", () => {
    expect(dollarsToCents("1,500")).toBe(150_000);
    expect(dollarsToCents("$19.99")).toBe(1_999);
    expect(dollarsToCents("0.1")).toBe(10);
    expect(dollarsToCents("12.345")).toBeNull();
    expect(dollarsToCents("abc")).toBeNull();
    expect(dollarsToCents("")).toBeNull();
  });

  it("reads a proposal's payment line", () => {
    expect(parsePaymentLine("Deposit $1,500.00 due 11/20/2026")).toMatchObject({
      kind: "deposit",
      amountCents: 150_000,
      dueDate: "2026-11-20",
    });
    expect(parsePaymentLine("Balance of $3,500 due Dec 1, 2026")).toMatchObject({
      kind: "balance",
      amountCents: 350_000,
      dueDate: "2026-12-01",
    });
    expect(parsePaymentLine("Second payment 2026-12-05")).toMatchObject({
      kind: "installment",
      amountCents: null,
      dueDate: "2026-12-05",
    });
  });

  it("leaves a line it can't read for the person to fill in", () => {
    expect(parsePaymentLine("Payable on receipt")).toMatchObject({
      amountCents: null,
      dueDate: null,
    });
  });
});
