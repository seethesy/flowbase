import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { DashboardTasks } from "../../shared/home-dashboard";
import type { TaskSummary } from "../../shared/tasks";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { queryClient } from "../../src/app/queryClient";
import { Dashboard } from "../../src/features/home/dashboard";
import { allTasksRows, showsMyTasks } from "../../src/features/home/dashboard-tasks";
import type { LayoutDoc } from "../../shared/layout";
import { TestAuth } from "../auth-provider";

// Ticking a task on the Dashboard. Invented tasks only.
const at = "2026-10-27T14:00:00.000Z";
const task: TaskSummary = {
  id: "7a000000-0000-4000-8000-000000000001", title: "Order ice", type: "none", status: "todo", priority: "normal", needsApproval: false,
  dueAt: null, dueHasTime: false, assignees: [], overseer: [], managers: [], creator: null, eventId: null, eventTitle: null, eventDate: null,
  clientId: null, inventoryItemId: null, beoId: null, sopId: null, position: null, templateItemId: null, checklistDone: 0, checklistTotal: 0,
  completedAt: null, completedBy: null, statusChangedAt: at, createdAt: at, updatedAt: at,
};
const tasks = (status: TaskSummary["status"]): DashboardTasks => ({ myTasks: [{ ...task, status }], allTasks: null, roles: [], hideCompletedTasksAfterDays: 7 });

it("keeps a tick made while the tasks load, and loads them again only once it is saved", async () => {
  const loads: ((answer: DashboardTasks) => void)[] = [];
  let save: () => void = () => {};
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path === "/api/home/dashboard/tasks") return Response.json(await new Promise<DashboardTasks>((resolve) => loads.push(resolve)));
    if (init?.method === "PATCH") {
      await new Promise<void>((resolve) => (save = resolve));
      return Response.json({ ...task, status: "done" });
    }
    return Response.json({ error: { code: "NOT_FOUND", message: "Not in this test.", requestId: "r-1" } }, { status: 404 });
  });
  render(<MemoryRouter><TestAuth><Dashboard /></TestAuth></MemoryRouter>);
  await waitFor(() => expect(loads).toHaveLength(1));
  loads[0](tasks("todo"));
  const box = await screen.findByRole("checkbox", { name: "Complete Order ice" });
  act(() => void queryClient.invalidateQueries({ queryKey: ["home", "dashboard"] }));
  await waitFor(() => expect(loads).toHaveLength(2));

  fireEvent.click(box);
  expect(await screen.findByRole("checkbox", { name: "Reopen Order ice" })).toBeChecked();
  await act(async () => { loads[1](tasks("todo")); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(screen.getByRole("checkbox", { name: "Reopen Order ice" })).toBeChecked();
  expect(loads).toHaveLength(2);

  save();
  await waitFor(() => expect(loads).toHaveLength(3));
  loads[2](tasks("done"));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.getByRole("checkbox", { name: "Reopen Order ice" })).toBeChecked();
});

describe("All Tasks beside My Tasks", () => {
  const mine: TaskSummary = { ...task, assignees: [{ id: "a1000000-0000-4000-8000-000000000001", name: "Sam Rivera" }], dueAt: new Date().toISOString() };
  const other: TaskSummary = { ...task, id: "7a000000-0000-4000-8000-000000000002", title: "Polish glasses" };
  const answer: DashboardTasks = { myTasks: [mine], allTasks: [{ task: mine, assigneeRoles: ["admin"] }, { task: other, assigneeRoles: [] }], roles: ["admin"], hideCompletedTasksAfterDays: 7 };
  const serve = (tasks: DashboardTasks) => vi.mocked(fetch).mockImplementation(async (input) => String(input) === "/api/home/dashboard/tasks"
    ? Response.json(tasks) : Response.json({ error: { code: "NOT_FOUND", message: "Not in this test.", requestId: "r-1" } }, { status: 404 }));

  it("lists a task of mine that is due today once, in My Tasks", async () => {
    queryClient.clear();
    serve(answer);
    render(<MemoryRouter><TestAuth><Dashboard /></TestAuth></MemoryRouter>);
    expect(await screen.findByRole("link", { name: "Polish glasses" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Order ice" })).toHaveLength(1);
    const all = screen.getByRole("heading", { name: /^All Tasks/ });
    expect(all).toHaveTextContent("All Tasks 1");
    expect(within(all.closest("section")!).queryByRole("link", { name: "Order ice" })).toBeNull();
  });
  it("shows a list's first five lines on a phone, with a link to all of them", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: media === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
    queryClient.clear();
    serve({ ...answer, myTasks: Array.from({ length: 7 }, (_, n) => ({ ...mine, id: `7a000000-0000-4000-8000-0000000001${n}0`, title: `Task ${n + 1}` })) });
    render(<MemoryRouter><TestAuth><Dashboard /></TestAuth></MemoryRouter>);
    // The Dashboard's cards are in a carousel: My Tasks is opened first.
    await screen.findByText("Task 5");
    fireEvent.click(screen.getByRole("button", { name: "Open Card 2 of 5: My Tasks 7" }));
    expect(await screen.findByRole("link", { name: "Task 5" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Task 6" })).toBeNull();
    expect(screen.getByRole("link", { name: "View All 7" })).toHaveAttribute("href", "/tasks?mine=true&fromDashboard=1");
    // A list that fits has only its heading's link.
    expect(screen.getAllByRole("link", { name: /^View All \d/ })).toHaveLength(1);
    vi.unstubAllGlobals();
  });
  it("keeps my tasks in All Tasks while My Tasks isn't on the Dashboard, and follows the role filter", () => {
    const titles = (roles: string[], shown: boolean) => allTasksRows(answer, roles, shown).map((row) => row.task.title);
    expect(titles([], true)).toEqual(["Polish glasses"]);
    expect(titles([], false)).toEqual(["Order ice", "Polish glasses"]);
    expect(titles(["admin"], false)).toEqual(["Order ice"]);
    const admin = (more: object) => ({ blocks: [{ id: "my-tasks", kind: "builtin", ...more }] }) as unknown as LayoutDoc;
    const base = { admin: null, own: null, role: "admin", phone: false } as const;
    expect(showsMyTasks(base)).toBe(true);
    expect(showsMyTasks({ ...base, own: { columns: [["all-tasks"]], hidden: ["my-tasks"] } })).toBe(false);
    expect(showsMyTasks({ ...base, admin: admin({ hidden: true }) })).toBe(false);
    expect(showsMyTasks({ ...base, admin: admin({ hidePhone: true }) })).toBe(true);
    expect(showsMyTasks({ ...base, admin: admin({ hidePhone: true }), phone: true })).toBe(false);
  });
});
