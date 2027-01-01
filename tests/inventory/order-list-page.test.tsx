import { TestAuth } from "../auth-provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { HistoryEntry } from "../../shared/audit";
import type { OrderLine, OrderList, OrderListUpdate } from "../../shared/order-lists";
import { queryClient } from "../../src/app/queryClient";
import { OrderListDetail } from "../../src/features/inventory/order-lists";

// The order list page's title and dates: read, in Edit, saved and in History.

const listId = "0e000000-0000-4000-8000-000000000001";
const at = "2026-12-20T17:00:00.000Z";
const line = (n: number, itemName: string, quantity: number, more: Partial<OrderLine> = {}): OrderLine => ({
  itemId: `0e000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, itemName, vendorId: null, vendorName: "Test vendor",
  orderingInstructions: "", quantity, purchaseUnit: "case", shortage: 0, orderBy: null, eventIds: [], eventTitles: [], note: "", ...more });
const wine = line(1, "Test wine", 1);
const foil = line(2, "Test foil", 5, { byHand: true });
const list = (values: Partial<OrderList> = {}): OrderList => ({ id: listId, title: "", from: "2026-12-30", to: "2027-01-13", status: "draft",
  lines: [wine, foil], approvalId: null, orders: [], notes: "", estTotalCents: null, createdBy: null, createdAt: at, updatedAt: at, ...values });

function server(stored: OrderList, { suggestions = [], history = [], refuse }: {
  suggestions?: OrderLine[]; history?: HistoryEntry[]; refuse?: { message: string; field: string };
} = {}) {
  const saved: OrderListUpdate[] = [];
  const asked: string[] = [];
  let current = stored;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("/api/order-lists/suggestions")) { asked.push(url); return Response.json(suggestions); }
    if (url.startsWith(`/api/order-lists/${listId}/history`)) return Response.json(history);
    if (url === `/api/order-lists/${listId}`) {
      if (init?.method !== "PUT") return Response.json(current);
      const change = JSON.parse(String(init.body)) as OrderListUpdate;
      saved.push(change);
      if (refuse) return Response.json({ error: { code: "INVALID_REQUEST", ...refuse }, requestId: "test" }, { status: 400 });
      current = { ...current, ...change };
      return Response.json(current);
    }
    return Response.json([]);
  });
  return { saved, asked };
}
async function open() {
  const router = createMemoryRouter([{ path: "/inventory/orders/:id", element: <OrderListDetail /> }],
    { initialEntries: [`/inventory/orders/${listId}`] });
  render(<QueryClientProvider client={queryClient}><TestAuth role="admin"><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
  await screen.findByRole("heading", { level: 1 });
  return userEvent.setup();
}
const title = () => screen.getByRole("heading", { level: 1 });
const edit = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Edit" }));
const save = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole("button", { name: "Save Changes" }));
const date = (name: "From" | "To") => screen.getByLabelText(name, { selector: "input" });
async function setDate(user: ReturnType<typeof userEvent.setup>, name: "From" | "To", value: string) {
  await user.clear(date(name));
  await user.type(date(name), value);
}

beforeEach(() => queryClient.clear());

it("saves a title on its own, shows it with the dates beside it, and goes back to the dates once cleared", async () => {
  const { saved } = server(list());
  const user = await open();
  expect(title()).toHaveTextContent("Order List Dec 30 – Jan 13");
  await edit(user);
  const box = screen.getByRole("textbox", { name: "Title" });
  expect(box).toHaveValue("");
  expect(box).toHaveAttribute("placeholder", "Order List Dec 30 – Jan 13");
  await user.type(box, "Holiday Restock");
  await save(user);
  await waitFor(() => expect(title()).toHaveTextContent("Holiday Restock"));
  expect(title().parentElement).toHaveTextContent("Holiday RestockDec 30 – Jan 13");
  await edit(user);
  await user.clear(screen.getByRole("textbox", { name: "Title" }));
  await save(user);
  await waitFor(() => expect(title()).toHaveTextContent("Order List Dec 30 – Jan 13"));
  expect(saved).toEqual([{ title: "Holiday Restock" }, { title: "" }]);
});

it("sends new dates of an approved list without its lines, and the lines only once one changes", async () => {
  const { saved } = server(list({ status: "approved", title: "Holiday Restock" }));
  const user = await open();
  await edit(user);
  await setDate(user, "From", "2026-12-28");
  await save(user);
  await waitFor(() => expect(saved).toEqual([{ from: "2026-12-28" }]));
  await screen.findByRole("button", { name: "Edit" });
  await edit(user);
  await user.clear(screen.getByRole("spinbutton", { name: "Quantity for Test wine" }));
  await user.type(screen.getByRole("spinbutton", { name: "Quantity for Test wine" }), "2");
  await save(user);
  await waitFor(() => expect(saved[1]).toEqual({ lines: [{ ...wine, quantity: 2 }, foil] }));
});

it("refuses a To date before From under its box, and lets Save through once it is right", async () => {
  const { saved } = server(list());
  const user = await open();
  await edit(user);
  await setDate(user, "To", "2026-12-29");
  expect(screen.queryByRole("alert")).toBeNull();
  await save(user);
  const box = date("To").closest<HTMLElement>(".edit-box")!;
  expect(within(box).getByRole("alert")).toHaveTextContent("End date must be on or after start date.");
  expect(date("To")).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Update Suggestions" })).toBeDisabled();
  expect(saved).toEqual([]);
  await setDate(user, "To", "2026-12-31");
  expect(within(box).queryByRole("alert")).toBeNull();
  await save(user);
  await waitFor(() => expect(saved).toEqual([{ to: "2026-12-31" }]));
});

it("previews what the typed dates need before putting it on the unsaved page, and keeps lines added by hand", async () => {
  const gala = { eventIds: ["0e000000-0000-4000-8000-000000000009"], eventTitles: ["Test gala"], shortage: 30 };
  const { saved, asked } = server(list(), { suggestions: [line(1, "Test wine", 3, gala), line(2, "Test foil", 1), line(3, "Test limes", 2)] });
  const user = await open();
  expect(screen.queryByRole("button", { name: "Update Suggestions" })).toBeNull();
  await edit(user);
  await setDate(user, "To", "2027-01-20");
  await user.click(screen.getByRole("button", { name: "Update Suggestions" }));
  const drawer = await screen.findByRole("dialog", { name: "Update Suggestions" });
  const rows = (await within(drawer).findAllByRole("row")).slice(1).map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
  expect(rows).toEqual([["Test wine", "1 case", "3 case", "Test gala"], ["Test limes", "Not on the list", "2 case", "Par Level"]]);
  expect(asked).toEqual(["/api/order-lists/suggestions?from=2026-12-30&to=2027-01-20"]);
  expect(screen.getByLabelText("Quantity for Test wine")).toHaveValue(1);
  await user.click(within(drawer).getByRole("button", { name: "Update List" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Update Suggestions" })).toBeNull());
  expect(screen.getByLabelText("Quantity for Test wine")).toHaveValue(3);
  expect(screen.getByLabelText("Quantity for Test foil")).toHaveValue(5);
  expect(screen.getByLabelText("Quantity for Test limes")).toHaveValue(2);
  expect(saved).toEqual([]);
  await save(user);
  await waitFor(() => expect(saved).toEqual([{ to: "2027-01-20", lines: [{ ...wine, quantity: 3, ...gala }, foil, line(3, "Test limes", 2)] }]));
});

it("says so when the dates need nothing new", async () => {
  server(list(), { suggestions: [wine] });
  const user = await open();
  await edit(user);
  await user.click(screen.getByRole("button", { name: "Update Suggestions" }));
  const drawer = await screen.findByRole("dialog", { name: "Update Suggestions" });
  expect(await within(drawer).findByText("Nothing to add or change for these dates.")).toBeVisible();
  expect(within(drawer).getByRole("button", { name: "Update List" })).toBeDisabled();
});

it("offers neither on a list with orders, and names old and new title and dates in History", async () => {
  const entry = (id: string, changes: HistoryEntry["changes"]): HistoryEntry =>
    ({ id, actorId: null, actorName: "Test Planner", action: "update", changes, at: "2026-12-21T17:00:00.000Z" }) as HistoryEntry;
  server(list({ status: "ordered", title: "Holiday Restock" }), { history: [
    entry("0e000000-0000-4000-8000-000000000021", { title: { before: "", after: "Winter Restock" }, from: { before: "2026-12-28", after: "2026-12-30" } }),
    entry("0e000000-0000-4000-8000-000000000022", { title: { before: "Winter Restock", after: "Holiday Restock" }, to: { before: "2027-01-10", after: "2027-01-13" } }),
  ] });
  await open();
  expect(title()).toHaveTextContent("Holiday Restock");
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  for (const text of ["added the title Winter Restock", "changed the title from Winter Restock to Holiday Restock",
    "changed the start date from Dec 28, 2026 to Dec 30, 2026", "changed the end date from Jan 10, 2027 to Jan 13, 2027"])
    expect(await screen.findByText(new RegExp(`Test Planner ${text}`))).toBeVisible();
});
