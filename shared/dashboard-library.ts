import { roleKeyOf, type Actor } from "./access";
import { blockVisible } from "./block-visibility";
import type { CardSketch, DashboardCard } from "./dashboard-cards";
import { adminDashboardCards, libraryCardId } from "./dashboard-layout";
import { cardTitle, type LayoutBlock, type LayoutDoc } from "./layout";
import { navHiddenBy, navTabKey, type NavHidden } from "./nav-visibility";
import { customTabPageKey, customTabPath, type NavLayoutDoc } from "./navigation-layout";
import { cardOrganizerKind, organizerTitleBase } from "./organizers";
import { blockShown } from "./page-grid";
import { can, leadScope, type Action } from "./policy";
import { DASHBOARD_PAGE_KEY } from "./role-permissions";
import { canSeePayments, editsSchedule } from "./visibility";

// Every card a person can put on their own Dashboard: the cards on the Admin's
// Dashboard layout, and the cards on other pages that need no record chosen (a
// card of one event, lead or task is never here). Each names the page it sits
// on. A person gets only the cards of pages they may open, by the page's own
// permission and what the Admin hid from their role; the data still comes from
// that page's own requests, with their own permission checks. A new block on a
// page with cards here is added to `pages` or named in `notOffered` (a unit
// test asks for one or the other).

type Allowed = Action | ((actor: Actor) => boolean);
const allows = (allowed: Allowed | undefined, actor: Actor) =>
  !allowed || (typeof allowed === "function" ? allowed(actor) : can(actor, allowed));

type Card = { block: string; title: string; description: string; sketch: CardSketch; allowed?: Allowed; path?: string };
// Where a page sits: the tab it belongs to ("sales.leads"), the other tabs that
// must be open too, its name when it isn't the tab itself, and who may open it.
type Place = { tab: string; name: string; nameId?: string; path: string; needs?: string[]; allowed: Allowed };
export type LibraryPage = { pageKey: string; places: Place[]; cards: Card[] };

const headings: Record<string, string> = {
  dashboard: "Dashboard", sales: "Sales", events: "Events", staffing: "Staffing", compensation: "Compensation", inventory: "Inventory",
  kitchen: "Kitchen", marketing: "Marketing", documents: "Documents",
};

const page = (pageKey: string, place: Place | Place[], cards: Card[]): LibraryPage => ({ pageKey, places: [place].flat(), cards });
const card = (block: string, title: string, sketch: CardSketch, description: string, more: Pick<Card, "allowed" | "path"> = {}): Card =>
  ({ block, title, description, sketch, ...more });

const timeTracking: Omit<Place, "path" | "allowed"> = { tab: "sales.time-tracking", name: "Time Tracking" };
const network: Omit<Place, "path" | "allowed"> = { tab: "sales.network", name: "Network" };
const analytics: Omit<Place, "path" | "allowed"> = { tab: "sales.analytics", name: "Analytics" };
const readsOperations = (actor: Actor) => can(actor, "reports.operations.read") && can(actor, "time.read") && can(actor, "leads.read");
const documentsTab = ["documents.documents"];

