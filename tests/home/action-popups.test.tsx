import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { PinnedRecord, PinRow } from "../../shared/action-bar-pin";
import type { FlowEvent } from "../../shared/core-records";
import type { EventTabState } from "../../shared/event-tabs";
import type { PullLine, PullList, PullListKey } from "../../shared/pull-list";
import type { Task, TaskSummary } from "../../shared/tasks";
import { queryClient } from "../../src/app/queryClient";
import { useResource } from "../../src/app/useResource";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { ActionBar } from "../../src/features/home/action-bar";
import { tasksApi } from "../../src/services/tasks";
import { TestAuth } from "../auth-provider";
import { readList } from "../fixtures/pull-list-server";

// The pinned event's Tasks and Pull Lists popups, opened from the action bar
// over another page. Invented data only.
const eventId = "e0000000-0000-4000-8000-000000000001";
const now = "2026-10-22T09:00:00.000Z";
const event = {
  id: eventId, title: "Fall gala", date: "2099-11-14", startTime: "18:00", endTime: null, startsAt: "2099-11-14T23:00:00.000Z", endsAt: null,
  client: null, pocContactId: null, venue: null, address: "", areas: [], eventType: "Gala", serviceType: "", foodServiceStyle: "",
  guestCount: 120, servingsCount: null, assignedSalespersonId: null, productionLeadId: null, assistantLeadIds: [], dressCode: "",
  arrivalTime: null, eventNotes: null, status: "preparation", bookedAt: now, planningStaleAt: null, archivedAt: null, createdAt: now, updatedAt: now, version: 1,
} as unknown as FlowEvent;
const row = (key: PinRow["key"], to: string, open: number | null = null): PinRow => ({ key, to, missing: null, status: null, version: null, sent: null, open });
const pin: PinnedRecord = {
  name: "The gala's lead", leadId: null, eventId, eventTitle: "Fall gala", internal: false, proposalIds: [],
  rows: [row("tasks", `/events/${eventId}/operations?tab=tasks`, 2), row("pull_lists", `/events/${eventId}?tab=pull-list`)],
};
const id = (n: number) => `41000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const task = (n: number, title: string, more: Partial<TaskSummary> = {}): TaskSummary => ({
  id: id(n), title, type: "none", status: "todo", priority: "normal", needsApproval: false,
  dueAt: null, dueHasTime: true, assignees: [], overseer: [], managers: [], creator: null, eventId, eventTitle: "Fall gala", eventDate: "2099-11-14",
  clientId: null, inventoryItemId: null, beoId: null, sopId: null, position: null, templateItemId: null, checklistDone: 0, checklistTotal: 0,
  completedAt: null, completedBy: null, statusChangedAt: now, createdAt: now, updatedAt: now, ...more,
});
const line = (n: number, list: PullListKey, name: string, quantity: number): PullLine => ({
  truckId: null, edited: false, id: id(n), list, itemId: null, name, sectionId: null, sectionName: null, quantity, tbd: false, notes: "", unload: "",
  status: "to_pull", setupDay: false, statusBy: null, statusAt: null, generated: true, addedBy: null, shortfall: null, suggestions: [], subitemChoices: null, canRemove: true,
}) as unknown as PullLine;

let tabs: EventTabState[];
let tasks: TaskSummary[];
let lines: PullLine[];
let can: PullList["can"];
let groups: { id: string; name: string }[];
let suggested: { count: number; templates: number };
const pulls = (): PullList => ({
  eventId, exists: true, scheduledAt: null, scheduledDate: null, scheduledTime: null, missingSchedule: false, tbdCount: 0, generatedAt: null, can,
  lists: (["rental", "bar", "misc"] as const).map((list) => ({
    list, label: `${list} list`, hidden: !tabs.find((tab) => tab.tab === list)!.on, pullers: [], groups: list === "rental" ? groups : [],
    lines: lines.filter((each) => each.list === list),
  })),
}) as unknown as PullList;
beforeEach(() => {
  queryClient.clear();
  dismissToast();
  tabs = (["food", "drinks", "rental", "bar", "misc"] as const).map((tab) => ({ tab, on: true, rows: 0, canEdit: true }));
  can = { manage: false, edit: true, add: true, check: true };
  lines = [line(1, "rental", "Synthetic chair", 40), line(2, "bar", "Synthetic ice", 3)];
  groups = [];
  tasks = [
    task(1, "Load truck", { dueAt: "2099-11-13T15:00:00.000Z" }),
    task(2, "Pack linens", { dueAt: "2099-11-12T15:00:00.000Z" }),
    task(3, "Book the band", { status: "done", dueAt: "2099-11-01T15:00:00.000Z", completedAt: now }),
  ];
  suggested = { count: 0, templates: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (path.includes("/action-bar-pin")) return Response.json(pin);
    if (path.endsWith("/hub")) return Response.json({ event, client: null, sections: [], canEdit: true, canChangeStatus: true });
    if (path.endsWith("/cards")) return Response.json({ choices: {}, hidden: [], tabs, canEdit: true });
    if (path.includes("/tabs/")) {
      tabs = tabs.map((tab) => (path.endsWith(`/${tab.tab}`) ? { ...tab, on: body.on as boolean } : tab));
      return Response.json(tabs);
    }
    if (path.endsWith("/regenerate/preview"))
      return Response.json({ changes: [{ kind: "added", label: "Synthetic table", current: null, generated: "12", reason: null }], upToDate: false, skipped: [] });
    if (path.endsWith("/pull-list/regenerate")) {
      lines = [line(5, "rental", "Synthetic table", 12), line(6, "misc", "Synthetic sign", 1)];
      return Response.json(pulls());
    }
    if (path.endsWith("/pull-list")) return Response.json(pulls());
    if (path.includes("/api/tasks/suggestions")) return Response.json({ eventId, groups: [], alreadyOn: [], ...suggested });
    const found = tasks.find((each) => path.includes(each.id));
    if (found && method === "PATCH") {
      Object.assign(found, body, body.status && { completedAt: body.status === "done" ? now : null });
      return Response.json(found);
    }
    if (found) return Response.json({ ...found, notes: "", description: "", comments: [], canManage: true, checklist: [] } satisfies Task);
    if (path.startsWith("/api/tasks") && method === "POST") {
      const added = task(9, String(body.title));
      tasks = [...tasks, added];
      return Response.json({ ...added, notes: "", description: "", comments: [], canManage: true, checklist: [] }, { status: 201 });
    }
    if (path.split("?")[0] === "/api/tasks") return Response.json(tasks);
    return Response.json([]);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// A list of the Tasks page, open under the popup.
function PageUnder() {
  const { pathname } = useLocation();
  const list = useResource(["tasks", "list", "under"], () => tasksApi.list({}));
  return <><output data-testid="path">{pathname}</output><p data-testid="under">{list.data?.rows.map((each) => each.title).join(", ")}</p></>;
}
const show = (role: Role = "admin", path = "/vendors") => render(
  <QueryClientProvider client={queryClient}><TestAuth role={role}><MemoryRouter initialEntries={[path]}>
    <PageUnder /><ActionBar /><ConfirmHost /><ToastHost />
  </MemoryRouter></TestAuth></QueryClientProvider>,
);
const pinButton = () => screen.getByRole("button", { name: "Pinned: The gala's lead" });
const open = async (name: RegExp, role?: Role, path?: string) => {
  show(role, path);
  // The stylesheet, which lets a toast take presses over a popup, isn't loaded here.
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  await user.click(await screen.findByRole("button", { name: "Pinned: The gala's lead" }));
  await user.click(await screen.findByRole("menuitem", { name }));
  return { user, popup: await screen.findByRole("dialog", {}, { timeout: 5000 }) };
};
const names = (popup: HTMLElement) => [...popup.querySelectorAll(".task-check__name")].map((each) => each.textContent);

describe("the Tasks popup", () => {
  it("opens over the page with the event's name, and Esc closes it with focus back on the bar", async () => {
    const { user, popup } = await open(/^Tasks/);
    expect(popup).toHaveAccessibleName("Tasks · Fall gala");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByTestId("path")).toHaveTextContent("/vendors");
    await waitFor(() => expect(names(popup)).toEqual(["Pack linens", "Load truck"]));
    expect(popup).toHaveTextContent("1 of 3 Done");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(pinButton()).toHaveFocus());
  });

  it("shows the open, the done or all of the tasks, each with its count", async () => {
    const { user, popup } = await open(/^Tasks/);
    const view = within(popup).getByRole("radiogroup", { name: "Tasks Shown" });
    await waitFor(() => expect(within(view).getAllByRole("radio").map((each) => each.textContent)).toEqual(["Open · 2", "Done · 1", "All · 3"]));
    expect(within(view).getByRole("radio", { name: "Open · 2" })).toBeChecked();
    await user.click(within(view).getByRole("radio", { name: "Done · 1" }));
    expect(names(popup)).toEqual(["Book the band"]);
    expect(within(popup).queryByRole("textbox", { name: "New Task Name" })).toBeNull();
    await user.click(within(view).getByRole("radio", { name: "All · 3" }));
    expect(names(popup)).toEqual(["Book the band", "Pack linens", "Load truck"]);
  });

  it("opens a task over itself, and Esc closes the task alone", async () => {
    const { user, popup } = await open(/^Tasks/);
    await user.click(await within(popup).findByRole("button", { name: "Pack linens" }));
    const dialog = await screen.findByRole("dialog", { name: "Pack linens" });
    expect(dialog).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Pack linens" })).toBeNull());
    expect(popup).toBeInTheDocument();
    // The due editor closes alone too.
    await user.click(within(popup).getByRole("button", { name: /^Due Nov 12, 2099, Pack linens/ }));
    await screen.findByRole("dialog", { name: "Due Date and Time, Pack linens" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Due Date/ })).toBeNull());
    expect(popup).toBeInTheDocument();
  });

  it("gives focus back to the bar after another popup opened it, and after the bar was collapsed", async () => {
    const { user } = await open(/^Pull Lists/);
    // The bar works over a popup.
    const bar = () => document.querySelector<HTMLElement>("[data-action-bar]")!;
    const reopen = async (name: RegExp) => {
      await user.click(bar().querySelector<HTMLElement>("[data-bar-slot='pin']")!);
      await user.click(await within(bar()).findByRole("menuitem", { name, hidden: true }));
    };
    await reopen(/^Tasks/);
    const tasksPopup = await screen.findByRole("dialog", { name: "Tasks · Fall gala" });
    await user.click(within(tasksPopup).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pinButton()).toHaveFocus();

    await reopen(/^Tasks/);
    await screen.findByRole("dialog", { name: "Tasks · Fall gala" });
    await user.click(bar().querySelector<HTMLElement>("[data-bar-slot='collapse']")!);
    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /^Open the Actions bar/ })).toHaveFocus());
    localStorage.clear();
  });

  it("closes when a link in it is followed, also one to the page it is over", async () => {
    const { user, popup } = await open(/^Tasks/, undefined, `/events/${eventId}`);
    await user.click(await within(popup).findByRole("button", { name: "Pack linens" }));
    const dialog = await screen.findByRole("dialog", { name: "Pack linens" });
    await user.click(within(dialog).getByRole("link", { name: /Fall gala/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("path")).toHaveTextContent(`/events/${eventId}`);
  });

  it("shows a task it adds on the page underneath without a reload, and stays open", async () => {
    const { user, popup } = await open(/^Tasks/);
    await waitFor(() => expect(screen.getByTestId("under")).toHaveTextContent("Load truck, Pack linens, Book the band"));
    await user.type(await within(popup).findByRole("textbox", { name: "New Task Name" }), "Steam cloths{Enter}");
    await waitFor(() => expect(names(popup)).toContain("Steam cloths"));
    await waitFor(() => expect(screen.getByTestId("under")).toHaveTextContent("Steam cloths"));
    // The toast is no press outside.
    await user.click(screen.getByRole("button", { name: "Dismiss", hidden: true }));
    expect(popup).toBeInTheDocument();
  });

  it("says when there are no tasks and how many are suggested, with Generate Tasks for who may make them", async () => {
    tasks = [];
    suggested = { count: 4, templates: 2 };
    const { popup } = await open(/^Tasks/);
    expect(await within(popup).findByText("No tasks yet")).toBeInTheDocument();
    await waitFor(() => expect(popup).toHaveTextContent("4 suggested tasks from 2 templates match this event."));
    expect(within(popup).getByRole("button", { name: "Generate Tasks" })).toBeInTheDocument();
    expect(popup).toHaveTextContent("Changes here show on the event at once.");
  });
});

describe("the Pull Lists popup", () => {
  it("holds the event's lists on their tabs, and Done closes it with focus back on the bar", async () => {
    const { user, popup } = await open(/^Pull Lists/);
    expect(popup).toHaveAccessibleName("Pull Lists · Fall gala");
    await waitFor(() => expect(within(popup).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Rentals", "Bar", "Misc"]));
    expect(within(popup).getByRole("tabpanel", { name: "Rentals" })).toHaveTextContent("Synthetic chair");
    await user.click(within(popup).getByRole("tab", { name: "Bar" }));
    expect(within(popup).getByRole("tabpanel", { name: "Bar" })).toHaveTextContent("Synthetic ice");
    await user.click(within(popup).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(pinButton()).toHaveFocus());
  });

  it("shows a list's sections, with the same menu to add one", async () => {
    groups = [{ id: id(50), name: "Decor" }];
    lines = [...lines, { ...line(3, "rental", "Synthetic linen", 12), groupId: id(50) }];
    const { user, popup } = await open(/^Pull Lists/);
    expect(await within(popup).findByRole("textbox", { name: "Name of the Decor Section" })).toHaveValue("Decor");
    expect(readList(popup.querySelector(".pull-lines"))).toEqual(["Synthetic chair", "[Decor]", "Synthetic linen"]);
    await user.click(within(popup).getByRole("combobox", { name: "Add Section to Rental Pull List" }));
    expect(within(popup).getByRole("option", { name: "Decor" })).toHaveAttribute("aria-disabled", "true");
  });

  it("generates every list after asking, and says which", async () => {
    const { user, popup } = await open(/^Pull Lists/);
    await user.click(await within(popup).findByRole("button", { name: "Generate Pull Lists" }));
    const question = () => screen.findByRole("dialog", { name: "Generate the pull lists again?" });
    // Esc closes the question alone.
    await question();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Generate the pull lists again?" })).toBeNull());
    expect(popup).toBeInTheDocument();
    await user.click(within(popup).getByRole("button", { name: "Generate Pull Lists" }));
    const generate = within(await question()).getByRole("button", { name: "Generate" });
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate);
    expect(await within(popup).findByText("Synthetic table")).toBeInTheDocument();
    expect(screen.getByText("Generated").closest("[role=status]")).toHaveTextContent("Generated · Rentals, Bar and Misc");
  });

  it("says the event has no pull lists, and Add puts one on it", async () => {
    tabs = tabs.map((tab) => (["rental", "bar", "misc"].includes(tab.tab) ? { ...tab, on: false } : tab));
    const { user, popup } = await open(/^Pull Lists/);
    expect(await within(popup).findByText("This event has no pull lists.")).toBeInTheDocument();
    expect(within(popup).queryByRole("button", { name: "Generate Pull Lists" })).toBeNull();
    await user.click(within(popup).getByRole("combobox", { name: "Add a Tab to Pull List" }));
    await user.click(screen.getByRole("option", { name: "Bar" }));
    await waitFor(() => expect(within(popup).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Bar"]));
  });

  it("lets someone who only pulls check lines off, and nothing more", async () => {
    can = { manage: false, edit: false, add: false, check: true };
    lines = lines.map((each) => ({ ...each, canRemove: false }));
    tabs = tabs.map((tab) => ({ ...tab, canEdit: false }));
    const { popup } = await open(/^Pull Lists/, "staff");
    expect(await within(popup).findByRole("button", { name: "Cross Off Synthetic chair" })).toBeEnabled();
    expect(within(popup).queryByRole("form")).toBeNull();
    expect(within(popup).queryByRole("combobox")).toBeNull();
    expect(within(popup).queryByRole("button", { name: /^(Generate|Remove|More)/ })).toBeNull();
  });
});
