import { roleKeyOf, type Actor } from "../../shared/access";
import { analyticsScope, can, type Action } from "../../shared/policy";
import { useSyncExternalStore } from "react";
import { adminAlwaysSees, navHidden, navHides, navShowingAll, navTabKey, onNavHiddenChanged, setNavShowingAll } from "../../shared/nav-visibility";
import type { NavIconName } from "../../shared/nav-icon-names";
import { customTabPath, mergeNav, untabbedPages, type NavLayoutDoc, type NavRemoval } from "../../shared/navigation-layout";
import { canSeePayments, editsSchedule, keepsCompanyTemplates } from "../../shared/visibility";
import { companySettingsLink, developerLink } from "../../shared/settings-tabs";
import { analyticsLink, reportFilterKeys } from "../../shared/analytics-tabs";

// The app's navigation map. The sidebar headings, the tabs at the top
// of each heading's pages and the header breadcrumb all read it, so a
// page moves in one place. UI convenience only: the API enforces permissions.

type Visibility = Action | ((actor: Actor) => boolean);
// A page's name for people. Its wording key is nav.<copyId>: the id is
// fixed, so renaming the name in code keeps the Admin's saved wording. Never
// change a copyId; to retire one, list it in shared/live-edit-renames.ts.
export type NavLabel = { copyId: string; label: string };
export type NavTab = {
  copyId: string;
  name: string;
  to: string;
  // Other URL prefixes whose pages below them this tab owns, e.g. event pages
  // (/events/<id>) live under Events › Overview. The prefix itself is no page
  // (its old list address was removed), so it is not owned.
  also?: string[];
  visible?: Visibility;
  // An Admin's own tab: its name is plain text, not live wording.
  custom?: boolean;
  // Removed for everyone in live edit: listed only to restore it.
  removed?: NavRemoval;
  // A built-in tab moved under another heading keeps its own
  // heading's id here (its "Who sees this" key); and the icon chosen for it.
  home?: string;
  icon?: NavIconName;
  // The Overview that opens a heading (withOverview): never a reason on its
  // own to show the heading.
  opener?: boolean;
  // A page of the heading with no tab until an Admin adds it in Company settings ›
  // Navigation. It keeps its address, breadcrumb and "Who sees this" key.
  untabbed?: true;
  // Query keys this page shares with the other tabs that name them (Analytics'
  // period and event types): the tab links between them keep the address's.
  carries?: readonly string[];
  // Its tab row shows even when this is the only tab the person may open.
  alone?: true;
};
export type NavGroup = {
  copyId: string;
  name: string;
  tabs: NavTab[];
  // Its pages without a tab, in an arranged heading (arrangedGroups).
  pages?: NavTab[];
  custom?: boolean;
  removed?: NavRemoval;
  icon?: NavIconName;
  // Outside the Admin's arrangement (developerGroup): always last, never moved,
  // renamed, hidden or shown from Company settings › Navigation.
  fixed?: true;
};
// Everything under a heading: its tabs, then its pages without one.
export const groupPlaces = (group: NavGroup): NavTab[] => [...group.tabs, ...(group.pages ?? [])];
// A heading with one tab of the same name (Messages): the settings that choose
// who sees each show one row, as hiding the heading hides its tab.
export const isOneTab = (group: NavGroup) => group.tabs.length === 1 && group.tabs[0].name === group.name;

// The wording key of a nav name.
export const navKey = (copyId: string) => `nav.${copyId}`;

// The Overview tab that opens a heading: shown to anyone who may
// open another tab under it, so a heading with nothing else for a role stays
// hidden. That counts the role's hidden tabs as closed. Its copyId is
// the Dashboard's, so the name is edited in one place. `opens` is an
// action the Overview needs as well, for a heading with a tab everyone may
// open (Marketing › Content) but an Overview that is still the heading's own.
const withOverview = (groupId: string, to: string, tabs: NavTab[], opens?: Action): NavTab[] => [
  {
    copyId: "overview",
    name: "Overview",
    to,
    opener: true,
    visible: (actor) => (!opens || can(actor, opens))
      && tabs.some((tab) => canSee(tab, actor) && !navHides(navHidden(), roleKeyOf(actor), groupId, tab.copyId)),
  },
  ...tabs,
];

// Marketing › Analytics is listed only once it holds something
// (setMarketingAnalyticsFilled below).
export const MARKETING_ANALYTICS_PATH = "/marketing/analytics";
let marketingAnalyticsFilled = false;

// The Analytics tabs about the whole business; Sales also opens for a
// salesperson, on their own leads.
const allAnalytics = (actor: Actor) => can(actor, "analytics.read") && analyticsScope(actor) === "all";

