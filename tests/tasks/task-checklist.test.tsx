// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TaskSummary, TaskUpdate } from "../../shared/tasks";
import type { EmploymentType } from "../../shared/access";
import { queryClient } from "../../src/app/queryClient";
import { dismissToast, ToastHost } from "../../src/components/shared";
import { TaskChecklist } from "../../src/features/tasks/task-checklist";
import { checklistDue, checklistRows, taskChips } from "../../src/features/tasks/task-checklist-rows";
import { TestAuth } from "../auth-provider";

// An event's Tasks card as a checklist. Invented data only.
// The signed-in user of TestAuth.
const me = { id: "38000000-0000-4000-8000-000000000001", name: "Test User" };
const ana = { id: "38000000-0000-4000-8000-000000000002", name: "Ana Prado" };
const ben = { id: "38000000-0000-4000-8000-000000000003", name: "Ben Ito" };
const eventId = "e0000000-0000-4000-8000-0000000000a1";
// 10 am in New York on Nov 6, 2026.
const now = new Date("2026-11-06T15:00:00.000Z");

const task = (n: number, title: string, more: Partial<TaskSummary> = {}): TaskSummary => ({
  id: `4100000${n}-0000-4000-8000-000000000000`, title, type: "none", status: "todo", priority: "normal", needsApproval: false,
  dueAt: null, dueHasTime: true, assignees: [], overseer: [], managers: [], creator: null, eventId, eventTitle: "Fall gala", eventDate: "2099-11-12",
  clientId: null, inventoryItemId: null, beoId: null, sopId: null, position: null, templateItemId: null, checklistDone: 0, checklistTotal: 0,
  completedAt: null, completedBy: null, statusChangedAt: "2026-10-28T15:00:00.000Z", createdAt: "2026-10-28T15:00:00.000Z", updatedAt: "2026-10-28T15:00:00.000Z", ...more,
});

describe("the order of the rows", () => {
  it("lists open tasks by due date, soonest first and no date last, and done ones apart, the last finished first", () => {
    const rows = checklistRows([
      task(1, "No date"),
      task(2, "Later", { dueAt: "2026-11-09T15:00:00.000Z" }),
      task(3, "Done first", { status: "done", completedAt: "2026-11-01T15:00:00.000Z", dueAt: "2026-11-01T15:00:00.000Z" }),
      task(4, "Overdue", { dueAt: "2026-11-01T15:00:00.000Z", status: "blocked" }),
      task(5, "No date either"),
      task(6, "Done last", { status: "done", completedAt: "2026-11-03T15:00:00.000Z" }),
    ]);
    expect(rows.open.map((each) => each.title)).toEqual(["Overdue", "Later", "No date", "No date either"]);
    expect(rows.done.map((each) => each.title)).toEqual(["Done last", "Done first"]);
    expect(rows.all.map((each) => each.title)).toEqual(["Done first", "Overdue", "Later", "No date", "No date either", "Done last"]);
  });
});

