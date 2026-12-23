import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { businessToday, addLocalDays, formatBusinessDate } from "../../shared/time";
import { NewTaskDrawer } from "../../src/features/tasks/task-form";
import { TestAuth } from "../auth-provider";

// New task's two tabs: Add One (the form) and Add Many (the task review list).
// The endpoints are mocked; invented tasks only.

let sent: { rows: { title: string; dueAt: string | null; notes: string }[] }[];
let closed: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
  sent = [];
  closed = vi.fn();
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path.startsWith("/api/staff")) return Response.json([]);
    if (path.startsWith("/api/tasks/many")) {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ created: [], skipped: [] });
    }
    return Response.json({ rows: [], total: 0 });
  });
});

const mount = () => render(<TestAuth><MemoryRouter><NewTaskDrawer onClose={closed} onCreated={() => {}} /></MemoryRouter></TestAuth>);
const tab = (name: string) => screen.getByRole("radio", { name });
const names = () => screen.getAllByRole<HTMLInputElement>("textbox", { name: "Task" });
const paste = (box: HTMLElement, text: string) => fireEvent.paste(box, { clipboardData: { getData: () => text } });
const due = (task: string) => screen.getByRole("combobox", { name: `Due: ${task}` });
function pick(box: HTMLElement, option: string) {
  fireEvent.click(box);
  fireEvent.click(within(screen.getByRole("listbox")).getByRole("option", { name: new RegExp(`^${option}`) }));
}

describe("New task", () => {
  it("opens on Add One and keeps what each tab holds while switching", () => {
    mount();
    expect(tab("Add One")).toBeChecked();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Call the florist" } });
    fireEvent.click(tab("Add Many"));
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    fireEvent.change(names()[0], { target: { value: "Buy ice" } });
    fireEvent.click(tab("Add One"));
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Call the florist");
    fireEvent.click(tab("Add Many"));
    expect(names().map((box) => box.value)).toEqual(["Buy ice", ""]);
  });

  it("Add Many: Due in For All Rows moves every row but the one given its own, which can go back", () => {
    mount();
    fireEvent.click(tab("Add Many"));
    paste(names()[0], "Buy ice\nPack linens\nSeat plan");
    pick(due("Pack linens"), "No due date");
    pick(within(screen.getByRole("region", { name: "For All Rows" })).getByRole("combobox", { name: "Due" }), "Tomorrow");
    expect(due("Buy ice")).toHaveTextContent("Tomorrow");
    expect(due("Seat plan")).toHaveTextContent("Tomorrow");
    expect(due("Pack linens")).toHaveTextContent("None");
    pick(due("Pack linens"), "Same as all rows");
    expect(due("Pack linens")).toHaveTextContent("Tomorrow");
  });

  it("Add Many: Enter goes on to the blank row, ✕ removes one, and only ticked rows are created", async () => {
    mount();
    fireEvent.click(tab("Add Many"));
    const day = addLocalDays(businessToday(), 40);
    paste(names()[0], `Buy ice\nPack linens\n\n${day}\nSeat plan\nPrint menus`);
    expect(due("Seat plan")).toHaveTextContent(formatBusinessDate(day));
    names()[3].focus();
    fireEvent.keyDown(names()[3], { key: "Enter" });
    expect(names()[4]).toHaveFocus();
    expect(names()[4]).toHaveAttribute("placeholder", "Type a task and press Enter, or paste a list");
    fireEvent.click(screen.getByRole("button", { name: "Remove Pack linens" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Create Buy ice" }));
    expect(screen.getByText("2 ticked")).toBeInTheDocument();
    expect(sent).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Create 2 Tasks" }));
    await waitFor(() => expect(closed).toHaveBeenCalled());
    expect(sent.map((body) => body.rows.map((row) => row.title))).toEqual([["Seat plan", "Print menus"]]);
  });

  it("Add Many: Cancel and ✕ ask before dropping pasted rows", async () => {
    mount();
    fireEvent.click(tab("Add Many"));
    paste(names()[0], "Buy ice\nPack linens");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close dialog" }));
    expect(await screen.findByText("Discard your unsaved changes?")).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
  });
});