export const navigationGroups: NavGroup[] = [
  {
    copyId: "dashboard",
    name: "Dashboard",
    tabs: [
      { copyId: "overview", name: "Overview", to: "/" },
      { copyId: "tasks", name: "Tasks", to: "/tasks", visible: "tasks.read" },
      // No Approvals tab; the queue is Inventory › Order › Approvals.
    ],
  },
  // Getting, pitching and closing leads. Pipeline is the leads table past
  // Pitching, Leads (/leads) the same table for the early stages. The rest are
  // pages without a tab: opened from search and from links in other pages.
  {
    copyId: "sales",
    name: "Sales",
    tabs: [
      { copyId: "pipeline", name: "Pipeline", to: "/sales/pipeline", visible: "leads.read" },
      { copyId: "leads", name: "Leads", to: "/leads", visible: "leads.read" },
      { copyId: "proposals", name: "Proposals", to: "/proposals", visible: "proposals.read" },
      { copyId: "invoices", name: "Invoices", to: "/sales/invoices", visible: "payments.record" },
      { copyId: "time-tracking", name: "Time Tracking", to: "/sales/time-tracking", visible: (actor) => can(actor, "time.read") || can(actor, "reports.operations.read") },
      { copyId: "overview", name: "Overview", to: "/sales/overview", untabbed: true, visible: "leads.read" },
      { copyId: "contracts", name: "Contracts", to: "/leads/contracts", untabbed: true, visible: "proposals.read" },
      { copyId: "payment", name: "Payment", to: "/leads/payment", untabbed: true, visible: (actor) => can(actor, "events.read") && canSeePayments(actor, { assignedSalespersonId: actor.userId }) },
      { copyId: "past-events", name: "Past Events", to: "/sales/past-events", untabbed: true, visible: "events.read" },
      // Network holds the Clients and Venues tables; their record pages sit under it.
      { copyId: "network", name: "Network", to: "/sales/network", untabbed: true, also: ["/clients", "/venues"],
        visible: (actor) => can(actor, "clients.read") || can(actor, "venues.read") },
      // The Sales tracker and its reports.
      { copyId: "analytics", name: "Analytics", to: "/sales/analytics", untabbed: true, visible: "proposals.read" },
      // The price list salespeople quote from.
      { copyId: "pricing", name: "Pricing", to: "/sales/pricing", untabbed: true, visible: "proposals.read" },
      // Events › BEOs and Documents › BEOs are the tabs for this list.
      { copyId: "beos", name: "BEOs", to: "/beos", untabbed: true, visible: "beos.read" },
    ],
  },
  {
    copyId: "events",
    name: "Events",
    // The calendar with its events table is the Overview.
    tabs: [
      { copyId: "overview", name: "Overview", to: "/events/overview", also: ["/events"], visible: "events.read" },
      // Every event's BEO.
      { copyId: "production", name: "Production", to: "/production", visible: "production.read" },
      // Every BEO with its saved PDF, like Sales › Proposals.
      { copyId: "beos", name: "BEOs", to: "/events/beos", visible: "beos.read" },
    ],
  },
  {
    copyId: "staffing",
    name: "Staffing",
    tabs: [
      // Each person's own shifts and availability, for everyone on Staffing.
      { copyId: "my-schedule", name: "My Schedule", to: "/staffing/my-schedule", visible: "staff.read" },
      // The crew planner: only those who may edit the schedule.
      { copyId: "schedule", name: "Schedule", to: "/staffing/schedule", visible: (actor) => can(actor, "staff.read") && editsSchedule(actor) },
      { copyId: "staff-directory", name: "Staff Directory", to: "/staff", visible: "staff.read" },
      { copyId: "sops", name: "SOPs", to: "/sops", visible: "sops.read" },
      // Notes docs: the same list on Staffing, Marketing and Documents.
      { copyId: "notes", name: "Notes", to: "/staffing/notes", also: ["/notes"],
        visible: (actor) => can(actor, "staff.read") || can(actor, "sops.read") },
    ],
  },
  {
    copyId: "compensation",
    name: "Compensation",
    tabs: [
      // Everyone's own hours and pay.
      { copyId: "hours", name: "Hours", to: "/compensation/hours", visible: "auth.read" },
      { copyId: "earnings", name: "Earnings", to: "/compensation/earnings", visible: "auth.read" },
      // Everyone else's: Admin and Software Engineer by default (the Staff pay area).
      { copyId: "staff-hours", name: "Staff Hours", to: "/compensation/staff-hours", visible: "staff.pay.read" },
      { copyId: "payroll", name: "Payroll", to: "/compensation/payroll", visible: "staff.pay.read" },
    ],
  },
  {
    copyId: "inventory",
    name: "Inventory",
    tabs: [
      // Inventory | Bar Inventory | Order | Vendors (and Photos).
      { copyId: "inventory", name: "Inventory", to: "/inventory", visible: "inventory.read" },
      // Bar stock's tab keeps its address, /inventory/bar, and its key "bar"
      // (saved wording and who sees it) now it reads Bar Inventory.
      { copyId: "bar", name: "Bar Inventory", to: "/inventory/bar", visible: "inventory.read" },
      // Ordering: order lists, approvals and what needs reordering.
      // Replaces Purchasing and Low stock.
      { copyId: "order", name: "Order", to: "/inventory/order", also: ["/inventory/orders"], visible: "inventory.read" },
      { copyId: "vendors", name: "Vendors", to: "/vendors", visible: "vendors.read" },
      // Inventory photos.
      { copyId: "photos", name: "Photos", to: "/inventory/photos", visible: "inventory.read" },
    ],
  },
  {
    copyId: "kitchen",
    name: "Kitchen",
    // Kitchen opens on its Overview: the next 14 days' menu items.
    // An event's kitchen menu page (/kitchen/events/<id>) opens from it.
    tabs: [
      { copyId: "overview", name: "Overview", to: "/kitchen/overview", also: ["/kitchen/events"], visible: (actor) => can(actor, "events.read") && can(actor, "recipes.read") },
      { copyId: "recipes", name: "Recipes", to: "/recipes", visible: "recipes.read" },
      // Kitchen Ingredients are only under Kitchen.
      { copyId: "ingredients", name: "Ingredients", to: "/kitchen/ingredients", visible: "recipes.read" },
      // Every menu PDF: Documents of type Menu and the client recipe book.
      { copyId: "menus", name: "Menus", to: "/kitchen/menus", visible: "recipes.read" },
      { copyId: "packages", name: "Packages", to: "/kitchen/packages", visible: "settings.manage" },
      // Kitchen photos.
      { copyId: "photos", name: "Photos", to: "/kitchen/photos", visible: "recipes.read" },
    ],
  },
  // Marketing's tabs: Content (the old Photos tab, renamed) keeps the
  // old Marketing tab's URL; Events replaces Movies and Other Events, whose old
  // addresses forward to it. Every tab but Notes is its own page
  // (marketing.<copyId>, heading-overview.tsx); its header links to its note
  // on Notes.
  {
    copyId: "marketing",
    name: "Marketing",
    // Overview keeps marketing.read even though Content is for everyone.
    tabs: withOverview("marketing", "/marketing/overview", [
      { copyId: "socials", name: "Socials", to: "/marketing/socials", visible: "marketing.read" },
      { copyId: "influencers", name: "Influencers", to: "/marketing/influencers", visible: "marketing.read" },
      // The content library is for everyone signed in.
      { copyId: "content", name: "Content", to: "/marketing", visible: "auth.read" },
      { copyId: "partners", name: "Partners", to: "/marketing/partners", visible: "marketing.read" },
      { copyId: "events", name: "Events", to: "/marketing/events", visible: "marketing.read" },
      { copyId: "orders", name: "Orders", to: "/marketing/orders", visible: "marketing.read" },
      { copyId: "seo", name: "SEO", to: "/marketing/seo", visible: "marketing.read" },
      { copyId: "website", name: "Website", to: "/marketing/website", visible: "marketing.read" },
      // The same page as Sales › Analytics › Marketing analytics.
      // Listed once an Admin has added a card or text to it (and in
      // live edit, to add one); its address keeps working either way.
      { copyId: "analytics", name: "Analytics", to: MARKETING_ANALYTICS_PATH,
        visible: (actor) => can(actor, "marketing.read") && (marketingAnalyticsFilled || navShowingAll()) },
      { copyId: "notes", name: "Notes", to: "/marketing/notes", visible: "marketing.read" },
    ], "marketing.read"),
  },
  // Messages: one page, so the heading opens it; the sidebar shows
  // its unread count (AppShell). Everyone who signs in may use it.
  {
    copyId: "messages",
    name: "Messages",
    tabs: [{ copyId: "messages", name: "Messages", to: "/messages", visible: "messages.use" }],
  },
  {
    copyId: "documents",
    name: "Documents",
    tabs: withOverview("documents", "/documents/overview", [
      { copyId: "documents", name: "Documents", to: "/documents" },
      // Template documents only: hidden from a role the Admin hid the
      // Documents tab from, and can be hidden on its own too.
      { copyId: "templates", name: "Templates", to: "/documents/templates",
        visible: (actor) => !navHides(navHidden(), roleKeyOf(actor), "documents", "documents") },
      // Like Templates, hidden from a role the Documents tab is hidden from.
      { copyId: "notes", name: "Notes", to: "/documents/notes",
        visible: (actor) => !navHides(navHidden(), roleKeyOf(actor), "documents", "documents") },
      // The same BEOs list as Events › BEOs; like Templates, hidden
      // from a role the Documents tab is hidden from.
      { copyId: "beos", name: "BEOs", to: "/documents/beos",
        visible: (actor) => can(actor, "beos.read") && !navHides(navHidden(), roleKeyOf(actor), "documents", "documents") },
    ]),
  },
  // The business reports, a page per part of the business. Sales › Analytics
  // (the Sales tracker's reports) and App analytics are other pages.
  {
    copyId: "analytics",
    name: "Analytics",
    tabs: [
      { copyId: "overview", name: "Overview", to: analyticsLink("overview"), visible: allAnalytics, carries: reportFilterKeys },
      { copyId: "sales", name: "Sales", to: analyticsLink("sales"), visible: "analytics.read", carries: reportFilterKeys, alone: true },
      { copyId: "profitability", name: "Profitability", to: analyticsLink("profitability"), visible: allAnalytics, carries: reportFilterKeys },
      { copyId: "clients-venues", name: "Clients & Venues", to: analyticsLink("clients-venues"), visible: allAnalytics, carries: reportFilterKeys },
      { copyId: "operations", name: "Operations", to: analyticsLink("operations"), visible: allAnalytics, carries: reportFilterKeys },
    ],
  },
  // How the business works; each person's own settings are the gear
  // (secondaryPages). Always in sight of Admin, with its Navigation tab
  // (adminAlwaysSees in shared/nav-visibility.ts).
  {
    copyId: "company-settings",
    name: "Company Settings",
    tabs: [
      { copyId: "company", name: "Company", to: companySettingsLink("company"), visible: "settings.manage" },
      // People (users.manage), and roles and access for the Admin.
      { copyId: "staff", name: "Staff", to: companySettingsLink("staff"), visible: "users.manage" },
      // The pay schedule and pay rates (the Staff Pay area).
      { copyId: "compensation", name: "Compensation", to: companySettingsLink("compensation"), visible: "staff.pay.read" },
      { copyId: "lists", name: "Lists", to: companySettingsLink("lists"), visible: "settings.manage" },
      { copyId: "events", name: "Events", to: companySettingsLink("events"), visible: "settings.manage" },
      { copyId: "inventory", name: "Inventory", to: companySettingsLink("inventory"), visible: "settings.manage" },
      // An importer's page, one import's and the bulk file imports sit below it.
      { copyId: "imports", name: "Imports", to: companySettingsLink("imports"), also: ["/settings/imports"],
        visible: (actor) => can(actor, "settings.manage") && can(actor, "imports.run") },
      // Structured proposal and BEO templates (Admin) and the company's email
      // templates. A person's own are in Settings › My Templates.
      { copyId: "templates", name: "Templates", to: companySettingsLink("templates"), visible: keepsCompanyTemplates },
      { copyId: "history", name: "History", to: companySettingsLink("history"), visible: "settings.manage" },
      // Whoever may arrange the sidebar.
      { copyId: "navigation", name: "Navigation", to: companySettingsLink("navigation"),
        visible: (actor) => can(actor, "layout.edit") && can(actor, "copy.edit") },
    ],
  },
];