export const libraryPages: readonly LibraryPage[] = [
  page("tasks.dashboard", { tab: "dashboard.tasks", name: "Tasks", path: "/tasks", allowed: "tasks.read" }, [
    card("my-tasks", "My Tasks", "list", "The open tasks assigned to you."),
    card("all-tasks", "All Tasks", "list", "Every open task you can see."),
    card("overseeing", "Managing", "list", "The open tasks you manage."),
    card("needs-delegation", "Needs Delegation", "list", "Tasks coming up with nobody on them.", { allowed: "tasks.triage" }),
    card("needs-approval", "Needs Approval", "list", "Finished tasks waiting for your approval."),
  ]),
  page("tasks.all", { tab: "dashboard.tasks", name: "All Tasks", nameId: "all-tasks", path: "/tasks/all", allowed: "tasks.read" }, [
    card("list", "Task List", "table", "The full task table with its filters."),
  ]),
  page("tasks.templates", { tab: "dashboard.tasks", name: "Templates", nameId: "templates", path: "/tasks/templates", allowed: "tasks.templates" }, [
    card("templates", "Task Templates", "list", "The task lists that can be added to an event."),
  ]),

  page("sales.pipeline", { tab: "sales.pipeline", name: "Pipeline", path: "/sales/pipeline", allowed: "leads.read" }, [
    card("lead-table", "Pipeline", "table", "Leads past the pitching stage."),
  ]),
  page("leads.inbox", { tab: "sales.leads", name: "Leads", path: "/leads", allowed: "leads.read" }, [
    card("lead-table", "Leads", "table", "New leads and those being pitched."),
  ]),
  page("leads.dashboard", { tab: "sales.leads", name: "Lead Dashboard", nameId: "lead-dashboard", path: "/leads/dashboard", allowed: "leads.read" }, [
    card("totals", "Lead Totals", "tiles", "How many leads came in and how many were booked."),
    card("by-source", "Leads By Source", "chart", "Leads and bookings for each lead source."),
    card("by-channel", "Leads By Channel", "table", "Leads and bookings for each channel."),
    card("by-status", "Leads By Status", "table", "How many leads are at each status."),
    card("by-salesperson", "Leads By Salesperson", "table", "Each salesperson's leads and bookings.", { allowed: (actor) => leadScope(actor) === "all" }),
  ]),
  page("proposals.library", { tab: "sales.proposals", name: "Proposals", path: "/proposals", allowed: "proposals.read" }, [
    card("files", "Proposals", "table", "Every proposal with its lead's status and files."),
  ]),
  page("sales.invoices", { tab: "sales.invoices", name: "Invoices", path: "/sales/invoices", allowed: "payments.record" }, [
    card("invoices", "Invoices", "table", "Every invoice with what is paid and due."),
  ]),
  page("reports.time", { ...timeTracking, path: "/sales/time-tracking", allowed: "time.read" }, [
    card("people", "Time By Person", "table", "Active time in the CRM for each person."),
    card("effort", "Time By Event", "table", "Active time in the CRM for each event.", { path: "/sales/time-tracking?view=by-event" }),
    card("by-date", "Time By Date", "table", "Active time in the CRM for each day.", { path: "/sales/time-tracking?view=by-date" }),
  ]),
  page("reports.operations", { ...timeTracking, path: "/sales/time-tracking?tab=operations", allowed: readsOperations }, [
    card("time", "Time Per Event and Proposal", "table", "Time spent on each event and proposal in the last 30 days."),
    card("workload", "Workload By Person and Activity", "table", "What each person spent time on in the last 30 days."),
    card("leads", "Lead Source and Channel", "table", "Where the leads of the last 30 days came from."),
    card("rentals", "Rental Utilization", "table", "How often each rental item was used in the last 30 days."),
    card("orders", "Order Spend By Vendor and Month", "table", "What was ordered from each vendor."),
  ]),
  page("sales.overview", { tab: "sales.overview", name: "Overview", path: "/sales/overview", allowed: "leads.read" }, [
    card("sales-tiles", "Sales Tiles", "tiles", "The sales numbers at a glance."),
    card("needs-action", "Needs Action", "list", "Leads and events waiting for a next step."),
  ]),
  page("leads.contracts", { tab: "sales.contracts", name: "Contracts", path: "/leads/contracts", allowed: "proposals.read" }, [
    card("list", "Contracts", "table", "Signed contracts with their files and open addendums."),
  ]),
  page("leads.payment", {
    tab: "sales.payment", name: "Payment", path: "/leads/payment",
    allowed: (actor) => can(actor, "events.read") && canSeePayments(actor, { assignedSalespersonId: actor.userId }),
  }, [
    card("list", "Payments", "table", "Payments due and received."),
  ]),
  page("sales.past-events", { tab: "sales.past-events", name: "Past Events", path: "/sales/past-events", allowed: "events.read" }, [
    card("table", "Past Events", "table", "Events before today, newest first."),
  ]),
  page("clients.list", { ...network, path: "/sales/network?view=clients", allowed: "clients.read" }, [
    card("list", "Clients", "table", "Every client you can see."),
  ]),
  page("venues.list", { ...network, path: "/sales/network?view=venues", allowed: "venues.read" }, [
    card("list", "Venues", "table", "Every venue."),
  ]),
  page("sales.corporate", { ...network, path: "/sales/network?view=corporate", allowed: (actor) => can(actor, "clients.read") || can(actor, "venues.read") }, []),
  page("sales.industry", { ...network, path: "/sales/network?view=industry", allowed: (actor) => can(actor, "clients.read") || can(actor, "venues.read") }, []),
  page("sales.tracker", { ...analytics, path: "/sales/analytics?view=tracker", allowed: "proposals.read" }, [
    card("table", "Sales Tracker", "table", "Every proposal with its totals and balance."),
  ]),
  page("sales.reports", { ...analytics, path: "/sales/analytics?view=reports", allowed: "proposals.read" }, [
    card("pipeline", "Pipeline By Lead Status", "table", "How many leads are at each status and their total."),
    card("booked-by-month", "Booked Total By Event Month", "table", "What is booked for each month."),
    card("win-rates", "Win Rates", "table", "Win rates by salesperson and by lead source."),
  ]),
  page("sales.pricing", { tab: "sales.pricing", name: "Pricing", path: "/sales/pricing", allowed: "proposals.read" }, [
    card("price-list", "Price List", "table", "The prices proposals are quoted from."),
  ]),

  page("calendar.page", { tab: "events.overview", name: "Overview", path: "/events/overview", allowed: "events.read" }, [
    card("calendar", "Calendar", "calendar", "The events calendar with its views and layers."),
    card("this-week", "This Week", "list", "What is on this week."),
    card("next-week", "Next Week", "list", "What is on next week."),
    card("events", "Events", "table", "The events table with its filters."),
  ]),
  page("production.overview", { tab: "events.production", name: "Production", path: "/production", allowed: "production.read" }, [
    card("readiness", "Readiness Questions", "list", "What is still open before the coming events."),
    card("days", "Production Days", "list", "The coming days with each event's production."),
  ]),
  page("beos.library", [
    { tab: "events.beos", name: "BEOs", path: "/events/beos", allowed: "beos.read" },
    { tab: "documents.beos", name: "BEOs", path: "/documents/beos", needs: documentsTab, allowed: "beos.read" },
  ], [
    card("files", "BEOs", "table", "Every event's BEO with its files."),
  ]),

  page("staffing.my-schedule", { tab: "staffing.my-schedule", name: "My Schedule", path: "/staffing/my-schedule", allowed: "staff.read" }, [
    card("my-shifts", "My Shifts", "list", "The shifts you are assigned to."),
    card("time-off", "My Availability", "list", "When you can and can't work."),
  ]),
  page("staffing.schedule", { tab: "staffing.schedule", name: "Schedule", path: "/staffing/schedule", allowed: (actor) => can(actor, "staff.read") && editsSchedule(actor) }, [
    card("staffing", "Staffing Sheet", "table", "Who works each coming event."),
    card("pinned-note", "Schedule Notes", "note", "The notes pinned beside the schedule."),
  ]),
  page("staff.list", { tab: "staffing.staff-directory", name: "Staff Directory", path: "/staff", allowed: "staff.read" }, [
    card("list", "Staff Directory", "table", "Everyone on staff with their positions."),
  ]),
  page("sops.library", { tab: "staffing.sops", name: "SOPs", path: "/sops", allowed: "sops.read" }, [
    card("procedures", "SOPs", "list", "The standard operating procedures."),
  ]),
  page("compensation.hours", { tab: "compensation.hours", name: "Hours", path: "/compensation/hours", allowed: "auth.read" }, [
    card("confirm", "Confirm Your Event Hours", "list", "The events that wait for the hours you worked."),
    card("approve-team", "Your Team's Hours", "table", "The hours of the events you are captain of."),
    card("approve", "Hours to Approve", "table", "The hours that wait for your approval."),
    card("totals", "Your Hours", "tiles", "Your hours for the pay period, at each pay rate."),
    card("time", "Time", "table", "Your hours for the pay period."),
  ]),
  page("compensation.earnings", { tab: "compensation.earnings", name: "Earnings", path: "/compensation/earnings", allowed: "auth.read" }, [
    card("totals", "Earnings", "tiles", "What you earn this pay period and when it is paid."),
    card("this-period", "This Pay Period", "table", "Your pay by rate, before taxes."),
    card("past-paychecks", "Past Paychecks", "table", "What you were paid before."),
  ]),
  page("compensation.staff-hours", { tab: "compensation.staff-hours", name: "Staff Hours", path: "/compensation/staff-hours", allowed: "staff.pay.read" }, [
    card("totals", "Staff Hours Totals", "tiles", "The team's hours for the pay period and who has sent them."),
    card("staff-hours", "Staff Hours", "table", "Everyone's hours for the pay period."),
  ]),
  page("staff.payroll", { tab: "compensation.payroll", name: "Payroll", path: "/compensation/payroll", allowed: "staff.pay.read" }, [
    card("totals", "Payroll Totals", "tiles", "The pay period's total and who isn't approved yet."),
    card("pay", "Staff Pay", "table", "What each person is owed at each pay rate."),
    card("exceptions", "Pay Exceptions", "table", "Changes to the usual pay."),
  ]),
  page("notes.list", [
    { tab: "staffing.notes", name: "Notes", path: "/staffing/notes", allowed: (actor) => can(actor, "staff.read") || can(actor, "sops.read") },
    { tab: "marketing.notes", name: "Notes", path: "/marketing/notes", allowed: "marketing.read" },
    { tab: "documents.notes", name: "Notes", path: "/documents/notes", needs: documentsTab, allowed: "auth.read" },
  ], [
    card("notes-list", "Notes", "note", "The page's company notes and your personal ones."),
  ]),

  page("inventory.list", { tab: "inventory.inventory", name: "Inventory", path: "/inventory", allowed: "inventory.read" }, [
    card("list", "Inventory", "table", "Every item with what is on hand."),
  ]),
  page("inventory.bar", { tab: "inventory.bar", name: "Bar Inventory", path: "/inventory/bar", allowed: "inventory.read" }, [
    card("list", "Bar Inventory", "table", "Bar stock with what is on hand."),
  ]),
  page("inventory.order", { tab: "inventory.order", name: "Order", path: "/inventory/order", allowed: "inventory.read" }, [
    card("order-lists", "Order Lists", "table", "Every order list and its status."),
    card("reorder-master", "Inventory to Reorder", "table", "Items at or below their reorder point."),
    card("reorder-bar", "Bar Inventory to Reorder", "table", "Bar stock at or below its reorder point."),
    card("reorder-kitchen", "Kitchen Ingredients to Reorder", "table", "Ingredients at or below their reorder point.", { allowed: "recipes.read" }),
  ]),
  page("approvals.queue", { tab: "inventory.order", name: "Approvals", nameId: "approvals", path: "/inventory/order/approvals", allowed: (actor) => can(actor, "inventory.read") && can(actor, "approvals.read") }, [
    card("queue", "Approvals", "list", "Requests waiting for a decision."),
  ]),
  page("vendors.list", { tab: "inventory.vendors", name: "Vendors", path: "/vendors", allowed: "vendors.read" }, [
    card("list", "Vendors", "table", "Every vendor."),
  ]),
  page("inventory.photos", { tab: "inventory.photos", name: "Photos", path: "/inventory/photos", allowed: "inventory.read" }, [
    card("gallery", "Inventory Photos", "gallery", "Photos for the inventory team."),
  ]),

  page("kitchen.overview", { tab: "kitchen.overview", name: "Overview", path: "/kitchen/overview", allowed: (actor) => can(actor, "events.read") && can(actor, "recipes.read") }, [
    card("menu-items", "Kitchen Events", "table", "The next 14 days' events with their kitchen menus."),
  ]),
  page("recipes.list", { tab: "kitchen.recipes", name: "Recipes", path: "/recipes", allowed: "recipes.read" }, [
    card("list", "Recipes and Menu Items", "table", "Every dish."),
  ]),
  page("inventory.consumables", { tab: "kitchen.ingredients", name: "Ingredients", path: "/kitchen/ingredients", allowed: "recipes.read" }, [
    card("list", "Ingredients", "table", "Kitchen ingredients with what is on hand."),
  ]),
  page("kitchen.menus", { tab: "kitchen.menus", name: "Menus", path: "/kitchen/menus", allowed: "recipes.read" }, [
    card("menus", "Menus", "table", "Event menus and the uploaded menu files."),
  ]),
  page("kitchen.photos", { tab: "kitchen.photos", name: "Photos", path: "/kitchen/photos", allowed: "recipes.read" }, [
    card("gallery", "Kitchen Photos", "gallery", "Photos for the kitchen team."),
  ]),

  page("marketing.overview", { tab: "marketing.overview", name: "Overview", path: "/marketing/overview", allowed: "marketing.read" }, [
    card("social-buttons", "Social Channels", "tiles", "A button for each social channel."),
    card("upcoming-events", "Upcoming Marketing Events", "list", "The next events Marketing works on."),
    card("open-orders", "Open Orders", "list", "Marketing orders still on their way."),
    card("tagged-unposted", "Tagged, Not Posted Yet", "gallery", "Tagged photos and videos still to post."),
    card("content-review", "Content to Review", "gallery", "Photos and videos waiting for a review."),
    card("canva-designs", "Canva Designs", "tiles", "The Canva designs of every Marketing tab."),
  ]),
  page("marketing.socials", { tab: "marketing.socials", name: "Socials", path: "/marketing/socials", allowed: "marketing.read" }, [
    card("social-buttons", "Social Channel Links", "tiles", "The social channels with their links."),
  ]),
  page("marketing.influencers", { tab: "marketing.influencers", name: "Influencers", path: "/marketing/influencers", allowed: "marketing.read" }, [
    card("list", "Influencers", "table", "Every influencer with their status."),
  ]),
  page("marketing.photos", { tab: "marketing.content", name: "Content", path: "/marketing", allowed: "auth.read" }, [
    card("gallery", "Photos and Videos", "gallery", "The content library."),
  ]),
  page("marketing.partners", { tab: "marketing.partners", name: "Partners", path: "/marketing/partners", allowed: "marketing.read" }, [
    card("partners", "Partners", "table", "Photographers, videographers and event partners."),
  ]),
  page("marketing.events", { tab: "marketing.events", name: "Events", path: "/marketing/events", allowed: "marketing.read" }, [
    card("events", "Marketing Events", "table", "Marketing's events with their posters and menus."),
  ]),
  page("marketing.orders", { tab: "marketing.orders", name: "Orders", path: "/marketing/orders", allowed: "marketing.read" }, [
    card("orders", "Marketing Orders", "table", "Marketing's orders and who picks each one up."),
  ]),
  page("marketing.seo", { tab: "marketing.seo", name: "SEO", path: "/marketing/seo", allowed: "marketing.read" }, []),
  page("marketing.website", { tab: "marketing.website", name: "Website", path: "/marketing/website", allowed: "marketing.read" }, []),
  page("marketing.analytics", { tab: "marketing.analytics", name: "Analytics", path: "/marketing/analytics", allowed: "marketing.read" }, []),
  // The Marketing tabs' notes sit on Marketing's Notes tab only.
  page("notes.list", { tab: "marketing.notes", name: "Notes", path: "/marketing/notes", allowed: "marketing.read" }, [
    card("tab-notes", "Marketing Tab Notes", "note", "The notes of each Marketing tab."),
  ]),

  page("documents.overview", { tab: "documents.overview", name: "Overview", path: "/documents/overview", allowed: "attachments.read" }, [
    card("recent-documents", "Recent Documents", "list", "The ten documents changed last."),
    card("pinned-note", "Pinned Note", "note", "The note pinned to Documents."),
  ]),
  page("documents.library", { tab: "documents.documents", name: "Documents", path: "/documents", allowed: "attachments.read" }, [
    card("documents-table", "Documents", "table", "Every document with its type and links."),
  ]),
  page("documents.templates", { tab: "documents.templates", name: "Templates", path: "/documents/templates", needs: documentsTab, allowed: "attachments.read" }, [
    card("documents-table", "Template Documents", "table", "The template documents."),
  ]),
];

