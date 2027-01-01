import { afterEach, describe, expect, it } from "vitest";
import { roles, type Actor } from "../../shared/access";
import { emptyNavHidden, setNavHidden } from "../../shared/nav-visibility";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import {
  breadcrumbTrail,
  crumbName,
  developerGroup,
  linkablePages,
  matchNavigation,
  navigationGroups,
  navKey,
  setMarketingAnalyticsFilled,
  setNavLayout,
  visibleGroups,
  type RecordKind,
} from "../../src/app/navigation";
import { analyticsFilled } from "../../src/features/home/marketing-analytics";
import { emptyLayout, type LayoutBlock, type SavedLayout } from "../../shared/layout";
import { copySlug } from "../../shared/copy";
import manifest from "../../shared/generated/live-edit-keys.json";

// Sidebar headings and tabs, and the breadcrumb mapping.
const actor = (role: Actor["role"], employmentType: Actor["employmentType"] = "full_time"): Actor => ({
  userId: "38000000-0000-4000-8000-000000000001",
  role,
  employmentType,
});
const admin = actor("admin");
const salesperson = actor("salesperson");
const staff = actor("part_time_staff");

const headings = (who: Actor) => visibleGroups(who).map((group) => group.name);
const tabs = (who: Actor, heading: string) =>
  visibleGroups(who).find((group) => group.name === heading)?.tabs.map((tab) => tab.name);
// Labels and links, e.g. "Sales>/leads".
const trail = (path: string, who: Actor | null = admin, from?: string) =>
  breadcrumbTrail(path, who, from).map((crumb) => (crumb.to ? `${crumb.label}>${crumb.to}` : crumb.label));