// Developer: what only whoever maintains the app needs (the Software Engineer).
// Not one of the headings above, which the Admin arranges and shows by role, so
// Company settings › Navigation and its saved lists never hold it. A new tab
// goes in this order: Roles & access, App analytics, Connections, Imports,
// Navigation, Feedback.
export const developerGroup: NavGroup = {
  copyId: "developer",
  name: "Developer",
  fixed: true,
  tabs: [
    // Counts and timings of how the app is used.
    { copyId: "app-analytics", name: "App Analytics", to: developerLink("analytics"), visible: "usage.analytics" },
    // Outside services' status and setup steps.
    { copyId: "connections", name: "Connections", to: developerLink("connections"), visible: "developer.read" },
  ],
};

// ---- The Admin's arrangement --------------------------------------------
// The saved document (loaded with the permissions matrix, src/app/auth.tsx) and,
// while live edit stages a change, its preview. Screens re-render on a change.
let savedNavLayout: NavLayoutDoc | null = null;
let previewNavLayout: NavLayoutDoc | null | undefined;
let navVersion = 0;
const navListeners = new Set<() => void>();
const navChanged = () => {
  navVersion += 1;
  for (const listener of navListeners) listener();
};
// Who sees what (role_nav_hidden) re-renders the same screens.
onNavHiddenChanged(navChanged);
export const savedNavigationLayout = () => savedNavLayout;
export function setNavLayout(doc: NavLayoutDoc | null) {
  if (JSON.stringify(doc) === JSON.stringify(savedNavLayout)) return;
  savedNavLayout = doc;
  navChanged();
}
// undefined: no preview, the saved arrangement shows.
export function setNavLayoutPreview(doc: NavLayoutDoc | null | undefined) {
  if (JSON.stringify(doc) === JSON.stringify(previewNavLayout)) return;
  previewNavLayout = doc;
  navChanged();
}
// Live edit showing everything to the Admin changes what shows too.
export function setNavShowingEverything(on: boolean) {
  if (navShowingAll() === on) return;
  setNavShowingAll(on);
  navChanged();
}
// Whether Marketing analytics holds anything the Admin added, from
// its saved page layout (useMarketingAnalyticsShown, marketing-analytics.ts).
export function setMarketingAnalyticsFilled(on: boolean) {
  if (marketingAnalyticsFilled === on) return;
  marketingAnalyticsFilled = on;
  navChanged();
}
export function useNavigationVersion() {
  return useSyncExternalStore(
    (listener) => {
      navListeners.add(listener);
      return () => navListeners.delete(listener);
    },
    () => navVersion,
    () => navVersion,
  );
}
export const currentNavLayout = () => (previewNavLayout !== undefined ? previewNavLayout : savedNavLayout);