// Blocks that are no card on their own: the filters and date controls of the
// cards beside them, the Analytics reports, which are read on their tab (most
// follow its Period and Event Type), and what a tab with no reports says.
export const notOffered: readonly string[] = [
  "analytics.clients-venues/client-value",
  "analytics.clients-venues/partners",
  "analytics.operations/pricing-simulator",
  "analytics.operations/vendor-prices",
  "analytics.overview/cash-flow",
  "analytics.overview/forecast",
  "analytics.overview/scorecard",
  "analytics.profitability/reports",
  "analytics.sales/journey",
  "analytics.sales/reply-times",
  "analytics.sales/lost",
  "analytics.sales/lead-time",
  "inventory.photos/filters",
  "kitchen.photos/filters",
  "reports.operations/dates",
  "sales.reports/actions",
  "sales.tracker/filters",
];
// Pages with none of their cards here. A record's page (an event, a lead, a
// task) needs its record; the others are listed with their reason.
export const pagesNotOffered: Record<string, string> = {
  "beos.list": "The same list as beos.library.",
  "help-changelog.page": "Help, not work.",
  "help.guide-editor": "One guide's page.",
  "help.guides": "Help, not work.",
  "help.page": "Help, not work.",
  "imports.files": "A step of an import.",
  "inventory.order-lists": "The parts are on inventory.order.",
  "kitchen.packages": "Settings of the food and drink packages.",
  "messages.page": "A whole screen of its own.",
  "not-found.page": "No page.",
  "proposals.option-editor": "One option of a proposal.",
  "proposals.options": "One proposal's options.",
  "recipes.client-book": "A printed book.",
  "sales.time-tracking": "Holds reports.time and reports.operations.",
};

