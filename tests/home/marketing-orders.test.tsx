import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import type { MarketingOrder } from "../../shared/marketing-orders";
import { MarketingOrdersTable } from "../../src/features/home/marketing-orders";
import { marketingApi } from "../../src/services/marketing";
import { TestAuth } from "../auth-provider";

// Marketing › Orders when a save is slow: what the person closed stays closed,
// and what they opened meanwhile stays open. Invented orders only.
vi.mock("../../src/services/marketing", () => ({
  marketingApi: { orders: vi.fn(), order: vi.fn(), createOrder: vi.fn(), updateOrder: vi.fn(), setOrderStatus: vi.fn(), setOrderArchived: vi.fn() },
}));
vi.mock("../../src/services/staff", () => ({ staffApi: { list: async () => [] } }));
const api = vi.mocked(marketingApi);

const at = "2026-10-27T14:00:00.000Z";
const order = (n: number, title: string, canEdit: boolean): MarketingOrder => ({
  id: `6a000000-0000-4000-8000-00000000000${n}`, title, placed: true, placedOn: null, orderedFrom: "", trackingNumber: "", trackingUrl: null, status: "ready",
  pickupBy: null, pickupDate: null, event: null, costCents: null, notes: "", canEdit, canMarkPickedUp: true, archivedAt: null, createdAt: at, updatedAt: at,
});
let stored: MarketingOrder[];
// The save under way: lets it end.
let land: () => Promise<void>;
const slow = <T,>(change: () => T) => new Promise<T>((resolve) => { land = () => act(async () => { resolve(change()); }); });

const mount = (canEdit: boolean) => {
  stored = [order(1, "Movie flyers", canEdit), order(2, "Lawn signs", canEdit)];
  render(<MemoryRouter><TestAuth><MarketingOrdersTable /></TestAuth></MemoryRouter>);
};
const row = async (title: string) => (await screen.findByText(title, { selector: "td *, td" })).closest("tr")!;
const open = async (title: string) => userEvent.click(within(await row(title)).getByText(title));
const close = (dialog: HTMLElement, name: string) => userEvent.click(within(dialog).getByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  api.orders.mockImplementation(async () => ({ rows: [...stored], next: null }));
  api.setOrderStatus.mockImplementation((id, status) => slow(() => {
    stored = stored.map((each) => (each.id === id ? { ...each, status } : each));
    return stored.find((each) => each.id === id)!;
  }));
  api.updateOrder.mockImplementation((id) => slow(() => {
    stored = stored.map((each) => (each.id === id ? { ...each, title: "Movie posters" } : each));
    return stored.find((each) => each.id === id)!;
  }));
  api.createOrder.mockImplementation(() => slow(() => {
    const made = order(3, "Tote bags", true);
    stored = [...stored, made];
    return made;
  }));
});

it("keeps an order closed when its Picked Up is saved after Close, and the list shows it", async () => {
  mount(false);
  await open("Movie flyers");
  const view = await screen.findByRole("dialog", { name: "Movie flyers" });
  await userEvent.click(within(view).getByRole("button", { name: "Picked Up" }));
  await close(view, "Close");
  await land();
  await waitFor(async () => expect(within(await row("Movie flyers")).getByText("Picked Up")).toBeInTheDocument());
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("shows Picked Up in the order while it is still open", async () => {
  mount(false);
  await open("Movie flyers");
  const view = await screen.findByRole("dialog", { name: "Movie flyers" });
  await userEvent.click(within(view).getByRole("button", { name: "Picked Up" }));
  await land();
  await waitFor(() => expect(within(view).queryByRole("button", { name: "Picked Up" })).toBeNull());
  expect(within(view).getByText("Picked Up")).toBeInTheDocument();
});

it("leaves another order open when Picked Up on the first ends", async () => {
  mount(false);
  await open("Movie flyers");
  const view = await screen.findByRole("dialog", { name: "Movie flyers" });
  await userEvent.click(within(view).getByRole("button", { name: "Picked Up" }));
  await close(view, "Close");
  await open("Lawn signs");
  await land();
  const other = screen.getByRole("dialog", { name: "Lawn signs" });
  expect(within(other).getByText("Ready for Pickup")).toBeInTheDocument();
});

it.each([
  ["Save Order", async () => { await open("Movie flyers"); return screen.findByRole("dialog", { name: "Edit Order" }); }],
  ["Create Order", async () => {
    await userEvent.click(await screen.findByRole("button", { name: "New Order" }));
    const form = await screen.findByRole("dialog", { name: "New Order" });
    await userEvent.type(within(form).getByRole("textbox", { name: "What" }), "Tote bags");
    return form;
  }],
])("leaves another order open and as typed when %s on the first ends", async (button, start) => {
  mount(true);
  const form = await start();
  await userEvent.click(within(form).getByRole("button", { name: button }));
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(form).not.toBeInTheDocument());
  await open("Lawn signs");
  const what = within(await screen.findByRole("dialog", { name: "Edit Order" })).getByRole("textbox", { name: "What" });
  await userEvent.type(what, " for the yard");
  await land();
  await waitFor(() => expect(api.orders).toHaveBeenCalledTimes(2));
  expect(within(screen.getByRole("dialog", { name: "Edit Order" })).getByRole("textbox", { name: "What" })).toHaveValue("Lawn signs for the yard");
});