describe("the chips of a task", () => {
  it("shows the date, the time and the person", () => {
    expect(taskChips(task(1, "Pack", { dueAt: "2026-11-07T15:00:00.000Z", assignees: [ana] }), now))
      .toEqual({ status: null, date: "Nov 7", time: "10:00 AM", overdue: false, person: { name: "Ana Prado", more: 0 } });
    expect(taskChips(task(1, "Pack", { dueAt: "2026-11-07T15:00:00.000Z" }), now, true).date).toBe("Sat, Nov 7");
  });
  it("shows no time for a due with none, which is overdue only once its day ends", () => {
    const due = { dueAt: "2026-11-07T04:59:59.999Z", dueHasTime: false };
    expect(taskChips(task(1, "Pack", due), now)).toMatchObject({ date: "Nov 6", time: null, overdue: false });
    expect(taskChips(task(1, "Pack", due), new Date("2026-11-07T05:00:00.000Z"))).toMatchObject({ date: "Nov 6", time: null, overdue: true });
    expect(checklistDue(due)).toEqual({ date: "2026-11-06", time: null });
  });
  it("names the year only when it isn't this one", () => {
    expect(taskChips(task(1, "Pack", { dueAt: "2027-01-07T15:00:00.000Z" }), now).date).toBe("Jan 7, 2027");
  });
  it("counts the people after the first, and has none for a task with nobody", () => {
    expect(taskChips(task(1, "Pack", { assignees: [ana, ben, me] }), now).person).toEqual({ name: "Ana Prado", more: 2 });
    expect(taskChips(task(1, "Pack"), now)).toEqual({ status: null, date: null, time: null, overdue: false, person: null });
  });
  it("shows a status other than To do and Done, and a done task is never overdue", () => {
    expect((["todo", "in_progress", "blocked", "awaiting_approval", "done"] as const).map((status) => taskChips(task(1, "Pack", { status }), now).status))
      .toEqual([null, "in_progress", "blocked", "awaiting_approval", null]);
    expect(taskChips(task(1, "Pack", { status: "done", dueAt: "2026-11-01T15:00:00.000Z" }), now).overdue).toBe(false);
  });
});

// The card over a server that keeps the tasks and answers as the API does.
let server: TaskSummary[];
let sent: { method: string; path: string; body: Record<string, unknown> }[];
const detail = (row: TaskSummary): Task => ({ ...row, notes: "Use the blue crates", description: "Twelve tables", comments: [], canManage: true,
  checklist: [{ id: eventId, label: "Count them", done: true, doneAt: null, doneBy: null }, { id: ana.id, label: "Fold them", done: false, doneAt: null, doneBy: null }] });
beforeEach(() => {
  dismissToast();
  sent = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (method !== "GET") sent.push({ method, path, body });
    const id = /\/api\/tasks\/([0-9a-f-]{36})/.exec(path)?.[1];
    const row = server.find((each) => each.id === id);
    if (row && method === "PATCH") {
      const { assigneeIds, ...change } = body as TaskUpdate;
      Object.assign(row, change, assigneeIds && { assignees: [me, ana, ben].filter((person) => assigneeIds.includes(person.id)) });
      return Response.json(row);
    }
    if (row) return Response.json(detail(row));
    if (path === "/api/tasks" && method === "POST") return Response.json(detail(task(9, String(body.title))), { status: 201 });
    if (path.endsWith("/archive")) return Response.json({ done: body.ids, skipped: [] });
    if (path.endsWith("/restore")) return Response.json({ done: body.ids, skipped: [] });
    return Response.json([]);
  });
});
const staff = [me, ana, ben].map((person) => ({ ...person, active: true, hasAccount: true, role: "staff" })) as unknown as Parameters<typeof TaskChecklist>[0]["staff"];
const reload = vi.fn();
function Card() {
  const [error, setError] = useState("");
  const { pathname } = useLocation();
  const [, draw] = useState(0);
  // The list on the server is read again after each change here.
  const again = () => { reload(); draw((count) => count + 1); };
  return <>
    <output data-testid="path">{pathname}</output><p role="alert">{error}</p>
    <TaskChecklist eventId={eventId} staff={staff} onNeedStaff={() => undefined} onError={setError}
      list={{ data: server.map((each) => ({ ...each })), hasMore: false, loadingMore: false, loadMore: () => undefined, reload: again }} />
    <button onClick={again}>Read again</button><ToastHost />
  </>;
}
const show = (tasks: TaskSummary[], employmentType: EmploymentType = "full_time") => {
  server = tasks;
  reload.mockClear();
  return render(<QueryClientProvider client={queryClient}><TestAuth role="admin" employmentType={employmentType}><MemoryRouter initialEntries={["/events/x/operations"]}><Card /></MemoryRouter></TestAuth></QueryClientProvider>);
};
const row = (title: string) => screen.getByRole("button", { name: title }).closest("li")!;
const again = () => fireEvent.click(screen.getByRole("button", { name: "Read again" }));

