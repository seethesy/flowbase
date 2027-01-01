import userEvent from "@testing-library/user-event";
import { render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtinRoleInfos, type Role } from "../../shared/access";
import type { StaffAccess } from "../../shared/users";
import { queryClient } from "../../src/app/queryClient";
import { StaffTab, useAddPeople } from "../../src/features/settings/tabs/staff";
import { TestAuth } from "../auth-provider";

// Company Settings › Staff: one table of everyone who works here, found by name or
// email, with the two forms that add a person.

const person = (n: number, name: string, more: Partial<StaffAccess> = {}): StaffAccess => ({
  id: `38000000-0000-4000-8000-00000000020${n}`, name, email: `${name.split(" ")[0].toLowerCase()}@example.com`, secondaryEmail: null, role: "staff",
  mobile: "2025550101", status: "active", invitedAt: "2026-10-20T00:00:00.000Z", activatedAt: "2026-10-20T00:00:00.000Z", hasAccount: true, ...more,
});
const quinn = person(3, "Quinn Harper", { email: "", role: null, hasAccount: false, activatedAt: null });
let people: StaffAccess[] = [];
beforeEach(() => {
  queryClient.clear();
  people = [person(1, "Casey Crew"), person(2, "Robin Reed", { email: "r.reed@example.test" })];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    if (path.startsWith("/api/roles")) return Response.json(builtinRoleInfos());
    if (path === "/api/admin/users" && init?.method === "POST") {
      const sent = { ...person(4, "Avery Stone"), name: "avery@example.com", ...(JSON.parse(String(init.body)) as object), status: "pending", activatedAt: null } as StaffAccess;
      people = [sent, ...people];
      return Response.json({ ...sent, delivery: "invite" }, { status: 201 });
    }
    if (path === "/api/admin/users") return Response.json(people);
    return Response.json([]);
  });
});
function StaffPage() {
  const { buttons, form } = useAddPeople();
  return <>{buttons}<StaffTab />{form}</>;
}
const open = (role: Role = "admin") => {
  const router = createMemoryRouter([{ path: "*", element: <StaffPage /> }], { initialEntries: ["/company-settings/staff"] });
  render(<TestAuth role={role}><RouterProvider router={router} /></TestAuth>);
};
const names = () => within(screen.getByRole("table")).getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("cell")[0].textContent);

describe("Company Settings › Staff", () => {
  it("finds people by name or email, with no other filter and no Clear", async () => {
    open();
    await waitFor(() => expect(names()).toEqual(["Casey Crew", "Robin Reed"]));
    expect(screen.getByText("2 people")).toBeInTheDocument();
    const row = document.querySelector(".filter-row")!;
    expect(row.querySelectorAll("input, [role=combobox]")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Clear/ })).toBeNull();
    const box = screen.getByRole("textbox", { name: "Search name or email…" });
    await userEvent.type(box, "ROBIN");
    expect(names()).toEqual(["Robin Reed"]);
    await userEvent.clear(box);
    await userEvent.type(box, "casey@");
    expect(names()).toEqual(["Casey Crew"]);
    // Nothing else in the table is searched.
    await userEvent.clear(box);
    await userEvent.type(box, "active");
    expect(screen.getByText("No one matches this search.")).toBeInTheDocument();
  });

  it("lists staff without an account, with no role and nothing to turn off", async () => {
    people = [quinn, ...people];
    open();
    const row = (await screen.findByText("Quinn Harper")).closest("tr")!;
    expect(within(row).getAllByRole("cell").slice(1, 5).map((cell) => cell.textContent)).toEqual(["—", "—", expect.stringContaining("555-0101"), "No Account"]);
    expect(within(row).queryByRole("combobox")).toBeNull();
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("shows an invited person in the table at once", async () => {
    open();
    await screen.findByText("Casey Crew");
    await userEvent.click(screen.getByRole("button", { name: "Invite User" }));
    const form = within(await screen.findByRole("dialog", { name: "Invite User" }));
    await userEvent.type(form.getByLabelText(/^Email/), "avery@example.com");
    await userEvent.type(form.getByLabelText(/^Mobile Number/), "2025550177");
    await userEvent.click(form.getByRole("button", { name: "Send Invite" }));
    await waitFor(() => expect(names()).toEqual(["avery@example.com", "Casey Crew", "Robin Reed"]));
  });

  it("offers both forms only to someone who may manage accounts", async () => {
    open("sales_manager");
    await screen.findByText("Casey Crew");
    expect(screen.queryByRole("button", { name: "Invite User" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create Staff" })).toBeNull();
  });
});
