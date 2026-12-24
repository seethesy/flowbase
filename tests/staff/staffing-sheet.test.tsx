import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { SheetEvent, StaffingSheet as Sheet } from "../../shared/schedule";
import { autoGrowHeight } from "../../src/components/shared/auto-grow-textarea";
import { TestAuth } from "../auth-provider";

// The staffing sheet's read-only View; collapsed rows; one person's
// shifts; the auto-growing box's height rule. Invented names only.
const ian = { id: "a1000000-0000-4000-8000-000000000001", name: "Ian Park" };
const john = { id: "a1000000-0000-4000-8000-000000000002", name: "John Reyes" };
const role = (id: string, eventId: string, position: string, person: { assigneeId?: string; personName?: string; name?: string }, time: string, note = "") => ({
  id, eventId, position, assigneeId: person.assigneeId ?? null, personName: person.personName ?? "",
  name: person.name ?? person.personName ?? "", time, note, date: "2026-12-12",
});
const gala: SheetEvent = {
  id: "e1000000-0000-4000-8000-000000000001", title: "Harbor Tech holiday party", date: "2026-12-10", status: "preparation",
  internal: false, phases: ["3PM–5PM Set up", "5PM–9PM Event"], notes: "Passed apps first hour, then stations.\nDress: all black.",
  roles: [
    role("r1000000-0000-4000-8000-000000000001", "e1000000-0000-4000-8000-000000000001", "Captain", { assigneeId: ian.id, name: ian.name }, "3PM–10PM"),
    role("r1000000-0000-4000-8000-000000000002", "e1000000-0000-4000-8000-000000000001", "Server", { personName: "Ian or John" }, "4PM–10PM"),
    role("r1000000-0000-4000-8000-000000000003", "e1000000-0000-4000-8000-000000000001", "Bartender", {}, "4PM–10PM", "float between both bars"),
    role("r1000000-0000-4000-8000-000000000005", "e1000000-0000-4000-8000-000000000001", "Event Production Coordinator", {},
      "3:30PM–10:30PM, may leave early for the next venue"),
  ],
};
const lunch: SheetEvent = {
  id: "e1000000-0000-4000-8000-000000000002", title: "Clinic staff lunch", date: "2026-12-11", status: "preparation",
  internal: false, phases: [], notes: "Two gluten-free plates.",
  roles: [role("r1000000-0000-4000-8000-000000000004", "e1000000-0000-4000-8000-000000000002", "Chef on-site", { assigneeId: john.id, name: john.name }, "10AM–1PM")],
};
const sheet: Sheet = { canEdit: true, staff: [ian, john], events: [gala, lunch], unavailable: [], usualWeeks: [] };

vi.mock("../../src/services/schedule", () => ({ scheduleApi: { sheet: async () => sheet } }));
const { StaffingSheet, personShifts, roleAfter } = await import("../../src/features/staff/staffing-sheet");

