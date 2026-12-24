import { describe, expect, it } from "vitest";
import { answerValue, figuresOf } from "../../shared/analytics";
import { datedFacts, type BookedEvent } from "../../shared/analytics-clients";
import { bySource, byVenue, conversionOf, partnerFigures, type BookedLead, type LeadOutcome, type ReceivedLead } from "../../shared/analytics-partners";

let n = 0;
const hall = { id: "hall", name: "Example Hall" };
const event = (values: Partial<BookedEvent> = {}): BookedEvent => ({
  id: `event-${n += 1}`, title: `Synthetic event ${n}`, date: "2026-04-10", eventType: "Wedding", finished: true,
  revenueCents: 500_000, costCents: 300_000, costsComplete: true, client: null, venue: hall, source: "Planner", bookedOn: "2026-02-01", ...values,
});
const booking = (values: Partial<BookedLead> = {}): BookedLead =>
  ({ id: `lead-${n += 1}`, name: `Synthetic lead ${n}`, date: "2026-04-03", eventType: "Wedding", valueCents: 500_000, event: null, venue: hall, source: "Planner", ...values });
const leads = (source: string, ...outcomes: LeadOutcome[]): ReceivedLead[] =>
  outcomes.map((outcome) => ({ id: `lead-${n += 1}`, name: `Synthetic lead ${n}`, date: "2026-04-02", eventType: "Wedding", source, outcome }));
const facts = (values: Partial<Parameters<typeof bySource>[0]> = {}) => ({ events: [], bookings: [], leads: [], ...values });
const revenue = (row: { figures: ReturnType<typeof figuresOf> }) => answerValue(row.figures.revenue!);

describe("conversion", () => {
  it("is the booked share of the decided leads, with both counts", () => {
    expect(conversionOf(leads("Planner", "booked", "booked", "lost", "lost", "lost"))).toEqual({
      leads: 5, open: 0, booked: 2, decided: 5, conversion: { state: "value", value: 40, of: 5, records: 5, leftOut: [] },
    });
  });

  it("isn't changed by open leads, which are counted beside it", () => {
    const decided = leads("Planner", "booked", "booked", "lost", "lost", "lost");
    const { conversion, open, leads: received } = conversionOf([...decided, ...leads("Planner", "open", "open", "open")]);
    expect({ conversion, open, received }).toEqual({ conversion: conversionOf(decided).conversion, open: 3, received: 8 });
  });

  it("has no rate while every lead is open, and a true zero when none was booked", () => {
    expect(conversionOf(leads("Planner", "open")).conversion.state).toBe("not_enough_data");
    expect(conversionOf(leads("Planner", "lost")).conversion).toMatchObject({ state: "zero", value: 0 });
    expect(conversionOf(leads("Planner", "canceled", "booked"))).toMatchObject({ leads: 2, booked: 1, decided: 1, open: 0 });
  });
});

describe("the same events by venue and by source", () => {
  it("has one event once in each view, with the same total", () => {
    const one = facts({ events: [event()] });
    const [venues, sources] = [byVenue(one, partnerFigures), bySource(one, partnerFigures)];
    expect(venues.rows).toMatchObject([{ key: "hall", name: "Example Hall", events: 1, finishedEvents: [{ kind: "event" }] }]);
    expect(sources.rows).toMatchObject([{ key: "planner", name: "Planner", events: 1 }]);
    expect([venues.rows[0], venues.total, sources.rows[0], sources.total].map(revenue)).toEqual([500_000, 500_000, 500_000, 500_000]);
  });

  it("puts an event with no venue, and a lead with no source, in an Unattributed row at the end", () => {
    const some = facts({ events: [event({ venue: null, source: "" }), event()], leads: [...leads(" ", "lost"), ...leads("Zebra", "open")] });
    expect(byVenue(some, partnerFigures).rows.map((row) => [row.key, row.events])).toEqual([["hall", 1], ["", 1]]);
    expect(bySource(some, partnerFigures).rows.map((row) => [row.key, row.leads, row.events])).toEqual([["planner", 0, 1], ["zebra", 1, 0], ["", 1, 1]]);
  });

  it("takes a source whatever its capitals, by the name most of its records use", () => {
    expect(bySource(facts({ leads: [...leads("planner ", "booked"), ...leads("Planner", "lost", "open")] }), partnerFigures).rows).toMatchObject([{ key: "planner", name: "Planner", leads: 3, booked: 1 }]);
  });

  it("adds up to the shared figures of the same records", () => {
    const events = [event(), event({ venue: null, costsComplete: false }), event({ source: "", revenueCents: 90_000, costCents: 0 }), event({ finished: false }), event({ date: null })];
    const bookings = [booking(), booking({ venue: null, source: "" }), booking({ date: null })];
    const whole = figuresOf({ ...datedFacts(events), bookings: [{ ...bookings[0], date: "2026-04-03" }, { ...bookings[1], date: "2026-04-03" }], undatedBookings: [{ eventType: "Wedding" }] }, partnerFigures);
    for (const view of [byVenue({ events, bookings }, partnerFigures), bySource({ events, bookings, leads: [] }, partnerFigures)]) {
      expect(view.total.figures).toEqual(whole);
      for (const key of ["revenue", "profit", "bookings"] as const)
        expect(view.rows.reduce((all, row) => all + (answerValue(row.figures[key]!) ?? 0), 0), key).toBe(answerValue(whole[key]!));
    }
  });

  it("counts an event with incomplete costs, and one with no total as left out once", () => {
    const some = facts({ events: [event({ costsComplete: false }), event({ revenueCents: null, costsComplete: false })], bookings: [booking({ date: null })] });
    expect(byVenue(some, partnerFigures).answer).toMatchObject({ records: 1, leftOut: [{ reason: "no_total", count: 1 }, { reason: "no_booking_date", count: 1 }] });
  });

  it("keeps a venue with only a booking in the period, and makes no row for records with no date", () => {
    const view = byVenue({ events: [event({ date: null, venue: { id: "barn", name: "Example Barn" } })], bookings: [booking()] }, partnerFigures);
    expect(view.rows).toMatchObject([{ key: "hall", events: 0, bookings: [{ kind: "lead", date: "2026-04-03" }], figures: { revenue: { state: "no_records" }, bookings: { value: 1 } } }]);
    expect(view.answer).toMatchObject({ state: "value", value: 1, records: 0 });
    expect(byVenue(facts(), partnerFigures).answer.state).toBe("no_records");
  });
});
