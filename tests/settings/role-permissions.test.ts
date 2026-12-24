// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { adminRoles, builtinRoles, followsAdmin, isAdminRole, roles, type Actor, type Role } from "../../shared/access";
import {
  actions,
  analyticsScope,
  builtInCan,
  can,
  clientScope,
  engineerOnly,
  eventScope,
  leadScope,
  recordScopes,
} from "../../shared/policy";
import {
  areas,
  cardVisibleTo,
  completeMatrix,
  dashboardCards,
  defaultMatrix,
  levelsFor,
  matrixProblem,
  setPolicyMatrix,
  type AreaKey,
  type Level,
  type Matrix,
} from "../../shared/role-permissions";

// Roles and permissions: the matrix against the built-in rules.

const actor = (role: Role): Actor => ({ userId: "26900000-0000-4000-8000-000000000001", role });
const edited = (role: Role, area: AreaKey, level: Level): Matrix => ({
  ...defaultMatrix,
  [role]: { ...defaultMatrix[role], [area]: level },
});
afterEach(() => setPolicyMatrix(null));

describe("the seeded matrix", () => {
  it("answers every action and scope exactly like the built-in rules", () => {
    setPolicyMatrix(defaultMatrix);
    for (const role of roles) {
      for (const action of actions) expect(can(actor(role), action), `${role} ${action}`).toBe(builtInCan(actor(role), action));
      expect(clientScope(actor(role))).toBe(recordScopes[role].client);
      expect(leadScope(actor(role))).toBe(recordScopes[role].lead);
      expect(eventScope(actor(role))).toBe(recordScopes[role].event);
    }
  });

  it("locks Admin and Software Engineer to Write on every area, and offers only levels an area supports", () => {
    for (const area of areas) for (const role of adminRoles) expect(defaultMatrix[role][area.key]).toBe("write");
    expect(matrixProblem(edited("software_engineer", "inventory_bar", "none"))).toMatch(/Software Engineer always has Write/);
    expect(matrixProblem(defaultMatrix)).toBeNull();
    expect(matrixProblem(edited("admin", "inventory_bar", "read"))).toMatch(/Admin always has Write/);
    // Own only where records have an owner; Read only where something can be read.
    expect(matrixProblem(edited("staff", "inventory_bar", "own"))).toMatch(/no Own level/);
    expect(matrixProblem(edited("staff", "settings_users", "read"))).toMatch(/no Read level/);
    expect(levelsFor(areas.find((area) => area.key === "leads")!)).toEqual(["none", "read", "own", "write"]);
    expect(levelsFor(areas.find((area) => area.key === "live_editing")!)).toEqual(["none", "write"]);
  });

  it("completes a partial stored matrix with the seeded levels and ignores stale ones", () => {
    const matrix = completeMatrix({ staff: { inventory_bar: "none", leads: "own" }, admin: { leads: "none" } });
    expect(matrix.staff.inventory_bar).toBe("none");
    // Leads is an owned area, so Own is a valid level there.
    expect(matrix.staff.leads).toBe("own");
    expect(matrix.staff.tasks).toBe(defaultMatrix.staff.tasks);
    expect(matrix.admin.leads).toBe("write");
  });

  it("offers BEOs no Write level, and reads one saved before as Read", () => {
    expect(levelsFor(areas.find((area) => area.key === "beos")!)).toEqual(["none", "read", "own"]);
    const matrix = completeMatrix({ sales_manager: { beos: "write" }, staff: { beos: "none" } });
    expect(matrix.sales_manager.beos).toBe("read");
    expect(matrix.staff.beos).toBe("none");
    expect(matrixProblem(matrix)).toBeNull();
  });
});