describe("navigation groups", () => {
  it("lists the headings and moved tabs in order", () => {
    expect(navigationGroups.map((group) => group.name)).toEqual([
      "Dashboard", "Sales", "Events", "Staffing", "Compensation", "Inventory", "Kitchen", "Marketing", "Messages", "Documents", "Analytics", "Company Settings",
    ]);
    expect(headings(admin)).toHaveLength(12);
    // No Approvals tab.
    expect(tabs(admin, "Dashboard")).toEqual(["Overview", "Tasks"]);
    // The leads table past Pitching, then the early stages; its other pages have no tab.
    expect(tabs(admin, "Sales")).toEqual(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"]);
    // BEOs on Events and on Documents too.
    expect(tabs(admin, "Events")).toEqual(["Overview", "Production", "BEOs"]);
    expect(tabs(admin, "Staffing")).toEqual(["My Schedule", "Schedule", "Staff Directory", "SOPs", "Notes"]);
    expect(tabs(admin, "Compensation")).toEqual(["Hours", "Earnings", "Staff Hours", "Payroll"]);
    expect(tabs(admin, "Inventory")).toEqual(["Inventory", "Bar Inventory", "Order", "Vendors"]);
    expect(tabs(admin, "Kitchen")).toEqual(["Overview", "Recipes", "Ingredients", "Menus", "Packages", "Photos"]);
    // Influencers, Content (was Photos), Partners, Events (was Movies
    // and Other Events) and Orders; Analytics is the same page as on Sales,
    // listed only once it holds something (below).
    expect(tabs(admin, "Marketing")).toEqual(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]);
    // Templates after Documents.
    expect(tabs(admin, "Documents")).toEqual(["Overview", "Documents", "Templates", "Notes", "BEOs"]);
    expect(tabs(admin, "Analytics")).toEqual(["Overview", "Sales", "Profitability", "Clients & Venues", "Operations"]);
    // How the business works, last.
    expect(tabs(admin, "Company Settings")).toEqual([
      "Company", "Staff", "Setup", "History",
    ]);
  });

  it("ends with Developer for a Software Engineer, whatever the Admin arranged, and shows it to nobody else", () => {
    const engineer = actor("software_engineer");
    const same = [...headings(admin), "Developer"];
    expect(headings(engineer)).toEqual(same);
    expect(tabs(engineer, "Developer")).toEqual(["Roles & Access", "App Analytics", "Connections", "Imports", "Navigation"]);
    expect(tabs(engineer, "Company Settings")).toEqual(tabs(admin, "Company Settings"));
    for (const role of roles.filter((each) => each !== "software_engineer")) expect(headings(actor(role)), role).not.toContain("Developer");
    try {
      setNavLayout({ version: 1, groups: [{ id: "company-settings", tabs: [] }, { id: "messages", tabs: [] }] });
      expect(headings(engineer).slice(0, 2)).toEqual(["Company Settings", "Messages"]);
      expect(headings(engineer).at(-1)).toBe("Developer");
    } finally {
      setNavLayout(null);
    }
    // The arrangement and the "Who sees this" lists don't know its keys.
    expect(navigationGroups.map((group) => group.copyId)).not.toContain(developerGroup.copyId);
    expect(manifest.nav.filter((key) => key.startsWith("developer") || /connections|app-analytics|roles-access|imports|navigation/.test(key))).toEqual([]);
    // Only someone who opens it picks its pages for a button or a guide.
    expect(linkablePages(true).at(-1)).toEqual({ to: "/developer/navigation", label: "Developer › Navigation" });
    expect(linkablePages(false).at(-1)).toEqual({ to: "/company-settings/history", label: "Company Settings › History" });
  });

  it("shows each role the Company settings tabs its access opens, and no heading without one", () => {
    // Company holds the company's email templates, which they may change some of.
    for (const role of ["sales_manager", "salesperson"] as const) expect(tabs(actor(role), "Company Settings"), role).toEqual(["Company"]);
    for (const role of ["staff", "part_time_staff", "kitchen_staff"] as const) expect(headings(actor(role)), role).not.toContain("Company Settings");
  });

  it("lets a button or a guide point at each page of a Company settings tab that holds several", () => {
    expect(linkablePages(false).filter((page) => page.to.startsWith("/company-settings/"))).toEqual([
      { to: "/company-settings/company", label: "Company Settings › Company" },
      { to: "/company-settings/company?tab=defaults", label: "Company Settings › Company › Defaults" },
      { to: "/company-settings/company?tab=sms", label: "Company Settings › Company › Text Messages" },
      { to: "/company-settings/company?tab=templates", label: "Company Settings › Company › Templates" },
      { to: "/company-settings/staff", label: "Company Settings › Staff" },
      { to: "/company-settings/setup?tab=lists", label: "Company Settings › Setup › Lists" },
      { to: "/company-settings/setup?tab=events", label: "Company Settings › Setup › Events" },
      { to: "/company-settings/setup?tab=inventory", label: "Company Settings › Setup › Inventory" },
      { to: "/company-settings/setup?tab=compensation", label: "Company Settings › Setup › Compensation" },
      { to: "/company-settings/history", label: "Company Settings › History" },
    ]);
  });

  it("hides tabs a role can't open, and headings left with none", () => {
    expect(tabs(salesperson, "Sales")).toEqual(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"]);
    expect(tabs(actor("sales_manager"), "Sales")).toEqual(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"]);
    expect(tabs(salesperson, "Inventory")).toEqual(["Inventory", "Bar Inventory", "Order", "Vendors"]);
    // No leads, proposals or invoices for staff.
    expect(tabs(staff, "Sales")).toEqual(["Time Tracking"]);
    expect(tabs(staff, "Marketing")).toEqual(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]);
    expect(tabs(staff, "Documents")).toEqual(["Overview", "Documents", "Templates", "Notes", "BEOs"]);
    expect(tabs(staff, "Inventory")).toEqual(["Inventory", "Bar Inventory", "Order", "Vendors"]);
    // Schedule is for those who edit it.
    expect(tabs(staff, "Staffing")).toEqual(["My Schedule", "Staff Directory", "SOPs", "Notes"]);
    expect(tabs(salesperson, "Staffing")).toEqual(["My Schedule", "Staff Directory", "SOPs", "Notes"]);
    expect(tabs(actor("technical"), "Staffing")).toEqual(["My Schedule", "Staff Directory", "SOPs", "Notes"]);
    expect(headings(staff)).toHaveLength(10);
    // Signed out, only pages that need no permission remain.
    expect(visibleGroups(null).map((group) => group.name)).toEqual(["Dashboard", "Documents"]);
  });

  it("shows everyone their own Hours and Earnings, and the team's hours and Payroll to those with Staff Pay", () => {
    for (const role of roles) {
      const pay = role === "admin" || role === "software_engineer";
      expect(tabs(actor(role), "Compensation"), role).toEqual(pay ? ["Hours", "Earnings", "Staff Hours", "Payroll"] : ["Hours", "Earnings"]);
    }
  });

  it("lists Marketing › Analytics once an Admin has added a card or text to it", () => {
    const saved = (blocks: LayoutBlock[]): SavedLayout =>
      ({ pageKey: "marketing.analytics", layout: { ...emptyLayout(), blocks }, updatedAt: "2026-12-01T00:00:00.000Z", updatedBy: null });
    const text: LayoutBlock = { kind: "text", id: "t1", x: 0, y: 0, w: 1, h: 1, variant: "text", text: "Synthetic" };
    // Nothing saved, or only the old built-in Notes and Canva cards: not listed.
    expect(analyticsFilled(undefined)).toBe(false);
    expect(analyticsFilled(null)).toBe(false);
    expect(analyticsFilled(saved([{ kind: "builtin", id: "notes", x: 0, y: 0, w: 1, h: 1 }]))).toBe(false);
    expect(analyticsFilled(saved([{ ...text, removed: true }]))).toBe(false);
    expect(analyticsFilled(saved([text]))).toBe(true);
    try {
      setMarketingAnalyticsFilled(true);
      expect(tabs(admin, "Marketing")).toContain("Analytics");
      expect(matchNavigation("/marketing/analytics")?.tab.name).toBe("Analytics");
    } finally {
      setMarketingAnalyticsFilled(false);
    }
    expect(tabs(admin, "Marketing")).not.toContain("Analytics");
    // Its address still belongs to the Marketing heading.
    expect(trail("/marketing/analytics")).toEqual(["Workspace>/", "Marketing>/marketing/overview", "Analytics"]);
  });

  it("keeps existing URLs under their heading, including record pages", () => {
    const at = (path: string, from?: string) => {
      const match = matchNavigation(path, from);
      return match && `${match.group.name} › ${match.tab.name}`;
    };
    expect(at("/")).toBe("Dashboard › Overview");
    expect(at("/tasks/all")).toBe("Dashboard › Tasks");
    expect(at("/leads")).toBe("Sales › Leads");
    expect(at("/leads/abc")).toBe("Sales › Leads");
    expect(at("/leads/dashboard")).toBe("Sales › Leads");
    // Record pages sit under Sales › Network.
    expect(at("/clients/cli-1")).toBe("Sales › Network");
    expect(at("/venues/v-1")).toBe("Sales › Network");
    expect(at("/sales/past-events")).toBe("Sales › Past Events");
    expect(at("/sales/network")).toBe("Sales › Network");
    expect(at("/sales/analytics")).toBe("Sales › Analytics");
    expect(at("/analytics/sales")).toBe("Analytics › Sales");
    for (const area of ["socials", "influencers", "partners", "events", "orders", "seo", "website"])
      expect(at(`/marketing/${area}`)).toMatch(/^Marketing › /);
    // Movies and Other Events are one Events tab; Photos is Content.
    expect(at("/marketing/events")).toBe("Marketing › Events");
    expect(at("/marketing")).toBe("Marketing › Content");
    expect(at("/proposals")).toBe("Sales › Proposals");
    expect(at("/sales/pricing")).toBe("Sales › Pricing");
    expect(at("/documents/templates")).toBe("Documents › Templates");
    expect(at("/events/e-1/beo/b-1")).toBe("Events › Overview");
    // The calendar is Events › Overview; Kitchen › Overview.
    expect(at("/events/overview")).toBe("Events › Overview");
    expect(at("/kitchen/overview")).toBe("Kitchen › Overview");
    expect(at("/beos")).toBe("Sales › BEOs");
    // The BEOs tab on Events and on Documents.
    expect(at("/events/beos")).toBe("Events › BEOs");
    expect(at("/documents/beos")).toBe("Documents › BEOs");
    expect(at("/inventory/counts/c-1")).toBe("Inventory › Inventory");
    // Bar Inventory is its own tab; order lists sit under Order;
    // Ingredients are only under Kitchen.
    expect(at("/inventory/bar")).toBe("Inventory › Bar Inventory");
    expect(at("/inventory/order")).toBe("Inventory › Order");
    expect(at("/inventory/orders/o-1")).toBe("Inventory › Order");
    expect(at("/kitchen/ingredients")).toBe("Kitchen › Ingredients");
    expect(at("/kitchen/menus")).toBe("Kitchen › Menus");
    expect(at("/kitchen/packages")).toBe("Kitchen › Packages");
    expect(at("/kitchen/photos")).toBe("Kitchen › Photos");
    expect(at("/marketing")).toBe("Marketing › Content");
    expect(at("/leads/contracts")).toBe("Sales › Contracts");
    expect(at("/leads/payment")).toBe("Sales › Payment");
    expect(at("/sales/time-tracking")).toBe("Sales › Time Tracking");
    // Each heading's Overview, with the old tabs at their URLs.
    expect(at("/sales/overview")).toBe("Sales › Overview");
    expect(at("/sales/pipeline")).toBe("Sales › Pipeline");
    expect(at("/marketing/overview")).toBe("Marketing › Overview");
    expect(at("/marketing")).toBe("Marketing › Content");
    expect(at("/documents/overview")).toBe("Documents › Overview");
    expect(at("/documents")).toBe("Documents › Documents");
    expect(at("/settings")).toBeNull();
    expect(at("/company-settings/company")).toBe("Company Settings › Company");
    expect(at("/developer/roles")).toBe("Developer › Roles & Access");
    expect(at("/developer/analytics")).toBe("Developer › App Analytics");
    expect(at("/developer/connections")).toBe("Developer › Connections");
    // The import pages keep their own addresses.
    expect(at("/settings/imports/kitchen_inventory")).toBe("Developer › Imports");
  });

  // The record pages under an `also` prefix keep their tab, but
  // the removed list address itself (/clients, /venues, /events,
  // /inventory/orders) belongs to no tab.
  it("highlights Network and Overview for record pages, not for the removed list addresses", () => {
    const at = (path: string) => {
      const match = matchNavigation(path);
      return match ? `${match.group.name} › ${match.tab.name}` : null;
    };
    expect(at("/clients/cli-1")).toBe("Sales › Network");
    expect(at("/venues/v-1")).toBe("Sales › Network");
    expect(at("/events/e-1")).toBe("Events › Overview");
    expect(at("/events/e-1/operations")).toBe("Events › Overview");
    expect(at("/inventory/orders/o-1")).toBe("Inventory › Order");
    expect(at("/inventory/order/approvals")).toBe("Inventory › Order");
    for (const removed of ["/clients", "/venues", "/events", "/calendar", "/day-of", "/reports", "/reports/overview", "/purchasing", "/kitchen/orders", "/crm/cus-1"])
      expect(at(removed)).toBeNull();
    expect(trail("/events")).toEqual(["Workspace>/", "Page Not Found"]);
    // An old address below /inventory reads as an item id, like any unknown item.
    expect(trail("/inventory/orders")).toEqual(["Workspace>/", "Inventory>/inventory", "Item"]);
  });
});

describe("breadcrumb trail", () => {
  it("builds Workspace / Heading / Tab with every segment but the last linked", () => {
    expect(trail("/tasks")).toEqual(["Workspace>/", "Dashboard>/", "Tasks"]);
    // The approval queue is a tab of Inventory › Order.
    expect(trail("/inventory/order/approvals")).toEqual(["Workspace>/", "Inventory>/inventory", "Order>/inventory/order", "Approvals"]);
    expect(trail("/")).toEqual(["Workspace>/", "Dashboard>/", "Overview"]);
    expect(trail("/leads")).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Leads"]);
    expect(trail("/proposals")).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Proposals"]);
    expect(trail("/sales/overview")).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Overview"]);
    expect(trail("/sales/pricing")).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Pricing"]);
    expect(trail("/documents/templates")).toEqual(["Workspace>/", "Documents>/documents/overview", "Templates"]);
    expect(trail("/kitchen/ingredients")).toEqual(["Workspace>/", "Kitchen>/kitchen/overview", "Ingredients"]);
    expect(trail("/marketing")).toEqual(["Workspace>/", "Marketing>/marketing/overview", "Content"]);
    expect(trail("/sales/time-tracking")).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Time Tracking"]);
    expect(trail("/events/overview")).toEqual(["Workspace>/", "Events>/events/overview", "Overview"]);
  });

  it("names a page without a tab under its heading, with no tab of it marked", () => {
    for (const [path, page] of [
      ["/sales/overview", "Overview"], ["/leads/contracts", "Contracts"], ["/leads/payment", "Payment"], ["/sales/past-events", "Past Events"],
      ["/sales/network", "Network"], ["/sales/analytics", "Analytics"], ["/sales/pricing", "Pricing"], ["/beos", "BEOs"],
    ]) {
      expect(trail(path), path).toEqual(["Workspace>/", "Sales>/sales/pipeline", page]);
      const match = matchNavigation(path)!;
      expect(visibleGroups(admin).find((group) => group.copyId === match.group.copyId)!.tabs.map((tab) => tab.to), path).not.toContain(match.tab.to);
    }
  });

  it("ends with the record, which the header names once it loads", () => {
    expect(breadcrumbTrail("/leads/lead-1", admin).at(-1)).toEqual({
      copyId: "lead",
      label: "Lead",
      record: { kind: "leads", id: "lead-1" },
    });
    expect(trail("/leads/lead-1")).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Leads>/leads", "Lead"]);
    // Below a heading's Overview, the heading is named once and links to it.
    expect(trail("/events/e-1")).toEqual(["Workspace>/", "Events>/events/overview", "Event"]);
    for (const [path, kind] of [
      ["/clients/c-1", "clients"],
      ["/venues/v-1", "venues"],
      ["/vendors/v-1", "vendors"],
      ["/inventory/i-1", "inventory"],
      ["/recipes/r-1", "recipes"],
      ["/staff/s-1", "staff"],
    ] as const)
      expect(breadcrumbTrail(path, admin).at(-1)?.record).toEqual({ kind, id: path.split("/")[2] });
  });

  it("shows an event's BEO under Events › BEOs, its own list, not under the event", () => {
    const crumbs = breadcrumbTrail("/events/e-1/beo/b-1", admin);
    expect(crumbs.map((crumb) => crumb.label)).toEqual(["Workspace", "Events", "BEOs", "BEO"]);
    expect(crumbs[2].to).toBe("/events/beos");
    expect(crumbs[3]).toEqual({ copyId: "beo", label: "BEO", record: { kind: "beos", id: "e-1" } });
    expect(trail("/events/e-1/beo/b-1/edit")).toEqual(["Workspace>/", "Events>/events/overview", "BEOs>/events/beos", "BEO>/events/e-1/beo/b-1", "Edit"]);
  });

  it("names sub-pages without loading a record", () => {
    // The Counts list is gone; count mode sits under Inventory.
    expect(trail("/inventory/counts/c-1")).toEqual(["Workspace>/", "Inventory>/inventory", "Stock Count"]);
    expect(trail("/sops/new").at(-1)).toBe("New SOP");
    expect(trail("/settings/operations")).toEqual(["Workspace>/", "Settings>/settings", "Operations"]);
    // An importer, opened from Developer › Imports, links back there.
    expect(trail("/settings/imports/kitchen_inventory", actor("software_engineer"))).toEqual(["Workspace>/", "Developer>/developer/roles", "Imports>/developer/imports", "Import"]);
    // One import's page.
    expect(trail("/settings/imports/log/0d0c3a4e-1111-4222-8333-944455556666", actor("software_engineer"))).toEqual(["Workspace>/", "Developer>/developer/roles", "Imports>/developer/imports", "Import Record"]);
    // The bulk file imports name themselves under Developer › Imports.
    expect(trail("/settings/imports/files/proposals", actor("software_engineer"))).toEqual(["Workspace>/", "Developer>/developer/roles", "Imports>/developer/imports", "Import Proposals"]);
    expect(trail("/settings/imports/files/beos", actor("software_engineer"))).toEqual(["Workspace>/", "Developer>/developer/roles", "Imports>/developer/imports", "Import BEOs"]);
    expect(breadcrumbTrail("/inventory/bar", admin).some((crumb) => crumb.record)).toBe(false);
  });

  it("links a heading to the first tab the user can open", () => {
    expect(trail("/sales/network", staff)).toEqual(["Workspace>/", "Sales>/sales/time-tracking", "Network"]);
    // Signed out (e.g. tests rendering the header alone), every tab counts.
    expect(trail("/sales/network", null)).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Network"]);
    // A record page names Network, its list.
    expect(trail("/venues/v-1", staff)).toEqual(["Workspace>/", "Sales>/sales/time-tracking", "Network>/sales/network", "Venue"]);
  });
});

// An event's kitchen menu page sits under Kitchen › Overview.
describe("kitchen event menu breadcrumb", () => {
  const menu = "/kitchen/events/e0000000-0000-4000-8000-000000000854";
  afterEach(() => {
    setNavHidden(emptyNavHidden());
    setPolicyMatrix(null);
  });

  it("reads Workspace / Kitchen / the event, with Kitchen linking to its Overview", () => {
    expect(trail(menu)).toEqual(["Workspace>/", "Kitchen>/kitchen/overview", "Event Menu"]);
    expect(breadcrumbTrail(menu, admin).at(-1)).toEqual({
      copyId: "event-menu",
      label: "Event Menu",
      record: { kind: "events", id: "e0000000-0000-4000-8000-000000000854" },
    });
    expect(trail(`${menu}/`)).toEqual(trail(menu));
    expect(matchNavigation(menu)?.tab.to).toBe("/kitchen/overview");
    for (const who of [admin, salesperson, staff, null]) expect(trail(menu, who)).not.toContain("Page Not Found");
  });

  it("shows Not available to someone who may not see events or Kitchen › Overview", () => {
    const marketing = actor("marketing");
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, events: "none" } });
    expect(trail(menu, marketing)).toEqual(["Workspace>/", "Not Available"]);
    setPolicyMatrix(null);
    setNavHidden({ ...emptyNavHidden(), part_time_staff: ["kitchen.overview"] });
    expect(trail(menu, staff)).toEqual(["Workspace>/", "Not Available"]);
  });

  it("keeps Page not found for a wrong address under Kitchen, and no page at /kitchen/events", () => {
    expect(trail("/kitchen/nothing-here")).toEqual(["Workspace>/", "Page Not Found"]);
    expect(trail("/kitchen/events")).toEqual(["Workspace>/", "Page Not Found"]);
  });
});

