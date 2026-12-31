import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it } from "vitest";
import type { TaskSummary } from "../../shared/tasks";
import { keyHistoryEntry } from "../../src/app/back-state";
import { OPEN_CARD_EVENT } from "../../src/app/live-edit/carousel/card-track";
import { Section } from "../../src/components/shared";
import { TaskGroupList } from "../../src/features/tasks/task-group-list";
import { groupTasks } from "../../src/features/tasks/task-groups";
import { TestAuth } from "../auth-provider";

// The groups of a Tasks card on a phone. Invented tasks only.
const now = new Date("2026-12-11T17:00:00.000Z");
const at = "2026-12-01T14:00:00.000Z";
const task = (n: number, more: Partial<TaskSummary>): TaskSummary => ({
  id: `7a000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`, title: `Task ${n}`, type: "none", status: "todo", priority: "normal", needsApproval: false,
  dueAt: null, dueHasTime: false, assignees: [], overseer: [], managers: [], creator: null, eventId: null, eventTitle: null, eventDate: null,
  clientId: null, inventoryItemId: null, beoId: null, sopId: null, position: null, templateItemId: null, checklistDone: 0, checklistTotal: 0,
  completedAt: null, completedBy: null, statusChangedAt: at, createdAt: at, updatedAt: at, ...more,
});
const late = task(1, { dueAt: "2026-12-10T17:00:00.000Z" });
const soon = task(2, { dueAt: "2026-12-11T22:00:00.000Z" });
const undated = task(3, {});
const finished = task(4, { status: "done", dueAt: "2026-12-10T17:00:00.000Z" });
const rows = (tasks: TaskSummary[]) => tasks.map((row) => ({ row, card: <li key={row.id} tabIndex={0}>{row.title}</li> }));
const list = (tasks: TaskSummary[], more: { searching?: boolean; target?: string } = {}) => <MemoryRouter><TestAuth>
  <TaskGroupList rows={rows(tasks)} card="all-tasks" searching={more.searching ?? false} target={more.target ?? null} now={now} />
</TestAuth></MemoryRouter>;
const group = (name: string) => screen.getByRole("button", { name });
const open = (name: string) => group(name).getAttribute("aria-expanded");

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  Element.prototype.scrollIntoView = () => undefined;
});

it("puts each task in the group of its due date, a done one in Done", () => {
  expect(groupTasks(rows([undated, finished, soon, late]), now).map((each) => [each.group, each.rows.map(({ row }) => row.title)]))
    .toEqual([["overdue", ["Task 1"]], ["today", ["Task 2"]], ["upcoming", ["Task 3"]], ["done", ["Task 4"]]]);
});

it("starts with Overdue and Today open, and remembers what the person opened and folded", () => {
  const first = render(list([late, soon, undated, finished]));
  expect(["Overdue 1", "Today 1", "Upcoming 1", "Done 1"].map(open)).toEqual(["true", "true", "false", "false"]);
  expect(screen.queryByText("Task 3")).toBeNull();
  fireEvent.click(group("Upcoming 1"));
  fireEvent.click(group("Overdue 1"));
  expect(screen.getByText("Task 3")).toBeVisible();
  expect(screen.queryByText("Task 1")).toBeNull();
  first.unmount();
  render(list([late, soon, undated, finished]));
  expect(["Overdue 1", "Today 1", "Upcoming 1", "Done 1"].map(open)).toEqual(["false", "true", "true", "false"]);
});

it("opens every group with a match while searching, and goes back to the person's choice after", () => {
  const view = render(list([undated], { searching: true }));
  expect(open("Upcoming 1")).toBe("true");
  view.rerender(list([undated]));
  expect(open("Upcoming 1")).toBe("false");
});

it("opens the group a link's task is folded in, past its first five, and focuses the task", () => {
  const many = Array.from({ length: 8 }, (_, n) => task(10 + n, {}));
  render(list(many, { target: many[7].id }));
  expect(open("Upcoming 8")).toBe("true");
  expect(screen.getByText("Task 17")).toHaveFocus();
  // They can still fold it, and it starts folded next time.
  fireEvent.click(group("Upcoming 8"));
  expect(open("Upcoming 8")).toBe("false");
});

it("opens a folded card around the task a link points to", async () => {
  render(<Section title="All Tasks" collapsible defaultOpen={false}>{list([undated], { target: undated.id })}</Section>);
  await waitFor(() => expect(screen.getByText("Task 3")).toHaveFocus());
  expect(screen.getByRole("button", { name: "Fold All Tasks", expanded: true })).toBeVisible();
});

it("opens the carousel's card around a link's task, and leaves the page as it was left when the person comes back", () => {
  keyHistoryEntry();
  const opened: EventTarget[] = [];
  const note = (event: Event) => opened.push(event.target!);
  document.addEventListener(OPEN_CARD_EVENT, note);
  const first = render(list([late, soon], { target: soon.id }));
  expect(opened).toEqual([screen.getByText("Task 2")]);
  first.unmount();
  render(list([late, soon], { target: soon.id }));
  document.removeEventListener(OPEN_CARD_EVENT, note);
  expect(opened).toHaveLength(1);
  expect(screen.getByText("Task 2")).not.toHaveFocus();
});

it("lists a group's first five tasks, and the rest with Show All", () => {
  const many = Array.from({ length: 8 }, (_, n) => task(10 + n, { dueAt: late.dueAt }));
  render(list(many));
  const cards = within(screen.getByRole("list"));
  expect(cards.getAllByRole("listitem")).toHaveLength(5);
  fireEvent.click(screen.getByRole("button", { name: "Show All 8" }));
  expect(cards.getAllByRole("listitem")).toHaveLength(8);
  expect(screen.queryByRole("button", { name: /Show All/ })).toBeNull();
});