const dashboardTitles: Record<string, Omit<Card, "block">> = {
  approvals: { title: "Waiting for Your Approval", description: "How many requests wait for your decision.", sketch: "tiles" },
  "my-leads": { title: "My Leads", description: "The open leads assigned to you.", sketch: "table" },
  "my-tasks": { title: "My Tasks", description: "The tasks assigned to you.", sketch: "list" },
  "all-tasks": { title: "All Tasks", description: "Every task, by role.", sketch: "list" },
  "upcoming-events": { title: "Upcoming Events", description: "The events of the next 30 days.", sketch: "table" },
  "working-staff": { title: "Working Staff", description: "Who is working right now.", sketch: "table" },
};

// What the catalog is worked out from: the pages' saved layouts, and the
// Admin's sidebar arrangement and what it hides from each role.
export type LibrarySource = {
  layouts: ReadonlyMap<string, LayoutDoc>;
  nav: NavLayoutDoc | null;
  hidden: NavHidden;
};

// The heading a built-in tab shows under for this person, or null while it (or
// its heading) is removed for everyone or hidden from their role. A tab keeps
// its own heading's key when it is moved under another one.
function openTab(key: string, actor: Actor, { nav, hidden }: LibrarySource): { id: string; name: { id: string | null; name: string } } | null {
  const [home, tab] = key.split(".");
  const role = roleKeyOf(actor);
  let groupId = home;
  for (const group of nav?.groups ?? []) {
    const entry = group.tabs.find((each) => !each.custom && each.id === tab && (each.from ?? group.id) === home);
    if (!entry) continue;
    if (entry.removed) return null;
    groupId = group.id;
    break;
  }
  const group = nav?.groups.find((each) => each.id === groupId);
  if (group?.removed || navHiddenBy(hidden, role, groupId) || (hidden[role] ?? []).includes(navTabKey(home, tab))) return null;
  return { id: groupId, name: group?.custom ? { id: null, name: group.name ?? group.id } : { id: groupId, name: headings[groupId] ?? groupId } };
}

