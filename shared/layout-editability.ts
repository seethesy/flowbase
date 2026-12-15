// Which blocks' content the Admin can change in live edit, and why not for the
// rest (FLOW-392). Every block on a page grid is one of:
// - a built-in card that lists records (builtinCards in shared/layout.ts): its
//   pencil opens the card builder;
// - a field card's block (recordPages), or a block holding one (blockParts):
//   its field boxes are edited on the card's grid;
// - a block holding layout-aware tables (blockParts, layoutTables): their
//   Columns editor;
// - a built-in card of parts (partBlocks, FLOW-530 to 532): what it does stays
//   in code, and each part of it (heading, hint, button, list, table, field
//   row) is a layout item the Admin renames, restyles, hides, deletes and
//   moves within the card (src/app/live-edit/layout-row.tsx, CardParts);
// - fixed (fixedBlocks): none since FLOW-710 removed the placeholder page.
// tests/settings/layout-editability.test.ts fails for a block on a page in
// none of these, any block in fixedBlocks, or a
// DataTable in neither layoutTables nor fixedTables.

// What a built-in card of parts does, set by Flowbase (FLOW-530 to 532): its
// Content tab says so above the card's parts.
export const partKinds = {
  notes: "It holds rich text, written on the record itself.",
  files: "It holds files, uploaded and managed on the record.",
  photos: "It shows photos, managed in their gallery.",
  planning: "It is scheduling, worked out from other records.",
  report: "It is a report: each row adds up several records.",
  history: "It is a history, written as changes happen.",
  controls: "It holds filters, buttons or settings, not a list of records.",
  form: "It is a form or the page's own editor.",
  record: "It shows the record's own details, changed in the record's Edit mode.",
  beo: "It is part of the BEO: its printed and offline form follows the BEO's own editor, not these changes.",
  mixed: "It mixes a list with its own controls.",
  "no-source": "It lists things the card builder has no source for yet, so its rows come from the page.",
} as const;
export type PartKind = keyof typeof partKinds;

// Why a block's content can't be changed (FLOW-532). None today: the only
// fixed page, the placeholder, gave way to Help and Page not found (FLOW-710).
export const fixedReasons = {} as const;
export type FixedReason = keyof typeof fixedReasons;
export const fixedReasonText = (reason: FixedReason): string => fixedReasons[reason];

