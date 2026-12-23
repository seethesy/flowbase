import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { EventRoster, EventShift, StaffSlot } from "../../shared/event-staff";
import { fallbackSettings } from "../../shared/settings";
import { queryClient } from "../../src/app/queryClient";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { dismissToast, ToastHost } from "../../src/components/shared/toast";
import { EventStaffSection } from "../../src/features/events/event-staff";
import { TestAuth } from "../auth-provider";

// The Staffing card against an API that keeps the roster it is sent.
const eventId = "e0000000-0000-4000-8000-000000000883";
const id = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = "2026-11-01T12:00:00.000Z";
const gala = { id: eventId, title: "Fall gala", date: "2026-11-14", updatedAt: now } as FlowEvent;
const jamie = { id: id(91), name: "Jamie Example" };
const casey = { id: id(92), name: "Casey Example" };

const slot = (n: number, values: Partial<StaffSlot>): StaffSlot => ({
  id: id(n), shiftId: id(1), position: "Server", number: null, department: "service", assignee: null, personName: "", time: "", note: "", conflicts: [], ...values,
});
const day = (values: Partial<EventShift>): EventShift => ({
  id: id(1), kind: "event_day", date: "2026-11-14", startTime: "17:00", endTime: "23:00",
  startsAt: "2026-11-14T22:00:00.000Z", endsAt: "2026-11-15T04:00:00.000Z", activities: "", slots: [], ...values,
});
let roster: EventRoster;
let sent: { method: string; path: string; body: Record<string, unknown> }[];
let removed: StaffSlot | null;
const eachSlot = (change: (slot: StaffSlot) => StaffSlot[]) => {
  roster = { ...roster, shifts: roster.shifts.map((shift) => ({ ...shift, slots: shift.slots.flatMap(change) })) };
};

beforeEach(() => {
  queryClient.clear();
  dismissToast();
  sent = [];
  removed = null;
  roster = {
    eventId, productionLead: null, assistantLeads: [], breakdown: [], openSlots: 1, notes: "Doors at 6.", canEdit: true, canNameLeads: true,
    availability: { unavailable: [], usualWeeks: [] },
    shifts: [day({ slots: [slot(11, { assignee: jamie, time: "4PM–11PM" }), slot(12, { position: "Bartender" })] })],
  };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input).replace(`/api/events/${eventId}`, "");
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (path.endsWith("/api/settings")) return Response.json(fallbackSettings);
    if (path === "/api/staff") return Response.json([jamie, casey].map((person) => ({
      ...person, email: "", secondaryEmail: null, mobile: null, role: "part_time_staff", hasAccount: true, status: "active", active: true, positions: [],
      notes: null, address: null, employeeId: null, drives: null, hasCar: null, smsConsent: false, smsConsentAt: null, skills: [],
    })));
    if (path.startsWith("/api/skills")) return Response.json({ skills: [], categories: [], positionSkills: {} });
    if (method === "GET") return Response.json(path === "/roster" ? roster : []);
    sent.push({ method, path, body });
    const role = /roles\/([^/]+)/.exec(path)?.[1];
    if (path === "/staffing/notes") roster = { ...roster, notes: String(body.notes) };
    else if (path.endsWith("/restore")) roster = { ...roster, shifts: roster.shifts.map((shift) => ({ ...shift, slots: [...shift.slots, removed!] })) };
    else if (role && path.endsWith("/archive")) eachSlot((each) => { if (each.id === role) { removed = each; return []; } return [each]; });
    else if (path.includes("/shifts/")) roster = { ...roster, shifts: roster.shifts.filter((shift) => !path.includes(shift.id)) };
    else if (role) eachSlot((each) => [each.id !== role ? each : {
      ...each, ...(body as Partial<StaffSlot>),
      ...("assigneeId" in body && { assignee: [jamie, casey].find((person) => person.id === body.assigneeId) ?? null }),
      ...(body.assigneeId === casey.id && { conflicts: [{ eventId: id(70), eventTitle: "Board brunch", shiftKind: "event_day" as const, startsAt: "2026-11-14T21:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z" }] }),
    }]);
    else return Response.json(roster, { status: 201 });
    return Response.json(roster);
  });
});

const show = () => render(<TestAuth><MemoryRouter><EventStaffSection event={gala} /><ToastHost /><ConfirmHost /></MemoryRouter></TestAuth>);
const row = (n: number) => document.querySelector<HTMLElement>(`li[data-role-id="${id(n)}"]`)!;