it("ticks a task into the Done fold, which starts closed, and unticks it back", async () => {
  show([task(1, "Pack linens"), task(2, "Load truck")]);
  expect(screen.getByText("0 of 2 Done")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Done ?·/ })).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "Done: Pack linens" }));
  await waitFor(() => expect(server[0].status).toBe("done"));
  again();
  expect(screen.getByText("1 of 2 Done")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pack linens" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Done ?· ?1$/ }));
  expect(screen.getByRole("list", { name: "Done Tasks" })).toContainElement(row("Pack linens"));
  fireEvent.click(screen.getByRole("checkbox", { name: "Done: Pack linens" }));
  await waitFor(() => expect(server[0].status).toBe("todo"));
  again();
  expect(screen.getByRole("list", { name: "Open Tasks" })).toContainElement(row("Pack linens"));
});

it("opens the task over the page, with what it has and nothing for what it hasn't, and gives focus back", async () => {
  show([task(1, "Pack linens", { status: "blocked", assignees: [ana], creator: ben })]);
  const name = screen.getByRole("button", { name: "Pack linens" });
  name.focus();
  fireEvent.click(name);
  const dialog = await screen.findByRole("dialog", { name: "Pack linens" });
  expect(await within(dialog).findByText("Use the blue crates")).toBeInTheDocument();
  expect(within(dialog).getByText("Twelve tables")).toBeInTheDocument();
  expect(within(dialog).getByText("Count them").tagName).toBe("S");
  expect(within(dialog).getByText("Fold them").tagName).not.toBe("S");
  expect(within(dialog).getByText("Blocked")).toBeInTheDocument();
  expect(within(dialog).getByText("Created by Ben Ito on Oct 28, 2026")).toBeInTheDocument();
  expect(within(dialog).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Assignee", "Event", "Notes", "Description", "Checklist"]);
  expect(within(dialog).getByRole("link", { name: "Open Task" })).toHaveAttribute("href", `/tasks/${server[0].id}`);
  expect(screen.getByTestId("path")).toHaveTextContent("/events/x/operations");
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(name).toHaveFocus());
});

it("changes the date, the time and the people from the chips", async () => {
  show([task(1, "Pack linens", { dueAt: "2099-11-06T15:00:00.000Z", assignees: [ana] })]);
  fireEvent.click(screen.getByRole("button", { name: "Due At 10:00 AM, Pack linens" }));
  const editor = await screen.findByRole("dialog", { name: "Due Date and Time, Pack linens" });
  await waitFor(() => expect(within(editor).getByLabelText("Due Time Hour")).toHaveFocus());
  fireEvent.change(within(editor).getByLabelText("Due Date"), { target: { value: "2099-11-08" } });
  fireEvent.click(within(editor).getByRole("button", { name: "Clear Due Time" }));
  fireEvent.click(within(editor).getByRole("button", { name: "Set" }));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ dueAt: "2099-11-09T04:59:59.999Z", dueHasTime: false }));
  again();
  expect(screen.getByRole("button", { name: "Due Nov 8, 2099, Pack linens" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Due At/ })).toBeNull();

  const people = screen.getByRole("combobox", { name: "Assignee, Pack linens" });
  fireEvent.click(people);
  fireEvent.click(screen.getByRole("option", { name: "Ben Ito" }));
  fireEvent.click(screen.getByRole("option", { name: "Ana Prado" }));
  // One save, once the list closes.
  expect(sent).toHaveLength(1);
  fireEvent.click(people);
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ assigneeIds: [ben.id] }));
  expect(sent).toHaveLength(2);
});

it("asks for a date when only a time is set, and clears both", async () => {
  show([task(1, "Pack linens", { dueAt: "2099-11-06T15:00:00.000Z" })]);
  fireEvent.click(screen.getByRole("button", { name: /^Due Nov 6/ }));
  const editor = await screen.findByRole("dialog", { name: "Due Date and Time, Pack linens" });
  fireEvent.change(within(editor).getByLabelText("Due Date"), { target: { value: "" } });
  fireEvent.click(within(editor).getByRole("button", { name: "Set" }));
  expect(within(editor).getByRole("alert")).toHaveTextContent("Pick a date for this time.");
  fireEvent.click(within(editor).getByRole("button", { name: "Clear" }));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ dueAt: null }));
});

