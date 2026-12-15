import { afterEach, describe, expect, it } from "vitest";
import {
  actorFor,
  activeRoleKeys,
  baseRole,
  roleIn,
  roleKeyOf,
  roleKeysBasedOn,
  roleLabelOf,
  roles,
  setRoles,
  taskManagerRoles,
  type RoleInfo,
} from "../../shared/access";
import { can, eventScope, leadScope } from "../../shared/policy";
import { completeMatrix, defaultMatrix, levelOf, matrixSchema, setPolicyMatrix } from "../../shared/role-permissions";
import { emptyNavHidden, navHides } from "../../shared/nav-visibility";

// Role resolution helpers: a custom role acts as its based-on role.
const custom: RoleInfo[] = [
  { key: "account_rep", label: "Account Rep", builtIn: false, basedOn: "salesperson", sortOrder: 20, archived: false },
  { key: "old_role", label: "Old Role", builtIn: false, basedOn: "staff", sortOrder: 21, archived: true },
];

afterEach(() => {
  setRoles(null);
  setPolicyMatrix(null);
});

describe("stored roles", () => {
  it("starts with the built-in roles only", () => {
    expect(activeRoleKeys()).toEqual([...roles]);
    expect(roleLabelOf("sales_manager")).toBe("Sales Manager");
    expect(baseRole("account_rep")).toBe("part_time_staff");
  });

  it("resolves a custom role through its based-on role, and keeps built-ins", () => {
    setRoles(custom);
    expect(activeRoleKeys()).toEqual([...roles, "account_rep"]);
    expect(baseRole("account_rep")).toBe("salesperson");
    expect(baseRole("kitchen_lead")).toBe("kitchen_lead");
    expect(roleLabelOf("account_rep")).toBe("Account Rep");
    expect(roleIn("account_rep", ["salesperson"])).toBe(true);
    expect(roleIn("old_role", taskManagerRoles)).toBe(false);
    expect(roleKeysBasedOn(["salesperson"])).toContain("account_rep");
    const actor = actorFor("00000000-0000-4000-8000-000000000001", "account_rep");
    expect(actor).toEqual({ userId: "00000000-0000-4000-8000-000000000001", role: "salesperson", roleKey: "account_rep" });
    expect(roleKeyOf(actor)).toBe("account_rep");
    expect(actorFor("00000000-0000-4000-8000-000000000001", "staff")).toEqual({ userId: "00000000-0000-4000-8000-000000000001", role: "staff" });
  });

  it("gives an unknown role no more than the least privileged role", () => {
    expect(baseRole("mystery")).toBe("part_time_staff");
    expect(baseRole(null)).toBe("part_time_staff");
  });

  it("gives a custom role its own matrix row, seeded from its based-on role", () => {
    setRoles(custom);
    const matrix = completeMatrix({ account_rep: { leads: "none" } });
    expect(matrix.account_rep.leads).toBe("none");
    expect(matrix.account_rep.clients).toBe(defaultMatrix.salesperson.clients);
    expect(levelOf(matrix, "account_rep", "events")).toBe(defaultMatrix.salesperson.events);
    setPolicyMatrix(matrix);
    const rep = actorFor("00000000-0000-4000-8000-000000000001", "account_rep");
    expect(leadScope(rep)).toBe("none");
    expect(can(rep, "leads.read")).toBe(false);
    expect(eventScope(rep)).toBe("own");
    expect(can({ userId: rep.userId, role: "salesperson" }, "leads.read")).toBe(true);
    // The API's schema takes the custom row and needs every built-in one.
    expect(matrixSchema.safeParse(matrix).success).toBe(true);
    expect(matrixSchema.safeParse({ account_rep: matrix.account_rep }).success).toBe(false);
  });

  it("keys the sidebar setting by the stored role", () => {
    setRoles(custom);
    const hidden = { ...emptyNavHidden(), account_rep: ["sales"] };
    expect(navHides(hidden, "account_rep", "sales")).toBe(true);
    expect(navHides(hidden, "salesperson", "sales")).toBe(false);
  });
});
