import { TestAuth } from "../auth-provider";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { choose } from "../dropdown-helpers";
import { CountMode } from "../../src/features/inventory/stock-counts";
import { queryClient } from "../../src/app/queryClient";
import { countReason, countStepOf, stepCount, type CountLine, type StockCount } from "../../shared/inventory";
import { newestLines } from "../../src/features/inventory/count-entries";
import { countChoices, linesOf, listedLines, NONE, noCountFilters } from "../../src/features/inventory/count-filters";

// Stock count made simple: pick the location, then − / + per item
// that saves on its own. Invented items only.
describe("the stepper's steps and the default reason", () => {
  it("steps bar items by their rounding step and others by 1", () => {
    expect(countStepOf({ subtype: "bar", category: "Wine" })).toBe(0.5);
    expect(countStepOf({ subtype: "bar", category: "Liquor" })).toBe(0.25);
    expect(countStepOf({ subtype: "bar", category: "Mixers" })).toBe(1);
    expect(countStepOf({ subtype: "ingredient", category: "Dairy" })).toBe(1);
  });
  it("moves to the next multiple of the step, never below 0", () => {
    expect(stepCount(null, 1, 1)).toBe(1);
    expect(stepCount(null, 1, -1)).toBe(0);
    expect(stepCount(3, 0.5, 1)).toBe(3.5);
    expect(stepCount(3.5, 0.5, -1)).toBe(3);
    expect(stepCount(0.75, 0.25, 1)).toBe(1);
    // A typed number between steps rounds to the step in that direction.
    expect(stepCount(2.3, 1, 1)).toBe(3);
    expect(stepCount(2.3, 1, -1)).toBe(2);
    expect(stepCount(0, 1, -1)).toBe(0);
  });
  it("records a count without a reason as Count", () => {
    expect(countReason("")).toBe("Count");
    expect(countReason("   ")).toBe("Count");
    expect(countReason("Damaged")).toBe("Damaged");
  });
});

const countId = "62200000-0000-4000-8000-000000000001";
const fridge = "62200000-0000-4000-8000-000000000002";
const pantry = "62200000-0000-4000-8000-000000000003";
const cream = "62200000-0000-4000-8000-000000000004";
const wine = "62200000-0000-4000-8000-000000000005";
const line = (itemId: string, name: string, extra: Partial<CountLine> = {}): CountLine => ({
  itemId, name, code: "", subtype: "ingredient", category: "Dairy", categoryName: "Dairy", typeId: null, typeName: "", unit: "qt", storageOrder: 1,
  parLevel: 6, belowPar: false, systemQuantity: 15, canCount: true, counted: null, ...extra,
});
let current: StockCount;
// A weak connection: saves fail while it is off.
let online = true;
const saves: unknown[] = [];

beforeEach(() => {
  queryClient.clear();
  saves.length = 0;
  window.localStorage.clear();
  online = true;
  current = {
    id: countId, sectionId: fridge, sectionName: "Synthetic fridge", status: "open", countedItems: 0,
    startedBy: null, startedAt: "2026-12-07T10:00:00.000Z", completedAt: null,
    lines: [line(cream, "Synthetic cream"), line(wine, "Synthetic wine", { subtype: "bar", category: "Wine", unit: "each", systemQuantity: 4 })],
  };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === `/api/inventory/counts/${countId}/lines` && init?.method === "POST") {
      if (!online) throw new TypeError("Failed to fetch");
      const body = JSON.parse(String(init.body)) as { itemId: string; quantity: number; reason: string };
      saves.push(body);
      current = {
        ...current,
        lines: current.lines.map((each) => each.itemId !== body.itemId ? each : {
          ...each, systemQuantity: body.quantity,
          counted: { quantity: body.quantity, difference: body.quantity - each.systemQuantity, reason: body.reason || "Count", countedBy: null, countedAt: `2026-12-07T10:0${saves.length}:00.000Z` },
        }),
      };
      return Response.json(current);
    }
    if (url === `/api/inventory/counts/${countId}`) return Response.json(current);
    if (url.startsWith("/api/inventory/sections")) return Response.json([
      { id: fridge, name: "Synthetic fridge", kind: "storage", totalQuantity: 0, archivedAt: null },
      { id: pantry, name: "Synthetic pantry", kind: "storage", totalQuantity: 0, archivedAt: null },
    ]);
    throw new Error(`Unexpected request ${url}`);
  });
});