// The breadcrumb says where a page lives (Workspace / heading / tab /
// record), the same however the page was reached.
describe("breadcrumbs name where a page lives", () => {
  const id = "0d0c3a4e-1111-4222-8333-944455556666";
  // Each record page: its address, its crumbs (the record as [its kind]), and
  // the record the crumb names. A BEO is named after its event.
  const recordPages: [string, string[], RecordKind][] = [
    [`/events/${id}`, ["Workspace", "Events", "[Event]"], "events"],
    [`/events/${id}/operations`, ["Workspace", "Events", "[Event]", "Operations"], "events"],
    [`/events/${id}/beo/b-1`, ["Workspace", "Events", "BEOs", "[BEO]"], "beos"],
    [`/events/${id}/beo/b-1/edit`, ["Workspace", "Events", "BEOs", "[BEO]", "Edit"], "beos"],
    [`/kitchen/events/${id}`, ["Workspace", "Kitchen", "[Event Menu]"], "events"],
    [`/leads/${id}`, ["Workspace", "Sales", "Leads", "[Lead]"], "leads"],
    [`/proposals/${id}`, ["Workspace", "Sales", "Proposals", "[Proposal]"], "proposals"],
    [`/proposals/${id}/edit`, ["Workspace", "Sales", "Proposals", "[Proposal]", "Edit"], "proposals"],
    [`/proposals/${id}/options`, ["Workspace", "Sales", "Proposals", "[Proposal]", "Compare Options"], "proposals"],
    [`/proposals/${id}/options/o-1/edit`, ["Workspace", "Sales", "Proposals", "[Proposal]", "Compare Options", "Edit"], "proposals"],
    [`/sales/invoices/${id}`, ["Workspace", "Sales", "Invoices", "[Invoice]"], "invoices"],
    [`/clients/${id}`, ["Workspace", "Sales", "Network", "[Client]"], "clients"],
    [`/venues/${id}`, ["Workspace", "Sales", "Network", "[Venue]"], "venues"],
    [`/staff/${id}`, ["Workspace", "Staffing", "Staff Directory", "[Staff Member]"], "staff"],
    [`/sops/${id}`, ["Workspace", "Staffing", "SOPs", "[SOP]"], "sops"],
    [`/notes/${id}`, ["Workspace", "Staffing", "Notes", "[Note]"], "notes"],
    [`/tasks/${id}`, ["Workspace", "Dashboard", "Tasks", "[Task]"], "tasks"],
    [`/inventory/${id}`, ["Workspace", "Inventory", "[Item]"], "inventory"],
    [`/inventory/orders/${id}`, ["Workspace", "Inventory", "Order", "[Order List]"], "order-lists"],
    [`/vendors/${id}`, ["Workspace", "Inventory", "Vendors", "[Vendor]"], "vendors"],
    [`/recipes/${id}`, ["Workspace", "Kitchen", "Recipes", "[Recipe]"], "recipes"],
    [`/marketing/influencers/${id}`, ["Workspace", "Marketing", "Influencers", "[Influencer]"], "influencers"],
    [`/documents/${id}`, ["Workspace", "Documents", "[Document]"], "documents"],
    [`/help/guides/${id}`, ["Workspace", "Help & Resources", "Manage Guides", "[Guide]"], "guides"],
    [`/help/guides/${id}/edit`, ["Workspace", "Help & Resources", "Manage Guides", "[Guide]", "Edit"], "guides"],
  ];
  const labels = (path: string, who: Actor | null = admin, from?: string) =>
    breadcrumbTrail(path, who, from).map((crumb) => (crumb.record ? `[${crumb.label}]` : crumb.label));
  afterEach(() => setPolicyMatrix(null));

  it("is Workspace / heading / tab / record on every record page, and names the record", () => {
    for (const [path, crumbs, kind] of recordPages) {
      expect(labels(path), path).toEqual(crumbs);
      expect(breadcrumbTrail(path, admin).find((crumb) => crumb.record)?.record, path).toEqual({ kind, id });
    }
    // The examples: a heading's tab with its own name shows once; a page below
    // a record adds one crumb, which the record links to.
    expect(trail(`/sales/invoices/${id}`)).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Invoices>/sales/invoices", "Invoice"]);
    expect(trail(`/events/${id}/operations`)).toEqual(["Workspace>/", "Events>/events/overview", `Event>/events/${id}`, "Operations"]);
    expect(trail(`/proposals/${id}/edit`)).toEqual(["Workspace>/", "Sales>/sales/pipeline", "Proposals>/proposals", `Proposal>/proposals/${id}`, "Edit"]);
    expect(trail(`/proposals/${id}/options/o-1/edit`).slice(-3)).toEqual([`Proposal>/proposals/${id}`, `Compare Options>/proposals/${id}/options`, "Edit"]);
    expect(trail(`/events/${id}/beo/b-1/edit`)).toEqual(["Workspace>/", "Events>/events/overview", "BEOs>/events/beos", `BEO>/events/${id}/beo/b-1`, "Edit"]);
    expect(trail(`/inventory/${id}`)).toEqual(["Workspace>/", "Inventory>/inventory", "Item"]);
    expect(trail("/help/guides/new/edit").at(-1)).toBe("New Guide");
  });

  it("links every crumb but the last, which is the current page", () => {
    for (const [path] of recordPages) {
      const crumbs = breadcrumbTrail(path, admin);
      expect(crumbs.slice(0, -1).every((crumb) => crumb.to), path).toBe(true);
      expect(crumbs.at(-1)?.to, path).toBeUndefined();
    }
  });

  it("does not change with the heading a page was opened from", () => {
    for (const [path] of recordPages)
      for (const group of navigationGroups) expect(breadcrumbTrail(path, admin, group.name), `${path} from ${group.name}`).toEqual(breadcrumbTrail(path, admin));
  });

  it("names Company settings' tab, and Settings alone", () => {
    expect(trail("/company-settings/setup?tab=inventory")).toEqual(["Workspace>/", "Company Settings>/company-settings/company", "Setup"]);
    expect(trail("/company-settings/staff")).toEqual(["Workspace>/", "Company Settings>/company-settings/company", "Staff"]);
    expect(trail("/settings")).toEqual(["Workspace>/", "Settings"]);
  });

  it("never repeats a word twice in a row", () => {
    const pages = [
      ...navigationGroups.flatMap((group) => group.tabs.map((tab) => tab.to)),
      ...recordPages.map(([path]) => path),
      "/settings", "/help", "/help/changelog",
      "/inventory/counts/c-1", "/leads/dashboard", "/tasks/all", "/recipes/client", "/inventory/order/approvals",
    ];
    for (const path of pages) {
      const words = labels(path).map((label) => label.toLocaleLowerCase());
      expect(words.filter((word, index) => word === words[index - 1]), path).toEqual([]);
    }
    expect(trail("/inventory")).toEqual(["Workspace>/", "Inventory"]);
    expect(trail("/documents")).toEqual(["Workspace>/", "Documents"]);
  });

  it("shows Not available for a record the person may not read", () => {
    setPolicyMatrix({ ...defaultMatrix, part_time_staff: { ...defaultMatrix.part_time_staff, tasks: "none" } });
    expect(labels(`/tasks/${id}`, staff)).toEqual(["Workspace", "Not Available"]);
    expect(labels(`/events/${id}/beo/b-1`, admin)).toEqual(["Workspace", "Events", "BEOs", "[BEO]"]);
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, beos: "none" } });
    expect(labels(`/events/${id}/beo/b-1`, actor("marketing"))).toEqual(["Workspace", "Not Available"]);
  });

  it("cuts a record's name to 40 characters with an ellipsis", () => {
    expect(crumbName("Holiday party for Northwind")).toBe("Holiday party for Northwind");
    const forty = "x".repeat(40);
    expect(crumbName(forty)).toBe(forty);
    expect(crumbName(`${"Synthetic holiday party for Northwind Tr"} aders proposal`)).toBe("Synthetic holiday party for Northwind Tr…");
    expect(crumbName("Synthetic holiday party for Northwind   and more")).toBe("Synthetic holiday party for Northwind…");
  });
});

