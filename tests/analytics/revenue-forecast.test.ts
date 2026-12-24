import { describe, expect, it } from "vitest";
import { answerValue, figuresOf, noFacts, type EventFact, type Facts } from "../../shared/analytics";
import { openLeadStatuses } from "../../shared/leads";
import { forecastOf, forecastQuerySchema, forecastRange, MIN_DECIDED, revenueForecastSchema, stageWeights, weightOf, type DecidedLeads, type OpenLead } from "../../shared/revenue-forecast";

const today = "2026-12-23";
const event = (revenueCents: number | null, values: Partial<EventFact> = {}): EventFact =>
  ({ date: "2027-02-10", eventType: "Wedding", finished: false, revenueCents, costCents: null, costsComplete: false, ...values });
let n = 0;
const lead = (cents: number | null, values: Partial<OpenLead> = {}): OpenLead => {
  n += 1;
  return { id: `c2100000-0000-4000-8000-${String(n).padStart(12, "0")}`, name: `Synthetic lead ${n}`, status: "p_sent", date: "2027-02-20", eventType: "Wedding", cents, ...values };
};
// 40 decided leads reached P Sent and 10 of them booked: 25%.
const quarter: DecidedLeads[] = [{ reached: "p_sent", booked: false, leads: 30 }, { reached: "closed", booked: true, leads: 10 }];
const forecast = (values: { events?: EventFact[]; undated?: Facts["undated"]; open?: OpenLead[]; decided?: DecidedLeads[]; types?: string[]; today?: string } = {}) => {
  const { events = [], undated = [], open = [], decided = quarter, types = [] } = values;
  const report = forecastOf({ today: values.today ?? today, booked: { ...noFacts, events, undated }, open, decided, types });
  // What the API answers is what the app reads.
  expect(revenueForecastSchema.parse(report)).toEqual(report);
  return report;
};
const month = (report: ReturnType<typeof forecast>, key = "2027-02") => report.months.find((row) => row.month === key)!;

describe("a stage's weight", () => {
  const at = (decided: DecidedLeads[], stage = "p_sent") => stageWeights(decided).find((row) => row.stage === stage)!;

  it("is the share of its decided leads that booked: 10 of 40 is 25%", () => {
    expect(at(quarter)).toEqual({ stage: "p_sent", decided: 40, booked: 10 });
    expect(weightOf(at(quarter))).toBe(0.25);
  });

  it("counts a lead in every stage up to the furthest it reached, and in none after", () => {
    const decided: DecidedLeads[] = [
      { reached: "inquiry", booked: false, leads: 50 }, { reached: "negotiation", booked: false, leads: 5 },
      // Booked once, then lost.
      { reached: "closed", booked: false, leads: 1 }, { reached: "closed", booked: true, leads: 4 },
    ];
    expect(stageWeights(decided).map(({ stage, decided, booked }) => [stage, decided, booked])).toEqual([
      ["inquiry", 60, 4], ["pitching", 10, 4], ["p_creation", 10, 4], ["p_sent", 10, 4], ["negotiation", 10, 4], ["closing", 5, 4],
    ]);
  });

  it("needs ten decided leads", () => {
    expect(MIN_DECIDED).toBe(10);
    expect(weightOf({ decided: 9, booked: 9 })).toBeNull();
    expect(weightOf({ decided: 10, booked: 9 })).toBe(0.9);
    // Ten leads that all said no is a weight of nothing, not a missing one.
    expect(weightOf({ decided: 10, booked: 0 })).toBe(0);
    expect(weightOf({ decided: 0, booked: 0 })).toBeNull();
  });

  it("is there for each open stage, in order", () => {
    expect(stageWeights([]).map(({ stage }) => stage)).toEqual(openLeadStatuses);
  });
});

