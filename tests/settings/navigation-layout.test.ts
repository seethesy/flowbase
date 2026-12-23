import { afterEach, describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import { emptyNavHidden, navHides, setNavHidden, setNavShowingAll } from "../../shared/nav-visibility";
import { customNavKeys, customTabPath, mergeNav, moved, navDocOf, navSlug, type NavLayoutDoc } from "../../shared/navigation-layout";
import { navLayoutProblem, navLayoutSchema } from "../../shared/navigation-layout-schema";
import {
  arrangedGroups,
  breadcrumbTrail,
  matchNavigation,
  navigationGroups,
  pageHiddenFrom,
  setNavLayout,
  setNavLayoutPreview,
  visibleGroups,
} from "../../src/app/navigation";
import manifest from "../../shared/generated/live-edit-keys.json";

// The Admin arranges headings and tabs (add, rename, remove,
// reorder) in one navigation document; an Admin's own setting hides
// a heading or tab in their normal view only.

const actor = (role: Actor["role"]): Actor => ({ userId: "40500000-0000-4000-8000-000000000001", role });
const admin = actor("admin");
const known = new Set(manifest.nav);
const removal = { at: "2026-12-01T06:00:00.000Z", by: "admin" };
const sales = navigationGroups.find((group) => group.copyId === "sales")!;
const salesTabs = sales.tabs.filter((tab) => !tab.untabbed).map((tab) => tab.copyId);

afterEach(() => {
  setNavLayout(null);
  setNavLayoutPreview(undefined);
  setNavHidden(emptyNavHidden());
  setNavShowingAll(false);
});

describe("the navigation document", () => {
  it("is the code's navigation with no document, and keeps code tabs added later at the end of their heading", () => {
    expect(mergeNav(navigationGroups, null).map((group) => group.id)).toEqual(navigationGroups.map((group) => group.copyId));
    const doc: NavLayoutDoc = { version: 1, groups: [{ id: "sales", tabs: [{ id: "pricing" }, { id: "overview" }] }] };
    const merged = mergeNav(navigationGroups, doc);
    expect(merged[0].id).toBe("sales");
    expect(merged[0].tabs.map((tab) => tab.id)).toEqual(["pricing", "overview", ...salesTabs.filter((id) => id !== "pricing" && id !== "overview")]);
    // Every other heading follows in code order.
    expect(merged.slice(1).map((group) => group.id)).toEqual(navigationGroups.map((group) => group.copyId).filter((id) => id !== "sales"));
  });

  it("gives a page without a tab one where the document names it, last, first or under another heading", () => {
    const sales = () => visibleGroups(admin).find((group) => group.copyId === "sales")!;
    expect(sales().tabs.map((tab) => tab.copyId)).toEqual(["pipeline", "leads", "proposals", "invoices", "time-tracking"]);
    expect(arrangedGroups().find((group) => group.copyId === "sales")!.pages?.map((tab) => tab.copyId)).toEqual(
      ["overview", "contracts", "payment", "past-events", "network", "analytics", "pricing", "beos"]);
    setNavLayout({ version: 1, groups: [{ id: "sales", tabs: [{ id: "contracts" }] }, { id: "events", tabs: [{ id: "past-events", from: "sales" }] }] });
    expect(sales().tabs.map((tab) => tab.copyId)).toEqual(["contracts", "pipeline", "leads", "proposals", "invoices", "time-tracking"]);
    expect(breadcrumbTrail("/sales/past-events", admin).map((crumb) => crumb.label)).toEqual(["Workspace", "Events", "Past Events"]);
    const pages = arrangedGroups().find((group) => group.copyId === "sales")!.pages?.map((tab) => tab.copyId);
    expect(pages).not.toContain("contracts");
    expect(pages).not.toContain("past-events");
    // The rest still open, without a tab.
    expect(pageHiddenFrom(matchNavigation("/sales/pricing")!, admin)).toBe(false);
  });

  it("adds an Admin's own tab as a blank page, and the heading opens its new first tab", () => {
    const groups = mergeNav(navigationGroups, null);
    const at = groups.findIndex((group) => group.id === "sales");
    const id = navSlug("Vendors notes", groups[at].tabs.map((tab) => tab.id));
    groups[at] = { ...groups[at], tabs: moved([...groups[at].tabs, { id, name: "Vendors notes", custom: true, removed: null }], groups[at].tabs.length, -groups[at].tabs.length) };
    const doc = navDocOf(groups);
    expect(navLayoutSchema.parse(doc)).toEqual(doc);
    expect(navLayoutProblem(doc, known)).toBeNull();
    setNavLayout(doc);
    const shown = visibleGroups(admin).find((group) => group.copyId === "sales")!;
    expect(shown.tabs[0]).toMatchObject({ copyId: "vendors-notes", name: "Vendors notes", to: customTabPath("sales", "vendors-notes"), custom: true });
    expect(matchNavigation("/sales/p/vendors-notes")?.tab.copyId).toBe("vendors-notes");
    expect(breadcrumbTrail("/sales/p/vendors-notes", admin).map((crumb) => crumb.label)).toEqual(["Workspace", "Sales", "Vendors notes"]);
    expect(customNavKeys(doc)).toEqual(["sales.vendors-notes"]);
  });

  it("removes a built-in tab for everyone (its page is Not available) and restores it", () => {
    const doc: NavLayoutDoc = { version: 1, groups: [{ id: "sales", tabs: [{ id: "pricing", removed: removal }] }] };
    setNavLayout(doc);
    expect(visibleGroups(admin).find((group) => group.copyId === "sales")!.tabs.map((tab) => tab.copyId)).not.toContain("pricing");
    expect(arrangedGroups(true).find((group) => group.copyId === "sales")!.tabs.find((tab) => tab.copyId === "pricing")?.removed).toEqual(removal);
    expect(pageHiddenFrom(matchNavigation("/sales/pricing")!, admin)).toBe(true);
    // Live edit shows everything: the page opens there.
    setNavShowingAll(true);
    expect(pageHiddenFrom(matchNavigation("/sales/pricing")!, admin)).toBe(false);
    setNavShowingAll(false);
    setNavLayout({ version: 1, groups: [{ id: "sales", tabs: [{ id: "pricing" }] }] });
    expect(visibleGroups(admin).find((group) => group.copyId === "sales")!.tabs.map((tab) => tab.copyId)).toContain("pricing");
  });

  it("previews a staged change until Save or Cancel", () => {
    setNavLayoutPreview({ version: 1, groups: [{ id: "marketing", tabs: [] }] });
    expect(visibleGroups(admin)[0].copyId).toBe("marketing");
    setNavLayoutPreview(undefined);
    expect(visibleGroups(admin)[0].copyId).toBe("dashboard");
  });

  it("adds a heading of the Admin's own with its first tab (headings too)", () => {
    const doc: NavLayoutDoc = { version: 1, groups: [{ id: "partners", custom: true, name: "Partners", tabs: [{ id: "overview", custom: true, name: "Overview" }] }] };
    expect(navLayoutProblem(doc, known)).toBeNull();
    setNavLayout(doc);
    expect(visibleGroups(admin)[0]).toMatchObject({ copyId: "partners", name: "Partners", custom: true });
    expect(visibleGroups(admin)[0].tabs[0].to).toBe("/partners/p/overview");
  });

  it("refuses unknown built-ins, clashing or unnamed custom entries and duplicates", () => {
    const problem = (groups: NavLayoutDoc["groups"]) => navLayoutProblem({ version: 1, groups }, known);
    expect(problem([{ id: "nowhere", tabs: [] }])).toMatch(/no heading/);
    expect(problem([{ id: "sales", tabs: [{ id: "nowhere" }] }])).toMatch(/no tab/);
    expect(problem([{ id: "sales", custom: true, name: "Sales", tabs: [] }])).toMatch(/already a heading/);
    expect(problem([{ id: "sales", tabs: [{ id: "pricing", custom: true, name: "Pricing" }] }])).toMatch(/already a tab/);
    expect(problem([{ id: "sales", tabs: [] }, { id: "sales", tabs: [] }])).toMatch(/twice/);
    expect(problem([{ id: "partners", custom: true, name: "Partners", tabs: [] }])).toMatch(/at least one tab/);
    expect(navLayoutSchema.safeParse({ version: 1, groups: [{ id: "Bad Id", tabs: [] }] }).success).toBe(false);
  });
});

describe("Admin can hide things from their own normal view", () => {
  it("hides a tab from Admin in normal mode only; other roles are unchanged", () => {
    setNavHidden({ ...emptyNavHidden(), admin: ["marketing.seo"] });
    const marketing = () => visibleGroups(admin).find((group) => group.copyId === "marketing")?.tabs.map((tab) => tab.copyId) ?? [];
    expect(marketing()).not.toContain("seo");
    expect(navHides({ ...emptyNavHidden(), admin: ["marketing.seo"] }, "marketing", "marketing", "seo")).toBe(false);
    setNavShowingAll(true);
    expect(marketing()).toContain("seo");
  });
});
