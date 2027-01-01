import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { Task } from "../../shared/tasks";
import { addLocalDays, businessToday, formatBusinessDate } from "../../shared/time";
import { queryClient } from "../../src/app/queryClient";
import { NewBeoDrawer } from "../../src/features/beo/new-beo";
import { NewTaskDrawer } from "../../src/features/tasks/task-form";
import { TaskList } from "../../src/features/tasks/task-lists";
import { TaskDetail } from "../../src/features/tasks/tasks";
import { eventsApi } from "../../src/services/core";
import { TestAuth } from "../auth-provider";

// Every list to pick an event from, over a made-up server that answers as the
// events route does: the coming events first, a hundred at most, and by its own
// search, which also goes by the client's name. Invented events and tasks only.
vi.mock("../../src/services/core", async (original) => ({
  ...await original<typeof import("../../src/services/core")>(),
  eventsApi: { list: vi.fn(), get: vi.fn() },
}));

const today = businessToday();
const id = (n: number) => `e1780000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const event = (n: number, title: string, days: number, extra: Partial<FlowEvent> = {}) =>
  ({ id: id(n), title, date: addLocalDays(today, days), client: null, status: "preparation", ...extra }) as FlowEvent;
const coming = [event(1, "Today's toast", 0), event(2, "Spring gala", 20), event(3, "Summer gala", 200), event(4, "Winter gala", 300)];
const undated = event(5, "Someday supper", 3, { dateTbd: true });
const past = Array.from({ length: 110 }, (_, index) => event(index + 101, `Past party ${index + 1}`, -index - 1));
const cafe = event(300, "Café Opening", -700, { client: { id: id(400), name: "Birch Hall" } });
const harvest = [event(301, "Harvest lunch", 30), event(302, "Harvest supper", -800)];
const oldest = event(303, "The very first dinner", -2000);
const canceled = event(304, "Called-off ball", 9, { status: "canceled" });
const every = [coming[0], coming[1], harvest[0], coming[2], coming[3], undated, ...past, cafe, harvest[1], oldest];
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

let release: (() => Promise<void>) | null;
const hold = () => {
  let free = () => {};
  const held = new Promise<void>((resolve) => { free = resolve; });
  release = () => act(async () => { free(); });
  return held;
};
let waiting: Promise<void> | null;
let tasksAsked: URLSearchParams[];
let saved: Record<string, unknown>[];
let task: Task;
beforeEach(() => {
  release = waiting = null;
  tasksAsked = [];
  saved = [];
  const person = { id: id(900), name: "Avery Example" };
  task = {
    id: id(800), title: "Hang the lights", type: "none", status: "todo", priority: "normal", needsApproval: false, dueAt: null, dueHasTime: false,
    assignees: [], overseer: [person], managers: [person], creator: null, eventId: oldest.id, eventTitle: oldest.title, eventDate: oldest.date, clientId: null,
    inventoryItemId: null, beoId: null, sopId: null, position: null, templateItemId: null, checklistDone: 0, checklistTotal: 0, completedAt: null, completedBy: null,
    statusChangedAt: "2026-11-01T15:00:00.000Z", createdAt: "2026-11-01T15:00:00.000Z", updatedAt: "2026-11-01T15:00:00.000Z",
    description: "", notes: "", checklist: [], comments: [], canManage: true,
  };
  vi.mocked(eventsApi.list).mockImplementation(async ({ search = "", ids, order } = {}) => {
    if (ids) return { rows: [...every, canceled].filter((each) => ids.includes(each.id)), next: null, path: "" };
    expect(order).toBe("coming");
    const found = every.filter((each) => plain(`${each.title} ${each.client?.name}`).includes(plain(search)));
    if (search) await waiting;
    return { rows: found.slice(0, 100), next: null, path: "" };
  });
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/tasks") tasksAsked.push(url.searchParams);
    if (url.pathname === "/api/beos") return Response.json({ rows: [], next: null });
    if (url.pathname !== `/api/tasks/${task.id}`) return Response.json([]);
    if (init?.method === "PATCH") saved.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    return Response.json(task);
  });
});

const Address = () => <output aria-label="Address">{useLocation().search}</output>;
const at = (path: string) => render(
  <TestAuth><QueryClientProvider client={queryClient}>
    <RouterProvider router={createMemoryRouter([
      { path: "/tasks/all", element: <><TaskList /><Address /></> },
      { path: "/tasks/new", element: <NewTaskDrawer onClose={() => {}} onCreated={() => {}} /> },
      { path: "/tasks/:id", element: <TaskDetail /> },
      { path: "/beos/new", element: <NewBeoDrawer onClose={() => {}} /> },
    ], { initialEntries: [path] })} />
  </QueryClientProvider></TestAuth>,
);
const openList = async (name: string) => {
  const box = await screen.findByRole("combobox", { name });
  fireEvent.click(box);
  await waitFor(() => expect(options().length).toBeGreaterThan(90));
  return box;
};
const options = () => within(screen.getByRole("listbox")).queryAllByRole("option").map((option) => option.textContent);
const search = () => screen.getByRole("searchbox", { name: "Search Options" });
const type = (text: string) => fireEvent.change(search(), { target: { value: text } });
const enter = () => fireEvent.keyDown(search(), { key: "Enter" });
const editTask = async () => {
  at(`/tasks/${task.id}`);
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  return openList("Event");
};

type Place = { open: () => Promise<HTMLElement>; empty: string | null; dated: boolean; value: (one: FlowEvent) => string };
const places: Record<string, Place> = {
  "Event on Team Tasks": { open: () => { at("/tasks/all"); return openList("Event"); }, empty: null, dated: true, value: (one) => one.id },
  "Event on a task's page": {
    open: async () => { task = { ...task, eventId: null, eventTitle: null, eventDate: null }; return editTask(); }, empty: "-", dated: true, value: (one) => one.id,
  },
  "Event in New Task": { open: () => { at("/tasks/new"); return openList("Event"); }, empty: null, dated: true, value: (one) => one.id },
  "Record in New Task": {
    open: async () => { at("/tasks/new"); fireEvent.click(await screen.findByRole("radio", { name: "Add Many" })); return openList("Record"); },
    empty: "No record", dated: false, value: (one) => `event:${one.id}`,
  },
  "Event in New BEO": { open: () => { at("/beos/new"); return openList("Event"); }, empty: "Choose an event", dated: true, value: () => "" },
};

describe.each(Object.entries(places))("%s", (_name, place) => {
  it("lists the coming events first, then the one with no date and the past ones", async () => {
    await place.open();
    const [empty, ...listed] = place.empty === null ? [null, ...options()] : options();
    expect(empty).toBe(place.empty);
    expect(listed).toHaveLength(100);
    for (const [index, one] of every.slice(0, 100).entries()) expect(listed[index]).toContain(one.title);
    expect(listed[1]!.includes(formatBusinessDate(coming[1].date).slice(-4))).toBe(place.dated);
    expect(listed[5]!.includes("No date yet")).toBe(place.dated);
  });

  it("finds any event by its name or its client's, and shows nothing but what was found while the box holds text", async () => {
    await place.open();
    for (const text of ["cafe", "birch hall"]) {
      type(text);
      expect(options()).toEqual([]);
      await waitFor(() => expect(options()).toEqual([expect.stringContaining("Café Opening")]));
    }
    type("");
    expect(options()[0]).toContain(place.empty ?? coming[0].title);
    expect(options().length).toBeGreaterThanOrEqual(100);
  });

  it("takes the first event found on Enter, and nothing before the text's own answer is there", async () => {
    const box = await place.open();
    const before = box.getAttribute("data-value");
    type("gala");
    await waitFor(() => expect(options()).toHaveLength(3));
    waiting = hold();
    type("harvest");
    enter();
    await waitFor(() => expect(eventsApi.list).toHaveBeenLastCalledWith({ search: "harvest", order: "coming" }));
    enter();
    expect(box).toHaveAttribute("data-value", before);
    expect(search()).toBeInTheDocument();
    await release!();
    await waitFor(() => expect(options()).toHaveLength(2));
    enter();
    // New BEO shows the chosen event as a bubble in the list's place.
    await waitFor(() => expect((screen.queryByRole("combobox", { name: box.getAttribute("aria-label")! }) ?? box).getAttribute("data-value")).toBe(place.value(harvest[0])));
    expect(screen.getAllByText(/Harvest lunch/).length).toBeGreaterThan(0);
  });
});

describe("the events chosen on Team Tasks", () => {
  const address = () => new URLSearchParams(screen.getByLabelText("Address").textContent!).get("eventId");
  const tick = (title: RegExp) => fireEvent.click(screen.getByRole("option", { name: title }));

  it("filter the list by an old event found by typing", async () => {
    at("/tasks/all");
    await openList("Event");
    type("very first");
    await waitFor(() => expect(options()).toHaveLength(1));
    tick(/The very first dinner/);
    expect(address()).toBe(oldest.id);
    await waitFor(() => expect(tasksAsked.at(-1)!.get("eventId")).toBe(oldest.id));
    type("");
    expect(options()[0]).toContain("The very first dinner");
  });

  it("are listed with their names, an old and a Canceled one too, and each can be unticked", async () => {
    at(`/tasks/all?eventId=${oldest.id},${canceled.id}`);
    const box = await openList("Event");
    expect(box).toHaveTextContent(/Event.*2/);
    await waitFor(() => expect(options().slice(0, 2)).toEqual([expect.stringContaining("The very first dinner"), expect.stringContaining("Called-off ball")]));
    for (const option of screen.getAllByRole("option").slice(0, 2)) expect(option).toHaveAttribute("aria-selected", "true");
    tick(/The very first dinner/);
    expect(address()).toBe(canceled.id);
    await waitFor(() => expect(options()[0]).toContain("Called-off ball"));
    tick(/Called-off ball/);
    expect(address()).toBeNull();
    expect(options()[0]).toContain(coming[0].title);
    // Canceled events aren't offered.
    expect(options().join()).not.toContain("Called-off ball");
  });

  it("read Another Event when the person can't open them", async () => {
    at(`/tasks/all?eventId=${id(999)}`);
    await openList("Event");
    await waitFor(() => expect(options()[0]).toBe("Another Event"));
    tick(/Another Event/);
    expect(address()).toBeNull();
  });
});

describe("the event of a task on its page", () => {
  it("stays in the list with its name, and another one found by typing takes its place once saved", async () => {
    const box = await editTask();
    expect(box).toHaveTextContent("The very first dinner");
    expect(options().slice(0, 3)).toEqual(["-", expect.stringContaining("The very first dinner"), expect.stringContaining(coming[0].title)]);
    type("cafe");
    await waitFor(() => expect(options()).toHaveLength(1));
    fireEvent.click(screen.getByRole("option", { name: /Café Opening/ }));
    expect(box).toHaveTextContent("Café Opening");
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(saved).toEqual([{ eventId: cafe.id }]));
  });

  it("reads Another Event when the person can't open it, and can be taken off", async () => {
    task = { ...task, eventTitle: null, eventDate: null };
    const box = await editTask();
    expect(box).toHaveTextContent("Another Event");
    expect(options()[1]).toBe("Another Event");
    fireEvent.click(screen.getByRole("option", { name: "-" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(saved).toEqual([{ eventId: null }]));
  });
});