it("shows plain chips and no trash can to someone who doesn't manage the task", () => {
  show([task(1, "Pack linens", { dueAt: "2020-11-06T15:00:00.000Z", assignees: [ana, ben] })], "part_time");
  const chips = row("Pack linens");
  expect(within(chips).queryAllByRole("combobox")).toEqual([]);
  expect(within(chips).getAllByRole("button").map((button) => button.textContent)).toEqual(["Pack linens"]);
  expect(chips).toHaveTextContent("Nov 6, 2020");
  expect(chips).toHaveTextContent("Overdue");
  expect(chips).toHaveTextContent("Ana+1");
  expect(chips.querySelectorAll(".task-check-chip--overdue")).toHaveLength(2);
});

it("deletes a row with Undo, and never offers Pick Up or Drop", async () => {
  show([task(1, "Pack linens"), task(2, "Mine", { assignees: [me] })]);
  expect(screen.queryByRole("button", { name: /^(Pick Up|Drop)/ })).toBeNull();
  expect(row("Pack linens")).toHaveTextContent("Needs Delegation");
  fireEvent.click(screen.getByRole("button", { name: "Delete Pack linens" }));
  await screen.findByText("Task deleted");
  expect(sent.at(-1)).toMatchObject({ path: "/api/tasks/archive", body: { ids: [server[0].id] } });
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: "/api/tasks/restore", body: { ids: [server[0].id] } }));
});

it("adds a task to the event with its due and people on Enter, and is ready for the next", async () => {
  show([]);
  const add = screen.getByRole("group", { name: "Add a Task" });
  const name = within(add).getByRole("textbox", { name: "New Task Name" });
  expect(name).toHaveAttribute("placeholder", "Add a task and press Enter");
  fireEvent.keyDown(name, { key: "Enter" });
  expect(sent).toEqual([]);
  fireEvent.click(within(add).getByRole("button", { name: "Time, new task" }));
  const editor = await screen.findByRole("dialog", { name: "Due Date and Time, new task" });
  fireEvent.change(within(editor).getByLabelText("Due Date"), { target: { value: "2099-11-08" } });
  fireEvent.change(within(editor).getByLabelText("Due Time Hour"), { target: { value: "2:30 PM" } });
  fireEvent.click(within(editor).getByRole("button", { name: "Set" }));
  const people = within(add).getByRole("combobox", { name: "Assignee, New Task" });
  fireEvent.click(people);
  fireEvent.click(screen.getByRole("option", { name: "Ana Prado" }));
  fireEvent.click(people);
  expect(add).toHaveTextContent("Nov 8, 20992:30 PM");
  expect(add).toHaveTextContent("Ana");
  fireEvent.change(name, { target: { value: "  Steam cloths " } });
  fireEvent.keyDown(name, { key: "Enter" });
  await waitFor(() => expect(sent).toEqual([{ method: "POST", path: "/api/tasks",
    body: { title: "Steam cloths", eventId, dueAt: "2099-11-08T19:30:00.000Z", dueHasTime: true, assigneeIds: [ana.id], managerIds: [me.id] } }]));
  await waitFor(() => expect(name).toHaveValue(""));
  expect(reload).toHaveBeenCalled();
  expect(add).toHaveTextContent("DueTimeAssignee");
});

it("keeps the name and says why when a task can't be added", async () => {
  show([]);
  vi.mocked(fetch).mockResolvedValue(Response.json({ error: { code: "INVALID_REQUEST", message: "Assign tasks to active staff only.", requestId: eventId } }, { status: 400 }));
  const name = screen.getByRole("textbox", { name: "New Task Name" });
  fireEvent.change(name, { target: { value: "Steam cloths" } });
  fireEvent.keyDown(name, { key: "Enter" });
  await screen.findByText(/^Assign tasks to active staff only\./);
  expect(name).toHaveValue("Steam cloths");
});
