import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { completedOn, periodStarts, recentIn, type CompletedTasks } from "../../shared/completed-tasks";
import { queryClient } from "../../src/app/queryClient";
import { CompletedTasksCard } from "../../src/features/staff/completed-tasks";
import { staffApi } from "../../src/services/staff";
import { TestAuth } from "../auth-provider";

// The Completed Tasks card on a staff page. Invented people and tasks only.
const person = "c1009000-0000-4000-8000-000000000001";
const event = { kind: "event", id: "c1009000-0000-4000-8000-0000000000e1", title: "Juniper Gala" } as const;
const some: CompletedTasks = {
  counts: { week: 1, month: 2, all: 1480 },
  since: { week: "2026-12-21T05:00:00.000Z", month: "2026-12-01T05:00:00.000Z" },
  recent: [
    { id: "t1", title: "Order linens", completedAt: "2026-12-21T14:40:00.000Z", record: event },
    { id: "t2", title: "Count chafers", completedAt: "2026-12-19T14:40:00.000Z", record: null },
    { id: "t3", title: "Book the van", completedAt: "2026-11-30T14:40:00.000Z", record: null },
  ],
};
afterEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});
const show = (tasks: CompletedTasks) => {
  vi.spyOn(staffApi, "completedTasks").mockResolvedValue(tasks);
  render(<QueryClientProvider client={queryClient}><TestAuth><MemoryRouter><CompletedTasksCard id={person} /></MemoryRouter></TestAuth></QueryClientProvider>);
};
const listed = () => within(screen.getByRole("list", { name: "Completed tasks" })).getAllByRole("listitem").map((row) => row.textContent);

it("starts the week on Monday and the month on the 1st, at midnight in New York", () => {
  // Sunday evening in New York, already Monday in UTC.
  expect(periodStarts(new Date("2026-12-21T02:00:00Z"))).toEqual({ week: new Date("2026-12-14T05:00:00Z"), month: new Date("2026-12-01T05:00:00Z") });
  expect(periodStarts(new Date("2026-12-21T06:00:00Z")).week).toEqual(new Date("2026-12-21T05:00:00Z"));
  // A week that starts the month before, across the change to summer time.
  expect(periodStarts(new Date("2026-04-01T16:00:00Z"))).toEqual({ week: new Date("2026-03-30T04:00:00Z"), month: new Date("2026-04-01T04:00:00Z") });
  expect(periodStarts(new Date("2026-03-10T16:00:00Z")).month).toEqual(new Date("2026-03-01T05:00:00Z"));
});

it("says when a task was finished", () => {
  const now = new Date("2026-12-22T17:00:00Z");
  expect(completedOn("2026-12-22T14:40:00Z", now)).toBe("Today, 9:40 AM");
  expect(completedOn("2026-12-21T14:40:00Z", now)).toBe("Mon, Dec 21");
  expect(completedOn("2025-12-31T14:40:00Z", now)).toBe("Wed, Dec 31, 2025");
});

it("keeps a task with no finishing time to All Time", () => {
  const tasks = { ...some, recent: [{ ...some.recent[0], completedAt: null }] };
  expect(recentIn(tasks, "month")).toEqual([]);
  expect(recentIn(tasks, "all")).toHaveLength(1);
});

it("opens on This Month, and the switch picks what the list shows", async () => {
  const user = userEvent.setup();
  show(some);
  await screen.findByRole("list", { name: "Completed tasks" });
  expect(screen.getByRole("radio", { name: "This Month" })).toBeChecked();
  expect(within(screen.getByRole("list", { name: "Completed tasks counted" })).getAllByRole("listitem").map((count) => count.textContent)).toEqual(["This Week1", "This Month2", "All Time1,480"]);
  expect(listed()).toEqual([expect.stringContaining("Order linens"), expect.stringContaining("Count chafers")]);
  expect(screen.getByRole("link", { name: /Juniper Gala/ })).toHaveAttribute("href", `/events/${event.id}`);
  await user.click(screen.getByRole("radio", { name: "This Week" }));
  expect(listed()).toEqual([expect.stringContaining("Order linens")]);
  await user.click(screen.getByRole("radio", { name: "All Time" }));
  expect(listed()).toHaveLength(3);
  expect(screen.getByRole("link", { name: "View All 1,480 in Tasks" })).toHaveAttribute("href", `/tasks/all?assigneeId=${person}&status=done`);
});

it("says a period is empty, with no link when nothing was ever finished", async () => {
  show({ ...some, counts: { week: 0, month: 0, all: 0 }, recent: [] });
  expect(await screen.findByText("No completed tasks in this period.")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});
