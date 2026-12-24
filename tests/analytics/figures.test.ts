import { describe, expect, it } from "vitest";
import {
  changeBetween,
  figuresOf,
  figuresQuerySchema,
  groupFigures,
  noFacts,
  ofTypes,
  type Answer,
  type BookingFact,
  type EventFact,
  type Facts,
} from "../../shared/analytics";

const event = (values: Partial<EventFact> = {}): EventFact =>
  ({ date: "2026-04-10", eventType: "Wedding", finished: true, revenueCents: 100_000, costCents: 0, costsComplete: true, ...values });
const booking = (valueCents: number | null, values: Partial<BookingFact> = {}): BookingFact => ({ date: "2026-04-10", eventType: "Wedding", valueCents, ...values });
const facts = (values: Partial<Facts> = {}): Facts => ({ ...noFacts, ...values });
const april = { from: "2026-04-01", to: "2026-04-30" };
const value = (cents: number, records: number, extra = {}): Answer => ({ state: "value", value: cents, records, leftOut: [], ...extra });

describe("the shared figures", () => {
  it("counts bookings, their value and the average", () => {
    expect(figuresOf(facts({ bookings: [booking(300_000), booking(500_000)] }), ["bookings", "booked_value", "average_event_value"])).toEqual({
      bookings: value(2, 2), booked_value: value(800_000, 2), average_event_value: value(400_000, 2),
    });
  });

  it("takes profit and margin from an event whose costs are complete", () => {
    expect(figuresOf(facts({ events: [event({ revenueCents: 800_000, costCents: 600_000 })] }), ["revenue", "cost", "profit", "margin"])).toEqual({
      revenue: value(800_000, 1), cost: value(600_000, 1), profit: value(200_000, 1), margin: value(25, 1, { of: 800_000 }),
    });
  });

  it("weighs the margin by revenue, and leaves an event with incomplete costs out of profit but not revenue", () => {
    const complete = [event({ costCents: 50_000 }), event({ revenueCents: 900_000, costCents: 810_000 })];
    expect(figuresOf(facts({ events: complete }), ["profit", "margin"])).toEqual({ profit: value(140_000, 2), margin: value(14, 2, { of: 1_000_000 }) });
    const leftOut = [{ reason: "costs_incomplete", count: 1 }];
    expect(figuresOf(facts({ events: [...complete, event({ revenueCents: 200_000, costCents: 10_000, costsComplete: false })] }), ["revenue", "cost", "profit", "margin"])).toEqual({
      revenue: value(1_200_000, 3), cost: value(870_000, 3), profit: value(140_000, 2, { leftOut }), margin: value(14, 2, { of: 1_000_000, leftOut }),
    });
  });

  it("counts a booked event in booked revenue before it is finished, and one with no date in neither period", () => {
    const upcoming = event({ finished: false, costsComplete: false, revenueCents: 250_000 });
    expect(figuresOf(facts({ events: [event(), upcoming], undated: [{ eventType: "Wedding", finished: false }] }), ["revenue", "booked_revenue"])).toEqual({
      revenue: value(100_000, 1), booked_revenue: value(350_000, 2, { leftOut: [{ reason: "no_date", count: 1 }] }),
    });
  });

  it("tells no records from a true zero", () => {
    const none = { state: "no_records", records: 0, leftOut: [] };
    expect(figuresOf(facts(), ["revenue", "booked_revenue", "cost", "profit", "margin", "bookings", "booked_value", "average_event_value"])).toEqual({
      revenue: none, booked_revenue: none, cost: none, profit: none, margin: none, bookings: none, booked_value: none, average_event_value: none,
    });
    expect(figuresOf(facts({ events: [event({ revenueCents: 0 }), event({ revenueCents: 0 })] }), ["revenue", "profit", "margin"])).toEqual({
      revenue: { state: "zero", value: 0, records: 2, leftOut: [] },
      profit: { state: "zero", value: 0, records: 2, leftOut: [] },
      margin: { state: "not_enough_data", reason: "zero_base", records: 2, leftOut: [] },
    });
  });

  it("never reads an unknown amount as zero", () => {
    const leftOut = [{ reason: "no_total", count: 1 }];
    expect(figuresOf(facts({ events: [event({ revenueCents: null, costCents: 40_000 })] }), ["revenue", "profit"])).toEqual({
      revenue: { state: "not_enough_data", reason: "no_totals", records: 0, leftOut },
      // Its costs are all in; its total is what's missing.
      profit: { state: "not_enough_data", reason: "no_totals", records: 0, leftOut },
    });
    expect(figuresOf(facts({ bookings: [booking(400_000), booking(null)] }), ["bookings", "booked_value", "average_event_value"])).toEqual({
      bookings: value(2, 2), booked_value: value(400_000, 1, { leftOut }), average_event_value: value(400_000, 1, { leftOut }),
    });
    expect(figuresOf(facts({ events: [event({ costsComplete: false })] }), ["profit", "margin"]).margin).toEqual(
      { state: "not_enough_data", reason: "no_complete_costs", records: 0, leftOut: [{ reason: "costs_incomplete", count: 1 }] });
  });

  it("reads a cost nobody entered as unknown, unless the costs are marked complete", () => {
    const bare = event({ costCents: null, costsComplete: false });
    const leftOut = [{ reason: "no_costs", count: 1 }];
    expect(figuresOf(facts({ events: [bare] }), ["cost"]).cost).toEqual({ state: "not_enough_data", reason: "no_costs", records: 0, leftOut });
    expect(figuresOf(facts({ events: [bare, event({ costCents: 40_000, costsComplete: false })] }), ["cost"]).cost).toEqual(value(40_000, 1, { leftOut }));
    expect(figuresOf(facts({ events: [event({ costCents: 0 })] }), ["cost", "profit"])).toEqual({
      cost: { state: "zero", value: 0, records: 1, leftOut: [] }, profit: value(100_000, 1),
    });
  });

  it("leaves out a booked lead whose booking day isn't known, and says so", () => {
    const leftOut = [{ reason: "no_booking_date", count: 1 }];
    const undatedBookings = [{ eventType: "Wedding" }];
    expect(figuresOf(facts({ bookings: [booking(300_000)], undatedBookings }), ["bookings", "booked_value"])).toEqual({
      bookings: value(1, 1, { leftOut }), booked_value: value(300_000, 1, { leftOut }),
    });
    expect(figuresOf(facts({ undatedBookings }), ["bookings"]).bookings).toEqual({ state: "no_records", records: 0, leftOut });
    expect(figuresOf(ofTypes(facts({ undatedBookings }), ["Gala"]), ["bookings"]).bookings).toEqual({ state: "no_records", records: 0, leftOut: [] });
  });

  it("keeps whole cents in the average", () => {
    expect(figuresOf(facts({ bookings: [booking(100), booking(100), booking(101)] }), ["average_event_value"]).average_event_value).toEqual(value(100, 3));
  });
});

