import { describe, expect, it } from "vitest";
import { marketingEventMatches, marketingEventsInOrder, type MarketingEventRow } from "../../shared/marketing-events";

// Marketing › Events' table: upcoming events first, then past ones, and the
// search box over the name, venue, menu and status as shown. Synthetic rows.
const row = (id: string, overrides: Partial<MarketingEventRow> = {}): MarketingEventRow => ({
  id,
  title: "Synthetic movie night",
  date: "2027-03-20",
  startTime: "19:00",
  endTime: null,
  status: "preparation",
  internal: false,
  venue: null,
  address: "",
  guestCount: null,
  poster: null,
  menuDishes: null,
  scheduleCount: 0,
  designCount: 0,
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...overrides,
});

describe("Marketing › Events order", () => {
  it("lists the upcoming events as sent (soonest first), then the past ones (most recent first)", () => {
    const today = row("a", { date: "2026-12-18" });
    const nextMonth = row("b", { date: "2027-01-18" });
    const lastWeek = row("c", { date: "2026-12-11" });
    const lastYear = row("d", { date: "2025-12-11" });
    expect(marketingEventsInOrder([today, nextMonth], [lastWeek, lastYear]).map((event) => event.id)).toEqual(["a", "b", "c", "d"]);
    // One moved to a coming day between the two reads shows once, as coming.
    expect(marketingEventsInOrder([today, row("c", { date: "2026-12-20" })], [lastWeek, lastYear]).map((event) => [event.id, event.date]))
      .toEqual([["a", "2026-12-18"], ["c", "2026-12-20"], ["d", "2025-12-11"]]);
  });
});

describe("Marketing › Events search", () => {
  const hall = row("h", { title: "Synthetic tasting", venue: { id: "e0000000-0000-4000-8000-000000000001", name: "Synthetic Maple Hall" } });
  const street = row("s", { title: "Synthetic pop-up", address: "12 Synthetic Street", menuDishes: 12 });

  it("matches the name, venue or address, menu and status, ignoring case", () => {
    expect(marketingEventMatches(hall, "maple HALL")).toBe(true);
    expect(marketingEventMatches(hall, "TASTING")).toBe(true);
    expect(marketingEventMatches(street, "synthetic street")).toBe(true);
    expect(marketingEventMatches(street, "12 dishes")).toBe(true);
    expect(marketingEventMatches(hall, "confirmed")).toBe(true);
  });

  it("leaves out rows that don't match, and an empty search matches all", () => {
    expect(marketingEventMatches(street, "maple")).toBe(false);
    expect(marketingEventMatches(hall, "   ")).toBe(true);
  });
});