// The headings and tabs in force: the code's, in the Admin's order, with the
// Admin's own headings and tabs; removed ones only when `removed` is asked for.
// Developer comes after them all.
export function arrangedGroups(removed = false): NavGroup[] {
  const merged = mergeNav(navigationGroups, currentNavLayout());
  const arranged = merged.flatMap((group): NavGroup[] => {
    if (group.removed && !removed) return [];
    const code = navigationGroups.find((each) => each.copyId === group.id);
    const tabs = group.tabs.flatMap((tab): NavTab[] => {
      if (tab.removed && !removed) return [];
      const home = tab.custom ? undefined : navigationGroups.find((each) => each.copyId === (tab.from ?? group.id));
      const builtin = home?.tabs.find((each) => each.copyId === tab.id);
      const base: NavTab = builtin ?? { copyId: tab.id, name: tab.name ?? tab.id, to: customTabPath(group.id, tab.id) };
      return [{
        ...base,
        ...(tab.custom ? { custom: true, name: tab.name ?? base.name } : {}),
        ...(tab.removed ? { removed: tab.removed } : {}),
        ...(tab.from ? { home: tab.from } : {}),
        ...(tab.icon ? { icon: tab.icon } : {}),
      }];
    });
    const without = untabbedPages(navigationGroups, merged, group.id);
    const pages = code?.tabs.filter((tab) => without.includes(tab.copyId)) ?? [];
    return [{
      copyId: group.id,
      name: code?.name ?? group.name ?? group.id,
      tabs,
      ...(pages.length ? { pages } : {}),
      ...(group.custom ? { custom: true } : {}),
      ...(group.removed ? { removed: group.removed } : {}),
      ...(group.icon ? { icon: group.icon } : {}),
    }];
  });
  return [...arranged, developerGroup];
}

