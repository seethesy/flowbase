import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { NotePlace } from "../../shared/notes";
import type { StaffMember, StaffUpdate } from "../../shared/staff";
import { queryClient } from "../../src/app/queryClient";
import { ApiRequestError } from "../../src/services/core";
import { staffApi } from "../../src/services/staff";

// A person's profile: a header with who they are, then cards that are each
// changed on their own. Invented people only.
const danaId = "a2000000-0000-4000-8000-000000000001";
const viewer = { id: danaId, role: "staff" as Role };
vi.mock("../../src/app/auth", async (original) => ({ ...(await original<object>()), useAuth: () => ({ user: { id: viewer.id, name: "Viewer", role: viewer.role } }) }));
vi.mock("../../src/features/staff/availability", () => ({ AvailabilityCard: () => <p>Usual week</p> }));
vi.mock("../../src/features/staff/completed-tasks", () => ({ CompletedTasksCard: () => <p>Completed Tasks</p> }));
vi.mock("../../src/features/notes/notes-card", () => ({ NotesCard: ({ place }: { place: NotePlace }) => <p>{`Notes of ${place.kind} ${place.key}`}</p> }));
vi.mock("../../src/features/home/notification-settings", () => ({ EmailSettings: () => <p>Email and text choices</p> }));
const { StaffDetail } = await import("../../src/features/staff/staff-profile");

const dana: StaffMember = {
  id: danaId, name: "Dana Fox", email: "dana@example.test", secondaryEmail: null, mobile: "202-555-0141",
  role: "staff", hasAccount: true, status: "active", active: true, positions: ["Server"], notes: null,
  address: "12 Example Lane", employeeId: "0141", drives: true, hasCar: null, smsConsent: false, smsConsentAt: null,
  proposalTitle: "", proposalBio: "", proposalRequest: null, skills: [],
};
let member = dana;
const update = vi.fn(async (_id: string, input: StaffUpdate) => {
  member = { ...member, ...input } as StaffMember;
  return member;
});

async function open(as: Partial<typeof viewer> = {}, person: Partial<StaffMember> = {}) {
  Object.assign(viewer, { id: danaId, role: "staff" }, as);
  member = { ...dana, ...person };
  vi.spyOn(staffApi, "get").mockImplementation(async () => member);
  vi.spyOn(staffApi, "update").mockImplementation(update as never);
  const router = createMemoryRouter([{ path: "/staff/:id", element: <StaffDetail /> }, { path: "/tasks", element: <p>Tasks</p> }], { initialEntries: [`/staff/${danaId}`] });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  await screen.findByRole("heading", { level: 1, name: "Dana Fox" });
  return router;
}
const blocks = { Contact: "staff-facts", Work: "staff-positions" };
const card = (name: keyof typeof blocks) => {
  const block = document.querySelector<HTMLElement>(`[data-block-id="${blocks[name]}"]`)!;
  expect(within(block).getByRole("heading", { name })).toBeInTheDocument();
  return block;
};
const pencils = () => screen.queryAllByRole("button", { name: /^Edit / }).map((button) => button.getAttribute("aria-label"));
const edit = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const admin = { id: "a2000000-0000-4000-8000-000000000009", role: "admin" as Role };

