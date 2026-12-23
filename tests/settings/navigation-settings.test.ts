import { afterEach, describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import { emptyNavHidden, setNavHidden } from "../../shared/nav-visibility";
import { navIconNames } from "../../shared/nav-icon-names";
import { mergeNav, navDocOf, type NavLayoutDoc } from "../../shared/navigation-layout";
import { navLayoutProblem, navLayoutSchema } from "../../shared/navigation-layout-schema";
import { defaultGroupIcon, groupIcon, navIcons, tabIcon } from "../../src/app/nav-icons";
import { breadcrumbTrail, matchNavigation, navigationGroups, setNavLayout, visibleGroups } from "../../src/app/navigation";
import { keyOf } from "../../src/app/live-edit/nav-visibility-editor";
import manifest from "../../shared/generated/live-edit-keys.json";

// Company settings › Navigation moves a built-in tab under another heading
// (its page, wording and "Who sees this" key stay its own), and gives
// headings and tabs icons from one library.

const actor = (role: Actor["role"]): Actor => ({ userId: "53900000-0000-4000-8000-000000000001", role });
const admin = actor("admin");
const sales = actor("salesperson");
const known = new Set(manifest.nav);
const tabsOf = (copyId: string) => visibleGroups(admin).find((group) => group.copyId === copyId)?.tabs.map((tab) => tab.copyId) ?? [];
// Pricing moved from Sales to Events (the doc the Settings page saves).
const movedDoc: NavLayoutDoc = { version: 1, groups: [{ id: "events", tabs: [{ id: "pricing", from: "sales", icon: "receipt" }] }] };

afterEach(() => {
  setNavLayout(null);
  setNavHidden(emptyNavHidden());
});

describe("moving a tab under another heading", () => {
  it("is a valid document that puts Pricing under Events and takes it out of Sales", () => {
    expect(navLayoutSchema.parse(movedDoc)).toEqual(movedDoc);
    expect(navLayoutProblem(movedDoc, known)).toBeNull();
    setNavLayout(movedDoc);
    expect(tabsOf("events")[0]).toBe("pricing");
    expect(tabsOf("sales")).not.toContain("pricing");
    // Its page keeps its address; the breadcrumb follows the heading it sits under.
    expect(matchNavigation("/sales/pricing")?.group.copyId).toBe("events");
    expect(breadcrumbTrail("/sales/pricing", admin).map((crumb) => crumb.label)).toEqual(["Workspace", "Events", "Pricing"]);
  });

  it("round-trips through the editor's arrangement, and moving it home drops `from`", () => {
    const merged = mergeNav(navigationGroups, movedDoc);
    expect(merged.find((group) => group.id === "events")!.tabs[0]).toMatchObject({ id: "pricing", from: "sales", icon: "receipt" });
    expect(navDocOf(merged).groups.find((group) => group.id === "events")!.tabs[0]).toEqual({ id: "pricing", from: "sales", icon: "receipt" });
    const home: NavLayoutDoc = { version: 1, groups: [{ id: "sales", tabs: [{ id: "pricing", from: "sales" }] }] };
    expect(mergeNav(navigationGroups, home).find((group) => group.id === "sales")!.tabs[0]).toEqual({ id: "pricing", custom: false, removed: null });
  });

  it("keeps a tab in one place: the first heading that lists it wins, the document with both is refused", () => {
    const twice: NavLayoutDoc = { version: 1, groups: [{ id: "events", tabs: [{ id: "pricing", from: "sales" }] }, { id: "sales", tabs: [{ id: "pricing" }] }] };
    expect(navLayoutProblem(twice, known)).toMatch(/twice/);
    const merged = mergeNav(navigationGroups, twice);
    expect(merged.flatMap((group) => group.tabs.filter((tab) => tab.id === "pricing" && (tab.from ?? group.id) === "sales"))).toHaveLength(1);
  });

  it("refuses a move of an unknown tab, or of a new (custom) tab", () => {
    expect(navLayoutProblem({ version: 1, groups: [{ id: "events", tabs: [{ id: "nowhere", from: "sales" }] }] }, known)).toMatch(/no tab/);
    expect(navLayoutProblem({ version: 1, groups: [{ id: "events", tabs: [{ id: "notes2", custom: true, name: "N", from: "sales" }] }] }, known)).toMatch(/new tab/);
  });
});

describe("who sees a moved tab", () => {
  it("keeps its own key: hiding sales.pricing from Sales hides it under Events too", () => {
    setNavLayout(movedDoc);
    const events = visibleGroups(admin).find((group) => group.copyId === "events")!;
    const pricing = events.tabs.find((tab) => tab.copyId === "pricing")!;
    expect(keyOf(events, pricing)).toBe("sales.pricing");
    setNavHidden({ ...emptyNavHidden(), salesperson: ["sales.pricing"] });
    expect(visibleGroups(sales).flatMap((group) => group.tabs.map((tab) => tab.to))).not.toContain("/sales/pricing");
    expect(visibleGroups(admin).flatMap((group) => group.tabs.map((tab) => tab.to))).toContain("/sales/pricing");
  });
});

describe("icons", () => {
  it("has an icon for every name the document accepts", () => {
    for (const name of navIconNames) expect(navIcons[name]?.icon).toBeTruthy();
    expect(navLayoutSchema.safeParse({ version: 1, groups: [{ id: "sales", icon: "not-an-icon", tabs: [] }] }).success).toBe(false);
  });

  it("shows the chosen icon, and Default (none chosen) gives the built-in one back", () => {
    setNavLayout({ version: 1, groups: [{ id: "sales", icon: "wallet", tabs: [{ id: "pricing", icon: "receipt" }] }] });
    const shown = visibleGroups(admin).find((group) => group.copyId === "sales")!;
    expect(groupIcon(shown)).toBe(navIcons.wallet.icon);
    expect(tabIcon(shown.tabs.find((tab) => tab.copyId === "pricing")!)).toBe(navIcons.receipt.icon);
    setNavLayout(null);
    const plain = visibleGroups(admin).find((group) => group.copyId === "sales")!;
    expect(groupIcon(plain)).toBe(navIcons[defaultGroupIcon("sales")].icon);
    expect(tabIcon(plain.tabs.find((tab) => tab.copyId === "pricing")!)).toBeNull();
  });
});

describe("default heading icons", () => {
  it("gives Sales Trending up and Leads the inbox when nothing is saved", () => {
    setNavLayout(null);
    expect(defaultGroupIcon("sales")).toBe("trending-up");
    expect(defaultGroupIcon("leads")).toBe("inbox");
    const groups = visibleGroups(admin);
    expect(groupIcon(groups.find((group) => group.copyId === "sales")!)).toBe(navIcons["trending-up"].icon);
    expect(groupIcon(groups.find((group) => group.copyId === "leads")!)).toBe(navIcons.inbox.icon);
  });

  it("keeps a saved Leads icon", () => {
    setNavLayout({ version: 1, groups: [{ id: "leads", icon: "star", tabs: [] }] });
    expect(groupIcon(visibleGroups(admin).find((group) => group.copyId === "leads")!)).toBe(navIcons.star.icon);
    setNavLayout(null);
  });
});

describe("menus saved before Company settings › Navigation", () => {
  it("still render: an old document has no icons or moves", () => {
    const old: NavLayoutDoc = { version: 1, groups: [{ id: "sales", tabs: [{ id: "pricing" }, { id: "overview" }] }] };
    expect(navLayoutSchema.parse(old)).toEqual(old);
    setNavLayout(old);
    expect(tabsOf("sales").slice(0, 2)).toEqual(["pricing", "overview"]);
  });
});
