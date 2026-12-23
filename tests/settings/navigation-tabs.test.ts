import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { emptyNavHidden, navHiddenWithKey, setNavHidden } from "../../shared/nav-visibility";
import { builtinNavKeys, customTabPath, mergeNav, tabKeyClash, type NavLayoutDoc } from "../../shared/navigation-layout";
import { navLayoutProblem, navTabChangesSchema, withNavTabChanges } from "../../shared/navigation-layout-schema";
import { navigationGroups, setNavLayout, useNavigationVersion } from "../../src/app/navigation";
import { seenByRoles } from "../../src/app/navigation-settings";
import manifest from "../../shared/generated/live-edit-keys.json";

// Company settings › Navigation shows what live edit set, refreshes when it
// changes, and catches a tab name that is taken before Save. deleting
// and renaming the Admin's own tabs.

const known = new Set(manifest.nav);
const sales = navigationGroups.find((group) => group.copyId === "sales")!;
const pricing = sales.tabs.find((tab) => tab.copyId === "pricing")!;
// Invoices moved under Events, and a tab of the Admin's own under Sales.
const doc: NavLayoutDoc = {
  version: 1,
  groups: [
    { id: "events", tabs: [{ id: "invoices", from: "sales" }] },
    { id: "sales", tabs: [{ id: "vendors-list", custom: true, name: "Vendors list" }] },
    { id: "partners", custom: true, name: "Partners", tabs: [{ id: "overview", custom: true, name: "Overview" }] },
  ],
};

afterEach(() => {
  setNavLayout(null);
  setNavHidden(emptyNavHidden());
});

describe("a tab name that is taken", () => {
  const groups = mergeNav(navigationGroups, doc);

  it("finds a built-in moved under another heading by its own key", () => {
    const clash = tabKeyClash(groups, "sales", "invoices");
    expect(clash?.group.id).toBe("events");
    expect(clash?.tab).toMatchObject({ id: "invoices", from: "sales" });
  });

  it("finds a built-in at home and a tab of the Admin's own, but not the tab being renamed", () => {
    expect(tabKeyClash(groups, "sales", "proposals")?.group.id).toBe("sales");
    expect(tabKeyClash(groups, "sales", "vendors-list")?.tab.custom).toBe(true);
    expect(tabKeyClash(groups, "sales", "vendors-list", "vendors-list")).toBeNull();
    expect(tabKeyClash(groups, "sales", "suppliers")).toBeNull();
    // Another heading's key is free: the address differs.
    expect(tabKeyClash(groups, "events", "vendors-list")).toBeNull();
  });

  it("checks with the same keys the server knows", () => {
    const browser = builtinNavKeys(navigationGroups);
    for (const key of known) expect(browser.has(key), key).toBe(true);
    // The server refuses the clash the browser now catches before Save.
    const clashing: NavLayoutDoc = {
      version: 1,
      groups: [doc.groups[0], { id: "sales", tabs: [{ id: "invoices", custom: true, name: "Invoices" }] }],
    };
    expect(navLayoutProblem(clashing, browser)).toBe('"sales.invoices" is already a tab.');
  });
});

describe("who sees a tab", () => {
  it("lists the roles that see it, and none when every role is off", () => {
    const all = seenByRoles(sales, pricing, emptyNavHidden());
    expect(all.some).toBe(false);
    expect(all.roles).toContain("admin");
    const fewer = seenByRoles(sales, pricing, { ...emptyNavHidden(), salesperson: ["sales.pricing"] });
    expect(fewer.some).toBe(true);
    expect(fewer.roles).not.toContain("salesperson");
    expect(fewer.roles).toContain("admin");
    // Every role off, as live edit's eye leaves it: hidden for everyone.
    const off = Object.fromEntries(Object.keys(emptyNavHidden()).map((role) => [role, ["sales.pricing"]]));
    expect(seenByRoles(sales, pricing, { ...emptyNavHidden(), ...off }).roles).toEqual([]);
    // Hiding the heading hides its tabs.
    expect(seenByRoles(sales, pricing, { ...emptyNavHidden(), salesperson: ["sales"] }).roles).not.toContain("salesperson");
  });

  it("re-renders the navigation screens when who sees what changes", () => {
    const { result } = renderHook(() => useNavigationVersion());
    const before = result.current;
    act(() => setNavHidden({ ...emptyNavHidden(), salesperson: ["sales.pricing"] }));
    expect(result.current).toBeGreaterThan(before);
    const after = result.current;
    // The same lists again change nothing.
    act(() => setNavHidden({ ...emptyNavHidden(), salesperson: ["sales.pricing"] }));
    expect(result.current).toBe(after);
  });
});

describe("deleting and renaming the Admin's own tabs", () => {
  it("deletes a tab of the Admin's own and renames one, with its address", () => {
    const deleted = withNavTabChanges(doc, { deletes: [{ group: "sales", tab: "vendors-list" }], renames: [] }, known);
    expect(typeof deleted).toBe("object");
    expect((deleted as NavLayoutDoc).groups[1].tabs).toEqual([]);
    const renamed = withNavTabChanges(doc, { deletes: [], renames: [{ group: "sales", from: "vendors-list", to: "suppliers", name: "Suppliers" }] }, known);
    expect((renamed as NavLayoutDoc).groups[1].tabs).toEqual([{ id: "suppliers", custom: true, name: "Suppliers" }]);
    expect(customTabPath("sales", "suppliers")).toBe("/sales/p/suppliers");
  });

  it("refuses built-in tabs, unknown tabs, clashes and a heading left without tabs", () => {
    const refused = (changes: Parameters<typeof withNavTabChanges>[1]) => withNavTabChanges(doc, changes, known);
    expect(refused({ deletes: [{ group: "sales", tab: "pricing" }], renames: [] })).toMatch(/no tab "sales.pricing" of your own/);
    expect(refused({ deletes: [{ group: "sales", tab: "nowhere" }], renames: [] })).toMatch(/no tab/);
    expect(refused({ deletes: [], renames: [{ group: "sales", from: "vendors-list", to: "invoices", name: "Invoices" }] })).toBe('"sales.invoices" is already a tab.');
    expect(refused({ deletes: [{ group: "partners", tab: "overview" }], renames: [] })).toBe("Partners needs at least one tab.");
    expect(
      refused({
        deletes: [{ group: "sales", tab: "vendors-list" }],
        renames: [{ group: "sales", from: "vendors-list", to: "x", name: "X" }],
      }),
    ).toMatch(/no tab "sales.vendors-list"/);
  });

  it("takes only slug ids and real names", () => {
    expect(navTabChangesSchema.safeParse({ deletes: [], renames: [{ group: "sales", from: "a", to: "Not A Slug", name: "x" }] }).success).toBe(false);
    expect(navTabChangesSchema.safeParse({ deletes: [], renames: [{ group: "sales", from: "a", to: "b", name: "  " }] }).success).toBe(false);
    expect(navTabChangesSchema.safeParse({ deletes: [{ group: "sales", tab: "a" }], renames: [] }).success).toBe(true);
  });

  it("moves or drops the tab's key on every role's list", () => {
    const hidden = { ...emptyNavHidden(), salesperson: ["sales.vendors-list", "sales.pricing"], staff: ["sales.vendors-list"] };
    expect(navHiddenWithKey(hidden, "sales.vendors-list", "sales.suppliers").salesperson).toEqual(["sales.pricing", "sales.suppliers"]);
    expect(navHiddenWithKey(hidden, "sales.vendors-list", null).staff).toEqual([]);
  });
});
