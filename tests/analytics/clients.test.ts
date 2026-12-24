import { describe, expect, it } from "vitest";
import { clientFigures, clientValues, repeatClients, type BookedEvent } from "../../shared/analytics-clients";
import { periodBefore } from "../../shared/report-periods";
import { answerValue } from "../../shared/analytics";

let n = 0;
const event = (client: string | null, values: Partial<BookedEvent> = {}): BookedEvent => ({
  id: `event-${n += 1}`, title: `Synthetic event ${n}`, date: "2026-04-10", eventType: "Wedding", finished: true,
  revenueCents: 200_000, costCents: 50_000, costsComplete: true, client: client === null ? null : { id: client, name: `Client ${client}` },
  venue: null, source: "", bookedOn: "2026-02-01", ...values,
});
const upcoming = (client: string, values: Partial<BookedEvent> = {}) =>
  event(client, { date: "2027-06-01", finished: false, costsComplete: false, costCents: null, revenueCents: 300_000, ...values });
const april = { from: "2026-04-01", to: "2026-04-30" };
const numbers = (row: { figures: ReturnType<typeof clientValues>["figures"] }) =>
  Object.fromEntries(clientFigures.map((key) => [key, row.figures[key] ? answerValue(row.figures[key]) : undefined]));

describe("what each client has been worth", () => {
  it("shows two finished $2,000 events and a $3,000 booking to come as $4,000 realized and $7,000 booked", () => {
    const { rows, answer } = clientValues([event("a"), event("a", { bookedOn: "2026-03-05" }), upcoming("a", { bookedOn: "2026-03-02" })], clientFigures);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "a", name: "Client a", events: 3, lastBooking: "2026-03-05" });
    expect(numbers(rows[0])).toEqual({ revenue: 400_000, booked_revenue: 700_000, profit: 300_000 });
    expect(answer).toMatchObject({ state: "value", value: 1, records: 3 });
  });

  it("counts an event with no date all time, and leaves it out of a period", () => {
    const events = [event("a"), upcoming("a", { date: null }), event("b", { date: "2026-05-02" })];
    expect(clientValues(events, clientFigures).rows.map((row) => [row.key, row.events])).toEqual([["a", 2], ["b", 1]]);
    const period = clientValues(events, clientFigures, april);
    expect(period.rows.map((row) => [row.key, row.events])).toEqual([["a", 1]]);
    expect(period.answer.leftOut).toEqual([{ reason: "no_date", count: 1 }]);
  });

  it("takes profit only from events whose costs are complete, and says how many are out", () => {
    const { rows } = clientValues([event("a"), event("a", { costsComplete: false })], clientFigures);
    expect(rows[0].figures.profit).toMatchObject({ value: 150_000, records: 1, leftOut: [{ reason: "costs_incomplete", count: 1 }] });
    expect(numbers(rows[0]).revenue).toBe(400_000);
  });

  it("has no row for events with no client, counts them as left out, and has no profit it wasn't asked for", () => {
    const { rows, answer, figures } = clientValues([event("a"), event(null)], ["revenue", "booked_revenue"]);
    expect(rows.map((row) => row.key)).toEqual(["a"]);
    expect(answer.leftOut).toEqual([{ reason: "no_client", count: 1 }]);
    expect(answerValue(figures.revenue!)).toBe(200_000);
    expect("profit" in rows[0].figures).toBe(false);
  });

  it("counts an event with no total as left out, and one with incomplete costs as counted", () => {
    const { answer, rows } = clientValues([event("a", { costsComplete: false }), event("a", { revenueCents: null, costsComplete: false })], clientFigures);
    expect(answer).toMatchObject({ value: 1, records: 1, leftOut: [{ reason: "no_total", count: 1 }] });
    expect(rows[0].events).toBe(2);
    expect(clientValues([event("a", { revenueCents: null })], clientFigures).answer).toMatchObject({ state: "value", value: 1, records: 0 });
  });

  it("has no records with no booked event", () => {
    expect(clientValues([], clientFigures).answer).toEqual({ state: "no_records", records: 0, leftOut: [] });
  });
});

describe("repeat clients", () => {
  const march = "2026-03-15";
  it("is the share of the period before's clients who booked again, with both counts", () => {
    const ten = Array.from({ length: 10 }, (_, i) => event(`c${i}`, { bookedOn: march }));
    const again = ten.slice(0, 6).flatMap((first) => [event(first.client!.id, { bookedOn: "2026-04-02" }), event(first.client!.id, { bookedOn: "2026-04-20" })]);
    const repeat = repeatClients([...ten, ...again], april);
    expect(repeat).toMatchObject({ before: { from: "2026-03-01", to: "2026-03-31" }, again: 6, of: 10, answer: { state: "value", value: 60, of: 10 } });
    // A client whose first booking is in this period is in neither count.
    expect(repeatClients([...ten, ...again, event("new", { bookedOn: "2026-04-05" })], april)).toEqual(repeat);
  });

  it("is a true zero when none came back, and not enough data when there was no one to come back", () => {
    expect(repeatClients([event("a", { bookedOn: march })], april)).toMatchObject({ again: 0, of: 1, answer: { state: "zero", value: 0 } });
    expect(repeatClients([event("a", { bookedOn: "2026-04-05" })], april)).toMatchObject({ again: 0, of: 0, answer: { state: "not_enough_data", reason: "no_base" } });
  });

  it("counts an event whose booking day isn't known as left out", () => {
    expect(repeatClients([event("a", { bookedOn: march }), event("a", { bookedOn: null })], april).answer)
      .toMatchObject({ state: "zero", leftOut: [{ reason: "no_booking_date", count: 1 }] });
  });
});

it.each([
  [{ from: "2026-04-01", to: "2026-04-30" }, { from: "2026-03-01", to: "2026-03-31" }],
  [{ from: "2026-01-01", to: "2026-03-31" }, { from: "2025-10-01", to: "2025-12-31" }],
  [{ from: "2026-01-01", to: "2026-12-31" }, { from: "2025-01-01", to: "2025-12-31" }],
  [{ from: "2026-04-10", to: "2026-04-16" }, { from: "2026-04-03", to: "2026-04-09" }],
  [{ from: "2026-03-01", to: "2026-03-01" }, { from: "2026-02-28", to: "2026-02-28" }],
])("the period before %o is as long and ends the day before", (range, before) => {
  expect(periodBefore(range)).toEqual(before);
});
