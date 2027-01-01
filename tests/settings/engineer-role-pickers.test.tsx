import userEvent from "@testing-library/user-event";
import { render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TestAuth } from "../auth-provider";
import { builtinRoleInfos, builtinRoleLabels, roles, type Role } from "../../shared/access";
import type { StaffAccess } from "../../shared/users";
import { queryClient } from "../../src/app/queryClient";
import { VisibleToChecks } from "../../src/app/live-edit/inspector-tabs";
import { RoleManager } from "../../src/app/role-manager";
import { InviteStaffDrawer, StaffAccessCard } from "../../src/features/settings/users";

// Only a Software Engineer is offered the Software Engineer role, wherever a role
// is picked; everyone else sees it on the people who have it.

const person = (n: number, name: string, role: Role, more: Partial<StaffAccess> = {}): StaffAccess => ({
  id: `38000000-0000-4000-8000-00000000010${n}`, name, email: `person${n}@example.com`, secondaryEmail: null, role, mobile: "2025550101",
  status: "active", invitedAt: "2026-10-20T00:00:00.000Z", activatedAt: "2026-10-20T00:00:00.000Z", hasAccount: true, ...more,
});
const staffer = person(1, "Casey Crew", "staff");
const engineer = person(2, "Robin Reed", "software_engineer");
const invited = person(3, "Avery Invited", "software_engineer", { status: "pending", activatedAt: null });
const names = roles.map((role) => builtinRoleLabels[role]);
const others = names.filter((name) => name !== "Software Engineer");

beforeEach(() => {
  queryClient.clear();
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    if (path.startsWith("/api/roles/holders")) return Response.json([{ id: staffer.id, role: "staff", name: staffer.name }]);
    if (path.startsWith("/api/roles")) return Response.json(builtinRoleInfos());
    if (path.startsWith("/api/admin/users")) return Response.json([staffer, engineer, invited]);
    return Response.json([]);
  });
});
const show = (role: Role, screenShown: React.ReactNode) =>
  render(<TestAuth role={role}><MemoryRouter>{screenShown}</MemoryRouter></TestAuth>);
async function optionsOf(label: string) {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("combobox", { name: label }));
  const offered = within(await screen.findByRole("listbox")).getAllByRole("option").map((option) => option.textContent);
  await user.keyboard("{Escape}");
  return offered;
}

describe.each([["admin", others], ["software_engineer", names]] as const)("signed in as %s", (role, offered) => {
  it("an invite offers the roles they may give", async () => {
    show(role, <InviteStaffDrawer onClose={() => {}} onSent={() => {}} />);
    expect(await optionsOf("Role")).toEqual(offered);
  });

  it("Staff access offers the roles they may give, on the people they may change", async () => {
    show(role, <StaffAccessCard />);
    expect(await optionsOf("Role for Casey Crew")).toEqual(offered);
    const row = (name: string) => within(screen.getByText(name).closest("tr")!);
    const mine = role === "software_engineer" ? 1 : 0;
    for (const one of [engineer, invited]) {
      expect(row(one.name).getAllByText("Software Engineer").length).toBeGreaterThan(0);
      expect(row(one.name).queryAllByRole("combobox")).toHaveLength(mine);
    }
    expect(row("Robin Reed").queryAllByRole("button", { name: "Deactivate" })).toHaveLength(mine);
    expect(row("Avery Invited").queryAllByRole("button", { name: "Revoke Invite" })).toHaveLength(mine);
    expect(row("Avery Invited").getByRole("button", { name: "Resend Invite" })).toBeInTheDocument();
    expect(row("Casey Crew").getByRole("button", { name: "Deactivate" })).toBeInTheDocument();
  });
});

describe("Developer › Roles & Access", () => {
  it("the Roles card shows it built in, with no Rename or Remove, and moves people to every other role", async () => {
    show("software_engineer", <RoleManager onChanged={() => {}} />);
    const row = (await screen.findByRole("cell", { name: "Software Engineer Built-In" })).closest("tr")!;
    expect(within(row).getAllByRole("cell")[1]).toHaveTextContent("Software Engineer");
    expect(within(row).queryAllByRole("button")).toEqual([]);
    const user = userEvent.setup();
    await user.click(within(screen.getByRole("cell", { name: "Staff Built-In" }).closest("tr")!).getByRole("button", { name: "Remove" }));
    expect(await optionsOf("Move to Role")).toEqual(["Choose a role", ...names.filter((name) => name !== "Staff")]);
  });

  it("no new role is based on it", async () => {
    show("software_engineer", <RoleManager onChanged={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add Role" }));
    expect(await optionsOf("Based on")).toEqual(others.filter((name) => name !== "Admin"));
  });
});

it("Visible to keeps a Software Engineer beside Admin, and lets each be set once Admin is off", async () => {
  function Panel() {
    const [visibleTo, setVisibleTo] = useState<string[] | undefined>(["admin", "staff"]);
    return <><VisibleToChecks visibleTo={visibleTo} onChange={setVisibleTo} /><output>{visibleTo?.join() ?? "everyone"}</output></>;
  }
  const user = userEvent.setup();
  render(<Panel />);
  const box = (name: string) => screen.getByRole("checkbox", { name });
  expect(box("Software Engineer")).toBeChecked();
  expect(box("Software Engineer")).toBeDisabled();
  expect(screen.getByText(/^Hidden from /)).not.toHaveTextContent("Software Engineer");
  await user.click(box("Admin"));
  expect(box("Software Engineer")).toBeEnabled();
  await user.click(box("Software Engineer"));
  expect(screen.getByRole("status")).toHaveTextContent(/^staff$/);
  for (const name of others.filter((each) => each !== "Staff")) await user.click(box(name));
  expect(box("Software Engineer")).toBeChecked();
  expect(screen.getByRole("status")).toHaveTextContent("everyone");
});
