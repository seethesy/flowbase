// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Actor, Role } from "../../shared/access";
import {
  guideInputSchema,
  guidePagePermission,
  guideTargets,
  guideUpdateSchema,
  mayReadGuide,
} from "../../shared/help-guides";
import { can } from "../../shared/policy";

// Who reads a help guide, and what a guide may hold.
const actor = (role: Role): Actor => ({ userId: "00000000-0000-4000-8000-000000000001", role });
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const guide = { published: true, roles: [] as string[], path: "/leads" };

describe("help guides", () => {
  it("a guide limited to Sales Manager is read by a Sales Manager and not by Kitchen Staff", () => {
    const salesOnly = { ...guide, roles: ["sales_manager"], path: "/help" };
    expect(mayReadGuide(actor("sales_manager"), salesOnly)).toBe(true);
    expect(mayReadGuide(actor("kitchen_staff"), salesOnly)).toBe(false);
  });

  it("follows the page's own permission and hides drafts from everyone but Admins", () => {
    expect(guidePagePermission("/leads")).toBe("leads.read");
    expect(guidePagePermission("/events/beos")).toBe("beos.read");
    expect(guidePagePermission("/events/overview")).toBe("events.read");
    expect(guidePagePermission("/profile")).toBeUndefined();
    // Developer's pages, at the addresses they had before too.
    for (const path of ["/developer/connections", "/company-settings/connections", "/company-settings/analytics", "/company-settings/imports", "/company-settings/navigation", "/settings/imports/kitchen_inventory"])
      expect(guidePagePermission(path), path).toBe("developer.read");
    expect(guidePagePermission("/company-settings/lists")).toBe("settings.manage");
    expect(guidePagePermission("/company-settings/setup?tab=lists")).toBe("settings.manage");
    expect(mayReadGuide(actor("kitchen_staff"), guide)).toBe(false);
    expect(mayReadGuide(actor("salesperson"), guide)).toBe(true);
    expect(mayReadGuide(actor("salesperson"), { ...guide, published: false })).toBe(false);
    expect(mayReadGuide(actor("admin"), { ...guide, published: false, roles: ["kitchen_staff"] })).toBe(true);
  });

  it("only Admins have help.manage", () => {
    expect(can(actor("admin"), "help.manage")).toBe(true);
    for (const role of ["technical", "sales_manager", "salesperson", "kitchen_lead", "kitchen_staff", "staff", "part_time_staff", "marketing"] as const)
      expect(can(actor(role), "help.manage"), role).toBe(false);
  });

  it("takes a page or one of its sub-tabs, and no other address", () => {
    const input = { title: "Edit a list", area: "Settings", published: true, steps: [{ title: "Open the list", content: doc("In Lists") }] };
    for (const path of ["/events/beos", "/company-settings/setup?tab=lists"]) expect(guideInputSchema.parse({ ...input, path }).path).toBe(path);
    for (const path of ["https://example.com", "/leads?next=/x", "/company-settings/setup?tab=lists&list=x", "/leads?tab="])
      expect(guideInputSchema.safeParse({ ...input, path }).success, path).toBe(false);
  });

  it("keeps each step's target key and page, in order, and refuses a malformed key", () => {
    const input = guideInputSchema.parse({
      title: "Add a lead", area: "Leads", path: "/leads", published: true,
      steps: [
        { title: "Press New lead", content: doc("Top right"), target: { key: "leads.new-lead", path: "/leads" } },
        { title: "Send it", content: doc("From the lead") },
      ],
    });
    expect(input.roles).toEqual([]);
    expect(input.steps.map((step) => step.target)).toEqual([{ key: "leads.new-lead", path: "/leads" }, null]);
    expect(input.steps[1].screenshotId).toBeNull();
    expect(guideInputSchema.safeParse({ ...input, steps: [] }).success).toBe(false);
    expect(guideInputSchema.safeParse({ ...input, steps: [{ ...input.steps[0], target: { key: "New lead", path: "/leads" } }] }).success).toBe(false);
    expect(guideInputSchema.safeParse({ ...input, path: "https://example.com" }).success).toBe(false);
    expect(guideUpdateSchema.safeParse(input).success).toBe(false);
  });

  it("puts every named data-guide key on a screen (docs/features/help-guides.md)", () => {
    const files: Record<string, string> = {
      "leads.new-lead": "src/features/leads/lead-inbox.tsx",
      "proposals.new-proposal": "src/features/sales/new-proposal.tsx",
      "events.new-event": "src/features/events/new-event.tsx",
      "beos.new-beo": "src/features/beo/new-beo.tsx",
      "compensation.add-time": "src/features/staff/compensation/time-card.tsx",
      "compensation.submit-hours": "src/features/staff/compensation/hours.tsx",
      "inventory.start-count": "src/features/inventory/stock-counts.tsx",
      "inventory.new-order-list": "src/features/inventory/purchasing.tsx",
      "kitchen.events": "src/features/kitchen/kitchen-overview.tsx",
      "staff.availability": "src/features/staff/availability.tsx",
    };
    expect(Object.keys(files).sort()).toEqual(Object.keys(guideTargets).sort());
    for (const [key, file] of Object.entries(files))
      expect(readFileSync(file, "utf8"), key).toContain(`data-guide="${key}"`);
    const doc = readFileSync("docs/features/help-guides.md", "utf8");
    for (const key of Object.keys(guideTargets)) expect(doc, key).toContain(`\`${key}\``);
  });

  it("the starter guides migration publishes the five How do I… guides with a step each", () => {
    const sql = readFileSync("drizzle/0171_flow_800_starter_guides.sql", "utf8");
    for (const title of ["Add a lead and send a proposal", "Build a BEO from an event", "Count stock and make an order list",
      "Plan an event''s kitchen menu", "Set my availability"])
      expect(sql).toContain(`'${title}'`);
    for (const key of ["leads.new-lead", "beos.new-beo", "inventory.new-order-list", "kitchen.events", "staff.availability"])
      expect(sql).toContain(`"key": "${key}"`);
  });

  it("the hours guide's steps point at keys the Hours page has", () => {
    const file = readdirSync("drizzle").find((name) => name.endsWith("_hours_guide.sql"))!;
    const keys = [...readFileSync(`drizzle/${file}`, "utf8").matchAll(/"key": "([^"]+)", "path": "([^"]+)"/g)].map((match) => [match[1], match[2]]);
    expect(keys).toEqual([["compensation.add-time", "/compensation/hours"], ["compensation.submit-hours", "/compensation/hours"]]);
  });
});