// Pages outside the headings: the bottom of the sidebar.
export const otherPages: Record<string, NavLabel> = {
  "/settings": { copyId: "settings", label: "Settings" },
  "/help": { copyId: "help-resources", label: "Help & Resources" },
};

// Pages below a tab that aren't records.
const subPages: Record<string, NavLabel> = {
  "/leads/dashboard": { copyId: "lead-dashboard", label: "Lead Dashboard" },
  "/tasks/all": { copyId: "all-tasks", label: "All Tasks" },
  "/tasks/templates": { copyId: "templates", label: "Templates" },
  // The approval queue, a tab of Inventory › Order.
  "/inventory/order/approvals": { copyId: "approvals", label: "Approvals" },
  "/sops/new": { copyId: "new-sop", label: "New SOP" },
  "/recipes/client": { copyId: "client-recipe-book", label: "Client Recipe Book" },
  "/settings/collector": { copyId: "collector-health", label: "Collector Health" },
  "/settings/usage": { copyId: "usage", label: "Usage" },
  "/settings/operations": { copyId: "operations", label: "Operations" },
  // The bulk file imports, below Company settings › Imports.
  "/settings/imports/files/proposals": { copyId: "import-proposals", label: "Import Proposals" },
  "/settings/imports/files/beos": { copyId: "import-beos", label: "Import BEOs" },
  // Help › Manage guides, and a guide being written.
  "/help/guides": { copyId: "manage-guides", label: "Manage Guides" },
  "/help/guides/new": { copyId: "new-guide", label: "New Guide" },
  // Every released version, below Help & resources.
  "/help/changelog": { copyId: "whats-new", label: "What's New" },
};

