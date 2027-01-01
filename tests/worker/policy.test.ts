// @vitest-environment node
import { expect, it } from "vitest";
import { Hono } from "hono";
import { readFileSync, readdirSync } from "node:fs";
import {
  isAdminRole,
  roles,
  type Actor,
  type Role,
} from "../../shared/access";
import {
  actions,
  can,
  canCountItem,
  canMoveItem,
  clientScope,
  leadScope,
  eventScope,
  taskScope,
  engineerOnly,
  mayOverrideStatus,
  socialLeadScope,
  type Action,
} from "../../shared/policy";
import { createApp } from "../../worker/app";
import { permissionOf, requirePermission, isActorGuard } from "../../worker/auth";
import type { AppEnv } from "../../worker/hono";

const actor = (role: Actor["role"]): Actor => ({
  userId: "38000000-0000-4000-8000-000000000001",
  role,
});
// Columns: Admin, Technical, Sales Manager, Salesperson, Kitchen Lead,
// Kitchen Staff, Staff, Marketing. F = every role but Part Time
// Staff (its seeded levels); absent entries are denied. Part Time
// Staff reads the Staff column, and Software Engineer Admin's, with the actions
// marked E its own.
const expected: Record<Action, string> = {
  "auth.read": "11111111",
  "venues.read": "11111111",
  "events.read": "11111111",
  "inventory.read": "11111111",
  "recipes.read": "11111111",
  "search.read": "11111111",
  "attachments.read": "11111111",
  "time.read": "11111111",
  "time.record": "11111111",
  "staff.read": "11111111",
  "staff.update_self": "11111111",
  "settings.read": "11111111",
  "tasks.read": "11111111",
  "tasks.write": "11111111",
  "sops.read": "11111111",
  // The Contact details and Costs areas.
  "contacts.read": "FFFFFFFF",
  "costs.read": "FFFFFFFF",
  "tasks.delegate": "111F1FF1",
  "tasks.triage": "11101000",
  "tasks.templates": "11101000",
  "tasks.completed.read": "10100000",
  "analytics.read": "10110000",
  "home.kitchen": "10001100",
  "reports.operations.read": "11100000",
  "notifications.read": "11111111",
  "messages.use": "11111111",
  "approvals.read": "11111111",
  "approvals.write": "11111111",
  "settings.manage": "10000000",
  "copy.edit": "10000000",
  "layout.edit": "10000000",
  "clients.read": "11110000",
  "clients.write": "11110000",
  "venues.write": "11110000",
  "events.write": "11110000",
  "events.status": "10010000",
  "events.production_leads": "10100000",
  "leads.read": "11110000",
  "leads.create": "11110000",
  "leads.update": "11110000",
  "leads.convert": "11110000",
  "leads.merge": "11110000",
  "leads.assign": "10000000",
  "bookings.record": "11110000",
  "addendums.record": "11110000",
  "payments.record": "11110000",
  "rentals.write": "11110000",
  "rentals.apply_directly": "10100000",
  "rentals.approve": "10000000",
  "proposals.read": "11110000",
  "proposals.write": "11110000",
  "order_lists.approve": "10000000",
  "order_lists.write": "10001000",
  "users.manage": "10000000",
  "imports.run": "E0000000",
  "help.manage": "10000000",
  "usage.analytics": "E0000000",
  "developer.read": "E0000000",
  "roles.manage": "E0000000",
  "navigation.manage": "E0000000",
  "analytics.targets": "10000000",
  "inventory.sections": "10000000",
  "inventory.write": "11101000",
  "inventory.changes.request": "111FFFFF",
  "recipes.write": "111F11FF",
  "inventory.count": "111111FF",
  "inventory.move": "111111FF",
  "inventory.rentals.move": "111111FF",
  "inventory.ingredients.count": "10001100",
  "inventory.consumables.count": "111FFFFF",
  "attachments.write": "11111000",
  "sops.write": "10101000",
  // Areas of the roles editor that were guarded by other actions.
  "production.read": "11111111",
  "beos.read": "11111111",
  "vendors.read": "11111111",
  "vendors.write": "11101000",
  // Staff pay: an Admin reads and edits it.
  "staff.pay.read": "10000000",
  "staff.pay.write": "10000000",
  // Changing staff roles from the directory: Admin and Technical.
  "staff.roles": "11000000",
  "staff.skills.write": "10000000",
  // Marketing photos: everyone reads, Sales roles and Admin write.
  "marketing.read": "11111111",
  "marketing.write": "11110001",
  // Clients email templates (Admin, Sales Manager).
  "email_templates.manage": "10100000",
};
// Every Admin has live editing, wording and layout (comment).
it("gives every Admin both live-edit permissions", () => {
  expect(can(actor("admin"), "copy.edit")).toBe(true);
  expect(can(actor("admin"), "layout.edit")).toBe(true);
});
it("lets a Software Engineer do everything an Admin can, and the actions that are theirs alone", () => {
  for (const action of actions.filter((each) => can(actor("admin"), each)))
    expect(can(actor("software_engineer"), action), action).toBe(true);
  const alone = actions.filter((action) => roles.filter((role) => can(actor(role), action)).join() === "software_engineer");
  expect([...alone].sort()).toEqual([...engineerOnly].sort());
});
it("accounts for every protected action in the role matrix", () => {
  expect(Object.keys(expected).sort()).toEqual([...actions].sort());
});
for (const [index, role] of roles.entries()) {
  it(`${role} against every protected action`, () => {
    for (const action of actions) {
      const matrix = expected[action];
      const cell = role === "software_engineer" ? matrix[0] : role === "part_time_staff" ? matrix[6] : role === "marketing" ? matrix[7] : matrix[index];
      expect(can(actor(role), action), action).toBe(
        cell === "1" || (cell === "F" && role !== "part_time_staff") || (cell === "E" && role === "software_engineer"),
      );
    }
  });
  it(`${role} scopes records and stock operations`, () => {
    const who = actor(role);
    const all = ["admin", "software_engineer", "technical", "sales_manager"].includes(role);
    const owned = role === "salesperson";
    expect([clientScope(who), leadScope(who), eventScope(who)]).toEqual(
      all ? ["all", "all", "all"] : owned ? ["own", "own", "own"]
        // Marketing reads every event.
        : role === "marketing" ? ["none", "none", "all"] : ["none", "none", "staffed"],
    );
    expect(taskScope(who)).toBe(role === "part_time_staff" ? "own" : "all");
    expect(canCountItem(who, { kind: "consumable", subtype: "ingredient" })).toBe(
      ["admin", "software_engineer", "kitchen_lead", "kitchen_staff"].includes(role),
    );
    expect(canCountItem(who, { kind: "consumable", subtype: "bar" })).toBe(role !== "part_time_staff");
    expect(canMoveItem(who, { kind: "consumable", subtype: "ingredient" })).toBe(
      ["admin", "software_engineer", "technical", "sales_manager", "kitchen_lead"].includes(role),
    );
  });
}
// Whose social leads each built-in role gets on Marketing › Influencers.
const socialLeads: Record<Role, ReturnType<typeof socialLeadScope>> = {
  admin: "all",
  software_engineer: "all",
  technical: "all",
  sales_manager: "all",
  salesperson: "own",
  marketing: "all",
  kitchen_lead: "none",
  kitchen_staff: "none",
  staff: "none",
  part_time_staff: "none",
};
it("gives each role all social leads, its own or none", () => {
  expect(Object.fromEntries(roles.map((role) => [role, socialLeadScope(actor(role))]))).toEqual(socialLeads);
});
it("keeps status overrides on Admin or the assigned salesperson", () => {
  for (const role of roles) {
    const who = actor(role);
    expect(mayOverrideStatus(who, { assignedSalespersonId: who.userId })).toBe(
      isAdminRole(role) || role === "salesperson",
    );
    expect(mayOverrideStatus(who, { assignedSalespersonId: null })).toBe(
      isAdminRole(role),
    );
  }
});
it("denied middleware never invokes a protected handler", async () => {
  for (const role of roles) {
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("actor", actor(role));
      await next();
    });
    let writes = 0;
    app.post("/", requirePermission("users.manage"), (c) => {
      writes++;
      return c.json({ ok: true });
    });
    expect((await app.request("/", { method: "POST" })).status).toBe(
      isAdminRole(role) ? 200 : 403,
    );
    expect(writes).toBe(isAdminRole(role) ? 1 : 0);
  }
});