describe("a person's profile", () => {
  beforeEach(() => update.mockClear());

  it("says who they are in the header, and the rest in cards, with no At a glance and no staff ID", async () => {
    await open(admin);
    const header = document.querySelector<HTMLElement>('[data-page-header="staff.detail"]')!;
    expect(header).toHaveTextContent("Staff");
    expect(within(header).getByRole("combobox", { name: "Status" })).toHaveTextContent("Active");
    expect(document.querySelector(".at-a-glance")).toBeNull();
    expect(card("Contact")).toHaveTextContent("(202) 555-0141");
    expect(card("Contact")).toHaveTextContent("dana@example.test");
    for (const text of ["Positions", "Server", "Skills", "Drives"]) expect(card("Work")).toHaveTextContent(text);
    expect(document.body).not.toHaveTextContent("Staff ID");
    edit("Edit Contact");
    expect(document.body).not.toHaveTextContent("Staff ID");
    expect(screen.queryByText("0141")).toBeNull();
  });

  it("turns only the card whose Edit is pressed into a form, and saves only its fields", async () => {
    await open(admin);
    expect(pencils()).toEqual(["Edit Contact", "Edit Work", "Edit Shown on Proposals"]);
    edit("Edit Contact");
    expect(within(card("Contact")).getByRole("textbox", { name: "Phone" })).toHaveValue("202-555-0141");
    expect(within(card("Work")).queryByRole("checkbox")).toBeNull();
    expect(within(card("Work")).queryByRole("combobox")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(1);
    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "202-555-0199" } });
    fireEvent.click(within(card("Contact")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(card("Contact")).toHaveTextContent("(202) 555-0199"));
    expect(update).toHaveBeenCalledTimes(1);
    expect(Object.keys(update.mock.calls[0][1]).sort()).toEqual(["address", "mobile", "name", "secondaryEmail", "smsConsent"]);
    expect(pencils()).toContain("Edit Contact");
  });

  it("asks before another card's Edit discards what is typed, and changes nothing when it stays", async () => {
    await open(admin);
    edit("Edit Contact");
    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "202-555-0199" } });
    edit("Edit Work");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Phone" })).toHaveValue("202-555-0199");
    expect(within(card("Work")).queryByRole("combobox", { name: "Drives" })).toBeNull();
    edit("Edit Work");
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    expect(await within(card("Work")).findByRole("combobox", { name: "Drives" })).toBeInTheDocument();
    expect(card("Contact")).toHaveTextContent("(202) 555-0141");
    expect(update).not.toHaveBeenCalled();
  });

  it("has the person's Notes card for everyone who opens it, outside every card's Edit", async () => {
    await open(admin);
    expect(screen.getByText(`Notes of staff ${danaId}`)).toBeInTheDocument();
    edit("Edit Contact");
    expect(screen.getByText(`Notes of staff ${danaId}`)).toBeInTheDocument();
    cleanup();
    // The person themselves, who may not read what the company notes say.
    await open({}, { notes: null });
    expect(screen.getByText(`Notes of staff ${danaId}`)).toBeInTheDocument();
  });

  it("moves straight to another card when nothing was typed", async () => {
    await open(admin);
    edit("Edit Contact");
    edit("Edit Work");
    expect(await within(card("Work")).findByRole("combobox", { name: "Drives" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Phone" })).toBeNull();
  });

  it("asks before leaving the page with unsaved changes", async () => {
    const router = await open(admin);
    edit("Edit Contact");
    fireEvent.change(screen.getByRole("textbox", { name: "Phone" }), { target: { value: "202-555-0199" } });
    void router.navigate("/tasks");
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/staff/${danaId}`);
  });

  it("gives the person their own fields, with the rest to read and why", async () => {
    await open();
    expect(pencils()).toEqual(["Edit Contact", "Edit Shown on Proposals"]);
    edit("Edit Contact");
    expect(within(card("Contact")).getAllByRole("textbox").map((box) => box.getAttribute("aria-label"))).toEqual(["Phone", "Secondary Email"]);
    expect(card("Contact")).toHaveTextContent("dana@example.testChanged by an Admin");
    expect(card("Contact")).toHaveTextContent("12 Example LaneChanged by an Admin");
    fireEvent.click(within(card("Contact")).getByRole("checkbox", { name: /Text Me Work Updates/ }));
    fireEvent.click(within(card("Contact")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(Object.keys(update.mock.calls[0][1]).sort()).toEqual(["mobile", "secondaryEmail", "smsConsent"]);
  });

  it("shows a colleague without rights the same cards and no Edit", async () => {
    await open({ id: admin.id, role: "part_time_staff" }, { mobile: null, address: null, employeeId: null });
    expect(card("Contact")).toBeInTheDocument();
    expect(card("Work")).toBeInTheDocument();
    expect(pencils()).toEqual([]);
  });

  it("has the notification settings on a person's own profile only, last on the page", async () => {
    await open();
    const last = [...document.querySelectorAll("[data-block-id]")].at(-1)!;
    expect(last).toHaveAttribute("data-block-id", "notification-preferences");
    expect(last).toHaveTextContent("Email and text choices");
    cleanup();
    await open(admin);
    expect(card("Contact")).toBeInTheDocument();
    expect(screen.queryByText("Email and text choices")).toBeNull();
  });

  it("marks the field the server refuses on its card, and keeps what was typed", async () => {
    await open(admin);
    edit("Edit Contact");
    const phone = screen.getByRole("textbox", { name: "Phone" });
    fireEvent.change(phone, { target: { value: "12" } });
    update.mockRejectedValueOnce(Object.assign(new ApiRequestError(400, "INVALID_REQUEST", "Enter a valid phone number."), { body: { field: "mobile" } }));
    fireEvent.click(within(card("Contact")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(card("Contact")).toHaveTextContent("Enter a valid phone number."));
    expect(phone).toHaveAttribute("aria-invalid", "true");
    expect(phone).toHaveValue("12");
  });
});
