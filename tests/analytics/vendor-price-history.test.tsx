import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import type { VendorPrice, VendorPrices } from "../../shared/vendor-prices";
import { queryClient } from "../../src/app/queryClient";
import { FilterNotes, useFilterNotes } from "../../src/components/reports/filter-notes";
import { VendorPriceHistory } from "../../src/features/analytics/vendor-price-history";
import { ApiRequestError } from "../../src/services/core";
import { vendorPricesApi } from "../../src/services/vendor-prices";
import { TestAuth } from "../auth-provider";

// The Vendor Price History card, on invented prices.
const id = (n: number) => `d1160000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [prosecco, flour] = [id(1), id(2)];
const harbor = { vendorId: id(901), vendorName: "Harbor Wine" };
const summit = { vendorId: id(902), vendorName: "Summit Beverage" };
const price = (n: number, costCents: number, more: Partial<VendorPrice> = {}): VendorPrice => ({
  id: id(100 + n), at: `2026-03-${String(n).padStart(2, "0")}T15:00:00.000Z`, source: "receiving", costCents,
  ...harbor, purchaseUnit: "case", packCount: 12, eachSize: null, ...more,
});
const recipe = (n: number, name: string, quantity: number | null, unit: "each" | "cup" | null, servings: number | null = 8) => ({ id: id(500 + n), name, servings, lines: [{ quantity, unit }] });
const history: VendorPrices = {
  item: { id: prosecco, name: "Prosecco", unit: "each", container: "bottle", purchaseUnit: "case", packCount: 12, eachSize: null },
  prices: [
    price(1, 1900, { vendorId: null, vendorName: null, purchaseUnit: null, packCount: null, source: "manual" }),
    price(2, 2160, { source: "manual", vendorId: null, vendorName: null }),
    price(3, 3000, { ...summit, packCount: 15 }),
    price(4, 3000),
  ],
  recipes: [recipe(1, "Bellini", 4, "each"), recipe(2, "Spritz", 2, "cup"), recipe(3, "Toast", 1, "each", null), recipe(4, "Garnish", null, null)],
};
const items = [
  { id: prosecco, name: "Prosecco", unit: "each" as const, latestAt: "2026-03-04T15:00:00.000Z" },
  { id: flour, name: "Bread flour", unit: "lb" as const, latestAt: "2026-02-01T15:00:00.000Z" },
];

const list = vi.spyOn(vendorPricesApi, "items");
const get = vi.spyOn(vendorPricesApi, "get");
beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue(items);
  get.mockResolvedValue(history);
});
const Notes = () => <output data-testid="ignored">{useFilterNotes().map(({ ignores }) => ignores.join()).join()}</output>;
const open = (role: Role = "admin") => render(
  <TestAuth role={role}><MemoryRouter><FilterNotes><VendorPriceHistory /><Notes /></FilterNotes></MemoryRouter></TestAuth>,
);
const user = userEvent.setup();
const points = (kind: "solid" | "hollow") => document.querySelectorAll(`circle[data-point="${kind}"]`);
const rowsOf = (name: string) => within(screen.getByRole("table", { name })).getAllByRole("row").slice(1)
  .map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent));
const summary = () => document.querySelector(".report-summary")?.textContent;
const show = (view: "Chart" | "Table") => user.click(screen.getByRole("radio", { name: view }));
const only = (source: string) => user.click(screen.getByRole("radio", { name: source }));

describe("Vendor Price History", () => {
  it("starts on the item whose price came in last, with a line to each vendor and its latest change in words", async () => {
    open();
    expect(await screen.findByText(/^Based on/)).toHaveTextContent("Based on 3 prices. 1 left out.");
    expect(screen.getByRole("combobox", { name: "Item" })).toHaveTextContent("Prosecco");
    expect(get).toHaveBeenCalledExactlyOnceWith(prosecco);
    expect(summary()).toBe("Prosecco is $2.50 per bottle from Harbor Wine, up $0.50 (25%) on the price before it.");
    expect(document.querySelector(".report-covers")).toHaveTextContent("Mar 1 to Mar 4, 2026 · By the day a price was recorded");
    await waitFor(() => expect(document.querySelectorAll(".recharts-line")).toHaveLength(3));
    expect([...document.querySelectorAll(".report-legend li")].map((entry) => entry.textContent))
      .toEqual(["Harbor Wine", "Summit Beverage", "Unknown vendor", "Received", "Edited by Hand"]);
    expect([points("solid").length, points("hollow").length]).toEqual([2, 1]);
    // Neither of the page's filters touches it.
    expect(screen.getByTestId("ignored")).toHaveTextContent("period,event_type");
  });

  it("lists every price in the table, newest first, the earlier ones and the one it can't compare too", async () => {
    open();
    await screen.findByText(/^Based on/);
    await show("Table");
    expect(rowsOf("Vendor Price History")).toEqual([
      ["Mar 4, 2026", "Harbor Wine", "case of 12", "$30.00", "$2.50", "Received"],
      ["Mar 3, 2026", "Summit Beverage", "case of 15", "$30.00", "$2.00", "Received"],
      ["Mar 2, 2026", "Unknown vendor", "case of 12", "$21.60", "$1.80", "Edited by Hand"],
      ["Mar 1, 2026", "Unknown vendor", "—", "$19.00", "Unit not comparable", "Edited by Hand"],
    ]);
    expect(screen.getByRole("columnheader", { name: "Per bottle" })).toBeVisible();
    // A vendor with a record opens it.
    expect(screen.getByRole("link", { name: "Harbor Wine" })).toHaveAttribute("href", `/vendors/${harbor.vendorId}`);
  });

  it("hides manual edits when only received prices are asked for, and keeps each line's colour", async () => {
    open();
    await screen.findByText(/^Based on/);
    const colors = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>(".report-legend li")].flatMap((entry) => {
      const swatch = entry.querySelector<HTMLElement>(".report-swatch--line");
      return swatch ? [[entry.textContent, swatch.style.borderColor]] : [];
    }));
    await waitFor(() => expect(points("hollow")).toHaveLength(1));
    const before = colors();
    await only("Received");
    expect(points("hollow")).toHaveLength(0);
    expect(points("solid")).toHaveLength(2);
    expect(colors()).toEqual({ "Harbor Wine": before["Harbor Wine"], "Summit Beverage": before["Summit Beverage"] });
    expect(summary()).toBe("Prosecco's latest received price is $2.50 per bottle from Harbor Wine, up $0.50 (25%) on the received price before it.");
    await show("Table");
    expect(rowsOf("Vendor Price History").map((row) => row.at(-1))).toEqual(["Received", "Received"]);
    // The other way round one price is left, with nothing before it to compare.
    await only("Edited by Hand");
    expect(rowsOf("Vendor Price History").map((row) => row.at(-1))).toEqual(["Edited by Hand", "Edited by Hand"]);
    expect(summary()).toBe("Prosecco's latest price edited by hand is $1.80 per bottle from an unknown vendor, its only price edited by hand so far.");
    expect(screen.getByText("There is only one price to go by, so there is no change to work out.")).toBeVisible();
  });

  it("works out what the change does to each recipe, for the full recipe and a serving", async () => {
    open();
    expect(await screen.findByText("What +$0.50 (+25%) per bottle does to the cost of each recipe with Prosecco.")).toBeVisible();
    expect(rowsOf("Recipes This Changes")).toEqual([
      ["Bellini", "+$2.00", "+$0.25"], ["Spritz", "Unit not comparable", "—"], ["Toast", "+$0.50", "—"], ["Garnish", "No amount in the recipe", "—"],
    ]);
    expect(screen.getByRole("link", { name: "Bellini" })).toHaveAttribute("href", `/recipes/${id(501)}`);
    expect(screen.getByText("Nothing here changes a recipe or a menu price.")).toBeVisible();
  });

  it("says when the latest price changes nothing, and when no recipe uses the item", async () => {
    get.mockResolvedValue({ ...history, prices: [price(1, 2400), price(2, 3000, { packCount: 15 })] });
    const { unmount } = open();
    expect(await screen.findByText("The latest price is the same as the one before it, so no recipe's cost changes.")).toBeVisible();
    expect(summary()).toBe("Prosecco is $2.00 per bottle from Harbor Wine, the same as the price before it.");
    unmount();
    queryClient.clear();
    get.mockResolvedValue({ ...history, recipes: [] });
    open();
    expect(await screen.findByText("No recipe uses Prosecco.")).toBeVisible();
  });

  it("shows the prices and nothing about recipes to someone who may not see the Recipe Book", async () => {
    setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, recipes_menus: "none" } });
    try {
      get.mockResolvedValue({ ...history, recipes: null });
      open("sales_manager");
      expect(await screen.findByText(/^Based on/)).toBeVisible();
      expect(summary()).toContain("Prosecco is $2.50 per bottle");
      expect(screen.queryByRole("region", { name: "Recipes This Changes" })).toBeNull();
    } finally {
      setPolicyMatrix(null);
    }
  });

  it("says how many vendors are in the table only", async () => {
    get.mockResolvedValue({ ...history, prices: [1, 2, 3, 4, 5].map((n) => price(n, 2400, { vendorId: id(900 + n), vendorName: `Vendor ${n}`, source: n === 1 ? "manual" : "receiving" })) });
    open();
    expect(await screen.findByText("2 more vendors are in the table.")).toBeVisible();
    await waitFor(() => expect(document.querySelectorAll(".recharts-line")).toHaveLength(3));
    // The one price left is from a vendor with no line: no empty chart.
    await only("Edited by Hand");
    expect(document.querySelector("svg.recharts-surface")).toBeNull();
    expect(screen.getByText("These prices are from vendors the chart has no line for. They are in the table.")).toBeVisible();
    await show("Table");
    expect(rowsOf("Vendor Price History").map((row) => row[1])).toEqual(["Vendor 1"]);
  });

  it("still offers the table when no price can be compared", async () => {
    get.mockResolvedValue({ ...history, prices: [history.prices[0]] });
    open();
    expect(await screen.findByText(/None of these prices is in a unit that can be compared\./)).toBeVisible();
    expect(screen.getByText("There is no price to compare, so there is no change to work out.")).toBeVisible();
    await show("Table");
    expect(rowsOf("Vendor Price History")).toEqual([["Mar 1, 2026", "Unknown vendor", "—", "$19.00", "Unit not comparable", "Edited by Hand"]]);
  });

  it("asks for another item when it is picked, keeping the card's controls meanwhile", async () => {
    open();
    await screen.findByText(/^Based on/);
    let answer: (prices: VendorPrices) => void = () => {};
    get.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await user.click(screen.getByRole("combobox", { name: "Item" }));
    await user.keyboard("flour");
    await user.click(await screen.findByRole("option", { name: "Bread flour" }));
    expect(get).toHaveBeenLastCalledWith(flour);
    expect(screen.getByRole("combobox", { name: "Item" })).toHaveTextContent("Bread flour");
    expect(document.querySelector("[data-placeholder] .placeholder-block--chart")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Recipes This Changes" })).toBeVisible();
    expect(screen.queryByText("Bellini")).toBeNull();
    await act(async () => answer({
      item: { ...history.item, id: flour, name: "Bread flour", unit: "lb", container: null, purchaseUnit: "lb", packCount: null },
      prices: [price(1, 95, { purchaseUnit: "lb", packCount: null })], recipes: [],
    }));
    await waitFor(() => expect(summary()).toBe("Bread flour is $0.95 per lb from Harbor Wine, its only price so far."));
  });

  it("says so when nothing has a price, or none under the filter", async () => {
    get.mockResolvedValue({ ...history, prices: [price(1, 2400)] });
    const { unmount } = open();
    await screen.findByText(/^Based on/);
    await only("Edited by Hand");
    expect(screen.getByText("No price edited by hand for Prosecco yet.")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "Table" })).toBeNull();
    unmount();
    queryClient.clear();
    list.mockResolvedValue([]);
    get.mockClear();
    open();
    expect(await screen.findByText("No prices recorded yet.")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Item" })).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it("offers Retry when the prices don't load", async () => {
    get.mockRejectedValueOnce(new ApiRequestError(500, "INTERNAL", "Something went wrong."));
    open();
    expect(await screen.findByText("Something went wrong.")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Item" })).toHaveTextContent("Prosecco");
    expect(screen.queryByRole("heading", { name: "Recipes This Changes" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/^Based on/)).toBeVisible();
  });

  it("asks for nothing and shows no controls to someone who can't see costs", () => {
    open("part_time_staff");
    expect(screen.getByText("You don't have access to this report.")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(list).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it("says the same when the API refuses", async () => {
    list.mockRejectedValue(new ApiRequestError(403, "FORBIDDEN", "You don't have access to this."));
    open();
    expect(await screen.findByText("You don't have access to this report.")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