describe("View", () => {
  it("shows the sheet with no inputs, notes in full, and records as bubbles", async () => {
    render(<MemoryRouter><TestAuth><StaffingSheet /></TestAuth></MemoryRouter>);
    const table = await screen.findByRole("table", { name: "Staffing Sheet" });
    expect(within(table).queryAllByRole("textbox")).toEqual([]);
    expect(table.querySelectorAll("input, textarea")).toHaveLength(0);
    // Notes in full, phases as plain lines.
    expect(within(table).getByText(/Passed apps first hour/)).toHaveTextContent("Passed apps first hour, then stations. Dress: all black.");
    expect(within(table).getByText("3PM–5PM Set up").tagName).toBe("LI");
    // The event and a person linked to a user open their pages; typed people don't.
    expect(within(table).getByRole("link", { name: gala.title })).toHaveAttribute("href", `/events/${gala.id}`);
    expect(within(table).getByRole("link", { name: ian.name })).toHaveAttribute("href", `/staff/${ian.id}`);
    expect(within(table).getByText("Ian or John").closest("a")).toBeNull();
    expect(within(table).getAllByText("No one yet")[0]).toHaveClass("sheet-no-one");
    expect(within(table).getByText("2 of 4 roles filled")).toBeInTheDocument();
  });
  it("keeps each role's text on one line with the whole text on hover", async () => {
    render(<MemoryRouter><TestAuth><StaffingSheet /></TestAuth></MemoryRouter>);
    const table = await screen.findByRole("table", { name: "Staffing Sheet" });
    const line = table.querySelector<HTMLElement>('[data-role-id="r1000000-0000-4000-8000-000000000005"]')!;
    expect(line.querySelector(".sheet-view-time")).toHaveAttribute("title", "3:30PM–10:30PM, may leave early for the next venue");
    expect(line.querySelector(".sheet-view-position")).toHaveAttribute("title", "Event Production Coordinator");
    // A linked person is a one-line bubble with their name as its title.
    expect(within(table).getByRole("link", { name: ian.name })).toHaveClass("record-bubble--one-line");
    expect(within(table).getByRole("link", { name: ian.name })).toHaveAttribute("title", ian.name);
    expect(within(table).getByText("Ian or John")).toHaveAttribute("title", "Ian or John");
  });
  it("shows a position's note as a line under its role, and nothing for a role without one", async () => {
    render(<MemoryRouter><TestAuth><StaffingSheet /></TestAuth></MemoryRouter>);
    const table = await screen.findByRole("table", { name: "Staffing Sheet" });
    const notes = [...table.querySelectorAll(".sheet-view-note")];
    expect(notes.map((note) => note.textContent)).toEqual(["↳ float between both bars"]);
    expect(notes[0].closest("[data-role-id]")).toHaveAttribute("data-role-id", "r1000000-0000-4000-8000-000000000003");
  });
});

describe("collapsed rows", () => {
  it("collapse to one line with the fill count and phases, open again, and stay collapsed for that person", async () => {
    window.localStorage.clear();
    const { unmount } = render(<MemoryRouter><TestAuth><StaffingSheet /></TestAuth></MemoryRouter>);
    const table = await screen.findByRole("table", { name: "Staffing Sheet" });
    const row = () => table.querySelector<HTMLElement>(`tr[data-event-id="${gala.id}"]`)!;
    expect(row()).not.toHaveAttribute("data-collapsed");
    fireEvent.click(within(row()).getByRole("button", { name: `Collapse ${gala.title}` }));
    // One line: date, the event's bubble, the count (amber: two roles have no one) and the phases.
    expect(row()).toHaveAttribute("data-collapsed");
    expect(row().querySelectorAll("td")).toHaveLength(3);
    expect(within(row()).getByRole("link", { name: gala.title })).toBeInTheDocument();
    expect(within(row()).getByText("2 of 4 filled")).toHaveClass("is-short");
    expect(within(row()).getByText("3PM–5PM Set up · 5PM–9PM Event")).toBeInTheDocument();
    expect(within(row()).queryByText(/Passed apps first hour/)).toBeNull();
    expect(within(row()).queryByText("Captain")).toBeNull();
    // The other row stays open.
    expect(table.querySelector(`tr[data-event-id="${lunch.id}"]`)).not.toHaveAttribute("data-collapsed");
    unmount();
    render(<MemoryRouter><TestAuth><StaffingSheet /></TestAuth></MemoryRouter>);
    const again = await screen.findByRole("table", { name: "Staffing Sheet" });
    const kept = again.querySelector<HTMLElement>(`tr[data-event-id="${gala.id}"]`)!;
    expect(kept).toHaveAttribute("data-collapsed");
    fireEvent.click(within(kept).getByRole("button", { name: `Expand ${gala.title}` }));
    expect(again.querySelector(`tr[data-event-id="${gala.id}"]`)).not.toHaveAttribute("data-collapsed");
    expect(within(again).getByText("2 of 4 roles filled")).toBeInTheDocument();
  });
  it("say Internal for an internal event and show a full count without amber", async () => {
    window.localStorage.clear();
    const internal = { ...lunch, internal: true, phases: ["10AM Drop-off"] };
    sheet.events = [gala, internal];
    try {
      render(<MemoryRouter><TestAuth><StaffingSheet /></TestAuth></MemoryRouter>);
      const table = await screen.findByRole("table", { name: "Staffing Sheet" });
      const row = table.querySelector<HTMLElement>(`tr[data-event-id="${lunch.id}"]`)!;
      fireEvent.click(within(row).getByRole("button", { name: `Collapse ${lunch.title}` }));
      const collapsed = table.querySelector<HTMLElement>(`tr[data-event-id="${lunch.id}"]`)!;
      expect(within(collapsed).getByText("1 of 1 filled")).not.toHaveClass("is-short");
      expect(within(collapsed).getByText("Internal")).toBeInTheDocument();
      expect(within(collapsed).queryByText("10AM Drop-off")).toBeNull();
    } finally {
      sheet.events = [gala, lunch];
    }
  });
});