function mount() {
  return render(
    <TestAuth>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/inventory/counts/${countId}`]}>
          <Routes><Route path="/inventory/counts/:id" element={<CountMode />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </TestAuth>,
  );
}

describe("count mode", () => {
  it("− and + step by the item's step, leaving a row saves it, In system waits for Finish", async () => {
    mount();
    const row = await screen.findByRole("listitem", { name: "Synthetic wine" });
    // In system and par are hidden while counting.
    expect(screen.queryByText(/In System/)).toBeNull();
    expect(screen.queryByText(/Par/)).toBeNull();
    const input = within(row).getByRole("spinbutton", { name: "Count of Synthetic wine (each)" });
    fireEvent.click(within(row).getByRole("button", { name: "Increase Synthetic wine" }));
    fireEvent.click(within(row).getByRole("button", { name: "Increase Synthetic wine" }));
    fireEvent.click(within(row).getByRole("button", { name: "Increase Synthetic wine" }));
    expect((input as HTMLInputElement).value).toBe("1.5");
    fireEvent.click(within(row).getByRole("button", { name: "Decrease Synthetic wine" }));
    expect((input as HTMLInputElement).value).toBe("1");
    // Moving within the row doesn't save; leaving it does.
    expect(saves).toEqual([]);
    await act(async () => { fireEvent.blur(row, { relatedTarget: null }); });
    await waitFor(() => expect(saves).toEqual([{ itemId: wine, quantity: 1, reason: "" }]));
    const saved = await screen.findByRole("listitem", { name: "Synthetic wine" });
    await waitFor(() => expect(within(saved).getByText("Saved")).toBeTruthy());

    // Typing works too.
    const creamRow = screen.getByRole("listitem", { name: "Synthetic cream" });
    fireEvent.change(within(creamRow).getByRole("spinbutton", { name: "Count of Synthetic cream (qt)" }), { target: { value: "12" } });
    await act(async () => { fireEvent.blur(creamRow, { relatedTarget: null }); });
    await waitFor(() => expect(saves).toHaveLength(2));

    // Finish lists each counted item with system, counted and difference.
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    const summary = await screen.findByRole("table", { name: "Counted Items" });
    const creamLine = within(summary).getByRole("row", { name: /Synthetic cream/ });
    expect(creamLine.textContent).toContain("15 qt");
    expect(creamLine.textContent).toContain("12 qt");
    expect(creamLine.textContent).toContain("−3");
  });

  it("a reason chosen from ⋯ is recorded with the count", async () => {
    mount();
    const row = await screen.findByRole("listitem", { name: "Synthetic cream" });
    fireEvent.change(within(row).getByRole("spinbutton", { name: "Count of Synthetic cream (qt)" }), { target: { value: "10" } });
    fireEvent.click(within(row).getByRole("button", { name: "More for Synthetic cream" }));
    await choose(userEvent.setup(), within(row).getByRole("combobox", { name: "Reason" }), "Spoiled or Expired");
    await waitFor(() => expect(saves).toEqual([{ itemId: cream, quantity: 10, reason: "Spoiled or Expired" }]));
  });

  it("Not counted hides items already counted, and search narrows the list", async () => {
    current = { ...current, lines: [line(cream, "Synthetic cream", { counted: { quantity: 12, difference: -3, reason: "Count", countedBy: null, countedAt: "2026-12-07T10:01:00.000Z" } }), current.lines[1]] };
    mount();
    await screen.findByRole("listitem", { name: "Synthetic cream" });
    fireEvent.click(screen.getByRole("button", { name: "Not Counted" }));
    expect(screen.queryByRole("listitem", { name: "Synthetic cream" })).toBeNull();
    expect(screen.getByRole("listitem", { name: "Synthetic wine" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.change(screen.getByPlaceholderText("Search items"), { target: { value: "cream" } });
    expect(screen.getByRole("listitem", { name: "Synthetic cream" })).toBeTruthy();
    expect(screen.queryByRole("listitem", { name: "Synthetic wine" })).toBeNull();
  });

  it("keeps the rentals rule: an item the person can't count here has no stepper", async () => {
    current = { ...current, lines: [line(cream, "Synthetic chair", { canCount: false })] };
    mount();
    const row = await screen.findByRole("listitem", { name: "Synthetic chair" });
    expect(row.textContent).toContain("You can't count this item.");
    expect(within(row).queryByRole("spinbutton")).toBeNull();
  });
});

const counted = (quantity: number): CountLine["counted"] =>
  ({ quantity, difference: 0, reason: "Count", countedBy: null, countedAt: "2026-12-07T10:01:00.000Z" });
const linenType = "62200000-0000-4000-8000-000000000101";
const paperType = "62200000-0000-4000-8000-000000000102";
// A count of five: three supplies (one counted), a linen and an item nobody filed.
const mixed = (): CountLine[] => [
  line("62200000-0000-4000-8000-000000000011", "Synthetic napkins", { categoryName: "Supplies", typeId: paperType, typeName: "Paper", counted: counted(4) }),
  line("62200000-0000-4000-8000-000000000012", "Synthetic skewers", { categoryName: "Supplies" }),
  line("62200000-0000-4000-8000-000000000013", "Synthetic foil", { categoryName: "Supplies", typeId: paperType, typeName: "Paper" }),
  line("62200000-0000-4000-8000-000000000014", "Synthetic tablecloth", { categoryName: "Linens", typeId: linenType, typeName: "Tablecloths", counted: counted(9) }),
  line("62200000-0000-4000-8000-000000000015", "Synthetic oddment", { categoryName: "" }),
];
const names = (lines: CountLine[]) => lines.map((each) => each.name.replace("Synthetic ", ""));

describe("a count's filters", () => {
  const words = { noCategory: "No Category", noType: "No Type" };
  it("offer only what the count holds, with what has none last", () => {
    const every = countChoices(mixed(), [], words);
    expect(every.categories.map((choice) => choice.label)).toEqual(["Linens", "Supplies", "No Category"]);
    expect(every.types.map((choice) => [choice.group, choice.label])).toEqual([["Linens", "Tablecloths"], ["Supplies", "Paper"], [undefined, "No Type"]]);
    expect(countChoices(mixed(), ["Linens"], words).types.map((choice) => choice.label)).toEqual(["Tablecloths"]);
    expect(countChoices(mixed().slice(0, 2), [], words).categories.map((choice) => choice.label)).toEqual(["Supplies"]);
  });
  it("narrow together: category, type, Not Counted and the search", () => {
    const list = (filters: Partial<typeof noCountFilters>, search = "") => names(listedLines(mixed(), { ...noCountFilters, ...filters }, search));
    expect(list({})).toHaveLength(5);
    expect(list({ category: ["Supplies"] })).toEqual(["napkins", "skewers", "foil"]);
    expect(list({ category: ["Supplies"], show: "not_counted" })).toEqual(["skewers", "foil"]);
    expect(list({ category: ["Supplies"], type: [paperType], show: "not_counted" })).toEqual(["foil"]);
    expect(list({ category: ["Supplies", "Linens"] }, "cloth")).toEqual(["tablecloth"]);
    expect(list({ category: [NONE] })).toEqual(["oddment"]);
    // The progress line counts the category, whatever Not Counted hides.
    expect(linesOf(mixed(), { category: ["Supplies"], type: [] })).toHaveLength(3);
  });
  it("keeps the newest count of each line when answers arrive out of order", () => {
    const older = { ...current, lines: mixed() };
    const newer = { ...older, lines: older.lines.map((each, index) => index === 1 ? { ...each, counted: { ...counted(2)!, countedAt: "2026-12-07T10:05:00.000Z" } } : each) };
    expect(newestLines(newer, older).lines[1].counted?.quantity).toBe(2);
    expect(newestLines(older, newer).lines[1].counted?.quantity).toBe(2);
  });
});

describe("counting one kind at a time", () => {
  const filter = async (name: string, choice: string) => {
    const user = userEvent.setup();
    await choose(user, screen.getByRole("combobox", { name }), choice);
    await user.keyboard("{Escape}");
  };
  const rows = () => screen.getAllByRole("listitem").map((row) => row.getAttribute("aria-label")?.replace("Synthetic ", ""));
  beforeEach(() => { current = { ...current, lines: mixed() }; });

  it("lists and counts the chosen category, keeps the filters for this count only and goes back to everything", async () => {
    const page = mount();
    expect(await screen.findByText("2 of 5 counted")).toBeTruthy();
    await filter("Category", "Supplies");
    expect(rows()).toEqual(["napkins", "skewers", "foil"]);
    expect(screen.getByText("1 of 3 counted in Supplies", { exact: false }).textContent).toBe("1 of 3 counted in Supplies · 2 of 5 in all");
    fireEvent.click(screen.getByRole("button", { name: "Not Counted" }));
    expect(rows()).toEqual(["skewers", "foil"]);
    await filter("Type", "Paper");
    expect(rows()).toEqual(["foil"]);
    expect(screen.getByText("counted in Paper", { exact: false }).textContent).toBe("1 of 2 counted in Paper · 2 of 5 in all");

    // Leaving the count and coming back finds the filters.
    page.unmount();
    const again = mount();
    await screen.findByRole("listitem", { name: "Synthetic foil" });
    expect(rows()).toEqual(["foil"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(rows()).toEqual(["skewers", "foil", "oddment"]);
    again.unmount();

    // Another count of the same place has none.
    await act(async () => { queryClient.clear(); });
    current = { ...current, id: "62200000-0000-4000-8000-000000000099" };
    mount();
    expect(await screen.findByText("2 of 5 counted")).toBeTruthy();
    expect(rows()).toHaveLength(5);
  });

  it("keeps a quantity that couldn't be saved through a filter and a visit elsewhere, then saves it", async () => {
    online = false;
    const page = mount();
    const skewers = await screen.findByRole("listitem", { name: "Synthetic skewers" });
    fireEvent.change(within(skewers).getByRole("spinbutton"), { target: { value: "7" } });
    await act(async () => { fireEvent.blur(skewers, { relatedTarget: null }); });
    expect(await within(skewers).findByRole("alert")).toBeTruthy();
    await filter("Category", "Linens");
    expect(screen.queryByRole("listitem", { name: "Synthetic skewers" })).toBeNull();

    // Finish covers what is filtered out too, and names what isn't saved.
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("Not saved yet: Synthetic skewers.", { exact: false })).toBeTruthy();
    expect(screen.queryByText("Finish this count?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear Filters" }));
    const back = screen.getByRole("listitem", { name: "Synthetic skewers" });
    expect((within(back).getByRole("spinbutton") as HTMLInputElement).value).toBe("7");

    page.unmount();
    online = true;
    mount();
    const later = await screen.findByRole("listitem", { name: "Synthetic skewers" });
    expect((within(later).getByRole("spinbutton") as HTMLInputElement).value).toBe("7");
    await waitFor(() => expect(saves).toEqual([{ itemId: "62200000-0000-4000-8000-000000000012", quantity: 7, reason: "" }]));
    await waitFor(() => expect(within(later).getByText("Saved")).toBeTruthy());
  });

  it("lets go of an unsaved quantity once someone counted the item", async () => {
    online = false;
    const page = mount();
    const skewers = await screen.findByRole("listitem", { name: "Synthetic skewers" });
    fireEvent.change(within(skewers).getByRole("spinbutton"), { target: { value: "7" } });
    await act(async () => { fireEvent.blur(skewers, { relatedTarget: null }); });
    await within(skewers).findByRole("alert");
    page.unmount();
    queryClient.clear();
    online = true;
    current = { ...current, lines: current.lines.map((each) => each.name === "Synthetic skewers" ? { ...each, counted: counted(12) } : each) };
    mount();
    const later = await screen.findByRole("listitem", { name: "Synthetic skewers" });
    expect((within(later).getByRole("spinbutton") as HTMLInputElement).value).toBe("12");
    expect(saves).toEqual([]);
  });

  it("Finish says how many uncounted items the filters hide, and shows them", async () => {
    mount();
    await screen.findByText("2 of 5 counted");
    await filter("Category", "Linens");
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(await screen.findByText("3 items weren't counted; their stock stays as it is.")).toBeTruthy();
    expect(screen.getByText("3 uncounted items are hidden by your filters.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show Them" }));
    await waitFor(() => expect(screen.queryByText("Finish this count?")).toBeNull());
    expect(rows()).toEqual(["skewers", "foil", "oddment"]);
  });
});
