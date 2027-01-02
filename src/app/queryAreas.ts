import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { ChangeArea } from "../../shared/realtime";
import type { SourceKey } from "../../shared/fields";
import { noteChange } from "./refetch-causes";

// Which areas each cached query shows, so a "changed" ping or a save
// in this browser refetches only the queries its areas cover. A query key's
// first segment names its data; this maps it to the areas a change to which
// can alter what it shows. A screen that combines several parts of the app
// lists all of them.
//
// A key not listed here (or a key that isn't a string) is refetched on every
// change, as every query was before areas existed: adding a new kind of query
// can never leave a screen stale, only refresh it more often than it needs.
const eventPlanning: ChangeArea[] = ["events", "inventory", "tasks", "kitchen", "vendors", "production"];
// The BEO, the production screens, trucks and closeout show pull lines,
// so a pull line's "pull-lists" ping refetches them (and only screens like them).
const eventPaperwork: ChangeArea[] = ["events", "pull-lists", "kitchen", "inventory", "staff", "clients", "proposals"];
const production: ChangeArea[] = ["production", "pull-lists", "events", "tasks", "inventory", "staff", "kitchen"];
const proposals: ChangeArea[] = ["proposals", "approvals", "events", "sales"];

export const QUERY_AREAS: Record<string, readonly ChangeArea[]> = {
  // The action bar's pinned lead or event: its statuses, proposal, BEO,
  // open tasks, pull list and kitchen menu, and whether it was archived.
  "action-bar-pin": ["leads", "events", "proposals", "tasks", "pull-lists", "kitchen", "production"],
  "admin-users": ["users", "staff"],
  "approval-queue": ["approvals", "proposals", "events"],
  attachments: ["documents"],
  // Company Settings › Company › Templates › Automated Emails: the switches and how
  // sending is set up.
  "automated-emails": ["settings"],
  beo: eventPaperwork,
  beos: eventPaperwork,
  "beo-page-event": eventPaperwork,
  calendar: ["events", "leads", "tasks", "staff", "clients"],
  clients: ["clients", "record-notes"],
  // Finished tasks on a staff page, with the record each belongs to.
  "completed-tasks": ["tasks", "staff", "events", "leads", "clients"],
  "collector-health": ["leads", "communications", "settings"],
  communications: ["communications"],
  "cost-history": ["inventory", "vendors"],
  // Sales › Contracts: each with its event, client and proposal by name, and how
  // many addendums are out.
  contracts: ["proposals", "events", "clients"],
  counts: ["inventory"],
  "day-of-log": ["events"],
  "document-link-search": ["documents"],
  "document-sop-search": ["documents"],
  documents: ["documents"],
  "event-drinks": eventPlanning,
  // The event's shown and hidden cards, and their Settings default.
  "event-cards": ["events", "settings"],
  // Drink packages (Kitchen › Packages).
  "drink-packages": ["settings", "inventory", "events"],
  "food-packages": ["kitchen", "events"],
  // The event, its menu, staffing, timeline, payments and files in one history.
  "event-activity": ["events", "kitchen", "staff", "documents", "marketing"],
  "event-beo": eventPaperwork,
  // The BEO as its page draws it, with its photos.
  "event-beo-document": [...eventPaperwork, "documents"],
  "event-closeout": ["events", "pull-lists", "inventory"],
  "event-conflicts": eventPlanning,
  "event-holds": eventPlanning,
  // A lead is an Events record: lead writes change these screens and
  // event writes change the lead lists.
  // The revenue starts from the invoice's or proposal's total.
  "event-financials": ["events", "proposals"],
  "event-content": ["documents", "marketing", "events"],
  // An event's Poster card: the poster, and the names of the event's files.
  "event-file-names": ["documents"],
  "event-poster": ["documents"],
  // Marketing › Content: its albums, one album, an album's items, and the review
  // card on Marketing › Overview.
  "content-album": ["documents", "marketing", "events"],
  "content-albums": ["documents", "marketing", "events"],
  "content-items": ["documents", "marketing", "events"],
  "content-review": ["documents", "marketing", "events"],
  "event-hub": ["events", "record-notes", "pull-lists", "leads", "clients", "proposals", "approvals", "tasks", "inventory", "staff", "kitchen", "documents", "production"],
  "event-kitchen-menu": ["events", "kitchen", "inventory"],
  "event-payments": ["events", "proposals"],
  "event-planning-progress": eventPlanning,
  "event-proposals": proposals,
  "event-pull-list": [...eventPlanning, "pull-lists"],
  "event-rental-requests": eventPlanning,
  "event-requirements": eventPlanning,
  "event-staff": ["events", "staff"],
  "event-timeline": ["events", "staff", "tasks"],
  "event-trucks": ["events", "pull-lists", "staff", "inventory"],
  events: ["events", "leads", "clients", "record-notes"],
  "free-tier-usage": ["settings"],
  "google-calendar": ["events", "settings"],
  inventory: ["inventory", "record-notes"],
  "inventory-allocations": eventPlanning,
  "inventory-availability": eventPlanning,
  "inventory-categories": ["inventory"],
  "inventory-conflicts": eventPlanning,
  "inventory-items": ["inventory", "vendors", "record-notes"],
  "inventory-pending": ["inventory"],
  "inventory-sections": ["inventory"],
  // Sales › Invoices, and one event's own. An invoice keeps the names it was made
  // with, and a payment on it is a change to its event.
  invoices: ["events"],
  "kitchen-event-menu": ["kitchen", "events", "inventory", "record-notes"],
  "kitchen-overview": ["kitchen", "events", "inventory", "tasks"],
  "lead-beos": ["leads", "events"],
  "lead-competitors": ["leads"],
  // The emails the app sent a lead's client, and what became of each.
  "lead-emails": ["communications", "leads", "clients"],
  "lead-dashboard": ["leads", "events", "proposals"],
  "lead-events": ["leads", "events"],
  "lead-owners": ["users", "staff"],
  leads: ["leads", "events", "record-notes"],
  // Marketing's orders, events, social leads, designs and social links. They also
  // show an event's name, day, status, menu and schedule, a venue's name, a poster,
  // the names of people, and leads.
  marketing: ["marketing", "events", "kitchen", "leads", "clients", "documents", "users"],
  movements: ["inventory"],
  // Saving a page in live edit keeps its Notes' docs in step, and a source
  // sending a lead again writes its notes.
  notes: ["notes", "layout", "leads"],
  "offline-beo": eventPaperwork,
  "offline-beos": eventPaperwork,
  "order-list": ["inventory", "vendors"],
  "order-lists": ["inventory", "vendors"],
  // Sales › Payment: scheduled and received payments by event and client name.
  payments: ["events", "clients"],
  // Company Settings › Setup › Compensation: positions, people and their rates.
  "pay-settings": ["pay", "staff", "users"],
  // Compensation: worked hours, the events and people on them, and what they pay.
  hours: ["pay", "events", "staff", "users"],
  "hours-approvals": ["pay", "events", "staff", "users"],
  earnings: ["pay", "events"],
  "staff-hours": ["pay", "events", "staff", "users"],
  payroll: ["pay", "events", "staff", "users"],
  permissions: ["settings"],
  "photo-markup": ["documents"],
  "photo-upload-events": ["documents", "events"],
  photos: ["documents", "events"],
  // The proposals its picker lists, and the event or proposal it starts from.
  "pricing-simulator": ["proposals", "leads", "events", "clients", "kitchen", "inventory", "sales"],
  "production-overview": production,
  "production-readiness": production,
  // Who has a profile picture, for every circle that shows a person.
  "profile-pictures": ["staff", "users"],
  proposal: proposals,
  "proposal-linked-lead": [...proposals, "leads"],
  "proposal-option": [...proposals, "leads"],
  "proposal-options": [...proposals, "leads"],
  // The Send Proposal dialog: the version, the client's address and the template.
  "proposal-send": [...proposals, "leads", "clients", "settings"],
  "proposal-mapping": proposals,
  proposals,
  recipes: ["kitchen", "inventory"],
  sales: ["sales", "proposals", "events", "leads", "clients"],
  sections: ["inventory"],
  // Staffing › Schedule: event staff slots and the people on them.
  schedule: ["events", "staff"],
  // Changes to settings and lists, people and their accounts, and files.
  "settings-history": ["settings", "users", "staff", "documents", "marketing"],
  "sms-outbox": ["leads", "communications", "settings"],
  sops: ["documents"],
  staff: ["staff", "users", "time", "record-notes"],
  "staff-pay": ["pay", "staff", "users", "events"],
  tasks: ["tasks", "events", "record-notes"],
  "time-report": ["time", "staff"],
  "ui-copy": ["copy"],
  "ui-copy-orphans": ["copy", "layout"],
  "ui-layout": ["layout"],
  // Vendor Price History: an item's prices, and the recipes that use it.
  "vendor-prices": ["inventory", "vendors", "kitchen"],
  vendors: ["vendors", "inventory", "record-notes"],
  "venue-events": ["clients", "events"],
  venues: ["clients"],
};