// "<pageKey>/<blockId>": the layout-aware tables and field cards a block holds.
export const blockParts: Record<string, { tables?: string[]; fieldCards?: string[] }> = {
  "beos.library/files": { tables: ["beo-list.table"] },
  "beos.list/list": { tables: ["beo-list.table"] },
  "calendar.page/events": { tables: ["events.event-table"] },
  // FLOW-782/783: the Influencers tab's one block holds either table.
  "marketing.influencers/list": { tables: ["marketing.influencers", "marketing.social-leads"] },
  "marketing.influencer/events": { tables: ["marketing.influencer.events"] },
  "clients.list/list": { tables: ["clients.client-list"] },
  "documents.library/documents-table": { tables: ["documents.library"] },
  "documents.templates/documents-table": { tables: ["documents.library"] },
  "events.detail/event-details": { fieldCards: ["event-facts"] },
  "inventory.bar/list": { tables: ["inventory-lists.bar-list"] },
  "inventory.consumables/list": { tables: ["inventory-lists.ingredient-list"] },
  "inventory.list/list": { tables: ["inventory-lists.inventory-list"] },
  "inventory.order/order-lists": { tables: ["purchasing.table"] },
  "inventory.order/reorder-bar": { tables: ["inventory-order.reorder-bar"] },
  "inventory.order/reorder-kitchen": { tables: ["inventory-order.reorder-kitchen"] },
  "inventory.order/reorder-master": { tables: ["inventory-order.reorder-master"] },
  "kitchen.overview/menu-items": { tables: ["kitchen-overview.table"] },
  // FLOW-790/791/792: the Marketing tabs' tables.
  "marketing.events/events": { tables: ["marketing.events-table"] },
  "marketing.partners/partners": { tables: ["marketing.partners-table"] },
  "marketing.orders/orders": { tables: ["marketing.orders-table"] },
  // FLOW-705: By channel and By status are blocks of their own.
  "leads.dashboard/by-channel": { tables: ["lead-dashboard.by-channel"] },
  "leads.dashboard/by-status": { tables: ["lead-dashboard.by-status"] },
  "leads.dashboard/by-salesperson": { tables: ["lead-dashboard.by-salesperson"] },
  "leads.dashboard/by-source": { tables: ["lead-dashboard.by-source"] },
  "leads.inbox/lead-table": { tables: ["leads.inbox.table"] },
  "recipes.list/list": { tables: ["recipes.recipe-list"] },
  "reports.time/effort": { tables: ["time-tracking.by-event"] },
  "reports.time/proposals": { tables: ["time-tracking.by-proposal"] },
  // FLOW-771: the People view.
  "reports.time/people": { tables: ["time-tracking.people"] },
  // FLOW-444: the By date view.
  "reports.time/by-date": { tables: ["time-tracking.by-date"] },
  "sales.pipeline/lead-table": { tables: ["leads.inbox.table"] },
  "sales.past-events/table": { tables: ["events.event-table"] },
  "settings.company/company": { fieldCards: ["company"] },
  "settings.defaults/defaults": { fieldCards: ["defaults"] },
  "settings.sms/sms-settings": { fieldCards: ["sms-settings"] },
  "settings.staff/invite": { fieldCards: ["invite"] },
  "settings.staff/staff-access": { tables: ["settings.staff-access"] },
  "settings.inventory/ratio-defaults": { fieldCards: ["ratio-defaults"] },
  "settings.inventory/pull-list-buffer": { fieldCards: ["pull-list-buffer"] },
  "settings.inventory/locations": { tables: ["settings.locations"] },
  "settings.inventory/categories": { tables: ["settings.categories"] },
  "settings.imports/imports": { tables: ["settings.import-log"] },
  "settings.history/deleted-records": { tables: ["settings.deleted-records"] },
  "settings.history/history": { tables: ["settings.settings-history"] },
  "sops.library/procedures": { tables: ["sops.library"] },
  "staff.list/list": { tables: ["staff.staff-directory"] },
  "staffing.schedule/my-shifts": { tables: ["staffing.schedule.my-shifts"] },
  "staff.payroll/exceptions": { tables: ["payroll.exceptions"] },
  "staff.payroll/pay": { tables: ["payroll.pay"] },
  "tasks.all/list": { tables: ["tasks.all.table"] },
  "tasks.dashboard/all-tasks": { tables: ["tasks.dashboard.table"] },
  "tasks.dashboard/my-tasks": { tables: ["tasks.dashboard.table"] },
  "tasks.dashboard/needs-approval": { tables: ["tasks.dashboard.table"] },
  "tasks.dashboard/needs-delegation": { tables: ["tasks.dashboard.table"] },
  "tasks.dashboard/overseeing": { tables: ["tasks.dashboard.table"] },
  "vendors.list/list": { tables: ["vendors.vendor-list"] },
  "venues.list/list": { tables: ["venues.venue-list"] },
};

// FLOW-765: the blocks of one page that hold the same layout table (the Tasks
// dashboard's five cards all show tasks.dashboard.table). Each keeps its own
// settings, under `<table key>.<block id>`; empty when only one block holds it.
export function sharedTableBlocks(pageKey: string, tableKey: string): string[] {
  const prefix = `${pageKey}/`;
  const ids = Object.entries(blockParts)
    .filter(([key, held]) => key.startsWith(prefix) && held.tables?.includes(tableKey))
    .map(([key]) => key.slice(prefix.length));
  return ids.length > 1 ? ids : [];
}

const parts = (page: string, kind: PartKind, blocks: string[]) =>
  Object.fromEntries(blocks.map((block) => [`${page}/${block}`, kind])) as Record<string, PartKind>;

