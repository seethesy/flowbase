import { describe, expect, it } from "vitest";
import { completion, productionPath, type ProductionItem } from "../../shared/production";

const item = (id: string, complete: boolean): ProductionItem => ({
  id, eventId: "e0000000-0000-4000-8000-000000000001", eventTitle: "Autumn gala", eventDate: "2026-11-14",
  type: "task", title: id, due: "2026-11-14T14:00:00.000Z", complete,
  team: "Production", assignedUserIds: [],
});

describe("production completion", () => {
  it("updates the percentage when a production task is completed", () => {
    const items = [item("arch", false), item("load", true)];
    expect(completion(items)).toEqual({ total: 2, complete: 1, percent: 50 });
    items[0].complete = true;
    expect(completion(items)).toEqual({ total: 2, complete: 2, percent: 100 });
  });
});

it("links Production to one event in the shortest window that shows it", () => {
  const path = (date: string) => productionPath("e1", date, "2026-11-12");
  expect(path("2026-11-12")).toBe("/production?event=e1&days=7");
  expect(path("2026-11-18")).toBe("/production?event=e1&days=7");
  // Seven days from today is the first day the 7-day window leaves out.
  expect(path("2026-11-19")).toBe("/production?event=e1&days=14");
  expect(path("2026-11-26")).toBe("/production?event=e1&days=30");
});
