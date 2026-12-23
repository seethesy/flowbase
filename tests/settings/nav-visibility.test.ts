import { afterEach, describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import { navHiddenProblem } from "../../shared/nav-visibility-schema";
import {
  emptyNavHidden,
  navHides,
  normalizeNavHidden,
  setNavHidden,
  type NavHidden,
} from "../../shared/nav-visibility";
import { breadcrumbTrail, firstVisiblePage, navigationGroups, visibleGroups } from "../../src/app/navigation";
import { defaultMatrix, setPolicyMatrix, type Matrix } from "../../shared/role-permissions";
import { headingBlocked, tabBlocked, withCell } from "../../src/app/live-edit/nav-visibility-editor";
import manifest from "../../shared/generated/live-edit-keys.json";

// Which roles see each sidebar heading and tab.
const actor = (role: Actor["role"]): Actor => ({ userId: "38000000-0000-4000-8000-000000000001", role });
const admin = actor("admin");
const partTime = actor("part_time_staff");
const headings = (who: Actor) => visibleGroups(who).map((group) => group.name);
const tabs = (who: Actor, heading: string) =>
  visibleGroups(who).find((group) => group.name === heading)?.tabs.map((tab) => tab.name);
const hiding = (keys: string[]): NavHidden => ({ ...emptyNavHidden(), part_time_staff: keys });
const group = (copyId: string) => navigationGroups.find((each) => each.copyId === copyId)!;
const tab = (groupId: string, tabId: string) => group(groupId).tabs.find((each) => each.copyId === tabId)!;

afterEach(() => setNavHidden(emptyNavHidden()));

describe("navigation by role", () => {
  it("hides Sales › Time Tracking for Part-time Staff only", () => {
    expect(tabs(partTime, "Sales")).toEqual(["Time Tracking"]);
    setNavHidden(hiding(["sales.time-tracking"]));
    // That was their only Sales tab, so the heading goes too, though its pages without one still open.
    expect(headings(partTime)).not.toContain("Sales");
    expect(breadcrumbTrail("/sales/network", partTime).map((crumb) => crumb.label)).toEqual(["Workspace", "Sales", "Network"]);
    expect(headings(partTime)).toContain("Events");
    // The breadcrumb's heading link skips a hidden tab.
    expect(breadcrumbTrail("/events/overview", partTime)[1]).toMatchObject({ label: "Events", to: "/events/overview" });
    // Admin and other roles are unchanged.
    expect(tabs(admin, "Sales")).toContain("Time Tracking");
    expect(tabs(actor("staff"), "Sales")).toEqual(["Time Tracking"]);
  });

  it("only narrows: showing a tab a role can't open does nothing", () => {
    setNavHidden(emptyNavHidden());
    expect(tabs(partTime, "Sales")).toEqual(["Time Tracking"]);
    expect(tabBlocked(group("sales"), tab("sales", "leads"), "part_time_staff")).toBe("No access to Leads");
    expect(tabBlocked(group("sales"), tab("sales", "network"), "part_time_staff")).toBeNull();
    expect(tabBlocked(group("sales"), tab("sales", "leads"), "admin")).toBeNull();
    expect(headingBlocked(group("sales"), "part_time_staff")).toBeNull();
    // A tab that is a Software Engineer's alone isn't Admin's to show.
    expect(tabBlocked(group("company-settings"), tab("company-settings", "app-analytics"), "admin")).toBe("This role can't open it");
    expect(tabBlocked(group("company-settings"), tab("company-settings", "app-analytics"), "software_engineer")).toBeNull();
  });

  it("hides a page without a tab by its own key", () => {
    const salesperson = actor("salesperson");
    setNavHidden({ ...emptyNavHidden(), salesperson: ["sales.network", "sales.analytics"] });
    expect(tabs(salesperson, "Sales")).toEqual(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"]);
    expect(breadcrumbTrail("/sales/analytics", salesperson).map((crumb) => crumb.label)).toEqual(["Workspace", "Not available"]);
    expect(breadcrumbTrail("/sales/pricing", salesperson).map((crumb) => crumb.label)).toEqual(["Workspace", "Sales", "Pricing"]);
    // A record page under a hidden Network names no heading or tab.
    expect(breadcrumbTrail("/clients/c-1", salesperson).map((crumb) => crumb.label)).toEqual(["Workspace", "Not available"]);
  });

  it("hides Sales tabs one by one, and all of Sales with the heading", () => {
    const salesperson = actor("salesperson");
    setNavHidden({ ...emptyNavHidden(), salesperson: ["sales.leads", "sales.proposals"] });
    expect(tabs(salesperson, "Sales")).toEqual(["Pipeline", "Invoices", "Time Tracking"]);
    setNavHidden({ ...emptyNavHidden(), salesperson: ["sales"] });
    expect(headings(salesperson)).not.toContain("Sales");
    expect(breadcrumbTrail("/leads/contracts", salesperson).map((crumb) => crumb.label)).toEqual(["Workspace", "Not available"]);
  });

  it("hides Documents › Templates from a role the Documents tab is hidden from", () => {
    expect(tabs(partTime, "Documents")).toEqual(["Overview", "Documents", "Templates", "Notes", "BEOs"]);
    setNavHidden(hiding(["documents.documents"]));
    expect(headings(partTime)).not.toContain("Documents");
    setNavHidden(hiding(["documents.templates"]));
    expect(tabs(partTime, "Documents")).toEqual(["Overview", "Documents", "Notes", "BEOs"]);
    expect(tabs(admin, "Documents")).toEqual(["Overview", "Documents", "Templates", "Notes", "BEOs"]);
  });

  it("starts Staffing with My schedule for everyone, and shows Schedule only to those who may edit it", () => {
    for (const role of ["staff", "part_time_staff", "kitchen_staff", "salesperson"] as const) {
      const staffing = tabs(actor(role), "Staffing");
      expect(staffing?.[0], role).toBe("My schedule");
      expect(staffing, role).not.toContain("Schedule");
    }
    for (const role of ["admin", "sales_manager"] as const)
      expect(tabs(actor(role), "Staffing")?.slice(0, 2), role).toEqual(["My schedule", "Schedule"]);
    expect(tab("staffing", "my-schedule").to).toBe("/staffing/my-schedule");
  });

  it("lands a role on its first visible page when the Dashboard is hidden", () => {
    expect(firstVisiblePage(partTime)).toBe("/");
    setNavHidden(hiding(["dashboard"]));
    expect(firstVisiblePage(partTime)).toBe("/sales/time-tracking");
    expect(firstVisiblePage(admin)).toBe("/");
  });

  it("checks every key is a real heading or tab; Admin may hide one from their normal view", () => {
    const known = new Set(manifest.nav);
    expect(navHiddenProblem({ ...emptyNavHidden(), admin: ["sales"] }, known)).toBeNull();
    expect(navHiddenProblem(hiding(["sales.nowhere"]), known)).toMatch(/no heading or tab/);
    expect(navHiddenProblem(hiding(["sales.network", "sales.time-tracking"]), known)).toBeNull();
    expect(navHides(hiding(["sales"]), "admin", "sales")).toBe(false);
    expect(navHides({ ...emptyNavHidden(), admin: ["sales"] }, "admin", "sales")).toBe(true);
    expect(navHides(hiding(["sales"]), "part_time_staff", "sales", "time-tracking")).toBe(true);
  });

  it("always shows Admin Company settings and its Navigation tab, where the lists are kept", () => {
    const known = new Set(manifest.nav);
    for (const key of ["company-settings", "company-settings.navigation"])
      expect(navHiddenProblem({ ...emptyNavHidden(), admin: [key] }, known), key).toBe("Company settings and its Navigation tab always show to Admin.");
    expect(navHiddenProblem({ ...emptyNavHidden(), admin: ["company-settings.history"], sales_manager: ["company-settings"] }, known)).toBeNull();
    // A list saved with them all the same still leaves Admin the way back.
    setNavHidden({ ...emptyNavHidden(), admin: ["company-settings", "company-settings.navigation", "company-settings.history"], sales_manager: ["company-settings"] });
    expect(tabs(admin, "Company settings")).toContain("Navigation");
    expect(tabs(admin, "Company settings")).not.toContain("History");
    expect(headings(actor("sales_manager"))).not.toContain("Company settings");
  });

  it("changes one cell and keeps lists sorted without duplicates", () => {
    const next = withCell(hiding(["sales.time-tracking"]), "part_time_staff", "sales.network", false);
    expect(next.part_time_staff).toEqual(["sales.network", "sales.time-tracking"]);
    expect(withCell(next, "part_time_staff", "sales.time-tracking", true).part_time_staff).toEqual(["sales.network"]);
    expect(normalizeNavHidden({ part_time_staff: ["b", "a", "b"], admin: ["x"] })).toMatchObject({
      admin: ["x"],
      part_time_staff: ["a", "b"],
    });
  });
});

// Marketing › Content is for everyone signed in, while Overview and
// the other Marketing tabs keep marketing.read.
describe("Marketing › Content for every role", () => {
  afterEach(() => setPolicyMatrix(null));
  it("shows every Marketing tab to Staff, who read Marketing by default", () => {
    expect(tabs(actor("staff"), "Marketing")).toEqual(expect.arrayContaining(["Overview", "Content", "Partners"]));
  });
  it("keeps only Content, with no Overview, for a role whose matrix denies Marketing", () => {
    const matrix = structuredClone(defaultMatrix) as Matrix;
    matrix.staff = { ...matrix.staff, marketing_photos: "none" };
    setPolicyMatrix(matrix);
    expect(tabs(actor("staff"), "Marketing")).toEqual(["Content"]);
    expect(breadcrumbTrail("/marketing", actor("staff")).map((crumb) => crumb.label)).toEqual(["Workspace", "Marketing", "Content"]);
  });
});