describe("the forecast", () => {
  const booking = event(1_000_000);

  it("adds a $10,000 booking and a $4,000 proposal at 25% to $11,000, and drops the proposal once its lead is lost", () => {
    const open = forecast({ events: [booking], open: [lead(400_000)] });
    expect(month(open)).toEqual({ month: "2027-02", confirmedCents: 1_000_000, openCents: 400_000, weightedCents: 100_000 });
    expect(open.forecast).toEqual({ state: "value", value: 1_100_000, records: 2, leftOut: [] });
    // A lost lead is no open lead.
    const lost = forecast({ events: [booking] });
    expect(month(lost)).toMatchObject({ confirmedCents: 1_000_000, openCents: 0, weightedCents: 0 });
    expect(answerValue(lost.forecast)).toBe(1_000_000);
  });

  it("counts a won lead's $4,000 once, in Confirmed", () => {
    const won = forecast({ events: [booking, event(400_000, { date: "2027-02-20" })] });
    expect(month(won)).toEqual({ month: "2027-02", confirmedCents: 1_400_000, openCents: 0, weightedCents: 0 });
    expect(won.forecast).toMatchObject({ value: 1_400_000, records: 2 });
  });

  it("keeps a stage with eight decided leads out of the forecast, and says what its proposals are worth", () => {
    const report = forecast({
      events: [booking], decided: [{ reached: "p_sent", booked: false, leads: 5 }, { reached: "closed", booked: true, leads: 3 }],
      open: [lead(400_000), lead(250_000, { date: "2027-03-01" }), lead(100_000, { status: "closing" })],
    });
    expect(report.weights.find(({ stage }) => stage === "p_sent")).toEqual({ stage: "p_sent", decided: 8, booked: 3 });
    expect(report.unweighted).toEqual([{ stage: "p_sent", leads: 2, cents: 650_000 }, { stage: "closing", leads: 1, cents: 100_000 }]);
    // The month still says how much is open.
    expect(month(report)).toMatchObject({ openCents: 500_000, weightedCents: 0 });
    expect(report.forecast).toEqual({ state: "value", value: 1_000_000, records: 1, leftOut: [] });
  });

  it("weighs with ten decided leads and not with nine", () => {
    const decided = (lost: number): DecidedLeads[] => [{ reached: "p_sent", booked: false, leads: lost }, { reached: "closed", booked: true, leads: 5 }];
    const [nine, ten] = [4, 5].map((lost) => forecast({ open: [lead(400_000)], decided: decided(lost) }));
    expect([month(nine).weightedCents, nine.unweighted.length, nine.forecast.state]).toEqual([0, 1, "no_records"]);
    expect([month(ten).weightedCents, ten.unweighted.length, answerValue(ten.forecast)]).toEqual([200_000, 0, 200_000]);
  });

  it("rounds each lead's weighted cents, so the months add up to the total", () => {
    const report = forecast({ open: [lead(1_001), lead(1_001), lead(1_001, { date: "2027-05-01" })], decided: [{ reached: "p_sent", booked: false, leads: 20 }, { reached: "closed", booked: true, leads: 10 }] });
    expect([month(report).weightedCents, month(report, "2027-05").weightedCents, answerValue(report.forecast)]).toEqual([668, 334, 1_002]);
  });

  it("covers this month and the eleven after it, across the end of the year", () => {
    expect(forecastRange(today)).toEqual({ from: "2026-12-01", to: "2027-11-30" });
    expect(forecastRange("2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-12-31" });
    // The month it ends with is a leap year's February.
    expect(forecastRange("2027-03-31")).toEqual({ from: "2027-03-01", to: "2028-02-29" });
    const report = forecast({
      events: [event(100, { date: "2026-12-01" }), event(200, { date: "2026-12-31" }), event(400, { date: "2027-01-01" }), event(800, { date: "2027-11-30" })],
      open: [lead(4_000, { date: "2026-12-31" }), lead(8_000, { date: "2027-01-01" }), lead(16_000, { date: "2027-12-01" })],
    });
    expect(report.months.map((row) => row.month)).toEqual([
      "2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11",
    ]);
    expect(month(report, "2026-12")).toMatchObject({ confirmedCents: 300, openCents: 4_000, weightedCents: 1_000 });
    expect(month(report, "2027-01")).toMatchObject({ confirmedCents: 400, openCents: 8_000, weightedCents: 2_000 });
    expect(month(report, "2027-11")).toMatchObject({ confirmedCents: 800, openCents: 0 });
    // A lead for the December after is in no month, and nothing is missing from it.
    expect([report.noPrice.count, report.noDate.count, report.passed.count]).toEqual([0, 0, 0]);
  });

  it("shows the same Confirmed as the booked revenue figure", () => {
    const events = [booking, event(null), event(250_000, { finished: true, date: "2026-12-05" })];
    const undated = [{ eventType: "Wedding", finished: false }];
    const report = forecast({ events, undated });
    const booked = figuresOf({ ...noFacts, events, undated }, ["booked_revenue"]).booked_revenue!;
    expect(report.forecast).toEqual(booked);
    expect(report.forecast.leftOut).toEqual([{ reason: "no_total", count: 1 }, { reason: "no_date", count: 1 }]);
  });

  it("reads a month whose booked events have no total as unknown, never as zero", () => {
    const report = forecast({ events: [event(null)], open: [lead(400_000)] });
    expect(month(report).confirmedCents).toBeNull();
    expect(month(report, "2027-03").confirmedCents).toBe(0);
    expect(report.forecast).toEqual({ state: "value", value: 100_000, records: 1, leftOut: [{ reason: "no_total", count: 1 }] });
  });

  it("tells nothing booked from a true zero", () => {
    expect(forecast().forecast).toEqual({ state: "no_records", records: 0, leftOut: [] });
    expect(forecast({ events: [event(0)] }).forecast).toEqual({ state: "zero", value: 0, records: 1, leftOut: [] });
  });
});