// The Admin's own cards on a page (Card, Note, Fields and Table organizers), as
// far as this role sees them. One that reads the page's record needs a record.
function adminCards(pageKey: string, doc: LayoutDoc | undefined, role: string): Card[] {
  return (doc?.blocks ?? []).flatMap((block) => {
    if (block.kind !== "card" || !blockShown(block) || !blockVisible(pageKey, block, role)) return [];
    const kind = cardOrganizerKind(block.card);
    if (!block.card.organizer && block.card.source.type !== "list") return [];
    return [card(block.id, cardTitle(block.card) || organizerTitleBase[kind], kind === "table" ? "table" : kind === "note" ? "note" : "list", "")];
  });
}

const builtin = (id: string): LayoutBlock => ({ kind: "builtin", id, x: 0, y: 0, w: 1, h: 1 });

// The cards of every other page this person may open.
export function libraryCards(actor: Actor, source: LibrarySource): DashboardCard[] {
  const role = roleKeyOf(actor);
  const cards = new Map<string, DashboardCard>();
  const add = (pageKey: string, each: Card, place: Pick<DashboardCard, "groupId" | "group" | "page" | "path">) => {
    const id = libraryCardId(pageKey, each.block);
    if (!cards.has(id))
      cards.set(id, { id, pageKey, blockId: each.block, title: each.title, description: each.description || `From the ${place.page.name} page.`, sketch: each.sketch, ...place, path: each.path ?? place.path });
  };
  for (const { pageKey, places, cards: builtins } of libraryPages) {
    const place = places.flatMap((each) => {
      const group = allows(each.allowed, actor) && (each.needs ?? []).every((tab) => openTab(tab, actor, source)) ? openTab(each.tab, actor, source) : null;
      return group ? [{ groupId: group.id, group: group.name, page: { id: each.nameId ?? each.tab.split(".")[1], name: each.name }, path: each.path }] : [];
    })[0];
    if (!place) continue;
    const doc = source.layouts.get(pageKey);
    for (const each of builtins) {
      // A card the Admin hid or deleted is off the page for everyone.
      const block = doc?.blocks.find((saved) => saved.kind === "builtin" && saved.id === each.block) ?? builtin(each.block);
      if (blockShown(block) && blockVisible(pageKey, block, role) && allows(each.allowed, actor)) add(pageKey, each, place);
    }
    for (const each of adminCards(pageKey, doc, role)) add(pageKey, each, place);
  }
  // The Admin's own tabs: blank pages filled with their cards.
  for (const group of source.nav?.groups ?? []) {
    if (group.removed) continue;
    for (const tab of group.tabs) {
      if (!tab.custom || tab.removed || navHiddenBy(source.hidden, role, group.id, tab.id)) continue;
      const pageKey = customTabPageKey(group.id, tab.id);
      for (const each of adminCards(pageKey, source.layouts.get(pageKey), role))
        add(pageKey, each, {
          groupId: group.id,
          group: group.custom ? { id: null, name: group.name ?? group.id } : { id: group.id, name: headings[group.id] ?? group.id },
          page: { id: null, name: tab.name ?? tab.id },
          path: customTabPath(group.id, tab.id),
        });
    }
  }
  return [...cards.values()];
}

