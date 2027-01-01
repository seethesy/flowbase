// Which blocks' content the Admin can change in live edit, and why not for the
// rest. Every block on a page grid is one of:
// - a built-in card that lists records (builtinCards in shared/layout.ts): its
//   pencil opens the card builder;
// - a field card's block (recordPages), or a block holding one (blockParts):
//   its field boxes are edited on the card's grid;
// - a block holding layout-aware tables (blockParts, layoutTables): their
//   Columns editor;
// - a built-in card of parts (partBlocks): what it does stays
//   in code, and each part of it (heading, hint, button, list, table, field
//   row) is a layout item the Admin renames, restyles, hides, deletes and
//   moves within the card (src/app/live-edit/layout-row.tsx, CardParts);
// - fixed (fixedBlocks): none (the placeholder page is gone).
// tests/settings/layout-editability.test.ts fails for a block on a page in
// none of these, any block in fixedBlocks, or a
// DataTable in neither layoutTables nor fixedTables.

// What a built-in card of parts does, set by Flowbase: its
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

// Why a block's content can't be changed. None today: the only
// fixed page, the placeholder, gave way to Help and Page not found.
export const fixedReasons = {} as const;
export type FixedReason = keyof typeof fixedReasons;
export const fixedReasonText = (reason: FixedReason): string => fixedReasons[reason];