// `<base>/<id>` is a record page. Named kinds are looked up for their name; the
// others show a fixed label.
export const namedRecordKinds = [
  "clients",
  "leads",
  "events",
  "venues",
  "vendors",
  "inventory",
  "recipes",
  "staff",
  "tasks",
  "sops",
  "invoices",
  "proposals",
  "beos",
  "order-lists",
  "notes",
  "influencers",
  "documents",
  "guides",
] as const;
export type RecordKind = (typeof namedRecordKinds)[number];
// What a person needs to read each named kind. A record they may not read gets
// the "Not available" crumb, as a page hidden from their role does.
const recordReads: Partial<Record<RecordKind, Action>> = {
  clients: "clients.read",
  leads: "leads.read",
  events: "events.read",
  venues: "venues.read",
  vendors: "vendors.read",
  inventory: "inventory.read",
  recipes: "recipes.read",
  staff: "staff.read",
  tasks: "tasks.read",
  sops: "sops.read",
  invoices: "payments.record",
  proposals: "proposals.read",
  beos: "beos.read",
  "order-lists": "inventory.read",
  influencers: "marketing.read",
};
const mayRead = (actor: Actor | null, kind: RecordKind) => {
  const read = recordReads[kind];
  return !actor || !read || can(actor, read);
};
// A named kind's label shows until the record's name loads, or if it can't.
type RecordBase = NavLabel & { kind?: RecordKind };
const recordBases: Record<string, RecordBase> = {
  "/clients": { kind: "clients", copyId: "client", label: "Client" },
  "/leads": { kind: "leads", copyId: "lead", label: "Lead" },
  "/events": { kind: "events", copyId: "event", label: "Event" },
  "/venues": { kind: "venues", copyId: "venue", label: "Venue" },
  "/vendors": { kind: "vendors", copyId: "vendor", label: "Vendor" },
  "/inventory": { kind: "inventory", copyId: "item", label: "Item" },
  "/recipes": { kind: "recipes", copyId: "recipe", label: "Recipe" },
  "/staff": { kind: "staff", copyId: "staff-member", label: "Staff Member" },
  // An event's kitchen menu, under Kitchen › Overview.
  "/kitchen/events": { kind: "events", copyId: "event-menu", label: "Event Menu" },
  "/tasks": { kind: "tasks", copyId: "task", label: "Task" },
  "/sops": { kind: "sops", copyId: "sop", label: "SOP" },
  "/sales/invoices": { kind: "invoices", copyId: "invoice", label: "Invoice" },
  "/proposals": { kind: "proposals", copyId: "proposal", label: "Proposal" },
  "/inventory/orders": { kind: "order-lists", copyId: "order-list", label: "Order List" },
  "/notes": { kind: "notes", copyId: "note", label: "Note" },
  "/marketing/influencers": { kind: "influencers", copyId: "influencer", label: "Influencer" },
  "/documents": { kind: "documents", copyId: "document", label: "Document" },
  // A help guide's page.
  "/help/guides": { kind: "guides", copyId: "guide", label: "Guide" },
  "/inventory/counts": { copyId: "stock-count", label: "Stock Count" },
  "/settings/imports": { copyId: "import", label: "Import" },
  // One import's own page.
  "/settings/imports/log": { copyId: "import-record", label: "Import Record" },
};
// A BEO belongs to its event (/events/<event id>/beo/<BEO id>) but is listed
// under Events › BEOs, its own list; its name is its event's.
const beoPage = /^(\/events\/([^/]+)\/beo\/[^/]+)(\/edit)?$/;
const beoNoun: NavLabel = { copyId: "beo", label: "BEO" };
// Path segments with no page of their own: count mode (/inventory/counts/:id)
// sits under Inventory now the Counts list is gone; the bulk file imports and
// one import's page under Company settings › Imports, which lists them.
const passThrough = new Set(["/inventory/counts", "/settings/imports/files", "/settings/imports/log"]);
// Pages below a record: an event's Operations, a proposal's options, a proposal's,
// BEO's or guide's editor.
const recordChildren: Record<string, NavLabel> = {
  operations: { copyId: "operations", label: "Operations" },
  options: { copyId: "compare-options", label: "Compare Options" },
  edit: { copyId: "edit", label: "Edit" },
};

// The tab's own rule: its area permission or `visible` check.
export function canSee(tab: NavTab, actor: Actor | null) {
  if (!tab.visible) return true;
  if (!actor) return false;
  return typeof tab.visible === "function" ? tab.visible(actor) : can(actor, tab.visible);
}
// Whether the Admin hid this tab, or its heading, from the actor's role in
// Company settings › Roles & permissions. It only narrows: a tab that isn't
// hidden still needs canSee.
// A tab moved under another heading keeps its own key.
export function navHiddenFor(group: NavGroup, tab: NavTab, actor: Actor | null) {
  if (!actor) return false;
  const role = roleKeyOf(actor);
  if (!tab.home || tab.home === group.copyId) return navHides(navHidden(), role, group.copyId, tab.copyId);
  if (adminAlwaysSees(role, navTabKey(tab.home, tab.copyId))) return false;
  return navHides(navHidden(), role, group.copyId) || navHides(navHidden(), role, navTabKey(tab.home, tab.copyId));
}
const opens = (group: NavGroup, tab: NavTab, actor: Actor | null) =>
  !tab.removed && canSee(tab, actor) && !navHiddenFor(group, tab, actor);
