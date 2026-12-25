import { describe, expect, it } from "vitest";
import { roles, type Actor, type Role } from "../../shared/access";
import { cleanDashboardLayout, dashboardLayoutSchema, layoutCards, libraryCardId, removeCard, showCard } from "../../shared/dashboard-layout";
import { dashboardCardsSchema } from "../../shared/dashboard-cards";
import { dashboardCatalog, libraryCards, libraryPages, notOffered, pagesNotOffered, type LibrarySource } from "../../shared/dashboard-library";
import manifestJson from "../../shared/generated/live-edit-keys.json";
import { recordPages, type LayoutDoc, type StoredLayoutDoc } from "../../shared/layout";
import { emptyNavHidden } from "../../shared/nav-visibility";
import type { NavLayoutDoc } from "../../shared/navigation-layout";
import { asLatest } from "../../shared/page-grid";
import { canSee, matchNavigation, navigationGroups } from "../../src/app/navigation";

// The cards a person can put on their own Dashboard, by what they may open.
const manifest = manifestJson as unknown as { layout: Record<string, { blocks: string[] }> };
const codeIds = manifest.layout["dashboard.home"].blocks;
const as = (role: Role): Actor => ({ userId: "00000000-0000-4000-8000-000000000001", role });
const stored = (blocks: object[]): LayoutDoc => asLatest({ version: 1, blocks, tables: {}, fieldBoxes: {} } as unknown as StoredLayoutDoc);
const customCard = (id: string, title: string, source: object, extra: object = {}) => ({
  kind: "card", id, x: 0, y: 0, w: 12, h: 8, ...extra,
  card: { title, source, filters: [], limit: 5, display: { type: "table", columns: [{ key: "title" }] } },
});
const events = { type: "list", list: "events" };
const source = (more: Partial<LibrarySource> = {}): LibrarySource => ({ layouts: new Map(), nav: null, hidden: emptyNavHidden(), ...more });
const ids = (role: Role, more?: Partial<LibrarySource>) => libraryCards(as(role), source(more)).map((card) => card.id);

