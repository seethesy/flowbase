import { describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import {
  breadcrumbTrail,
  matchNavigation,
  navigationGroups,
  navKey,
  visibleGroups,
} from "../../src/app/navigation";
import { copySlug } from "../../shared/copy";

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
      "Dashboard", "Leads", "Sales", "Events", "Staffing", "Inventory", "Kitchen", "Marketing", "Messages", "Documents",
    ]);
    expect(headings(admin)).toHaveLength(10);
    // No Approvals tab.
    expect(tabs(admin, "Dashboard")).toEqual(["Overview", "Tasks"]);
    // Leads (early stages) and Sales (late stages); Pricing.
    expect(tabs(admin, "Leads")).toEqual(["Overview", "Proposals", "Contracts", "Payment", "BEOs"]);
    // Overview, Past Events, Network, Analytics, Pricing, then Time Tracking.
    expect(tabs(admin, "Sales")).toEqual(["Overview", "Pipeline", "Past Events", "Invoices", "Network", "Analytics", "Pricing", "Time Tracking"]);
    // BEOs on Events and on Documents too.
    expect(tabs(admin, "Events")).toEqual(["Overview", "Production", "BEOs"]);
    expect(tabs(admin, "Staffing")).toEqual(["Schedule", "Staff directory", "SOPs", "Payroll", "Notes"]);
    expect(tabs(admin, "Inventory")).toEqual(["Inventory", "Bar Inventory", "Order", "Vendors", "Photos"]);
    expect(tabs(admin, "Kitchen")).toEqual(["Overview", "Recipes", "Ingredients", "Menus", "Photos"]);
    // Influencers, Content (was Photos), Partners, Events (was Movies
    // and Other Events) and Orders; Analytics is the same page as on Sales.
    expect(tabs(admin, "Marketing")).toEqual(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Analytics", "Notes"]);
    // Templates after Documents.
    expect(tabs(admin, "Documents")).toEqual(["Overview", "Documents", "Templates", "Notes", "BEOs"]);
  });

  it("hides tabs a role can't open, and headings left with none", () => {
    expect(tabs(salesperson, "Leads")).toEqual(["Overview", "Proposals", "Contracts", "Payment", "BEOs"]);
    expect(tabs(salesperson, "Sales")).toEqual(["Overview", "Pipeline", "Past Events", "Invoices", "Network", "Analytics", "Pricing", "Time Tracking"]);
    expect(tabs(salesperson, "Inventory")).toEqual(["Inventory", "Bar Inventory", "Order", "Vendors", "Photos"]);
    // Staff can open BEO for events they can see; payment amounts stay restricted.
    expect(tabs(staff, "Leads")).toEqual(["BEOs"]);
    // Network for the venues they may read.
    expect(tabs(staff, "Sales")).toEqual(["Overview", "Past Events", "Network", "Time Tracking"]);
    expect(tabs(staff, "Marketing")).toEqual(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Analytics", "Notes"]);
    expect(tabs(staff, "Documents")).toEqual(["Overview", "Documents", "Templates", "Notes", "BEOs"]);
    expect(tabs(staff, "Inventory")).toEqual(["Inventory", "Bar Inventory", "Order", "Vendors", "Photos"]);
    // Payroll is Admin and Technical only.
    expect(tabs(staff, "Staffing")).toEqual(["Schedule", "Staff directory", "SOPs", "Notes"]);
    expect(tabs(salesperson, "Staffing")).toEqual(["Schedule", "Staff directory", "SOPs", "Notes"]);
    expect(tabs(actor("technical"), "Staffing")).toEqual(["Schedule", "Staff directory", "SOPs", "Payroll", "Notes"]);
    expect(headings(staff)).toHaveLength(10);
    // Signed out, only pages that need no permission remain.
    expect(visibleGroups(null).map((group) => group.name)).toEqual(["Dashboard", "Documents"]);
  });

  it("keeps existing URLs under their heading, including record pages", () => {
    const at = (path: string, from?: string) => {
      const match = matchNavigation(path, from);
      return match && `${match.group.name} › ${match.tab.name}`;
    };
    expect(at("/")).toBe("Dashboard › Overview");
    expect(at("/tasks/all")).toBe("Dashboard › Tasks");
    // The leads table is Leads › Overview; Proposals moved to Leads.
    expect(at("/leads")).toBe("Leads › Overview");
    expect(at("/leads/abc")).toBe("Leads › Overview");
    expect(at("/leads/dashboard")).toBe("Leads › Overview");
    // Record pages sit under Sales › Network.
    expect(at("/clients/cli-1")).toBe("Sales › Network");
    expect(at("/venues/v-1")).toBe("Sales › Network");
    expect(at("/sales/past-events")).toBe("Sales › Past Events");
    expect(at("/sales/network")).toBe("Sales › Network");
    expect(at("/sales/analytics")).toBe("Sales › Analytics");
    for (const area of ["socials", "influencers", "partners", "events", "orders", "seo", "website"])
      expect(at(`/marketing/${area}`)).toMatch(/^Marketing › /);
    // Movies and Other Events are one Events tab; Photos is Content.
    expect(at("/marketing/events")).toBe("Marketing › Events");
    expect(at("/marketing")).toBe("Marketing › Content");
    expect(at("/proposals")).toBe("Leads › Proposals");
    expect(at("/sales/pricing")).toBe("Sales › Pricing");
    expect(at("/documents/templates")).toBe("Documents › Templates");
    expect(at("/events/e-1/beo/b-1")).toBe("Events › Overview");
    // The calendar is Events › Overview; Kitchen › Overview.
    expect(at("/events/overview")).toBe("Events › Overview");
    expect(at("/kitchen/overview")).toBe("Kitchen › Overview");
    expect(at("/beos")).toBe("Leads › BEOs");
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
    expect(at("/inventory/photos")).toBe("Inventory › Photos");
    expect(at("/kitchen/photos")).toBe("Kitchen › Photos");
    expect(at("/marketing")).toBe("Marketing › Content");
    expect(at("/leads/contracts")).toBe("Leads › Contracts");
    expect(at("/leads/payment")).toBe("Leads › Payment");
    expect(at("/sales/time-tracking")).toBe("Sales › Time Tracking");
    // Each heading's Overview, with the old tabs at their URLs.
    expect(at("/sales/overview")).toBe("Sales › Overview");
    expect(at("/sales/pipeline")).toBe("Sales › Pipeline");
    expect(at("/marketing/overview")).toBe("Marketing › Overview");
    expect(at("/marketing")).toBe("Marketing › Content");
    expect(at("/documents/overview")).toBe("Documents › Overview");
    expect(at("/documents")).toBe("Documents › Documents");
    expect(at("/settings")).toBeNull();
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
    expect(trail("/events")).toEqual(["Workspace>/", "Page not found"]);
    // An old address below /inventory reads as an item id, like any unknown item.
    expect(trail("/inventory/orders")).toEqual(["Workspace>/", "Inventory>/inventory", "Inventory>/inventory", "Item"]);
  });
});

