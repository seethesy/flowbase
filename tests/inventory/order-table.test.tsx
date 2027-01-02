import { TestAuth } from "../auth-provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { InventoryItem } from "../../shared/inventory";
import type { OrderLine } from "../../shared/order-lists";
import { queryClient } from "../../src/app/queryClient";
import { ReorderTable } from "../../src/features/inventory/inventory-order";
import { NewOrderListButton } from "../../src/features/inventory/purchasing";
import { consumable } from "../e2e/fixtures";

// The order table of one inventory list: Below Par or All Items.

const supply = (name: string, onHand: number, parLevel: number | null): InventoryItem =>
  ({ ...consumable(name, { subtype: "supply", onHand, details: { parLevel } }), belowPar: parLevel === null ? null : onHand <= parLevel });
const napkins = supply("Test napkins", 2, 10);
const foil = supply("Test foil", 50, 10);
const listId = "0e000000-0000-4000-8000-000000000001";

type Sent = { url: string; body: { itemIds: string[]; quantities: Record<string, number> } };
function server(items: InventoryItem[]) {
  const sent: Sent[] = [];
  const asked: URLSearchParams[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("/api/inventory/items?")) {
      const query = new URL(url, "https://app.test").searchParams;
      asked.push(query);
      return Response.json(query.get("belowPar") === "true" ? items.filter((item) => item.belowPar) : items);
    }
    if (url.startsWith("/api/order-lists")) {
      const body = JSON.parse(String(init?.body)) as Sent["body"];
      sent.push({ url, body });
      const lines: OrderLine[] = (body.itemIds ?? []).map((id) => ({ itemId: id, itemName: items.find((item) => item.id === id)!.name, vendorId: null,
        vendorName: "Unassigned vendor", orderingInstructions: "", quantity: body.quantities[id] ?? 1, purchaseUnit: "each", shortage: 0,
        orderBy: null, eventIds: [], eventTitles: [], note: "" }));
      const at = "2026-03-01T12:00:00.000Z";
      return Response.json(url.endsWith("/suggested-lines") ? lines
        : { id: listId, from: "2026-03-01", to: "2026-03-01", status: "draft", lines, approvalId: null, createdAt: at, updatedAt: at });
    }
    return Response.json([]);
  });
  return { sent, asked };
}
const open = (onPick?: (lines: OrderLine[]) => void, onTyped?: (list: string, typed: boolean) => void) => {
  render(<TestAuth role="admin"><MemoryRouter><ReorderTable list="master" onPick={onPick} onTyped={onTyped} /></MemoryRouter></TestAuth>);
  return userEvent.setup();
};
const view = (name: string) => screen.getByRole("radio", { name });
const quantity = (name: string) => screen.getByRole("spinbutton", { name: `Order Quantity for ${name}` });
const addButton = (name: string) => screen.getByRole("button", { name: `Add ${name} to Order List` });

beforeEach(() => queryClient.clear());

it("starts at Below Par with what each item needs, and All Items shows the rest with no quantity and no gap", async () => {
  const { asked } = server([napkins, foil]);
  const user = open();
  expect(await screen.findByText("Test napkins")).toBeInTheDocument();
  expect(view("Below Par")).toBeChecked();
  expect(screen.queryByText("Test foil")).not.toBeInTheDocument();
  expect(quantity("Test napkins")).toHaveValue(8);
  await user.click(view("All Items"));
  const row = (await screen.findByText("Test foil")).closest("tr")!;
  expect(within(row).getByText("50 each")).toBeInTheDocument();
  expect(within(row).getByText("10 each")).toBeInTheDocument();
  expect(quantity("Test foil")).toHaveValue(null);
  expect(within(row).queryByText("0 each")).not.toBeInTheDocument();
  // Archived items and items that can't be ordered are left out by the server in both views.
  expect(asked.map((query) => [query.get("orderable"), query.get("belowPar")])).toEqual([["true", "true"], ["true", null]]);
});

it("asks for the quantity of an item above par, and adds it once one is typed", async () => {
  const { sent } = server([foil]);
  const user = open();
  // Nothing is low: the empty table offers every item.
  await user.click(await screen.findByRole("button", { name: "All Items" }));
  await screen.findByText("Test foil");
  await user.click(addButton("Test foil"));
  expect(await screen.findByText("Enter a quantity above zero for Test foil. Only items at or below par start with one.")).toBeInTheDocument();
  expect(quantity("Test foil")).toBeInvalid();
  expect(quantity("Test foil")).toHaveFocus();
  await user.type(quantity("Test foil"), "5");
  expect(quantity("Test foil")).toHaveFocus();
  expect(quantity("Test foil")).toBeValid();
  expect(sent).toEqual([]);
  await user.click(addButton("Test foil"));
  await waitFor(() => expect(sent).toEqual([{ url: "/api/order-lists/draft/lines", body: { itemIds: [foil.id], quantities: { [foil.id]: 5 } } }]));
  expect(await screen.findByRole("link", { name: "Open List" })).toHaveAttribute("href", `/inventory/orders/${listId}`);
  expect(quantity("Test foil")).toHaveValue(null);
});

it("adds an item above par and one below par together from the selection bar", async () => {
  const { sent } = server([napkins, foil]);
  const user = open();
  await user.click(view("All Items"));
  const cells = async (name: string) => (await screen.findByText(name)).closest("tr")!.querySelectorAll("td");
  await user.type(await screen.findByRole("spinbutton", { name: "Order Quantity for Test foil" }), "3");
  await user.keyboard("{Control>}");
  for (const name of ["Test napkins", "Test foil"]) await user.click((await cells(name))[1]);
  await user.keyboard("{/Control}");
  await user.click(within(screen.getByRole("toolbar", { name: "Selected Rows" })).getByRole("button", { name: "Add to Order List" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect([...sent[0].body.itemIds].sort()).toEqual([napkins.id, foil.id].sort());
  // The low item's quantity is worked out from its stock when it is added.
  expect(sent[0].body.quantities).toEqual({ [foil.id]: 3 });
});

it("starts an order list's own Add Items at All Items and hands the lines over unsaved", async () => {
  const { sent } = server([napkins, foil]);
  const picked = vi.fn();
  const typed = vi.fn();
  const user = open(picked, typed);
  await user.type(await screen.findByRole("spinbutton", { name: "Order Quantity for Test foil" }), "5");
  // A typed quantity waits until it is added, and then no longer does.
  expect(typed).toHaveBeenLastCalledWith("master", true);
  expect(view("All Items")).toBeChecked();
  await user.click(addButton("Test foil"));
  await waitFor(() => expect(picked).toHaveBeenCalledWith([expect.objectContaining({ itemId: foil.id, quantity: 5 })]));
  await waitFor(() => expect(typed).toHaveBeenLastCalledWith("master", false));
  expect(sent[0].url).toBe("/api/order-lists/suggested-lines");
});

it("starts a new list empty when asked to, with only its dates", async () => {
  const { sent } = server([]);
  render(<TestAuth role="admin"><MemoryRouter><NewOrderListButton /></MemoryRouter></TestAuth>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "New Order List" }));
  const form = await screen.findByRole("dialog", { name: "New Order List" });
  expect(within(form).getByRole("radio", { name: "Suggested Items" })).toBeChecked();
  await user.click(within(form).getByRole("radio", { name: "Empty List" }));
  await user.click(within(form).getByRole("button", { name: "Build List" }));
  await waitFor(() => expect(sent).toEqual([{ url: "/api/order-lists", body: { from: expect.any(String), to: expect.any(String), empty: true } }]));
});