describe("someone already booked at that time", () => {
  it("says so beside their name, with the other event's name", async () => {
    const busy = { ...gala, roles: gala.roles.map((each, i) => i ? each : { ...each, conflicts: [{
      eventId: lunch.id, eventTitle: lunch.title, shiftKind: "event_day" as const, startsAt: "2026-11-14T21:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z",
    }] }) };
    sheet.events = [busy, lunch];
    try {
      const { queryClient } = await import("../../src/app/queryClient");
      queryClient.clear();
      render(<TestAuth><MemoryRouter><StaffingSheet /></MemoryRouter></TestAuth>);
      const badge = await screen.findByText(`already booked: ${lunch.title}`);
      expect(badge).toHaveAttribute("title", `${lunch.title}, 4:00 PM–6:00 PM`);
      expect(badge.closest("[data-role-id]")).toHaveAttribute("data-role-id", busy.roles[0].id);
      queryClient.clear();
    } finally {
      sheet.events = [gala, lunch];
    }
  });
});

describe("a role's change shown at once", () => {
  const open = gala.roles[2];
  it("shows a picked person by name, a typed one as typed, and a note", () => {
    expect(roleAfter(open, { assigneeId: john.id }, [ian, john])).toMatchObject({ assigneeId: john.id, personName: "", name: john.name });
    expect(roleAfter(open, { person: "Ian or John" }, [ian, john])).toMatchObject({ assigneeId: null, personName: "Ian or John", name: "Ian or John" });
    expect(roleAfter(open, { note: "" }, []).note).toBe("");
    expect(roleAfter(gala.roles[0], { person: "" }, [])).toMatchObject({ assigneeId: null, name: "" });
  });
});

describe("one person's shifts", () => {
  it("keeps only the events where the person has a role, with only their roles", () => {
    const shifts = personShifts([gala, lunch], john);
    expect(shifts.map(({ event }) => event.title)).toEqual([gala.title, lunch.title]);
    // On the gala, John's only role is the typed "Ian or John" one.
    expect(shifts[0].roles.map((item) => item.position)).toEqual(["Server"]);
  });
  it("puts two roles of one event in the same row and counts a typed name", () => {
    const shifts = personShifts([gala, lunch], ian);
    expect(shifts).toHaveLength(1);
    expect(shifts[0].roles.map((item) => [item.position, item.time])).toEqual([["Captain", "3PM–10PM"], ["Server", "4PM–10PM"]]);
  });
});

describe("AutoGrowTextarea's height", () => {
  it("is the text's height, never less than the row's room", () => {
    expect(autoGrowHeight(40, 120)).toBe(120);
    expect(autoGrowHeight(300.2, 120)).toBe(301);
    expect(autoGrowHeight(40, 0)).toBe(40);
  });
});