describe("the catalog of cards", () => {
  it("lists the Admin's Dashboard cards and other pages' cards with their page, title and description", () => {
    const catalog = dashboardCatalog(as("admin"), source(), codeIds);
    expect(dashboardCardsSchema.parse(catalog)).toEqual(catalog);
    expect(catalog.filter((card) => card.path === "/").map((card) => card.id).sort()).toEqual([...codeIds].sort());
    expect(catalog.find((card) => card.id === "marketing.overview/open-orders")).toMatchObject({
      title: "Open Orders", group: { id: "marketing", name: "Marketing" }, page: { id: "overview", name: "Overview" }, path: "/marketing/overview",
    });
    expect(new Set(catalog.map((card) => card.groupId)).size).toBeGreaterThan(5);
    expect(new Set(catalog.map((card) => card.id)).size).toBe(catalog.length);
    for (const card of catalog) {
      expect(card.title, card.id).toBeTruthy();
      expect(card.description, card.id).toBeTruthy();
      expect(dashboardLayoutSchema.safeParse({ columns: [[card.id]], hidden: [] }).success, card.id).toBe(true);
    }
  });

  it("holds no card that needs a record", () => {
    for (const { pageKey, places } of libraryPages) {
      expect(Object.keys(recordPages), pageKey).not.toContain(pageKey);
      for (const place of places) expect(place.path).not.toContain(":");
    }
    // An Admin's card that reads a page's own record is left out.
    const layouts = new Map([["marketing.seo", stored([
      customCard("card-1", "Of a record", { type: "record" }),
      customCard("card-2", "Of its list", { type: "related", relation: "tasks" }),
      customCard("card-3", "Coming up", events),
    ])]]);
    expect(ids("admin", { layouts }).filter((id) => id.startsWith("marketing.seo/"))).toEqual(["marketing.seo/card-3"]);
  });

  it("names every block of every page without a record, as a card or as left out", () => {
    const listed = new Map<string, Set<string>>();
    for (const { pageKey, cards } of libraryPages) listed.set(pageKey, new Set([...(listed.get(pageKey) ?? []), ...cards.map((card) => card.block)]));
    const left = new Set(notOffered);
    const unsaid: string[] = [];
    const known = new Set<string>();
    for (const [pageKey, { blocks }] of Object.entries(manifest.layout))
      for (const block of blocks ?? []) {
        const id = libraryCardId(pageKey, block);
        known.add(id);
        const recordPage = pageKey in recordPages || /\.(detail|editor|structured|activity|closeout|operations|payments|timeline|trucks|guide|invoice|influencer|doc|log|count|order-detail|event-menu|menu-item)$/.test(pageKey);
        if (pageKey === "dashboard.home" || pageKey.startsWith("settings.") || pageKey in pagesNotOffered) continue;
        if (!listed.get(pageKey)?.has(block) && !left.has(id) && !recordPage) unsaid.push(id);
      }
    expect(unsaid).toEqual([]);
    // And no entry for a block the code no longer has.
    const named = [...left, ...[...listed].flatMap(([pageKey, blocks]) => [...blocks].map((block) => libraryCardId(pageKey, block)))];
    expect(named.filter((id) => !known.has(id))).toEqual([]);
  });

  it("offers a page only to roles whose sidebar would open it, under the sidebar's names", () => {
    const offered = libraryPages.flatMap(({ pageKey, places }) =>
      places.map((place) => {
        const [groupId, tabId] = place.tab.split(".");
        const group = navigationGroups.find((each) => each.copyId === groupId)!;
        const tab = group.tabs.find((each) => each.copyId === tabId)!;
        return { pageKey, place, groupId, tabId, group, tab };
      }));
    for (const { pageKey, place, group, tab } of offered) {
      expect(tab, `${pageKey} ${place.tab}`).toBeDefined();
      expect(matchNavigation(place.path.split("?")[0], group.name)?.tab.to, pageKey).toBe(tab.to);
    }
    // A place with no name of its own goes by its tab's.
    for (const { pageKey, place, tab } of offered.filter(({ place }) => !place.nameId)) expect(place.name, pageKey).toBe(tab.name);
    // Marketing › Analytics is listed only once it holds something.
    const cards = offered
      .filter(({ groupId, tabId }) => !(tabId === "analytics" && groupId === "marketing"))
      .flatMap((one) =>
        roles.flatMap((role) => {
          const card = libraryCards(as(role), source({ layouts: new Map([[one.pageKey, stored([customCard("probe", "Probe", events)])]]) }))
            .find((each) => each.id === `${one.pageKey}/probe` && each.path === one.place.path);
          return card ? [{ ...one, role, card }] : [];
        }));
    for (const { pageKey, group, tab, role, card } of cards) {
      expect(canSee(tab, as(role)), `${role} ${pageKey}`).toBe(true);
      expect(card.group.name).toBe(group.name);
    }
  });

  it("follows the role's permissions, page by page and card by card", () => {
    expect(ids("admin")).toContain("staff.payroll/pay");
    expect(ids("staff")).not.toContain("staff.payroll/pay");
    expect(ids("staff")).not.toContain("sales.invoices/invoices");
    expect(ids("salesperson")).toContain("sales.invoices/invoices");
    expect(ids("staff")).not.toContain("tasks.dashboard/needs-delegation");
    expect(ids("staff")).not.toContain("staffing.schedule/staffing");
  });

  it("leaves out a page hidden from the role or removed for everyone", () => {
    const hidden = { ...emptyNavHidden(), staff: ["inventory"], salesperson: ["inventory.inventory"] };
    expect(ids("staff", { hidden }).some((id) => id.startsWith("inventory.list/") || id.startsWith("vendors."))).toBe(false);
    expect(ids("salesperson", { hidden })).not.toContain("inventory.list/list");
    expect(ids("salesperson", { hidden })).toContain("vendors.list/list");
    const at = { at: "2026-12-01T10:00:00.000Z", by: "someone" };
    const nav: NavLayoutDoc = { version: 1, groups: [{ id: "inventory", tabs: [{ id: "vendors", removed: at }] }] };
    expect(ids("admin", { nav })).not.toContain("vendors.list/list");
    expect(ids("admin", { nav })).toContain("inventory.list/list");
    // Hiding Documents from a role hides its Templates too.
    expect(ids("staff", { hidden: { ...emptyNavHidden(), staff: ["documents.documents"] } })).not.toContain("documents.templates/documents-table");
  });

  it("names the heading a moved tab sits under now", () => {
    const nav: NavLayoutDoc = { version: 1, groups: [{ id: "events", tabs: [{ id: "vendors", from: "inventory" }] }] };
    const vendors = (more: Partial<LibrarySource>) => libraryCards(as("staff"), source({ nav, ...more })).find((card) => card.id === "vendors.list/list");
    expect(vendors({})).toMatchObject({ groupId: "events", group: { id: "events", name: "Events" } });
    // Its own key still hides it, and so does the heading it moved under.
    expect(vendors({ hidden: { ...emptyNavHidden(), staff: ["inventory.vendors"] } })).toBeUndefined();
    expect(vendors({ hidden: { ...emptyNavHidden(), staff: ["events"] } })).toBeUndefined();
  });

  it("lists the Admin's own cards and tabs, by who may see them", () => {
    const nav: NavLayoutDoc = { version: 1, groups: [{ id: "sales", tabs: [{ id: "goals", name: "Goals", custom: true }] }] };
    const layouts = new Map([
      ["custom.sales.goals", stored([customCard("card-1", "Coming up", events), customCard("card-2", "Admins", events, { visibleTo: ["admin"] })])],
      ["marketing.partners", stored([{ kind: "builtin", id: "partners", x: 0, y: 0, w: 12, h: 8, hidden: true }])],
    ]);
    const goals = (role: Role) => libraryCards(as(role), source({ nav, layouts })).filter((card) => card.path === "/sales/p/goals");
    expect(goals("admin").map((card) => card.id)).toEqual(["custom.sales.goals/card-1", "custom.sales.goals/card-2"]);
    expect(goals("admin")[0]).toMatchObject({ title: "Coming up", group: { id: "sales", name: "Sales" }, page: { id: null, name: "Goals" } });
    expect(goals("staff").map((card) => card.id)).toEqual(["custom.sales.goals/card-1"]);
    // A card the Admin hid on its page is off the catalog.
    expect(ids("admin", { layouts })).not.toContain("marketing.partners/partners");
  });
});