// "<pageKey>/<blockId>": built-in cards whose parts are layout items, by what
// they do (FLOW-530 Settings, lists, libraries and reports; FLOW-531 record
// pages; FLOW-532 event planning, BEO, closeout and payments).
export const partBlocks: Record<string, PartKind> = {
  ...parts("approvals.queue", "no-source", ["queue"]),
  // FLOW-803: the Messages page's chat list and open conversation, with their own search and composer.
  ...parts("messages.page", "mixed", ["conversations"]),
  // FLOW-724: the Dashboard's Waiting for your approval count.
  ...parts("dashboard.home", "report", ["approvals"]),
  // FLOW-521: the structured BEO editor. (The BEOs tab on Events and Documents
  // holds the BEO table, FLOW-744: blockParts.)
  ...parts("beo.structured", "beo", ["head", "notices", "sections"]),
  ...parts("calendar.page", "planning", ["calendar"]),
  ...parts("calendar.page", "controls", ["next-week", "this-week"]),
  ...parts("clients.detail", "no-source", ["communications", "contacts"]),
  ...parts("clients.detail", "files", ["files"]),
  // FLOW-607 to 610: each record page's At a glance shows the record's own facts.
  ...parts("clients.detail", "record", ["at-a-glance"]),
  ...parts("venues.detail", "record", ["at-a-glance"]),
  ...parts("vendors.detail", "record", ["at-a-glance", "ordering-instructions", "vendor-marketing"]),
  ...parts("inventory.detail", "record", ["at-a-glance"]),
  ...parts("recipes.detail", "record", ["at-a-glance"]),
  ...parts("staff.detail", "record", ["at-a-glance"]),
  ...parts("tasks.detail", "record", ["at-a-glance"]),
  ...parts("inventory.order-detail", "record", ["at-a-glance", "approval"]),
  ...parts("inventory.order-detail", "history", ["history"]),
  ...parts("notes.doc", "no-source", ["linked-records"]),
  ...parts("notes.doc", "history", ["history"]),
  ...parts("sales.invoice", "record", ["at-a-glance", "client", "event"]),
  ...parts("sales.invoice", "form", ["adjustments", "payment-instructions"]),
  ...parts("sales.invoice", "no-source", ["payments"]),
  ...parts("sales.invoice", "history", ["history"]),
  ...parts("events.activity", "history", ["history", "status-history"]),
  ...parts("events.beo", "beo", ["changes", "drinks", "edit-notes", "equipment", "food-setup", "header", "layout", "notes", "photos", "setup-cleanup", "staff", "status", "summary", "timeline"]),
  ...parts("events.closeout", "form", ["finish"]),
  ...parts("events.closeout", "planning", ["pull-list"]),
  ...parts("events.closeout", "no-source", ["sub-rentals"]),
  ...parts("events.detail", "record", ["client", "event-notes", "venue", "at-a-glance"]),
  ...parts("events.detail", "planning", ["drinks", "production", "rental-pull-list", "bar-pull-list", "misc-pull-list", "staff"]),
  ...parts("events.detail", "no-source", ["kitchen-menu", "payments", "canva-designs", "poster", "influencers"]),
  ...parts("events.operations", "beo", ["beo"]),
  ...parts("events.operations", "record", ["event-notes", "closeout", "lead-contact", "lead-source", "lead-payload"]),
  // FLOW-718: the Staffing tile counts the event's slots; the folded Lead card
  // holds the lead cards once the event is booked.
  ...parts("events.operations", "planning", ["staffing"]),
  ...parts("events.operations", "mixed", ["lead"]),
  ...parts("events.operations", "form", ["lead-assignment"]),
  ...parts("events.operations", "notes", ["lead-notes"]),
  ...parts("events.operations", "history", ["communication-log", "history"]),
  ...parts("events.operations", "mixed", ["lead-duplicates"]),
  ...parts("events.operations", "files", ["files"]),
  ...parts("events.operations", "planning", ["equipment-holds", "rental-requests", "consumable-needs", "timeline", "trucks"]),
  ...parts("events.payments", "no-source", ["received", "schedule", "suggestions"]),
  ...parts("events.payments", "report", ["summary"]),
  ...parts("events.timeline", "planning", ["suggestions", "timeline"]),
  ...parts("events.trucks", "form", ["add-truck"]),
  ...parts("events.trucks", "planning", ["assignments", "pull-lines"]),
  ...parts("imports.detail", "form", ["columns"]),
  ...parts("imports.detail", "files", ["file"]),
  ...parts("imports.detail", "history", ["history"]),
  ...parts("imports.detail", "report", ["results"]),
  ...parts("imports.log", "history", ["record"]),
  ...parts("imports.files", "files", ["files"]),
  ...parts("imports.files", "form", ["review"]),
  ...parts("imports.files", "report", ["summary"]),
  ...parts("inventory.count", "form", ["lines"]),
  ...parts("inventory.count", "report", ["progress"]),
  ...parts("inventory.detail", "history", ["cost-history", "movement-history"]),
  ...parts("inventory.detail", "no-source", ["included-items", "purchasing", "task-templates"]),
  ...parts("inventory.detail", "photos", ["photos"]),
  ...parts("inventory.detail", "planning", ["planning"]),
  ...parts("inventory.detail", "report", ["stock"]),
  ...parts("inventory.detail", "form", ["associated-items"]),
  ...parts("inventory.order-detail", "no-source", ["vendors"]),
  ...parts("inventory.order-lists", "form", ["builder"]),
  ...parts("inventory.order-lists", "no-source", ["lists"]),
  ...parts("inventory.photos", "controls", ["filters"]),
  ...parts("inventory.photos", "photos", ["gallery"]),
  // FLOW-621: an event's kitchen menu page.
  ...parts("kitchen.event-menu", "record", ["allergies", "at-a-glance"]),
  ...parts("kitchen.event-menu", "no-source", ["menu", "drinks"]),
  ...parts("kitchen.menus", "no-source", ["menus"]),
  ...parts("kitchen.photos", "controls", ["filters"]),
  ...parts("kitchen.photos", "photos", ["gallery"]),
  ...parts("leads.contracts", "no-source", ["list"]),
  ...parts("leads.dashboard", "report", ["totals"]),
  // FLOW-708: Sales › Overview's tiles and Needs action.
  ...parts("sales.overview", "report", ["sales-tiles", "needs-action"]),
  ...parts("leads.payment", "no-source", ["list"]),
  // FLOW-780/781: the social channel buttons and each tab's Canva designs.
  ...parts("marketing.overview", "no-source", ["social-buttons", "canva-designs"]),
  // FLOW-851: Marketing › Overview's four cards of what is coming up.
  ...parts("marketing.overview", "no-source", ["upcoming-events", "open-orders", "tagged-unposted"]),
  ...parts("marketing.overview", "photos", ["content-review"]),
  ...parts("marketing.socials", "no-source", ["social-buttons"]),
  ...Object.fromEntries(["socials", "influencers", "photos", "partners", "events", "orders", "seo", "website"]
    .map((page) => [`marketing.${page}/canva-designs`, "no-source" as PartKind])),
  // FLOW-779: every Marketing tab's shared Notes card.
  ...parts("marketing.influencers", "notes", ["notes"]),
  // FLOW-782/784/809: the influencer page's profile, facts, notes and activity.
  ...parts("marketing.influencer", "record", ["profile", "facts"]),
  ...parts("marketing.influencer", "notes", ["notes"]),
  ...parts("marketing.influencer", "history", ["activity"]),
  ...parts("marketing.partners", "notes", ["notes"]),
  ...parts("marketing.events", "notes", ["notes"]),
  ...parts("marketing.orders", "notes", ["notes"]),
  ...parts("marketing.website", "notes", ["notes"]),
  // Notes docs (FLOW-355/356): rich text, and the Notes tab's list and controls.
  ...parts("documents.overview", "notes", ["pinned-note"]),
  ...parts("staffing.schedule", "notes", ["pinned-note"]),
  // FLOW-617/618/675: the staffing sheet, week Grid and Availability view are
  // the page's own editor; FLOW-673: the person's availability card.
  ...parts("staffing.schedule", "planning", ["staffing"]),
  ...parts("staffing.schedule", "form", ["time-off"]),
  ...parts("notes.doc", "notes", ["note"]),
  ...parts("notes.list", "mixed", ["notes-list"]),
  // Settings › Fields (FLOW-387): one Available toggle per field.
  ...parts("marketing.photos", "controls", ["filters"]),
  ...parts("marketing.photos", "photos", ["gallery"]),
  ...parts("marketing.photos", "notes", ["notes"]),
  ...parts("marketing.seo", "notes", ["notes"]),
  ...parts("marketing.socials", "notes", ["notes"]),
  ...parts("notifications.settings", "form", ["preferences"]),
  // FLOW-710: Help & resources and Page not found.
  ...parts("help.page", "no-source", ["how-to", "contact", "whats-new"]),
  // FLOW-798: every released version, from the changelog file.
  ...parts("help-changelog.page", "no-source", ["versions"]),
  ...parts("help.page", "controls", ["shortcuts"]),
  ...parts("not-found.page", "controls", ["content"]),
  // FLOW-801: a help guide's page, Manage guides and the guide editor.
  ...parts("help.guide", "no-source", ["steps"]),
  ...parts("help.guides", "mixed", ["guides"]),
  ...parts("help.guide-editor", "form", ["guide"]),
  ...parts("production.overview", "planning", ["days", "readiness"]),
  // FLOW-419: the proposal page (its facts card is a field card), laid out
  // as Option A (FLOW-611).
  ...parts("proposals.detail", "form", ["document"]),
  ...parts("proposals.detail", "files", ["versions"]),
  ...parts("proposals.detail", "history", ["change-log"]),
  ...parts("proposals.detail", "record", ["at-a-glance", "event", "client"]),
  // FLOW-612: the BEO page, in the Proposal page's layout.
  ...parts("beo.detail", "form", ["document"]),
  ...parts("beo.detail", "files", ["versions"]),
  ...parts("beo.detail", "history", ["change-log"]),
  ...parts("beo.detail", "record", ["at-a-glance", "event", "client", "beo-facts"]),
  // FLOW-401: the proposal document editor.
  ...parts("proposals.editor", "form", ["document"]),
  // FLOW-515: Settings › Templates, the template list and the builder.
  // FLOW-807: and the email templates.
  ...parts("settings.templates", "form", ["templates", "builder", "my-proposal-templates", "my-template-builder", "email-templates"]),
  // FLOW-448: one document's page: its file and its earlier versions.
  ...parts("documents.detail", "files", ["preview"]),
  ...parts("documents.detail", "history", ["history"]),
  ...parts("proposals.library", "files", ["files"]),
  ...parts("recipes.client-book", "mixed", ["dishes"]),
  ...parts("recipes.detail", "record", ["dish", "tags"]),
  ...parts("recipes.detail", "no-source", ["ingredients"]),
  ...parts("recipes.detail", "form", ["associated-items"]),
  ...parts("recipes.detail", "notes", ["method"]),
  ...parts("recipes.detail", "photos", ["photos"]),
  ...parts("recipes.detail", "controls", ["scale"]),
  ...parts("reports.operations", "controls", ["dates"]),
  ...parts("reports.operations", "report", ["leads", "orders", "rentals", "time", "workload"]),
  ...parts("sales.invoices", "mixed", ["invoices"]),
  ...parts("sales.invoice", "form", ["document"]),
  ...parts("sales.pricing", "no-source", ["price-list"]),
  ...parts("sales.reports", "controls", ["actions"]),
  ...parts("sales.reports", "report", ["booked-by-month", "pipeline", "win-rates"]),
  ...parts("sales.time-tracking", "report", ["operations", "time"]),
  ...parts("sales.tracker", "controls", ["filters"]),
  ...parts("sales.tracker", "report", ["table"]),
  ...parts("settings.collector", "form", ["monitoring", "sites"]),
  // FLOW-748: Settings › Connections' System status (with failed receipts) and SMS outbox.
  ...parts("settings.operations", "history", ["receipts"]),
  ...parts("settings.operations", "controls", ["system-status"]),
  ...parts("settings.sms-outbox", "history", ["sms"]),
  // FLOW-745/746: the Company and Staff sub-tabs' and My settings' editors with their own controls.
  ...parts("settings.notifications", "controls", ["email-settings", "google-calendar", "appearance"]),
  ...parts("settings.staff", "controls", ["time-tracking"]),
  ...parts("settings.roles", "controls", ["roles", "areas", "cards"]),
  ...parts("settings.staff-navigation", "controls", ["navigation"]),
  // FLOW-483 Event cards and FLOW-484 Drink packages: editors with their own
  // controls, on the tabs that replaced Records (FLOW-626).
  ...parts("settings.lists", "controls", ["lists"]),
  ...parts("settings.events", "controls", ["fields", "event-cards"]),
  ...parts("settings.inventory", "controls", ["drink-packages"]),
  // FLOW-627: each outside service's status and setup steps.
  ...parts("settings.connections", "controls", ["docusign", "square", "eventbrite", "bark", "eventective", "zoominfo", "lead-mailbox"]),
  ...parts("settings.history", "controls", ["roles"]),
  // FLOW-539: Settings › Navigation, an editor with its own Save.
  ...parts("settings.navigation", "controls", ["navigation"]),
  ...parts("settings.usage", "report", ["current-usage", "limits"]),
  ...parts("sops.detail", "files", ["attachments"]),
  ...parts("sops.detail", "history", ["edit-history"]),
  ...parts("sops.detail", "notes", ["procedure"]),
  ...parts("sops.detail", "record", ["at-a-glance"]),
  ...parts("staff.detail", "record", ["staff-details"]),
  ...parts("staff.detail", "notes", ["staff-notes"]),
  ...parts("staff.detail", "no-source", ["staff-positions"]),
  // FLOW-513: the proposal title and bio card, edited in Edit mode or sent for approval.
  ...parts("staff.detail", "form", ["staff-proposal"]),
  // FLOW-674: the person's usual week and Unavailable entries.
  ...parts("staff.detail", "form", ["staff-availability"]),
  // FLOW-805: the person's skills, edited with the card's own Edit.
  ...parts("staff.detail", "form", ["staff-skills"]),
  ...parts("tasks.detail", "record", ["assignments", "details"]),
  ...parts("tasks.detail", "files", ["attachments"]),
  ...parts("tasks.detail", "notes", ["comments", "notes"]),
  ...parts("tasks.templates", "no-source", ["templates"]),
  ...parts("vendors.detail", "no-source", ["vendor-contacts"]),
  ...parts("venues.detail", "photos", ["aerial-images"]),
  ...parts("venues.detail", "files", ["floor-plans"]),
  ...parts("venues.detail", "no-source", ["venue-contacts"]),
};

// "<pageKey>/<blockId>": blocks whose content can't be changed in live edit.
export const fixedBlocks: Record<string, FixedReason> = {
};

// DataTables (copyKey or tableKey) that aren't layout-aware, with the reason.
export const fixedTables: Record<string, string> = {
  // FLOW-281: the legacy Proposals component is not routed.
  "proposals.proposals": "Not on a routed page.",
};

// Why a block's content can't be changed in live edit, or null when it can.
export function blockFixedReason(pageKey: string, blockId: string): FixedReason | null {
  return fixedBlocks[`${pageKey}/${blockId}`] ?? null;
}

// What a built-in card of parts does, or null when the block is not one.
export function blockPartKind(pageKey: string, blockId: string): PartKind | null {
  return partBlocks[`${pageKey}/${blockId}`] ?? null;
}
