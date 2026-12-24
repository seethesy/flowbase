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
  itemId, name, code: "", subtype: "ingredient", category: "Dairy", unit: "qt", storageOrder: 1,
  parLevel: 6, belowPar: false, systemQuantity: 15, canCount: true, counted: null, ...extra,
});
let current: StockCount;
const saves: unknown[] = [];

beforeEach(() => {
  queryClient.clear();
  saves.length = 0;
  current = {
    id: countId, sectionId: fridge, sectionName: "Synthetic fridge", status: "open", countedItems: 0,
    startedBy: null, startedAt: "2026-12-07T10:00:00.000Z", completedAt: null,
    lines: [line(cream, "Synthetic cream"), line(wine, "Synthetic wine", { subtype: "bar", category: "Wine", unit: "each", systemQuantity: 4 })],
  };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === `/api/inventory/counts/${countId}/lines` && init?.method === "POST") {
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
  render(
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
    await choose(userEvent.setup(), within(row).getByRole("combobox", { name: "Reason" }), "Spoiled or expired");
    await waitFor(() => expect(saves).toEqual([{ itemId: cream, quantity: 10, reason: "Spoiled or expired" }]));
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