describe("the Staffing card", () => {
  it("changes a row where it is, and each change saves on its own", async () => {
    const user = userEvent.setup();
    show();
    expect(await screen.findByText("Every change saves on its own and shows on Staffing › Schedule.")).toBeInTheDocument();
    expect(screen.getByTestId("staffing-filled")).toHaveTextContent("1 of 2 Filled");

    // Nobody yet: Assign lists the people who can work it.
    const person = within(row(12)).getByRole("combobox", { name: "Person" });
    expect(person).toHaveTextContent("Assign");
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path) === "/api/staff")).toBe(true));
    await user.click(person);
    await user.click(await screen.findByRole("option", { name: "Casey Example" }));
    await waitFor(() => expect(screen.getByTestId("staffing-filled")).toHaveTextContent("2 of 2 Filled"));
    expect(sent.at(-1)).toEqual({ method: "PATCH", path: `/staffing/roles/${id(12)}`, body: { assigneeId: casey.id } });
    // Already booked elsewhere at that time: a warning, not a refusal.
    expect(await within(row(12)).findByText("already booked: Board brunch")).toBeInTheDocument();
    expect(within(row(11)).queryByText(/already booked/)).toBeNull();

    await user.click(within(row(11)).getByRole("button", { name: "Note" }));
    const note = await screen.findByRole("dialog", { name: "Note" });
    await user.type(within(note).getByRole("textbox", { name: "Note" }), "Lead server");
    await user.click(within(note).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ note: "Lead server" }));
    expect(await within(row(11)).findByText("Lead server")).toBeInTheDocument();

    // The role's own time as a start and an end.
    await user.click(within(row(11)).getByRole("button", { name: "Shift 4PM–11PM" }));
    const shift = await screen.findByRole("dialog", { name: "Shift" });
    expect(within(shift).getByRole("combobox", { name: "Shift start hour" })).toHaveValue("4");
    await user.clear(within(shift).getByRole("combobox", { name: "Shift start hour" }));
    await user.type(within(shift).getByRole("combobox", { name: "Shift start hour" }), "3");
    await user.click(within(shift).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ time: "3PM–11PM" }));
    expect(await within(row(11)).findByRole("button", { name: "Shift 3PM–11PM" })).toBeInTheDocument();
    // A role with no time of its own shows the day's hours.
    expect(within(row(12)).getByRole("button", { name: "Shift 5PM–11PM" })).toBeInTheDocument();
  });

  it("leaves the shift as it was on Escape", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Shift 4PM–11PM" }));
    const hour = within(await screen.findByRole("dialog", { name: "Shift" })).getByRole("combobox", { name: "Shift start hour" });
    await user.clear(hour);
    await user.type(hour, "3{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Shift" })).toBeNull());
    expect(sent).toEqual([]);
  });

  it("removes a row with its trash can, and Undo brings it back with its person", async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "Remove Server" }));
    await waitFor(() => expect(row(11)).toBeNull());
    expect(await screen.findByRole("status")).toHaveTextContent("Role removed · Server · Jamie Example");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(row(11)).not.toBeNull());
    expect(sent.map((call) => call.path)).toEqual([`/staffing/roles/${id(11)}/archive`, `/staffing/roles/${id(11)}/restore`]);
    expect(within(row(11)).getByRole("combobox", { name: "Person" })).toHaveTextContent("Jamie Example");
  });

  it("saves the Staffing Notes when the box is left", async () => {
    const user = userEvent.setup();
    show();
    await user.type(await screen.findByRole("textbox", { name: "Staffing Notes" }), " Park behind the barn.");
    expect(sent).toEqual([]);
    await user.tab();
    await waitFor(() => expect(sent).toEqual([{ method: "PUT", path: "/staffing/notes", body: { notes: "Doors at 6. Park behind the barn." } }]));
  });

  it("asks before removing a day, and adds a role to the day its row is under", async () => {
    const user = userEvent.setup();
    roster = { ...roster, shifts: [day({ id: id(2), kind: "setup", date: "2026-11-13" }), ...roster.shifts] };
    show();
    const add = (await screen.findAllByRole("form"))[0];
    expect(add).toHaveAccessibleName("Add a role on Fri, Nov 13, 2026");
    await user.click(within(add).getByRole("combobox", { name: "Role" }));
    await user.click(await screen.findByRole("option", { name: "Bartender" }));
    await user.click(within(add).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(sent.at(-1)?.body).toMatchObject({ position: "Bartender", shiftId: id(2) }));
    await user.click(screen.getAllByRole("button", { name: "Remove Day" })[0]);
    const ask = await screen.findByRole("alertdialog", { name: "Remove Fri, Nov 13, 2026 and its roles?" });
    expect(sent).toHaveLength(1);
    await user.click(within(ask).getByRole("button", { name: "Remove Day" }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe(`/shifts/${id(2)}/archive`));
  });

  it("is plain text for someone who can't edit it", async () => {
    roster = { ...roster, canEdit: false, availability: null };
    show();
    expect(await screen.findByText("Jamie Example")).toBeInTheDocument();
    await act(async () => {});
    expect(screen.getByText("No one yet")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Staffing Notes" })).toHaveTextContent("Doors at 6.");
    for (const role of ["textbox", "combobox", "button", "form"]) expect(screen.queryByRole(role)).toBeNull();
  });
});
