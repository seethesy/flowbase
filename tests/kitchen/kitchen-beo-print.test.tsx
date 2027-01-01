import { render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noKitchenChanges } from "../../shared/kitchen-beo-changes";
import { queryClient } from "../../src/app/queryClient";
import { KitchenBeoPaper, noteParts } from "../../src/features/kitchen/kitchen-beo-print";
import type { KitchenEventDish, KitchenEventMenu } from "../../shared/kitchen-overview";
import { fallbackSettings } from "../../shared/settings";
import { TestAuth } from "../auth-provider";

vi.mock("../../src/services/settings", () => ({ settingsApi: {}, useBusinessSettings: () => ({ ...fallbackSettings, company: { ...fallbackSettings.company, name: "Synthetic Catering" } }) }));

// The Kitchen BEO on paper. jsdom lays nothing out, so each part's height is
// given here. Invented data only.
const dish = (index: number, more: Partial<KitchenEventDish> = {}): KitchenEventDish => ({
  id: `line-${index}`, recipeId: `62100000-0000-4000-8000-${String(index).padStart(12, "0")}`, name: `Synthetic dish ${index}`, category: "Mains", course: "Dinner",
  allergens: index === 1 ? ["Tree Nuts", "Milk"] : [], dietaryTags: [], servings: 100 + index, pieces: null, notes: `Kitchen note ${index}`, beoNote: "", display: "", ...more,
});
const menu = (more: Partial<KitchenEventMenu> = {}): KitchenEventMenu => ({
  eventId: "62100000-0000-4000-8000-000000000011", title: "Synthetic gala", date: "2026-12-11", servings: 75, venue: "Synthetic hall", address: "100 Synthetic Way",
  foodReadyTime: "16:30", startTime: "18:00", endTime: "22:00", captain: "Casey Captain", chef: null, salesManager: "Sam Sales",
  restrictions: { allergies: ["Tree Nuts"], dietary: ["Vegan"], detail: "", noneReported: null, updatedAt: null },
  dishes: [1, 2].map((index) => dish(index)), drinks: [{ key: "a", name: "Synthetic cola", amount: "24 cans", beoNote: "" }], kitchenNotes: [],
  eventNotes: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Use the side door" }] }] },
  notesSummary: { count: 1, updatedAt: null },
  edits: { changes: noKitchenChanges, updatedAt: null },
  ...more,
});
const heights: [string, number][] = [
  [".kitchen-paper__head", 200], [".kitchen-paper__foot", 36], ["[data-paper-heading]", 40],
  [".kitchen-line", 50], [".kitchen-drink", 30], [".kitchen-paper__text", 30], [".kitchen-group-note", 30],
];

beforeEach(() => {
  queryClient.clear();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, 0, 720, heights.find(([selector]) => this.matches(selector))?.[1] ?? 0);
  });
});
afterEach(() => vi.restoreAllMocks());

async function mount(data: KitchenEventMenu) {
  const { container } = render(<QueryClientProvider client={queryClient}><TestAuth><MemoryRouter><KitchenBeoPaper data={data} /></MemoryRouter></TestAuth></QueryClientProvider>);
  const paper = container.querySelector(".kitchen-paper")!;
  await waitFor(() => expect(paper.getAttribute("aria-busy")).toBe("false"));
  // What the parts were measured with is gone.
  expect(document.querySelector(".kitchen-paper-measure")).toBeNull();
  return [...paper.querySelectorAll<HTMLElement>("[data-kitchen-sheet]")];
}
const footOf = (sheet: HTMLElement) => [...sheet.querySelectorAll(".kitchen-paper__foot span")].map((part) => part.textContent);
const headingsOf = (sheet: HTMLElement) => [...sheet.querySelectorAll("h2")].map((heading) => heading.textContent);
const linesOf = (sheet: HTMLElement) => [...sheet.querySelectorAll("[data-kitchen-line]")].map((line) => line.getAttribute("data-kitchen-line"));

describe("the printed Kitchen BEO", () => {
  it("has the event, its facts, the courses, then the drinks and notes on one sheet", async () => {
    const [sheet, ...more] = await mount(menu());
    expect(more).toEqual([]);
    expect([...sheet.querySelectorAll("header > div > *")].map((part) => part.textContent)).toEqual(["Synthetic gala", "Synthetic Catering", "Synthetic hall, 100 Synthetic Way"]);
    expect(sheet.querySelector("header dl")?.textContent).toBe("Food Ready By4:30 PM");
    expect([...sheet.querySelectorAll(".kitchen-paper__facts > div")].map((fact) => fact.textContent)).toEqual(["Servings75", "DateFri, Dec 11, 2026", "Event6:00 PM – 10:00 PM", "CaptainCasey Captain", "Sales ManagerSam Sales"]);
    expect(headingsOf(sheet)).toEqual(["Dinner", "Non-Alcoholic Drinks", "Notes"]);
    expect(linesOf(sheet)).toEqual(["line-1", "line-2"]);
    expect(sheet.querySelector("[data-kitchen-line]")?.textContent).toContain("Kitchen note 1");
    expect([...sheet.querySelectorAll("[data-kitchen-line] [data-tag-mark]")].map((tag) => [tag.textContent, tag.getAttribute("data-tag-mark")])).toEqual([["Tree Nuts", "warning"], ["Milk", "plain"]]);
    expect(sheet.textContent).toContain("Use the side door");
    expect(footOf(sheet)).toEqual(["Allergies: Tree Nuts · Dietary: Vegan", "Page 1 of 1"]);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("goes on over several sheets: every dish once, the course's heading again, the restrictions and the page's number on each", async () => {
    const sheets = await mount(menu({ dishes: Array.from({ length: 30 }, (_, index) => dish(index + 1)) }));
    expect(sheets).toHaveLength(3);
    expect(sheets.flatMap(linesOf)).toEqual(Array.from({ length: 30 }, (_, index) => `line-${index + 1}`));
    expect(sheets.map(headingsOf)).toEqual([["Dinner"], ["Dinner (Continued)"], ["Dinner (Continued)", "Non-Alcoholic Drinks", "Notes"]]);
    expect(sheets.map(footOf)).toEqual([1, 2, 3].map((page) => ["Allergies: Tree Nuts · Dietary: Vegan", `Page ${page} of 3`]));
    // The event's name and facts are on the first only.
    expect(sheets.map((sheet) => sheet.querySelectorAll("h1").length)).toEqual([1, 0, 0]);
  });

  it("leaves out the drinks and the notes an event doesn't have, and says TBD for a time nobody set", async () => {
    const [sheet] = await mount(menu({ drinks: [], eventNotes: null, foodReadyTime: null }));
    expect(headingsOf(sheet)).toEqual(["Dinner"]);
    expect(sheet.querySelector("header dl")?.textContent).toBe("Food Ready ByTBD");
  });
});

describe("the parts of the notes", () => {
  const text = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });
  const item = (value: string) => ({ type: "listItem", content: [text(value)] });
  it("are its paragraphs and the items of its lists, which keep their numbers", () => {
    expect(noteParts({ type: "doc", content: [text("First"), { type: "orderedList", attrs: { start: 3 }, content: [item("Three"), item("Four")] }, { type: "bulletList", content: [item("Dot")] }] })).toEqual([
      text("First"),
      { type: "orderedList", attrs: { start: 3 }, content: [item("Three")] },
      { type: "orderedList", attrs: { start: 4 }, content: [item("Four")] },
      { type: "bulletList", content: [item("Dot")] },
    ]);
    expect(noteParts(null)).toEqual([]);
  });
});
