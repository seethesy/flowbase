import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskInput, TaskSummary, TaskUpdate } from "../../shared/tasks";
import { queryClient } from "../../src/app/queryClient";
import { TaskDashboardPage } from "../../src/features/tasks/task-dashboard";
import { TestAuth } from "../auth-provider";

// The Tasks page with a manager chosen, over a made-up server that keeps the tasks
// and answers the whole dashboard and All Tasks for one manager. Invented people and
// tasks only.
const id = (n: number) => `e1790000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// The signed-in user of TestAuth.
const me = { id: "38000000-0000-4000-8000-000000000001", name: "Test User" };
const blair = { id: id(901), name: "Blair Example" };
const casey = { id: id(902), name: "Casey Example" };
const people = [me, blair, casey];
vi.mock("../../src/features/tasks/task-people", () => ({
  useActiveStaff: () => people.map((person) => ({ ...person, active: true, hasAccount: true, role: "admin" })),
}));

const task = (n: number, title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: id(n), title, type: "none", status: "todo", priority: "normal", needsApproval: false, dueAt: null, dueHasTime: true,
  assignees: [], overseer: extra.managers ?? [], managers: [], creator: null, eventId: null, eventTitle: null, eventDate: null, clientId: null,
  inventoryItemId: null, beoId: null, sopId: null, position: null, templateItemId: null, checklistDone: 0, checklistTotal: 0, completedAt: null, completedBy: null,
  statusChangedAt: "2026-11-01T15:00:00.000Z", createdAt: "2026-11-01T15:00:00.000Z", updatedAt: "2026-11-01T15:00:00.000Z", ...extra,
});

let tasks: TaskSummary[];
let gone: Set<string>;
let asked: string[];
// All Tasks for a manager waits for it while it is set.
let waiting: Promise<void> | null;
let fails: boolean;
const named = (ids: readonly string[] = []) => people.filter((person) => ids.includes(person.id));
const section = (shown: (task: TaskSummary) => boolean) => {
  const rows = tasks.filter((each) => !gone.has(each.id) && shown(each));
  return { count: rows.length, tasks: rows.slice(0, 50).map((each) => ({ ...each, dueBucket: "upcoming" })) };
};
const dashboard = () => ({
  all: section(() => true), mine: section((each) => each.assignees.some((person) => person.id === me.id)),
  managing: section((each) => each.managers.some((person) => person.id === me.id)),
  overdue: section(() => false), today: section(() => false), upcoming: section(() => false), overseeing: section(() => false),
  needsDelegation: section((each) => !each.assignees.length && each.status !== "done"),
  needsApproval: section((each) => each.status === "awaiting_approval"),
});
const change = (taskId: string, to: Partial<TaskSummary>) => {
  tasks = tasks.map((each) => (each.id === taskId ? { ...each, ...to } : each));
  return tasks.find((each) => each.id === taskId)!;
};
const whole = (row: TaskSummary) => ({ ...row, description: "", notes: "", checklist: [], comments: [], canManage: true });
beforeEach(() => {
  waiting = null;
  fails = false;
  asked = [];
  gone = new Set();
  tasks = [
    task(1, "Count the chairs", { assignees: [me], managers: [me] }),
    task(2, "Call the florist", { assignees: [casey], managers: [blair] }),
    task(3, "Iron the napkins", { managers: [blair] }),
    task(4, "Find a second van"),
    task(5, "Polish the urns", { assignees: [casey], managers: [blair], needsApproval: true, status: "awaiting_approval" }),
  ];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    const [, , resource, one, action] = url.pathname.split("/");
    if (resource !== "tasks") return Response.json([]);
    const body = init?.body ? JSON.parse(String(init.body)) as unknown : undefined;
    if (!init?.method || init.method === "GET") asked.push(`${url.pathname}${url.search}`);
    if (one === "dashboard" && !action) return Response.json(dashboard());
    if (one === "dashboard") {
      await waiting;
      if (fails) return new Response(null, { status: 500 });
      const manager = url.searchParams.get("managerId");
      return Response.json(section((each) => each.managers.some((person) => person.id === manager)));
    }
    if (one === "archive" || one === "restore") {
      const { ids } = body as { ids: string[] };
      for (const each of ids) if (one === "archive") gone.add(each); else gone.delete(each);
      return Response.json({ done: ids, skipped: [] });
    }
    if (action === "claim") return Response.json(whole(change(one, { assignees: [me] })));
    if (action === "drop") return Response.json(whole(change(one, { assignees: [] })));
    if (init?.method === "PATCH") {
      const { assigneeIds, managerIds, status } = body as TaskUpdate;
      return Response.json(change(one, {
        ...(status ? { status } : {}), ...(assigneeIds ? { assignees: named(assigneeIds) } : {}), ...(managerIds ? { managers: named(managerIds) } : {}),
      }));
    }
    if (!one && init?.method === "POST") {
      const { title, managerIds } = body as TaskInput;
      tasks = [...tasks, task(50, title, { managers: named(managerIds) })];
      return Response.json(whole(tasks.at(-1)!), { status: 201 });
    }
    return Response.json([]);
  });
});

const Address = () => <output aria-label="Address">{useLocation().search}</output>;
const open = async (search = "") => {
  render(<TestAuth role="admin"><QueryClientProvider client={queryClient}>
    <RouterProvider router={createMemoryRouter([{ path: "/tasks", element: <><TaskDashboardPage /><Address /></> }], { initialEntries: [`/tasks${search}`] })} />
  </QueryClientProvider></TestAuth>);
  await within(await screen.findByRole("region", { name: "My Tasks" })).findByRole("link", { name: "Count the chairs" });
};
const card = (name: string) => within(screen.getByRole("region", { name }));
const titles = (name: string) => card(name).queryAllByRole("link").map((link) => link.textContent).filter((text) => text !== "View All");
const manager = () => screen.getByRole("combobox", { name: "Manager" });
const choose = (name: string) => {
  fireEvent.click(manager());
  fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name }));
};
const all = (...expected: string[]) => waitFor(() => expect(titles("All Tasks")).toEqual(expected));
const row = (title: string) => within(card("All Tasks").getByRole("link", { name: title }).closest("tr")!);
const press = (name: string) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
const stillBlair = () => {
  expect(screen.getByLabelText("Address")).toHaveTextContent(`?manager=${blair.id}`);
  expect(manager()).toHaveTextContent(blair.name);
};

it("loads All Tasks alone for a chosen manager, and says nothing about having no tasks meanwhile", async () => {
  await open();
  const others = ["My Tasks", "Managing", "Needs Delegation", "Needs Approval"];
  const before = others.map(titles);
  let answer = () => {};
  waiting = new Promise((resolve) => { answer = resolve; });
  asked = [];
  choose(blair.name);
  await waitFor(() => expect(asked).toEqual([`/api/tasks/dashboard/all?managerId=${blair.id}`]));
  expect(titles("All Tasks")).toEqual([]);
  expect(card("All Tasks").queryByText("No tasks yet.")).toBeNull();
  expect(others.map(titles)).toEqual(before);
  await act(async () => answer());
  await all("Call the florist", "Iron the napkins", "Polish the urns");
  expect(card("All Tasks").getByRole("link", { name: "View All" })).toHaveAttribute("href", `/tasks/all?overseerId=${blair.id}&includeDone=true`);
  expect(others.map(titles)).toEqual(before);
  expect(asked).toHaveLength(1);
  stillBlair();
});

it("doesn't take a manager's earlier answer for the present one after something was done", async () => {
  await open();
  choose(casey.name);
  expect(await card("All Tasks").findByText("No tasks yet.")).toBeVisible();
  choose(blair.name);
  await all("Call the florist", "Iron the napkins", "Polish the urns");
  press("Drop Count the chairs");
  await waitFor(() => expect(titles("My Tasks")).toEqual([]));
  tasks = [...tasks, task(60, "Order the ice", { managers: [casey] })];
  let answer = () => {};
  waiting = new Promise((resolve) => { answer = resolve; });
  choose(casey.name);
  expect(card("All Tasks").queryByText("No tasks yet.")).toBeNull();
  await act(async () => answer());
  await all("Order the ice");
});

describe("with a manager chosen, All Tasks shows at once", () => {
  beforeEach(async () => {
    await open(`?manager=${blair.id}`);
    await all("Call the florist", "Iron the napkins", "Polish the urns");
  });

  it("a new task for them", async () => {
    press("New Task");
    const form = within(await screen.findByRole("dialog", { name: "New Task" }));
    fireEvent.change(form.getByRole("textbox", { name: "Title" }), { target: { value: "Rent the tent" } });
    fireEvent.click(form.getByRole("combobox", { name: "Manager" }));
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: blair.name }));
    fireEvent.click(form.getByRole("button", { name: "Create Task" }));
    await all("Call the florist", "Iron the napkins", "Polish the urns", "Rent the tent");
    expect(row("Rent the tent").getByText(`${me.name}, ${blair.name}`)).toBeVisible();
    stillBlair();
  });

  it("one assigned on Needs Delegation", async () => {
    fireEvent.click(card("Needs Delegation").getByRole("combobox", { name: "Assign Iron the napkins to" }));
    fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: casey.name }));
    fireEvent.click(within(card("Needs Delegation").getByRole("link", { name: "Iron the napkins" }).closest("tr")!).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(row("Iron the napkins").getByText(casey.name)).toBeVisible());
    expect(titles("Needs Delegation")).toEqual(["Find a second van"]);
    stillBlair();
  });

  it.each([["Approve", "Done"], ["Send Back", "In Progress"]])("one answered with %s on Needs Approval", async (answer, status) => {
    press(`${answer} Polish the urns`);
    await waitFor(() => expect(row("Polish the urns").getByText(status)).toBeVisible());
    expect(titles("Needs Approval")).toEqual([]);
    stillBlair();
  });

  it("one picked up, and dropped again", async () => {
    fireEvent.click(row("Iron the napkins").getByRole("button", { name: "Pick Up Iron the napkins" }));
    await waitFor(() => expect(row("Iron the napkins").getByText(me.name)).toBeVisible());
    fireEvent.click(row("Iron the napkins").getByRole("button", { name: "Drop Iron the napkins" }));
    await waitFor(() => expect(row("Iron the napkins").queryByText(me.name)).toBeNull());
    stillBlair();
  });

  it("one marked done", async () => {
    fireEvent.click(row("Call the florist").getByRole("checkbox", { name: "Done: Call the florist" }));
    await waitFor(() => expect(row("Call the florist").getByText("Done")).toBeVisible());
    await all("Call the florist", "Iron the napkins", "Polish the urns");
    stillBlair();
  });

  it("one deleted, and brought back with Undo", async () => {
    fireEvent.click(row("Call the florist").getByRole("button", { name: "Delete Call the florist" }));
    await all("Iron the napkins", "Polish the urns");
    fireEvent.click(await screen.findByRole("button", { name: "Undo (Ctrl+Z)" }));
    await all("Call the florist", "Iron the napkins", "Polish the urns");
    expect(screen.queryByRole("button", { name: "Undo (Ctrl+Z)" })).toBeNull();
    stillBlair();
  });
});

it("shows the page with All Tasks empty for an address whose manager names nobody", async () => {
  await open("?manager=nobody");
  expect(await card("All Tasks").findByText("No tasks yet.")).toBeVisible();
  expect(asked).toContain("/api/tasks/dashboard/all?managerId=nobody");
  expect(card("All Tasks").queryByRole("link", { name: "View All" })).toBeNull();
  expect(titles("Managing")).toEqual(["Count the chairs"]);
  expect(card("All Tasks").getByRole("button", { name: "New Task" })).toBeVisible();
});

it("says so on the card when All Tasks couldn't be loaded for a manager", async () => {
  fails = true;
  await open(`?manager=${blair.id}`);
  expect(await card("All Tasks").findByRole("alert")).toHaveTextContent("The request failed (500).");
  expect(card("All Tasks").queryByText("No tasks yet.")).toBeNull();
  expect(titles("My Tasks")).toEqual(["Count the chairs"]);
});