// "<pageKey>/<blockId>": the layout-aware tables and field cards a block holds.
export const blockParts: Record<string, { tables?: string[]; fieldCards?: string[] }> = {
  "beos.library/files": { tables: ["beo-list.table"] },
  "beos.list/list": { tables: ["beo-list.table"] },
  "calendar.page/events": { tables: ["events.event-table"] },
  // The Influencers tab's one block holds either table.
  "marketing.influencers/list": { tables: ["marketing.influencers", "marketing.social-leads"] },
  "marketing.influencer/events": { tables: ["marketing.influencer.events"] },
  "clients.list/list": { tables: ["clients.client-list"] },
  "documents.library/documents-table": { tables: ["documents.library"] },
  "documents.templates/documents-table": { tables: ["documents.library"] },
  "inventory.bar/list": { tables: ["inventory-lists.bar-list"] },
  "inventory.consumables/list": { tables: ["inventory-lists.ingredient-list"] },
  "inventory.list/list": { tables: ["inventory-lists.inventory-list"] },
  "inventory.order/order-lists": { tables: ["purchasing.table"] },
  "inventory.order/reorder-bar": { tables: ["inventory-order.reorder-bar"] },
  "inventory.order/reorder-kitchen": { tables: ["inventory-order.reorder-kitchen"] },
  "inventory.order/reorder-master": { tables: ["inventory-order.reorder-master"] },
  "kitchen.overview/menu-items": { tables: ["kitchen-overview.table"] },
  // The Marketing tabs' tables.
  "marketing.events/events": { tables: ["marketing.events-table"] },
  "marketing.partners/partners": { tables: ["marketing.partners-table"] },
  "marketing.orders/orders": { tables: ["marketing.orders-table"] },
  // By channel and By status are blocks of their own.
  "leads.dashboard/by-channel": { tables: ["lead-dashboard.by-channel"] },
  "leads.dashboard/by-status": { tables: ["lead-dashboard.by-status"] },
  "leads.dashboard/by-salesperson": { tables: ["lead-dashboard.by-salesperson"] },
  "leads.dashboard/by-source": { tables: ["lead-dashboard.by-source"] },
  "leads.inbox/lead-table": { tables: ["leads.inbox.table"] },
  "recipes.list/list": { tables: ["recipes.recipe-list"] },
  "reports.time/effort": { tables: ["time-tracking.by-event"] },
  // The People view.
  "reports.time/people": { tables: ["time-tracking.people"] },
  // The By date view.
  "reports.time/by-date": { tables: ["time-tracking.by-date"] },
  "settings.analytics/automation": { tables: ["settings.analytics.automation"] },
  "settings.analytics/workflows": { tables: ["settings.analytics.workflows"] },
  "sales.pipeline/lead-table": { tables: ["leads.inbox.table"] },
  "sales.past-events/table": { tables: ["events.event-table"] },
  "settings.company/company": { fieldCards: ["company"] },
  "settings.defaults/defaults": { fieldCards: ["defaults"] },
  "settings.sms/sms-settings": { fieldCards: ["sms-settings"] },
  "settings.compensation/position-rates": { tables: ["settings.compensation.position-rates"] },
  "settings.compensation/staff-rates": { tables: ["settings.compensation.staff-rates"] },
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
  "staffing.my-schedule/my-shifts": { tables: ["staffing.schedule.my-shifts"] },
  "compensation.earnings/past-paychecks": { tables: ["compensation.past-paychecks"] },
  "compensation.staff-hours/staff-hours": { tables: ["compensation.staff-hours"] },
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

// The blocks of one page that hold the same layout table (the Tasks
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
// they do (Settings, lists, libraries and reports; record
// pages; event planning, BEO, closeout and payments).
export const partBlocks: Record<string, PartKind> = {
  // Analytics: each tab's reports.
  ...parts("analytics.overview", "report", ["scorecard", "forecast", "cash-flow"]),
  ...parts("analytics.sales", "report", ["journey", "reply-times", "lost", "lead-time"]),
  ...parts("analytics.profitability", "report", ["reports"]),
  ...parts("analytics.clients-venues", "report", ["client-value", "partners"]),
  ...parts("analytics.operations", "report", ["pricing-simulator", "vendor-prices"]),
  ...parts("approvals.queue", "no-source", ["queue"]),
  // The Messages page's chat list and open conversation, with their own search and composer.
  ...parts("messages.page", "mixed", ["conversations"]),
  // The Dashboard's Waiting for your approval count.
  ...parts("dashboard.home", "report", ["approvals"]),
  // The BEO editor. (The BEOs tab on Events and Documents
  // holds the BEO table, blockParts.)
  ...parts("beo.structured", "beo", ["head", "notices", "sections"]),
  ...parts("calendar.page", "planning", ["calendar"]),
  ...parts("calendar.page", "controls", ["next-week", "this-week"]),
  ...parts("clients.detail", "no-source", ["communications", "contacts"]),
  ...parts("clients.detail", "files", ["files"]),
  // Each record page's At a glance shows the record's own facts.
  ...parts("clients.detail", "record", ["at-a-glance"]),
  ...parts("venues.detail", "record", ["at-a-glance"]),
  ...parts("vendors.detail", "record", ["at-a-glance", "ordering-instructions", "vendor-marketing"]),
  ...parts("inventory.detail", "record", ["at-a-glance"]),
  ...parts("recipes.detail", "record", ["at-a-glance"]),
  ...parts("tasks.detail", "record", ["at-a-glance"]),
  ...parts("inventory.order-detail", "record", ["at-a-glance", "approval"]),
  ...parts("inventory.order-detail", "history", ["history"]),
  ...parts("notes.doc", "no-source", ["linked-records"]),
  ...parts("sales.invoice", "record", ["at-a-glance", "client", "event"]),
  ...parts("sales.invoice", "form", ["adjustments", "payment-instructions"]),
  ...parts("sales.invoice", "no-source", ["payments"]),
  ...parts("sales.invoice", "history", ["history"]),
  ...parts("events.closeout", "form", ["finish"]),
  ...parts("events.closeout", "planning", ["pull-list"]),
  ...parts("events.closeout", "no-source", ["sub-rentals"]),
  ...parts("events.detail", "record", ["at-a-glance", "event-notes"]),
  ...parts("events.detail", "planning", ["pull-list", "staff"]),
  ...parts("events.detail", "no-source", ["kitchen-menu", "financials", "canva-designs", "poster", "influencers", "guest-restrictions"]),
  ...parts("events.operations", "record", ["at-a-glance", "event-notes"]),
  ...parts("events.operations", "history", ["communication-log"]),
  ...parts("events.operations", "files", ["files"]),
  ...parts("events.operations", "planning", ["timeline"]),
  ...parts("events.operations", "mixed", ["tasks"]),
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
  ...parts("inventory.bar", "photos", ["photos"]),
  ...parts("inventory.count", "form", ["lines"]),
  ...parts("inventory.count", "report", ["progress"]),
  ...parts("inventory.detail", "history", ["cost-history", "movement-history"]),
  ...parts("inventory.detail", "no-source", ["included-items", "purchasing", "task-templates"]),
  ...parts("inventory.detail", "photos", ["photos"]),
  ...parts("inventory.detail", "planning", ["planning"]),
  ...parts("inventory.detail", "report", ["stock"]),
  ...parts("inventory.detail", "form", ["associated-items"]),
  ...parts("inventory.list", "photos", ["photos"]),
  ...parts("inventory.order-detail", "no-source", ["vendors"]),
  ...parts("inventory.order-lists", "form", ["builder"]),
  ...parts("inventory.order-lists", "no-source", ["lists"]),
  // An event's Kitchen BEO.
  ...parts("kitchen.event-menu", "record", ["event-notes"]),
  ...parts("kitchen.event-menu", "no-source", ["guest-restrictions", "food-ready", "courses", "drinks"]),
  ...parts("kitchen.menus", "no-source", ["menus"]),
  ...parts("kitchen.photos", "controls", ["filters"]),
  ...parts("kitchen.photos", "photos", ["gallery"]),
  ...parts("leads.contracts", "no-source", ["list"]),
  // The lead page: the lead's own cards, its proposals, and its conversations,
  // the emails the app sent and its history.
  ...parts("leads.detail", "record", ["at-a-glance", "details", "payload"]),
  ...parts("leads.detail", "notes", ["notes"]),
  // The Notes cards of the client, vendor and inventory item pages.
  ...parts("clients.detail", "notes", ["notes"]),
  ...parts("vendors.detail", "notes", ["notes"]),
  ...parts("inventory.detail", "notes", ["notes"]),
  ...parts("leads.detail", "mixed", ["duplicates", "proposal"]),
  ...parts("leads.detail", "history", ["communication-log", "emails", "history"]),
  ...parts("leads.dashboard", "report", ["totals"]),
  // Sales › Overview's tiles and Needs action.
  ...parts("sales.overview", "report", ["sales-tiles", "needs-action"]),
  ...parts("leads.payment", "no-source", ["list"]),
  // The social channel buttons and the Canva designs (every
  // tab's, on Overview only).
  ...parts("marketing.overview", "no-source", ["social-buttons", "canva-designs"]),
  // Marketing › Overview's four cards of what is coming up.
  ...parts("marketing.overview", "no-source", ["upcoming-events", "open-orders", "tagged-unposted"]),
  ...parts("marketing.overview", "photos", ["content-review"]),
  ...parts("marketing.socials", "no-source", ["social-buttons"]),
  // The influencer page's profile, facts, notes and activity.
  // Notes is a stored field the page's Edit changes, like the profile.
  ...parts("marketing.influencer", "record", ["at-a-glance", "profile", "facts", "notes"]),
  ...parts("marketing.influencer", "history", ["activity"]),
  // Notes docs: rich text, and the Notes tab's list and controls.
  ...parts("documents.overview", "notes", ["pinned-note"]),
  ...parts("staffing.schedule", "notes", ["pinned-note"]),
  // The staffing sheet, week Grid and Availability view are
  // the page's own editor; My schedule's availability card.
  ...parts("staffing.schedule", "planning", ["staffing"]),
  ...parts("staffing.my-schedule", "form", ["time-off"]),
  ...parts("notes.doc", "notes", ["note"]),
  ...parts("notes.list", "mixed", ["notes-list"]),
  // Marketing › Notes' Tab notes: the Notes card of the Marketing tab picked in it.
  ...parts("notes.list", "notes", ["tab-notes"]),
  // Company settings › Fields: one Available toggle per field.
  ...parts("marketing.photos", "photos", ["gallery"]),
  // Help & resources and Page not found.
  ...parts("help.page", "no-source", ["how-to", "contact", "whats-new", "tracking"]),
  // Every released version, from the changelog file.
  ...parts("help-changelog.page", "no-source", ["versions"]),
  ...parts("help.page", "controls", ["shortcuts"]),
  ...parts("not-found.page", "controls", ["content"]),
  // A help guide's page, Manage guides and the guide editor.
  ...parts("help.guide", "no-source", ["steps"]),
  ...parts("help.guides", "mixed", ["guides"]),
  ...parts("help.guide-editor", "form", ["guide"]),
  ...parts("production.overview", "planning", ["days", "readiness"]),
  // The proposal page.
  ...parts("proposals.detail", "form", ["document"]),
  ...parts("proposals.detail", "record", ["at-a-glance", "notes"]),
  // The BEO page, in the Proposal page's layout.
  ...parts("beo.detail", "form", ["document"]),
  ...parts("beo.detail", "history", ["change-log"]),
  ...parts("beo.detail", "record", ["at-a-glance"]),
  // Compare Options: the cards to choose from, and the comparison.
  ...parts("proposals.options", "controls", ["options"]),
  ...parts("proposals.options", "report", ["comparison"]),
  ...parts("proposals.option-editor", "form", ["document"]),
  // The proposal document editor.
  ...parts("proposals.editor", "form", ["document"]),
  // Company settings › Templates, the template list and the builder.
  // And the email templates.
  ...parts("settings.templates", "form", ["templates", "builder", "email-templates"]),
  ...parts("settings.my-templates", "form", ["my-proposal-templates", "my-email-templates"]),
  ...parts("settings.my-template", "form", ["my-template-builder"]),
  // One document's page: its file and its earlier versions.
  ...parts("documents.detail", "files", ["preview"]),
  ...parts("documents.detail", "history", ["history"]),
  ...parts("proposals.library", "files", ["files"]),
  ...parts("recipes.client-book", "mixed", ["dishes"]),
  ...parts("recipes.detail", "record", ["notes"]),
  ...parts("recipes.detail", "no-source", ["ingredients"]),
  ...parts("recipes.detail", "form", ["associated-items"]),
  ...parts("recipes.detail", "notes", ["method"]),
  // A menu item's page: its summary, notes and associated items.
  ...parts("recipes.menu-item", "record", ["at-a-glance", "notes"]),
  ...parts("recipes.menu-item", "form", ["associated-items"]),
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
  // Developer › Connections' System status (with failed receipts) and SMS outbox.
  ...parts("settings.operations", "history", ["receipts"]),
  ...parts("settings.operations", "controls", ["system-status"]),
  ...parts("settings.sms-outbox", "history", ["sms"]),
  // The Company and Staff sub-tabs' and personal Settings' editors with their own controls.
  ...parts("settings.notifications", "controls", ["general", "email-settings", "keyboard-shortcuts"]),
  ...parts("settings.staff", "controls", ["time-tracking"]),
  ...parts("settings.roles", "controls", ["roles", "areas", "cards"]),
  // Compensation: the hours a person enters or approves, and each page's figures.
  ...parts("compensation.hours", "form", ["confirm", "approve-team", "approve", "time"]),
  ...parts("compensation.hours", "report", ["totals"]),
  ...parts("compensation.earnings", "report", ["totals", "this-period"]),
  ...parts("compensation.staff-hours", "report", ["totals"]),
  ...parts("staff.payroll", "report", ["totals"]),
  // Company Settings › Compensation: the pay schedule and its preview.
  ...parts("settings.compensation", "controls", ["pay-schedule"]),
  ...parts("settings.staff-navigation", "controls", ["navigation"]),
  // Company Settings › Templates › Automated Emails: how sending is set up,
  // and each email's switches.
  ...parts("settings.automated-emails", "controls", ["status", "inquiry-received", "proposal-delivery"]),
  // Event cards and Drink packages: editors with their own
  // controls, on the tabs that replaced Records.
  ...parts("settings.lists", "controls", ["lists"]),
  ...parts("settings.events", "controls", ["fields", "event-cards", "cost-categories"]),
  ...parts("settings.automatic-tasks", "controls", ["automatic-tasks"]),
  ...parts("kitchen.packages", "controls", ["food-packages", "drink-packages"]),
  // Each outside service's status and setup steps.
  ...parts("settings.connections", "controls", ["docusign", "square", "eventbrite", "bark", "eventective", "zoominfo", "lead-mailbox"]),
  ...parts("settings.history", "controls", ["roles"]),
  // Company settings › Navigation, an editor with its own Save.
  ...parts("settings.navigation", "controls", ["navigation"]),
  ...parts("settings.usage", "report", ["current-usage", "limits"]),
  // Developer › App analytics: the range and role filters, the collection switch and the report.
  ...parts("settings.analytics", "controls", ["filters", "collection"]),
  ...parts("settings.analytics", "report", ["headline", "journey"]),
  ...parts("sops.detail", "files", ["attachments"]),
  ...parts("sops.detail", "history", ["edit-history"]),
  ...parts("sops.detail", "notes", ["procedure"]),
  ...parts("sops.detail", "record", ["at-a-glance"]),
  ...parts("staff.detail", "notes", ["staff-notes"]),
  // Work: positions, skills, drives and has a car, edited with the card's own Edit.
  ...parts("staff.detail", "form", ["staff-positions"]),
  // The proposal title and bio card, edited with its own Edit or sent for approval.
  ...parts("staff.detail", "form", ["staff-proposal"]),
  // The tasks the person finished, from the task records.
  ...parts("staff.detail", "report", ["completed-tasks"]),
  // The person's usual week and Unavailable entries.
  ...parts("staff.detail", "form", ["staff-availability"]),
  // The person's own email and text choices, one box per notification.
  ...parts("staff.detail", "controls", ["notification-preferences"]),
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
};

// Why a block's content can't be changed in live edit, or null when it can.
export function blockFixedReason(pageKey: string, blockId: string): FixedReason | null {
  return fixedBlocks[`${pageKey}/${blockId}`] ?? null;
}

// What a built-in card of parts does, or null when the block is not one.
export function blockPartKind(pageKey: string, blockId: string): PartKind | null {
  return partBlocks[`${pageKey}/${blockId}`] ?? null;
}