describe("breadcrumb trail", () => {
  it("builds Workspace / Heading / Tab with every segment but the last linked", () => {
    expect(trail("/tasks")).toEqual(["Workspace>/", "Dashboard>/", "Tasks"]);
    // The approval queue is a tab of Inventory › Order.
    expect(trail("/inventory/order/approvals")).toEqual(["Workspace>/", "Inventory>/inventory", "Order>/inventory/order", "Approvals"]);
    expect(trail("/")).toEqual(["Workspace>/", "Dashboard>/", "Overview"]);
    expect(trail("/leads")).toEqual(["Workspace>/", "Leads>/leads", "Overview"]);
    expect(trail("/proposals")).toEqual(["Workspace>/", "Leads>/leads", "Proposals"]);
    expect(trail("/sales/overview")).toEqual(["Workspace>/", "Sales>/sales/overview", "Overview"]);
    expect(trail("/sales/pricing")).toEqual(["Workspace>/", "Sales>/sales/overview", "Pricing"]);
    expect(trail("/documents/templates")).toEqual(["Workspace>/", "Documents>/documents/overview", "Templates"]);
    expect(trail("/kitchen/ingredients")).toEqual(["Workspace>/", "Kitchen>/kitchen/overview", "Ingredients"]);
    expect(trail("/marketing")).toEqual(["Workspace>/", "Marketing>/marketing/overview", "Content"]);
    expect(trail("/sales/time-tracking")).toEqual(["Workspace>/", "Sales>/sales/overview", "Time Tracking"]);
    expect(trail("/events/overview")).toEqual(["Workspace>/", "Events>/events/overview", "Overview"]);
  });

  it("ends with the record, which the header names once it loads", () => {
    expect(breadcrumbTrail("/leads/lead-1", admin).at(-1)).toEqual({
      copyId: "lead",
      label: "Lead",
      record: { kind: "leads", id: "lead-1" },
    });
    expect(trail("/leads/lead-1")).toEqual(["Workspace>/", "Leads>/leads", "Overview>/leads", "Lead"]);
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

  it("shows an event's BEO below the event", () => {
    const crumbs = breadcrumbTrail("/events/e-1/beo/b-1", admin);
    expect(crumbs.map((crumb) => crumb.label)).toEqual(["Workspace", "Events", "Overview", "Event", "BEO"]);
    expect(crumbs[3]).toEqual({ copyId: "event", label: "Event", to: "/events/e-1", record: { kind: "events", id: "e-1" } });
    expect(crumbs[4].to).toBeUndefined();
  });

  it("names sub-pages without loading a record", () => {
    // The Counts list is gone; count mode sits under Inventory.
    expect(trail("/inventory/counts/c-1")).toEqual([
      "Workspace>/", "Inventory>/inventory", "Inventory>/inventory", "Stock count",
    ]);
    expect(trail("/sops/new").at(-1)).toBe("New SOP");
    expect(trail("/settings/operations")).toEqual(["Workspace>/", "Settings>/settings", "Operations"]);
    // An importer, opened from Settings › Imports, links back there.
    expect(trail("/settings/imports/kitchen_inventory")).toEqual(["Workspace>/", "Settings>/settings", "Imports>/settings?view=imports", "Import"]);
    // One import's page.
    expect(trail("/settings/imports/log/0d0c3a4e-1111-4222-8333-944455556666")).toEqual(["Workspace>/", "Settings>/settings", "Imports>/settings?view=imports", "Import record"]);
    // The bulk file imports name themselves under Settings › Imports.
    expect(trail("/settings/imports/files/proposals")).toEqual(["Workspace>/", "Settings>/settings", "Imports>/settings?view=imports", "Import proposals"]);
    expect(trail("/settings/imports/files/beos")).toEqual(["Workspace>/", "Settings>/settings", "Imports>/settings?view=imports", "Import BEOs"]);
    expect(breadcrumbTrail("/inventory/bar", admin).some((crumb) => crumb.record)).toBe(false);
  });

  it("links a heading to the first tab the user can open", () => {
    // The heading's Overview first, for anyone who sees another tab.
    expect(trail("/sales/network", staff)).toEqual(["Workspace>/", "Sales>/sales/overview", "Network"]);
    // Signed out (e.g. tests rendering the header alone), every tab counts.
    expect(trail("/sales/network", null)).toEqual(["Workspace>/", "Sales>/sales/overview", "Network"]);
    // A record page names Network as its tab.
    expect(trail("/venues/v-1", staff)).toEqual(["Workspace>/", "Sales>/sales/overview", "Network>/sales/network", "Venue"]);
  });
});

// Nav wording is keyed by a fixed id, not the slug of the display name.
describe("nav wording keys", () => {
  it("keeps the keys the Admin's saved nav wording already uses", () => {
    // Every copyId was the slug of its name when keys moved to fixed ids, so
    // saved nav.* rows still match.
    for (const group of navigationGroups) {
      expect(group.copyId).toBe(copySlug(group.name));
      // Bar became Bar Inventory and kept its key.
      for (const tab of group.tabs) expect(tab.copyId).toBe(tab.copyId === "bar" ? tab.copyId : copySlug(tab.name));
    }
    expect(navKey("legacy")).toBe("nav.legacy");
  });

  it("gives one name per key", () => {
    const names = new Map<string, string>();
    const clash: string[] = [];
    for (const group of navigationGroups)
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
