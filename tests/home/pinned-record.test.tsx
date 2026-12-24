import { QueryObserver } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { EventTabState } from "../../shared/event-tabs";
import { queryClient } from "../../src/app/queryClient";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { PinnedRecordSlot } from "../../src/features/home/pinned-record";
import { actionBarPinApi } from "../../src/services/action-bar-pin";
import { eventsApi } from "../../src/services/core";
import type { PinnedRecord } from "../../shared/action-bar-pin";
import { TestAuth } from "../auth-provider";

vi.mock("../../src/services/action-bar-pin", () => ({
  actionBarPinApi: { get: vi.fn(), pin: vi.fn(), unpin: vi.fn() },
}));
const api = vi.mocked(actionBarPinApi);
vi.mock("../../src/services/core", async (original) => ({
  ...(await original<typeof import("../../src/services/core")>()),
  eventsApi: { cards: vi.fn(), setTab: vi.fn() },
}));
const events = vi.mocked(eventsApi);

const pinned: PinnedRecord = { name: "Garden gala", leadId: "lead-1", eventId: null, eventTitle: null, internal: false, proposalIds: [], rows: [] };

beforeEach(() => {
  queryClient.clear();
  vi.clearAllMocks();
  dismissToast();
});
afterEach(cleanup);

const mount = () => render(<MemoryRouter initialEntries={["/tasks/all"]}><PinnedRecordSlot onPopup={vi.fn()} /></MemoryRouter>);

it("stays unpinned when the menu's own load answers after Unpin", async () => {
  let answer: (pin: PinnedRecord) => void = () => {};
  api.get.mockResolvedValueOnce(pinned).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  api.unpin.mockResolvedValue(null);
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Pinned: Garden gala" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Unpin" }));
  await screen.findByRole("button", { name: "Pin this lead or event" });
  answer(pinned);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByRole("button", { name: "Pin this lead or event" })).toBeTruthy();
});

it("loads the pin again when changing it fails", async () => {
  api.get.mockResolvedValue(pinned);
  api.unpin.mockRejectedValue(new Error("Offline"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Pinned: Garden gala" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Unpin" }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
  expect(screen.getByRole("button", { name: "Pinned: Garden gala" })).toBeTruthy();
});

describe("On This Event in the pin menu", () => {
  const gala: PinnedRecord = {
    ...pinned, eventId: "event-1", eventTitle: "Garden gala",
    rows: [{ key: "kitchen_menu", to: "/kitchen/events/event-1", missing: null, status: null, version: null, sent: null, open: null }],
  };
  const onPopup = vi.fn();
  let tabs: EventTabState[];
  beforeEach(() => {
    tabs = (["food", "drinks", "rental", "bar", "misc"] as const).map((tab) => ({ tab, on: true, rows: tab === "drinks" ? 2 : 0, canEdit: true }));
    api.get.mockResolvedValue(gala);
    events.cards.mockImplementation(async () => ({ choices: {}, hidden: [], canEdit: true, tabs }));
    events.setTab.mockImplementation(async (_id, tab, on) => (tabs = tabs.map((each) => (each.tab === tab ? { ...each, on } : each))));
  });
  const open = async (role: Role = "admin") => {
    render(
      <TestAuth role={role}><MemoryRouter initialEntries={["/tasks/all"]}><PinnedRecordSlot onPopup={onPopup} /></MemoryRouter><ConfirmHost /><ToastHost /></TestAuth>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Pinned: Garden gala" }));
    return screen.getByRole("menu", { name: "Garden gala" });
  };
  const section = () => screen.getByRole("group", { name: "On This Event" });

  it("names the event's menu row Food and lists Food and Drinks under the rows", async () => {
    const menu = await open();
    expect(within(menu).getByRole("menuitem", { name: "Food" })).toHaveAttribute("href", "/kitchen/events/event-1");
    expect(await within(section()).findAllByRole("menuitem")).toHaveLength(2);
    expect(within(section()).getByRole("menuitem", { name: "Remove Food" })).toBeInTheDocument();
    expect(within(section()).getByRole("menuitem", { name: "Remove Drinks" })).toBeInTheDocument();
  });

  it("asks before removing a tab with rows, keeps the menu open, and Undo puts the tab back", async () => {
    const menu = await open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("menuitem", { name: "Remove Drinks" }));
    const question = await screen.findByRole("alertdialog", { name: "Remove Drinks from this event?" });
    expect(question).toHaveTextContent("Its 2 rows are hidden and kept");
    // Esc answers the question, not the menu under it.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(menu).toBeInTheDocument();
    expect(events.setTab).not.toHaveBeenCalled();

    await user.click(screen.getByRole("menuitem", { name: "Remove Drinks" }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByRole("menuitem", { name: "Add Drinks" })).toBeInTheDocument();
    expect(events.setTab).toHaveBeenLastCalledWith("event-1", "drinks", false);
    expect(await screen.findByText("Garden gala", { selector: ".app-toast__text" })).toHaveTextContent("Drinks removed · Garden gala");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("menuitem", { name: "Remove Drinks" })).toBeInTheDocument();
    expect(events.setTab).toHaveBeenLastCalledWith("event-1", "drinks", true);
    expect(menu).toBeInTheDocument();
  });

  it("takes a tab with no rows off at once, and adds it back, by keyboard", async () => {
    await open();
    const user = userEvent.setup();
    const food = await screen.findByRole("menuitem", { name: "Remove Food" });
    screen.getByRole("menuitem", { name: "Food" }).focus();
    await user.keyboard("{ArrowDown}");
    expect(food).toHaveFocus();
    await user.keyboard("{Enter}");
    // The keyboard stays on the control, which now adds.
    expect(await screen.findByRole("menuitem", { name: "Add Food" })).toHaveFocus();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(section()).not.toHaveAttribute("aria-busy"));
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menuitem", { name: "Remove Food" })).toHaveFocus();
    expect(events.setTab.mock.calls.map(([, tab, on]) => [tab, on])).toEqual([["food", false], ["food", true]]);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Remove Drinks" })).toHaveFocus();
  });

  it("takes the next press without waiting for the page to catch up", async () => {
    tabs = tabs.map((tab) => ({ ...tab, rows: 0 }));
    // A query of the page that is still loading.
    queryClient.setQueryData(["event-kitchen-menu", "event-1"], {});
    const observer = new QueryObserver(queryClient, { queryKey: ["event-kitchen-menu", "event-1"], queryFn: () => new Promise(() => {}), staleTime: Infinity });
    const stop = observer.subscribe(() => {});
    await open();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove Food" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove Drinks" }));
    expect(await screen.findByRole("menuitem", { name: "Add Drinks" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Add Food" })).toBeInTheDocument();
    stop();
  });

  it("says why when the change isn't saved, and leaves the tab as it was", async () => {
    events.setTab.mockRejectedValueOnce(new Error("Offline"));
    await open();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Remove Food" }));
    expect(await screen.findByText("Couldn't change the event")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Remove Food" })).toBeInTheDocument();
  });

  it("isn't there for someone who can't edit the event, or on a lead with no event", async () => {
    await open("staff");
    expect(screen.queryByRole("group", { name: "On This Event" })).toBeNull();
    cleanup();
    queryClient.clear();
    api.get.mockResolvedValue(pinned);
    await open();
    expect(screen.queryByRole("group", { name: "On This Event" })).toBeNull();
    expect(events.cards).not.toHaveBeenCalled();
  });
});