describe("a layout with cards from other pages", () => {
  const cards = ["my-tasks", "all-tasks"];
  const layout = { columns: [["my-tasks", "vendors.list/list"], ["marketing.overview/open-orders", "all-tasks"]], hidden: ["staff.list/list"] };

  it("keeps the cards the person may use and drops the others, moving nothing else", () => {
    expect(cleanDashboardLayout(layout, cards, new Set(layoutCards(layout)))).toEqual(layout);
    expect(cleanDashboardLayout(layout, cards, new Set(["marketing.overview/open-orders"]))).toEqual({
      columns: [["my-tasks"], ["marketing.overview/open-orders", "all-tasks"]], hidden: [],
    });
  });

  it("never adds another page's card by itself", () => {
    const saved = { columns: [["my-tasks"]], hidden: [] };
    expect(cleanDashboardLayout(saved, cards, new Set(["vendors.list/list", "marketing.partners/partners"]))).toEqual({ columns: [["my-tasks", "all-tasks"]], hidden: [] });
  });

  it("refuses an id that names no page or card", () => {
    for (const id of ["vendors.list/", "/list", "Vendors.list/list", "vendors.list/list/more", "../list"])
      expect(dashboardLayoutSchema.safeParse({ columns: [[id]], hidden: [] }).success, id).toBe(false);
  });

  it("adds a card to the bottom of the first column and takes it off altogether", () => {
    const added = showCard({ columns: [["my-tasks"], ["all-tasks"]], hidden: [] }, "vendors.list/list");
    expect(added.columns).toEqual([["my-tasks", "vendors.list/list"], ["all-tasks"]]);
    expect(removeCard(added, "vendors.list/list")).toEqual({ columns: [["my-tasks"], ["all-tasks"]], hidden: [] });
  });
});