describe("a changed matrix", () => {
  it("Completed Tasks starts on for Sales Manager only, and an Admin can switch it either way", () => {
    expect(roles.filter((role) => defaultMatrix[role].completed_tasks !== "none")).toEqual(["admin", "sales_manager", "software_engineer"]);
    setPolicyMatrix(edited("sales_manager", "completed_tasks", "none"));
    expect(can(actor("sales_manager"), "tasks.completed.read")).toBe(false);
    expect(can(actor("sales_manager"), "tasks.read")).toBe(true);
    setPolicyMatrix(edited("technical", "completed_tasks", "read"));
    expect(can(actor("technical"), "tasks.completed.read")).toBe(true);
  });

  it("Analytics starts as everything for Admin and Sales Manager and a salesperson's own leads, and an Admin can change it", () => {
    expect(levelsFor(areas.find((area) => area.key === "analytics")!)).toEqual(["none", "read", "own"]);
    expect(roles.filter((role) => defaultMatrix[role].analytics !== "none")).toEqual(["admin", "sales_manager", "salesperson", "software_engineer"]);
    expect(roles.filter((role) => analyticsScope(actor(role)) === "all")).toEqual(["admin", "sales_manager", "software_engineer"]);
    expect(analyticsScope(actor("salesperson"))).toBe("own");
    setPolicyMatrix(edited("salesperson", "analytics", "read"));
    expect(analyticsScope(actor("salesperson"))).toBe("all");
    setPolicyMatrix(edited("sales_manager", "analytics", "none"));
    expect(can(actor("sales_manager"), "analytics.read")).toBe(false);
  });

  it("Staff Inventory from Read to None removes inventory for Staff only", () => {
    expect(defaultMatrix.staff.inventory_bar).toBe("read");
    setPolicyMatrix(edited("staff", "inventory_bar", "none"));
    for (const action of ["inventory.read", "inventory.count", "inventory.move", "inventory.write"] as const)
      expect(can(actor("staff"), action), action).toBe(false);
    expect(can(actor("kitchen_staff"), "inventory.read")).toBe(true);
    expect(can(actor("admin"), "inventory.read")).toBe(true);
    // Back to Read: the built-in rule again, counting included.
    setPolicyMatrix(edited("staff", "inventory_bar", "read"));
    expect(can(actor("staff"), "inventory.count")).toBe(true);
  });

  it("Read allows viewing but not changing, Write allows both", () => {
    setPolicyMatrix(edited("sales_manager", "clients", "read"));
    expect(can(actor("sales_manager"), "clients.read")).toBe(true);
    expect(can(actor("sales_manager"), "clients.write")).toBe(false);
    expect(clientScope(actor("sales_manager"))).toBe("all");
    setPolicyMatrix(edited("staff", "clients", "write"));
    expect(can(actor("staff"), "clients.read")).toBe(true);
    expect(can(actor("staff"), "clients.write")).toBe(true);
    expect(clientScope(actor("staff"))).toBe("all");
  });

  it("Own limits a role to its own records", () => {
    setPolicyMatrix(edited("sales_manager", "leads", "own"));
    expect(leadScope(actor("sales_manager"))).toBe("own");
    expect(can(actor("sales_manager"), "leads.update")).toBe(true);
    expect(leadScope(actor("technical"))).toBe("all");
    // A role that already works on its own keeps its scope; None hides everything.
    setPolicyMatrix(edited("salesperson", "events", "none"));
    expect(eventScope(actor("salesperson"))).toBe("none");
    expect(can(actor("salesperson"), "events.read")).toBe(false);
    setPolicyMatrix(edited("kitchen_lead", "events", "own"));
    expect(eventScope(actor("kitchen_lead"))).toBe("staffed");
  });

  it("as changed by Staff pay is Admin and Technical until an Admin grants it", () => {
    setPolicyMatrix(defaultMatrix);
    expect(defaultMatrix.technical.staff_pay).toBe("write");
    for (const role of roles) {
      expect(can(actor(role), "staff.pay.read"), role).toBe(isAdminRole(role) || role === "technical");
      expect(can(actor(role), "staff.pay.write"), role).toBe(isAdminRole(role) || role === "technical");
    }
    setPolicyMatrix(edited("sales_manager", "staff_pay", "read"));
    expect(can(actor("sales_manager"), "staff.pay.read")).toBe(true);
    expect(can(actor("sales_manager"), "staff.pay.write")).toBe(false);
    // An Admin can still take pay away from Technical.
    setPolicyMatrix(edited("technical", "staff_pay", "none"));
    expect(can(actor("technical"), "staff.pay.read")).toBe(false);
  });

  it("no level gives another role what is a Software Engineer's alone", () => {
    for (const area of areas)
      expect([...area.read, ...area.write].filter((action) => (engineerOnly as readonly string[]).includes(action)), area.key).toEqual([]);
    const highest = (area: (typeof areas)[number]) => levelsFor(area).at(-1)!;
    setPolicyMatrix(completeMatrix(Object.fromEntries(builtinRoles.map((role) => [role, Object.fromEntries(areas.map((area) => [area.key, highest(area)]))]))));
    for (const role of roles)
      for (const action of engineerOnly) expect(can(actor(role), action), `${role} ${action}`).toBe(role === "software_engineer");
  });

  it("never changes actions outside the areas, and never changes Admin or Software Engineer", () => {
    const everything: Matrix = completeMatrix(
      Object.fromEntries(roles.map((role) => [role, Object.fromEntries(areas.map((area) => [area.key, "none"]))])),
    );
    setPolicyMatrix(everything);
    for (const action of ["auth.read", "search.read", "notifications.read", "time.record", "settings.read"] as const)
      expect(can(actor("part_time_staff"), action), action).toBe(true);
    for (const role of adminRoles)
      for (const action of actions) expect(can(actor(role), action), `${role} ${action}`).toBe(builtInCan(actor(role), action));
    expect(can(actor("technical"), "events.read")).toBe(false);
  });
});

describe("card visibility", () => {
  it("a hidden card is hidden for that role only", () => {
    const hidden = ["sales_manager"] as Role[];
    const visibleTo = roles.filter((role) => !hidden.includes(role));
    expect(cardVisibleTo(defaultMatrix, "sales_manager", "events", visibleTo)).toBe(false);
    expect(cardVisibleTo(defaultMatrix, "technical", "events", visibleTo)).toBe(true);
    expect(cardVisibleTo(defaultMatrix, "sales_manager", "events", undefined)).toBe(true);
  });

  it("a card Admin sees shows to a Software Engineer too, also where the saved list names only Admin", () => {
    expect(cardVisibleTo(defaultMatrix, "software_engineer", "events", ["admin", "staff"])).toBe(true);
    expect(cardVisibleTo(defaultMatrix, "software_engineer", "events", ["staff"])).toBe(false);
    expect(followsAdmin(undefined, "software_engineer")).toBe(true);
    expect(followsAdmin(["admin"], "software_engineer")).toBe(true);
    expect(followsAdmin(["staff"], "software_engineer")).toBe(false);
    expect(followsAdmin(["admin"], "staff")).toBe(false);
  });

  it("hides a card whose source area the role can't read", () => {
    const matrix = edited("staff", "tasks", "none");
    expect(cardVisibleTo(matrix, "staff", "tasks", undefined)).toBe(false);
    expect(cardVisibleTo(matrix, "kitchen_staff", "tasks", undefined)).toBe(true);
    expect(dashboardCards.map((card) => card.key)).toEqual([
      "my-leads",
      "upcoming-events",
      "working-staff",
      "my-tasks",
      "all-tasks",
    ]);
  });
});