// Nav wording is keyed by a fixed id, not the slug of the display name.
describe("nav wording keys", () => {
  it("keeps the keys the Admin's saved nav wording already uses", () => {
    // Every copyId was the slug of its name when keys moved to fixed ids, so
    // saved nav.* rows still match.
    for (const group of [...navigationGroups, developerGroup]) {
      expect(group.copyId).toBe(copySlug(group.name));
      // Bar became Bar Inventory and kept its key.
      for (const tab of group.tabs) expect(tab.copyId).toBe(tab.copyId === "bar" ? tab.copyId : copySlug(tab.name));
    }
    expect(navKey("legacy")).toBe("nav.legacy");
  });

  it("gives one name per key", () => {
    const names = new Map<string, string>();
    const clash: string[] = [];
    for (const group of [...navigationGroups, developerGroup])
      for (const item of [group, ...group.tabs]) {
        const seen = names.get(item.copyId);
        if (seen !== undefined && seen !== item.name) clash.push(`${item.copyId}: ${seen} / ${item.name}`);
        names.set(item.copyId, item.name);
      }
    expect(clash).toEqual([]);
  });

  it("keys a crumb by its id, so renaming its name keeps the key", () => {
    expect(breadcrumbTrail("/tasks", admin).map((crumb) => crumb.copyId)).toEqual(["workspace", "dashboard", "tasks"]);
  });
});
