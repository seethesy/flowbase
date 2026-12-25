import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { DashboardTasks } from "../../shared/home-dashboard";
import type { TaskSummary } from "../../shared/tasks";
import { queryClient } from "../../src/app/queryClient";
import { Dashboard } from "../../src/features/home/dashboard";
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
