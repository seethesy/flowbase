import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketingOrder } from "../../shared/marketing-orders";
import type { FlowEvent } from "../../shared/core-records";
import { clearLoaded } from "../../src/app/queryClient";
import { MarketingOrdersTable } from "../../src/features/home/marketing-orders";
import { eventsApi } from "../../src/services/core";
import { marketingApi } from "../../src/services/marketing";
import { TestAuth } from "../auth-provider";

// Marketing › Orders when a save is slow: what the person closed stays closed,
// and what they opened meanwhile stays open. And the event an order is for, which
// the order keeps and names only to who may open it. Invented orders only.
vi.mock("../../src/services/marketing", () => ({
  marketingApi: { orders: vi.fn(), order: vi.fn(), createOrder: vi.fn(), updateOrder: vi.fn(), setOrderStatus: vi.fn(), setOrderArchived: vi.fn() },
}));
vi.mock("../../src/services/staff", () => ({ staffApi: { list: async () => [] } }));
vi.mock("../../src/services/core", async (original) => ({ ...await original<typeof import("../../src/services/core")>(), eventsApi: { list: vi.fn(), get: vi.fn() } }));
const api = vi.mocked(marketingApi), eventsServer = vi.mocked(eventsApi);

const at = "2026-10-27T14:00:00.000Z";
const order = (n: number, title: string, canEdit: boolean): MarketingOrder => ({
  id: `6a000000-0000-4000-8000-00000000000${n}`, title, placed: true, placedOn: null, orderedFrom: "", trackingNumber: "", trackingUrl: null, status: "ready",
  pickupBy: null, pickupDate: null, event: null, costCents: null, notes: "", canEdit, canMarkPickedUp: true, archivedAt: null, createdAt: at, updatedAt: at,
});
let stored: MarketingOrder[];
// The save under way: lets it end.
let land: () => Promise<void>;
const slow = <T,>(change: () => T) => new Promise<T>((resolve) => { land = () => act(async () => { resolve(change()); }); });

const mount = (canEdit: boolean, rows = [order(1, "Movie flyers", canEdit), order(2, "Lawn signs", canEdit)]) => {
  stored = rows;
  render(<MemoryRouter><TestAuth><MarketingOrdersTable /></TestAuth></MemoryRouter>);
};
const row = async (title: string) => (await screen.findByText(title, { selector: "td *, td" })).closest("tr")!;
const open = async (title: string) => userEvent.click(within(await row(title)).getByText(title));
const close = (dialog: HTMLElement, name: string) => userEvent.click(within(dialog).getByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  act(() => clearLoaded());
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

describe("the event an order is for", () => {
  const night = { id: "e1000000-0000-4000-8000-000000000001", title: "Movie night", date: "2026-11-20" } as FlowEvent;
  const party = { id: "e1000000-0000-4000-8000-000000000002", title: "Garden party", date: "2026-11-21" } as FlowEvent;
  const withEvent = (canEdit: boolean, title: string | null) => mount(canEdit, [{ ...order(1, "Movie flyers", canEdit), event: { id: night.id, title } }, order(2, "Lawn signs", canEdit)]);
  const edit = async () => {
    await open("Movie flyers");
    return screen.findByRole("dialog", { name: "Edit Order" });
  };
  const save = async (form: HTMLElement) => {
    await userEvent.click(within(form).getByRole("button", { name: "Save Order" }));
    return api.updateOrder.mock.calls.at(-1)![1].eventId;
  };
  const field = (form: HTMLElement) => within(form).getByRole("combobox", { name: "Event" });
  beforeEach(() => { eventsServer.list.mockResolvedValue({ rows: [party], next: null }); });

  it("stays when the order is saved before the event is here", async () => {
    eventsServer.get.mockReturnValue(new Promise(() => {}));
    withEvent(true, night.title);
    const form = await edit();
    expect(within(form).queryByText("No event")).toBeNull();
    expect(await save(form)).toBe(night.id);
  });

  it("stays, with its name, when it couldn't be loaded", async () => {
    eventsServer.get.mockRejectedValue(new Error("The server is busy."));
    withEvent(true, night.title);
    const form = await edit();
    await waitFor(() => expect(field(form)).toHaveTextContent("Movie night"));
    expect(await save(form)).toBe(night.id);
  });

  it.each([
    ["keeps it", null, night.id],
    ["picks another", "Garden party · Nov 21, 2026", party.id],
    ["picks none", "No event", null],
  ])("reads An event you can't open to who can't, who %s", async (_what, choice, saved) => {
    withEvent(true, null);
    const form = await edit();
    expect(field(form)).toHaveTextContent("An event you can't open");
    if (choice) {
      await userEvent.click(field(form));
      await userEvent.click(await within(form).findByRole("option", { name: choice }));
    }
    expect(await save(form)).toBe(saved);
    expect(eventsServer.get).not.toHaveBeenCalled();
  });

  it.each([["Movie night", "Movie night", 1], [null, "—", 0]])("is %s to this person in the table, the order view and the search", async (title, shown, found) => {
    withEvent(false, title);
    expect(within(await row("Movie flyers")).getAllByRole("cell")[1]).toHaveTextContent(shown);
    await open("Movie flyers");
    const view = await screen.findByRole("dialog", { name: "Movie flyers" });
    expect(within(view).getByText("Event").nextElementSibling).toHaveTextContent(shown);
    await close(view, "Close");
    await userEvent.type(screen.getByRole("textbox", { name: /^Search/ }), "movie night");
    await waitFor(() => expect(screen.queryByText("Lawn signs")).toBeNull());
    expect(screen.queryAllByText("Movie flyers", { selector: "td *, td" })).toHaveLength(found);
  });
});
