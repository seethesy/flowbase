// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, test, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { TaskTable } from "../../src/features/tasks/task-table";
import type { TaskSummary } from "../../shared/tasks";
import type { EmploymentType } from "../../shared/access";
import { TestAuth } from "../auth-provider";

// The signed-in user of TestAuth.
const me = { id: "38000000-0000-4000-8000-000000000001", name: "Test User" };
const other = { id: "38000000-0000-4000-8000-000000000002", name: "Synthetic Helper" };

const task = (n: number, title: string, assignees: { id: string; name: string }[]) => ({
  id: `4100000${n}-0000-4000-8000-000000000000`, title, type: "none", status: "todo", dueAt: null, dueHasTime: false,
  position: null, eventId: null, eventTitle: null, leadId: null, creator: null, managers: [], assignees, needsApproval: false, notes: "",
}) as unknown as TaskSummary;

const table = (employmentType: EmploymentType) => render(
  <QueryClientProvider client={queryClient}><TestAuth role="admin" employmentType={employmentType}><MemoryRouter>
    <TaskTable copyKey="tasks.dashboard.table" staff={[]} onChanged={() => {}} onError={() => {}}
      tasks={[task(1, "Free task", []), task(2, "My task", [me]), task(3, "Their task", [other])]} />
  </MemoryRouter></TestAuth></QueryClientProvider>);
const actions = (title: string) => within(screen.getByRole("link", { name: title }).closest("tr")!)
  .queryAllByRole("button", { name: /^(Pick Up|Drop|Delete) / }).map((button) => button.getAttribute("aria-label"));

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

test("a free task offers Pick Up, one of yours Drop, someone else's neither, and a manager Delete", () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  table("full_time");
  expect(actions("Free task")).toEqual(["Pick Up Free task", "Delete Free task"]);
  expect(actions("My task")).toEqual(["Drop My task", "Delete My task"]);
  expect(actions("Their task")).toEqual(["Delete Their task"]);
});

test("part-time staff, who can't delete a task, see no trash can", () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  table("part_time");
  expect(actions("Free task")).toEqual(["Pick Up Free task"]);
  expect(actions("My task")).toEqual(["Drop My task"]);
  expect(actions("Their task")).toEqual([]);
});

test("an icon shows its name while the pointer is on it", () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
  table("full_time");
  const drop = screen.getByRole("button", { name: "Drop My task" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.mouseEnter(drop);
  expect(screen.getByRole("tooltip").textContent).toBe("Drop");
  fireEvent.mouseLeave(drop);
  expect(screen.queryByRole("tooltip")).toBeNull();
});