// Hono stores one entry per middleware and handler. Group each actual endpoint
// with its attached middleware; global sign-in alone cannot satisfy the audit.
function unguarded(app: ReturnType<typeof createApp>) {
  const endpoints = new Map<string, typeof app.routes>();
  for (const route of app.routes) {
    if (
      !route.path.startsWith("/api/") ||
      (route.method === "ALL" && (route.path.endsWith("*") || isActorGuard(route.handler)))
    )
      continue;
    if (
      // The Google OAuth callback is Google's browser redirect: it trusts only
      // the signed state (tests/db/events/google-calendar.test.ts). An old
      // calendar feed address only answers 410 (tests/worker/calendar-gone.test.ts).
      ["/api/health", "/api/auth/config", "/api/google-calendar/callback", "/api/calendar/feed/*"].includes(route.path) ||
      /^\/api\/(ingest|webhooks)\//.test(route.path)
    )
      continue;
    const key = `${route.method} ${route.path}`;
    endpoints.set(key, [...(endpoints.get(key) ?? []), route]);
  }
  return [...endpoints]
    .filter(
      ([, routes]) => !routes.some((route) => permissionOf(route.handler)),
    )
    .map(([key]) => key);
}
it("guards every staff API endpoint through the policy module", () => {
  expect(unguarded(createApp())).toEqual([]);
});
it("detects an unguarded route added beneath an existing signed-in resource", () => {
  const app = createApp();
  app.post("/api/events/unprotected", (c) => c.json({ leaked: true }));
  expect(unguarded(app)).toContain("POST /api/events/unprotected");
});
it("keeps field decisions out of record modules", () => {
  // Record modules sit in area folders.
  const files = readdirSync("worker/records", { recursive: true, encoding: "utf8" });
  expect(files.length).toBeGreaterThan(50);
  for (const file of files.filter((file) => file.endsWith(".ts"))) {
    const source = readFileSync(`worker/records/${file}`, "utf8");
    expect(source, file).not.toMatch(
      /isFtPlus|actor\.role\s*(?:===|!==)|\[.*?\]\.includes\(actor\.role\)/,
    );
  }
});