// The areas a custom card's rows come from (key ["layout-card", source, ...]).
export const SOURCE_AREAS: Record<SourceKey, readonly ChangeArea[]> = {
  documents: ["documents"],
  "working-staff": ["time", "staff", "tasks", "events"],
  sops: ["documents"],
  recipes: ["kitchen", "inventory"],
  leads: ["leads", "events", "record-notes"],
  events: ["events", "leads", "clients", "record-notes"],
  clients: ["clients", "record-notes"],
  proposals,
  tasks: ["tasks", "events", "record-notes"],
  inventory: ["inventory", "vendors"],
  staff: ["staff", "users", "record-notes"],
  venues: ["clients"],
  vendors: ["vendors", "inventory", "record-notes"],
  "settings-fields": ["settings"],
  // Deleting or restoring any record pings that record's own areas
  // (/api/deletions in worker/realtime.ts), not "settings".
  "settings-deleted": ["settings", "leads", "clients", "events", "inventory", "kitchen", "staff", "documents", "proposals"],
  "settings-history": ["settings", "users", "staff", "documents", "marketing"],
  "settings-locations": ["inventory"],
  "settings-categories": ["inventory"],
  // An import pings what its rows change, always with "vendors" among them.
  "settings-imports": ["settings", "vendors"],
};