describe("open leads that are in no month", () => {
  it("lists the ones with no price, no date, or a date that has passed, and puts one that lacks both in both lists", () => {
    const [unpriced, undated, neither, past, due] = [
      lead(null), lead(400_000, { date: null }), lead(null, { date: null }), lead(400_000, { date: "2026-12-22" }), lead(400_000, { date: today }),
    ];
    const report = forecast({ open: [unpriced, undated, neither, past, due] });
    const named = (...leads: OpenLead[]) => ({ count: leads.length, leads: leads.map(({ id, name }) => ({ id, name })) });
    expect(report.noPrice).toEqual(named(unpriced, neither));
    expect(report.noDate).toEqual(named(undated, neither));
    expect(report.passed).toEqual(named(past));
    // Only the lead whose event is today is in a bar.
    expect(report.months.map((row) => row.openCents).filter(Boolean)).toEqual([400_000]);
    expect(report.forecast).toMatchObject({ value: 100_000, records: 1 });
  });

  it("counts a lead the person may not open, without its name", () => {
    const shown = lead(null);
    expect(forecast({ open: [shown, lead(null, { name: null })] }).noPrice).toEqual({ count: 2, leads: [{ id: shown.id, name: shown.name }] });
  });
});

describe("the Event Type filter", () => {
  it("narrows the money and the lists, whatever the capitals, and never the weights", () => {
    const all = {
      events: [event(1_000_000), event(500_000, { eventType: "Gala" })], undated: [{ eventType: "Gala", finished: false }],
      open: [lead(400_000), lead(800_000, { eventType: "Gala" }), lead(null, { eventType: "Gala" }), lead(null)],
    };
    const report = forecast({ ...all, types: ["gala"] });
    expect(month(report)).toEqual({ month: "2027-02", confirmedCents: 500_000, openCents: 800_000, weightedCents: 200_000 });
    expect(report.noPrice.count).toBe(1);
    expect(report.forecast).toEqual({ state: "value", value: 700_000, records: 2, leftOut: [{ reason: "no_date", count: 1 }] });
    expect(report.weights).toEqual(forecast(all).weights);
    expect(forecast({ ...all, types: ["Gala", "Wedding"] })).toEqual(forecast(all));
  });

  it("takes any number of types, none being every one", () => {
    expect(forecastQuerySchema.parse({})).toEqual({ types: [] });
    expect(forecastQuerySchema.parse({ types: [" Wedding ", ""] })).toEqual({ types: ["Wedding", ""] });
  });
});