// The whole catalog: the Admin's Dashboard cards their role sees, then the
// other pages' cards. `codeIds`: the cards the Dashboard's code has.
export function dashboardCatalog(actor: Actor, source: LibrarySource, codeIds: readonly string[]): DashboardCard[] {
  const role = roleKeyOf(actor);
  const doc = source.layouts.get(DASHBOARD_PAGE_KEY) ?? null;
  const own = adminDashboardCards(doc, codeIds).flatMap((id): DashboardCard[] => {
    const block = doc?.blocks.find((each) => each.id === id) ?? builtin(id);
    if (block.kind === "text" || !blockVisible(DASHBOARD_PAGE_KEY, block, role)) return [];
    const known = block.kind === "builtin" ? dashboardTitles[id] : adminCards(DASHBOARD_PAGE_KEY, doc ?? undefined, role).find((each) => each.block === id);
    if (!known) return [];
    return [{
      id, pageKey: DASHBOARD_PAGE_KEY, blockId: id, title: known.title, description: known.description || "From the shared Dashboard.", sketch: known.sketch,
      groupId: "dashboard", group: { id: "dashboard", name: headings.dashboard }, page: { id: "overview", name: "Overview" }, path: "/",
    }];
  });
  return [...own, ...libraryCards(actor, source)];
}