export const visibleTabs = (group: NavGroup, actor: Actor | null) => group.tabs.filter((tab) => opens(group, tab, actor));
// A heading's tabs and its pages without one that the user may open.
export const visiblePlaces = (group: NavGroup, actor: Actor | null) => groupPlaces(group).filter((tab) => opens(group, tab, actor));
// Where a tab links to from another: its page, with the shared filters the
// address has now when both tabs carry them.
export function tabLink(tab: NavTab, from: NavTab, search: string): string {
  const keys = tab.carries?.filter((key) => from.carries?.includes(key)) ?? [];
  const kept = new URLSearchParams([...new URLSearchParams(search)].filter(([key]) => keys.includes(key))).toString();
  return kept ? `${tab.to}?${kept}` : tab.to;
}
// The same for any link to a tab (its heading's, a breadcrumb's) from the page
// the person is on.
export function linkFrom(match: NavMatch | null, search: string, to: string): string {
  const tab = match?.tab.carries && arrangedGroups(true).flatMap((group) => group.tabs).find((each) => each.to === to);
  return tab ? tabLink(tab, match.tab, search) : to;
}
// Headings with no tab the user may open are hidden. Its
// Overview alone doesn't count: a heading whose other tabs are all
// hidden from the role, or moved under another heading, is hidden too.
export const visibleGroups = (actor: Actor | null) =>
  arrangedGroups()
    .map((group) => ({ ...group, tabs: visibleTabs(group, actor) }))
    .filter((group) => group.tabs.some((tab) => !tab.opener));

// The headings whose pages a button or a help guide can point at: every one,
// with Developer only for a person who opens it (`developer`).
export const linkableGroups = (developer: boolean) => arrangedGroups().filter((group) => developer || !group.fixed);

// The first page a role may open: its landing page when the Dashboard's
// Overview is hidden from it.
export const firstVisiblePage = (actor: Actor | null): string | null =>
  visibleGroups(actor)[0]?.tabs[0]?.to ?? null;

const owns = (prefix: string, pathname: string) =>
  prefix === "/" ? pathname === "/" : pathname === prefix || pathname.startsWith(`${prefix}/`);
// An `also` prefix owns only the pages below it.
const ownsBelow = (prefix: string, pathname: string) => pathname.startsWith(`${prefix}/`);

export type NavMatch = { group: NavGroup; tab: NavTab; prefix: string };
// The heading and tab a URL belongs to: the longest owned prefix wins, so
// /inventory/orders/<id> is Inventory › Order, not Inventory. A page under
// two headings goes to `preferredGroup` (the heading it was opened from), and
// otherwise to the first heading.
export function matchNavigation(pathname: string, preferredGroup?: string): NavMatch | null {
  let best: NavMatch | null = null;
  // Removed tabs too: their pages show "Not available".
  for (const group of arrangedGroups(true))
    for (const tab of groupPlaces(group))
      for (const prefix of [tab.to, ...(tab.also ?? [])]) {
        if (prefix === tab.to ? !owns(prefix, pathname) : !ownsBelow(prefix, pathname)) continue;
        const longer = !best || prefix.length > best.prefix.length;
        const preferred =
          best && prefix.length === best.prefix.length && group.name === preferredGroup;
        if (longer || preferred) best = { group, tab, prefix };
      }
  return best;
}

// Whether every heading and tab that owns a page is hidden from the actor's role.
// A page under two headings stays open while one still shows it.
export function pageHiddenFrom(match: NavMatch, actor: Actor | null) {
  if (!actor) return false;
  const owners = arrangedGroups(true).flatMap((group) =>
    groupPlaces(group)
      .filter((tab) => [tab.to, ...(tab.also ?? [])].includes(match.prefix))
      .map((tab) => ({ group, tab })),
  );
  // A tab or heading removed for everyone is hidden too, except in
  // live edit, which shows everything.
  const removed = (group: NavGroup, tab: NavTab) => !navShowingAll() && Boolean(group.removed || tab.removed);
  return owners.every(({ group, tab }) => removed(group, tab) || navHiddenFor(group, tab, actor));
}

export type Crumb = {
  label: string;
  // The label's wording key is nav.<copyId>.
  copyId: string;
  // Omitted on the last crumb, which is the current page.
  to?: string;
  // A record whose name replaces the label once it loads.
  record?: { kind: RecordKind; id: string };
  // An Admin's own heading or tab: plain text, not live wording.
  plain?: boolean;
};

// The heading and tab crumbs. The name shows once when the tab would only repeat
// the heading: a heading with one page, a tab with the heading's name
// (Inventory › Inventory), or the heading's own Overview above one of its pages
// (an event, an event's kitchen menu). The heading then links to that
// tab: "Workspace / Kitchen / <event>".
function placeCrumbs({ group, tab }: NavMatch, actor: Actor | null, below: boolean): Crumb[] {
  // Without a signed-in user (tests, sign-in) every tab is listed.
  const tabs = actor ? visibleTabs(group, actor) : group.tabs;
  const overview = below && tab.copyId === "overview" && (!tab.home || tab.home === group.copyId);
  const once = groupPlaces(group).length < 2 || overview || tab.name === group.name;
  const heading: Crumb = { copyId: group.copyId, label: group.name, to: once ? tab.to : (tabs[0] ?? tab).to, ...(group.custom ? { plain: true } : {}) };
  if (once) return [heading];
  return [heading, { copyId: tab.copyId, label: tab.name, to: tab.to, ...(tab.custom ? { plain: true } : {}) }];
}