describe("a change between two periods", () => {
  const none: Answer = { state: "no_records", records: 0, leftOut: [] };
  it("is an amount and a percent of the earlier one", () => {
    expect(changeBetween("money", value(120_000, 3), value(100_000, 2))).toEqual({ amount: value(20_000, 3), percent: value(20, 3) });
    expect(changeBetween("money", value(100_000, 3), value(100_000, 2)).percent).toEqual({ state: "zero", value: 0, records: 3, leftOut: [] });
  });
  it("has no percent against a zero or a missing period", () => {
    const zero: Answer = { state: "zero", value: 0, records: 1, leftOut: [] };
    expect(changeBetween("money", value(50_000, 1), zero)).toEqual({
      amount: value(50_000, 1), percent: { state: "not_enough_data", reason: "zero_base", records: 1, leftOut: [] },
    });
    expect(changeBetween("money", value(50_000, 1), none).percent).toEqual({ state: "not_enough_data", reason: "no_base", records: 1, leftOut: [] });
    expect(changeBetween("money", none, value(1, 1)).percent).toEqual(none);
  });
  it("is in points between two percentages", () => {
    expect(changeBetween("percent", value(25, 4), value(20, 4))).toMatchObject({ amount: { state: "value", value: 5 }, percent: { state: "not_enough_data" } });
  });
});

describe("figures by period and by event type", () => {
  const all = facts({
    events: [event(), event({ eventType: "wedding ", revenueCents: 50_000 }), event({ date: "2026-06-01", eventType: "Gala", revenueCents: 70_000 }), event({ eventType: "" })],
    bookings: [booking(300_000), booking(500_000, { eventType: "Gala", date: "2026-06-30" })],
  });
  const spring = { from: "2026-04-01", to: "2026-06-30" };

  it("adds up across event types to the figures with no filter, whatever a type's capitals", () => {
    const groups = groupFigures(all, ["revenue", "bookings", "booked_value"], "event_type", spring);
    expect(groups.map((group) => [group.key, group.label])).toEqual([["gala", "Gala"], ["wedding", "Wedding"], ["", ""]]);
    const whole = figuresOf(all, ["revenue", "bookings", "booked_value"]);
    for (const key of ["revenue", "bookings", "booked_value"] as const) {
      const answers = groups.map((group) => group.figures[key]!);
      expect(answers.reduce((sum, answer) => sum + ("value" in answer ? answer.value : 0), 0)).toBe((whole[key] as { value: number }).value);
      expect(answers.reduce((sum, answer) => sum + answer.records, 0)).toBe(whole[key]!.records);
    }
    expect(figuresOf(ofTypes(all, ["Wedding"]), ["revenue"]).revenue).toEqual(value(150_000, 2));
    expect(figuresOf(ofTypes(all, ["Gala", ""]), ["revenue"]).revenue).toEqual(value(170_000, 2));
    expect(ofTypes(all, [])).toBe(all);
  });

  it("lists every month of the period, the empty ones too", () => {
    expect(groupFigures(all, ["revenue"], "month", spring).map((group) => [group.label, group.figures.revenue])).toEqual([
      ["April 2026", value(250_000, 3)], ["May 2026", { state: "no_records", records: 0, leftOut: [] }], ["June 2026", value(70_000, 1)],
    ]);
  });
});

describe("a request for figures", () => {
  it("takes real dates in order, at least one known figure and any event types", () => {
    const base = { ...april, figures: ["revenue"] };
    expect(figuresQuerySchema.parse(base)).toEqual({ ...base, types: [] });
    expect(figuresQuerySchema.safeParse({ ...base, types: ["Wedding", ""], by: "season" }).success).toBe(true);
    for (const bad of [{ from: "2026-05-01" }, { to: "2026-02-30" }, { figures: [] }, { figures: ["tips"] }, { by: "week" }, { to: "2046-01-01" }, { from: "0001-01-01", to: "0001-02-01" }, { from: "9999-12-01", to: "9999-12-31" }])
      expect(figuresQuerySchema.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});