// The areas a query shows, or null when any change may alter it.
export function queryAreas(key: QueryKey): readonly ChangeArea[] | null {
  const [first, second] = key;
  if (typeof first !== "string") return null;
  if (first === "layout-card")
    return typeof second === "string" ? (SOURCE_AREAS[second as SourceKey] ?? null) : null;
  return Object.prototype.hasOwnProperty.call(QUERY_AREAS, first) ? QUERY_AREAS[first] : null;
}

// Does a change to these areas (null: unknown, anything) affect the query?
// A settings change (roles and permissions among them) can change what every
// screen shows, so it affects them all.
export function affectedBy(key: QueryKey, areas: readonly ChangeArea[] | null): boolean {
  if (!areas || areas.includes("settings")) return true;
  const shown = queryAreas(key);
  return !shown || shown.some((area) => areas.includes(area));
}

// Marks the cached queries these areas cover stale without refetching them, so
// each refetches the next time a screen opens it. A load already under way may
// have read before the change committed, and when it lands it would count as
// fresh for the whole staleTime: mark those stale again once they settle.
export function markStale(client: QueryClient, areas: readonly ChangeArea[] | null) {
  const predicate = (query: { queryKey: QueryKey }) => affectedBy(query.queryKey, areas);
  noteChange(client, predicate);
  void client.invalidateQueries({ predicate, refetchType: "none" });
  for (const query of client.getQueryCache().findAll({ predicate, fetchStatus: "fetching" }))
    void query.promise?.then(
      () => query.invalidate(),
      () => undefined,
    );
}