// Tab pages whose address also opens one of their records, by the query key
// that names it: an album of Marketing › Content is /marketing?album=<id>.
const recordKeys: Record<string, string> = { "/marketing": "album" };
// The page below its tab that such an address shows, without the filters beside
// it; null for every other address (the tab's own page included).
export function pageBelowTab(address: string): string | null {
  const [pathname, query = ""] = address.split("?");
  const key = Object.hasOwn(recordKeys, pathname) ? recordKeys[pathname] : null;
  const record = key && new URLSearchParams(query).get(key);
  return record ? `${pathname}?${key}=${encodeURIComponent(record)}` : null;
}

// A record's name in a crumb: at most 40 characters, cut with an ellipsis (the
// crumb shows the full name on hover).
export const CRUMB_NAME_MAX = 40;
export const crumbName = (name: string) =>
  name.length > CRUMB_NAME_MAX ? `${name.slice(0, CRUMB_NAME_MAX).trimEnd()}…` : name;

// Where a page lives, the same however it was reached: Workspace /
// <Heading> / <Tab> / <Record> / <page below the record>. A record listed in
// another record's page names its own list: a proposal is under Sales ›
// Proposals, a BEO under Events › BEOs, an invoice under Sales › Invoices.
// Every crumb but the last links to its page. `address` is a path; its query
// string, if any, names no page.
export function breadcrumbTrail(
  address: string,
  actor: Actor | null,
  preferredGroup?: string,
): Crumb[] {
  const [pathname] = address.split("?");
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const crumbs: Crumb[] = [{ copyId: "workspace", label: "Workspace", to: "/" }];
  const notAvailable = () => finish([crumbs[0], { copyId: "not-available", label: "Not Available" }]);
  const match = matchNavigation(path, preferredGroup);
  let covered: string;
  // A page hidden from the role names no heading or tab.
  if (match && pageHiddenFrom(match, actor)) return notAvailable();
  const beo = beoPage.exec(path);
  if (beo) {
    const list = matchNavigation("/events/beos");
    if (!list || pageHiddenFrom(list, actor) || !mayRead(actor, "beos")) return notAvailable();
    const [, page, event, edit] = beo;
    crumbs.push(...placeCrumbs(list, actor, true), { ...beoNoun, to: page, record: { kind: "beos", id: decodeURIComponent(event) } });
    if (edit) crumbs.push({ ...recordChildren.edit, to: path });
    return finish(crumbs);
  }
  if (match) {
    crumbs.push(...placeCrumbs(match, actor, path !== match.tab.to));
    covered = match.prefix;
  } else {
    const other = Object.keys(otherPages).find((prefix) => owns(prefix, path));
    if (!other) return finish([...crumbs, { copyId: "page-not-found", label: "Page Not Found" }]);
    crumbs.push({ ...otherPages[other], to: other });
    covered = other;
  }
  const rest = path.slice(covered === "/" ? 1 : covered.length + 1).split("/").filter(Boolean);
  let base = covered;
  for (let index = 0; index < rest.length; index += 1) {
    const segment = rest[index];
    const next = `${base}/${segment}`;
    if (subPages[next] || passThrough.has(next)) {
      if (subPages[next]) crumbs.push({ ...subPages[next], to: next });
      base = next;
      continue;
    }
    const record = recordBases[base];
    if (record) {
      const { kind, ...noun } = record;
      if (kind && !mayRead(actor, kind)) return notAvailable();
      crumbs.push({ ...noun, to: next, ...(kind ? { record: { kind, id: decodeURIComponent(segment) } } : {}) });
      // A page below the record: "<event> / Operations", "<proposal> / Edit".
      const child = rest[index + 1] && recordChildren[rest[index + 1]];
      if (child) crumbs.push({ ...child, to: `${next}/${rest[index + 1]}` });
      // One of a proposal's options: "<proposal> / Compare Options / Edit".
      if (rest[index + 1] === "options" && rest[index + 3] === "edit") crumbs.push({ ...recordChildren.edit, to: path });
      break;
    }
    break;
  }
  return finish(crumbs);
}
const finish = (crumbs: Crumb[]) =>
  crumbs.map((crumb, index) => (index === crumbs.length - 1 ? { ...crumb, to: undefined } : crumb));

// The sidebar's bottom links: each person's own Settings (the gear), and Help.
export const secondaryPages = [
  { copyId: "settings", name: "Settings", to: "/settings" },
  { copyId: "help-resources", name: "Help & Resources", to: "/help" },
] as const;
