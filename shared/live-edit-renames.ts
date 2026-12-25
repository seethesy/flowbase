import type { CopyOverrides } from "./copy";
import type { LayoutDoc, StoredLayoutDoc } from "./layout";

// Keeping the Admin's live edits across releases. Saved wording
// (ui_copy) and page layouts (ui_layout) are matched to the code by key: a
// wording key, or a block or field-card id inside a page's layout. When code
// renames one, list it here so the saved edit follows it. When code drops one
// for good, list it under `removed`. The CI guard (tests/settings/live-edit-keys.test.ts)
// fails when a key or block id disappears from shared/generated/live-edit-keys.json
// without either entry. See docs/live-text-editing.md.

export type LiveEditRenames = {
  // Old wording key -> new wording key, e.g. "staff.staff-form.save-profile": "staff.staff-form.save".
  copy: Record<string, string>;
  // "<page key>/<old block or field-card id>" -> new id on the same page,
  // e.g. "events.detail/notes": "event-notes".
  blocks: Record<string, string>;
  // Keys and ids that are gone on purpose. Saved edits on them show in the
  // Admin's "no longer match a screen" notice, to delete or move.
  removed: { copy: string[]; blocks: string[] };
};

export const liveEditRenames: LiveEditRenames = {
  copy: {
    // Company settings' tabs are sidebar tabs. Events, Inventory and Templates
    // share their nav names with other headings, so theirs are in `removed`.
    "settings.views.tab.company": "nav.company",
    "settings.views.tab.staff": "nav.staff",
    "settings.views.tab.lists": "nav.lists",
    "settings.views.tab.imports": "nav.imports",
    "settings.views.tab.connections": "nav.connections",
    "settings.views.tab.history": "nav.history",
    "settings.views.tab.navigation": "nav.navigation",
    "settings.views.tab.app-analytics": "nav.app-analytics",
    // A lead's, an event's and an Operations page have the same Client, Date and Venue boxes in Edit.
    "events.event-detail.date": "record-boxes.date",
    "events.event-detail.start": "record-boxes.start",
    "events.event-detail.end": "record-boxes.end",
    "events.event-detail.address": "record-boxes.address",
    "events.event-detail.no-venue-use-address": "record-boxes.no-venue",
    "events.event-edit.point-of-contact": "record-boxes.point-of-contact",
    "lead-detail.glance-edit.phone": "record-boxes.phone",
    "lead-detail.glance-edit.email": "record-boxes.email",
    "lead-detail.glance-edit.source": "lead-detail.source-boxes.source",
    "lead-detail.glance-edit.source-link": "lead-detail.source-boxes.link",
    "lead-detail.lead-detail.editing": "shared.record-edit.editing",
    // The event's, the lead's and the Notes tabs' notes share the Notes card.
    "lead-detail.notes.title": "notes.card.title",
    "notes.list.new": "notes.card.new",
    // Clear History's question has a form for a single record.
    "settings.deleted-records.clear-title": "settings.deleted-records.clear-title.other",
    // New event's Required box, tags, banner and footer status are the
    // shared add-form pieces.
    "events.new-event.required": "shared.add-form.required",
    "events.new-event.required-heading": "shared.add-form.required-heading",
    "events.new-event.optional-heading": "shared.add-form.optional-heading",
    "events.new-event.fill-in.one": "shared.add-form.fill-in.one",
    "events.new-event.fill-in.other": "shared.add-form.fill-in.other",
    "events.new-event.all-filled": "shared.add-form.all-filled",
    "events.new-event.banner-count.one": "shared.add-form.banner-count.one",
    "events.new-event.banner-count.other": "shared.add-form.banner-count.other",
    // New proposal is on the lead page's Proposal card.
    // An event's empty Tasks card reads "No tasks yet".
    "task-lists.event-tasks-section.no-tasks-on-this-event": "task-lists.event-tasks-section.no-tasks-yet",
    // A task row's Delete is an icon; this names it.
    "task-lists.task-actions.delete": "task-lists.row-actions.delete",
    // New task's main button is Create task.
    "task-lists.new-task-drawer.add-task": "task-lists.new-task-drawer.create-task",
    // Add staff without an account is the add form "New staff member
    // without an account", main button Create staff member.
    "staff.add-staff-form.add-staff-without-account": "staff.add-staff-form.title",
    "staff.add-staff-form.add-staff": "staff.add-staff-form.create",
    // New recipe's main button is Create recipe.
    "recipes.recipe-form.save-recipe": "recipes.recipe-form.create-recipe",
    // Company settings › Templates' Style is a tab of the builder.
    "templates.style.title": "templates.builder.tab.style",
    // Each sound switch is a row of Settings' General card.
    "settings.sounds.effects": "settings.general.sound-effects",
    "settings.sounds.messages": "settings.general.message-sounds",
    // A person's own templates moved to Settings › My Templates.
    "templates.mine.title": "my-templates.proposals.title",
    "email-templates.make-copy": "my-templates.make-copy",
    // Google Calendar's buttons moved from the calendar to Settings.
    "calendar.google.connect": "settings.google-calendar.connect",
    "calendar.google.reconnect": "settings.google-calendar.reconnect",
    "calendar.google.disconnect": "settings.google-calendar.disconnect",
    // The pull list cards' button is just Regenerate.
    // Time tracking's By event card is Time by event.
    "time-tracking.time-reports.effort-per-booking": "time-tracking.time-reports.time-by-event",
    // The Sales tracker and Invoices tables moved onto DataTable.
    "invoices.actions": "invoices.table.column.actions",
    "invoices.balance": "invoices.table.column.balance-due",
    "invoices.client": "invoices.table.column.client",
    "invoices.event": "invoices.table.column.event",
    "invoices.event-date": "invoices.table.column.event-date",
    "invoices.number": "invoices.table.column.number",
    "invoices.paid-on": "invoices.table.column.paid-on",
    "invoices.sent-on": "invoices.table.column.sent-on",
    "invoices.status-label": "invoices.table.column.status",
    "invoices.total": "invoices.table.column.total",
    "sales.sales-tracker.balance-due": "sales.sales-tracker.table.column.balance-due",
    "sales.sales-tracker.client-record": "sales.sales-tracker.table.column.client-record",
    "sales.sales-tracker.event-date": "sales.sales-tracker.table.column.event-date",
    "sales.sales-tracker.event-type": "sales.sales-tracker.table.column.event-type",
    "sales.sales-tracker.last-activity": "sales.sales-tracker.table.column.last-activity",
    "sales.sales-tracker.next-follow-up": "sales.sales-tracker.table.column.next-follow-up",
    "sales.sales-tracker.salesperson-2": "sales.sales-tracker.table.column.salesperson",
    "sales.sales-tracker.source": "sales.sales-tracker.table.column.source",
    "sales.sales-tracker.stage-2": "sales.sales-tracker.table.column.stage",
    "sales.sales-tracker.total": "sales.sales-tracker.table.column.total",
    "sales.sales-tracker.type-2": "sales.sales-tracker.table.column.type",
    // This Week and Next Week are card titles, not buttons.
    "calendar.calendar-page.this-week": "calendar.week-card.this-week",
    "calendar.calendar-page.next-week": "calendar.week-card.next-week",
    // The BEO editor's Timeline is a section of its own.
    "structured-beo.timeline.title": "structured-beo.section.timeline",
    // The Archived page's table moved to Company settings › History › Deleted records.
    "archived.archived-page.column.deleted": "settings.deleted-records.column.deleted",
    "archived.archived-page.column.deleted-by": "settings.deleted-records.column.deleted-by",
    "archived.archived-page.column.name": "settings.deleted-records.column.name",
    "archived.archived-page.column.type": "settings.deleted-records.column.type",
    "archived.archived-page.deleted-records": "settings.deleted-records.title",
    "archived.archived-page.empty": "settings.deleted-records.empty",
    "archived.archived-page.empty-hint": "settings.deleted-records.empty-hint",
    "archived.archived-page.no-access": "settings.deleted-records.no-access",
    "archived.archived-page.purge": "settings.deleted-records.purge",
    "archived.archived-page.purge-body": "settings.deleted-records.purge-body",
    "archived.archived-page.purge-confirm": "settings.deleted-records.purge-confirm",
    "archived.archived-page.purge-title": "settings.deleted-records.purge-title",
    "archived.archived-page.restore": "settings.deleted-records.restore",
    // The pull list's add row ends in "Add".
    "event-preparation.event-pull-list-section.add-line": "event-preparation.pull-add-row.add",
    // The proposal view says "Loading proposal…" beside its spinner.
    "proposal-page.pdf.loading": "proposal-page.pdf.loading-proposal",
    // The Inventory screen's shared heading, lines and shortcut cards.
    "imports.import-list.bring-records-in-from-a": "inventory-screen.imports.bring-records-in-from",
    "vendors.vendor-list.distributors-rental-vendors-and-event": "inventory-screen.vendors.distributors-rental-vendors-and",
    "inventory-lists.inventory-list.inventory": "inventory-screen.inventory-heading.inventory",
    // A document's versions and Upload new version moved from the
    // Documents panel to the document page.
    "documents.preview.version": "documents.page.version",
    "documents.preview.new-version": "documents.page.new-version",
    // The Kitchen screen's shared heading and its Recipes line.
    "recipes.recipe-list.every-dish-with-its-ingredients": "kitchen-screen.recipes.every-dish-with-its",
    "recipes.recipe-list.kitchen": "kitchen-screen.kitchen-heading.kitchen",
    // The Recent imports table's columns as in the preview.
    "imports.import-log-table.when": "imports.import-log-table.date",
    "imports.import-log-table.created": "imports.import-log-table.new",
    "imports.import-log-table.failed": "imports.import-log-table.errors",
    "imports.import-log-table.unchanged": "imports.import-log-detail.unchanged",
    "imports.import-log-table.status": "imports.import-log-detail.status",
    // Sections are Company settings › Locations, and Start stock count
    // picks a location on the Inventory and Bar Inventory tabs.
    "inventory-sections.section-list.archive": "inventory-sections.locations-page.archive",
    "inventory-sections.section-list.in-stock": "inventory-sections.locations-page.in-stock",
    "inventory-sections.section-list.rename": "inventory-sections.locations-page.rename",
    "inventory-sections.section-list.restore": "inventory-sections.locations-page.restore",
    "inventory-sections.section-list.save-name": "inventory-sections.locations-page.save-name",
    "inventory-sections.section-list.show-archived": "inventory-sections.locations-page.show-archived",
    "inventory-lists.inventory-list.start-stock-count": "stock-counts.start-count.start-stock-count",
    "stock-counts.count-list.all-inventory": "stock-counts.count-mode.all-inventory",
    // The client page's Client information card is Account info.
    "clients.client-detail.client-information": "clients.client-detail.account-info",
    // Edit and Print of a proposal or BEO are in its Document card.
    "beo-page.header.edit": "beo-page.document.edit",
    "proposal-page.header.edit": "proposal-page.document.edit",
    "proposal-page.header.print": "document-page.document.print",
    // Upload New Version moved into the proposal page's More menu.
    "proposal-page.toolbar.upload": "proposal-page.toolbar.upload-new-version",
    // An event or lead has several salespeople.
    // A client has several salespeople.
    "clients.client-detail.salesperson": "clients.client-detail.salespeople",
    // Create client's placeholders became its fields' visible labels.
    "events.quick-client.name.placeholder": "events.quick-client.name",
    "events.quick-client.email.placeholder": "events.quick-client.email",
    "events.quick-client.phone.placeholder": "events.quick-client.phone",
    // New lead's main button is Create lead.
    "lead-entry.new-lead-form.save-lead": "lead-entry.new-lead-form.create-lead",
    // The lead's fields are on the Leads source only: a label renamed on one
    // while the Events source listed it too shows on the lead's field.
    "fields.events.source": "fields.leads.source",
    "fields.events.channel": "fields.leads.channel",
    "fields.events.receivedat": "fields.leads.receivedat",
    "fields.events.firstrespondedat": "fields.leads.firstrespondedat",
    "fields.events.lostreason": "fields.leads.lostreason",
    // A recipe's Method is its Directions; the finishing and BEO notes are
    // its Notes section, shared with menu items.
    "recipes.recipe-detail.method": "recipes.recipe-detail.directions",
    "recipes.recipe-detail.no-method-yet": "recipes.recipe-detail.no-directions-yet",
    "recipes.recipe-form.method": "recipes.recipe-form.directions",
    "recipes.recipe-detail.finish": "recipes.notes.finishing-note",
    "recipes.recipe-detail.beo-note": "recipes.notes.beo-note",
    // The staff page's Employee profile card is Contact, its Staff profile card is Work.
    "staff.staff-summary.primary-email": "staff.contact.email",
    "staff.staff-summary.mobile": "staff.contact.phone",
    "staff.staff-summary.secondary-email": "staff.contact.secondary-email",
    "staff.staff-profile.work-updates": "staff.contact.work-texts",
    // Rows, photos and content items share the selection bar's words.
    "shared.table-selection.clear": "shared.selection-bar.clear",
    "photos.gallery.clear": "shared.selection-bar.clear",
    "photos.gallery.delete": "shared.table-selection.delete",
    "photos.gallery.selected.one": "shared.table-selection.selected.one",
    "photos.gallery.selected.other": "shared.table-selection.selected.other",
    "content.bulk.delete": "shared.table-selection.delete",
    "content.selected.one": "shared.table-selection.selected.one",
    "content.selected.other": "shared.table-selection.selected.other",
    "kitchen-screen.bulk.set-vendor": "inventory-lists.bulk-vendor.set-vendor",
  },
  blocks: {
    // The staffing sheet and week Grid card replaces All shifts.
    "staffing.schedule/all-shifts": "staffing",
    "documents.library/list": "documents-table",
    // The Inventory block is four; Equipment holds keeps its place.

    // The SOP page's header facts are its At a glance.
    "sops.detail/sop-header-facts": "at-a-glance",
    // By channel has the full width; By status is a block of its own.
    "leads.dashboard/by-channel-status": "by-channel",
  },
  removed: {
    // Wording of the replaced calendar detail mode, day-of board and
    // production overview, and the board's single urgent checkbox (now one
    // "Mark urgent" per event card). The separate page titles, header
    // links and search box the Inventory screen's tabs, shortcut cards and
    // filters replace.
    copy: [
      // Each notification choice saves as it is made, and the SMS column is named Text.
      "notifications.settings.save",
      "notifications.settings.saving",
      "notifications.settings.sms",
      // A person's page has no At a glance, no Details card and no staff ID.
      "staff.glance.has-a-car",
      "staff.glance.invite-accepted",
      "staff.glance.invite-pending",
      "staff.glance.no-car",
      "staff.glance.phone",
      "staff.glance.primary",
      "staff.glance.status",
      "staff.glance.texts-off",
      "staff.glance.texts-on",
      "staff.staff-form.status",
      "staff.staff-profile.staff-profile",
      "staff.staff-profile.texts-off",
      "staff.staff-profile.texts-on",
      "staff.staff-summary.details",
      "staff.staff-summary.employee-profile",
      "staff.staff-summary.staff-id",
      // Clients & Venues shows its reports.
      "analytics.clients-venues.coming",
      // The test-data bar of a site that no longer exists.
      "app.dev-site-banner",
      // Analytics › Operations has reports in place of what it said without any.
      "analytics.operations.coming",
      // Each price in an item's Cost history names its own pack, so the heading doesn't name one unit.
      "inventory-histories.cost-history.cost-per",
      // Analytics › Overview shows its reports, and a tile says how far its target is.
      "analytics.overview.coming",
      "shared.stat-tile.of-target",
      // Company settings › Lists' picker names each list on its chip.
      "settings.list-settings.skills",
      // A list's rows have icon buttons, one set for every list and the skills.
      "settings.list-settings.rename",
      "settings.list-settings.archive",
      "settings.list-settings.archived",
      "settings.list-settings.restore",
      "settings.skills.rename",
      "settings.skills.archive",
      "settings.skills.archived",
      "settings.skills.archived-category",
      "settings.skills.restore",
      "settings.skills.save",
      "settings.skills.cancel",
      // A skill is added inside its category, and a position suggests none.
      "settings.skills.add-skill",
      "settings.skills.new-skill.placeholder",
      "settings.skills.people",
      "settings.skills.suggested-count",
      "settings.skills.suggested-none",
      // Change Location moves the selected items of every inventory list.
      "inventory-lists.inventory-list.move-to-storage",
      "kitchen-screen.bulk.move-to-storage",
      // The lead tables' selection has a Salespeople panel with no button to save.
      "leads.inbox.assign-selected",
      "leads.inbox.assign-selected-to",
      // In Edit, At a glance's own fields turn into boxes: no form of their own takes its place.
      "events.event-detail.client",
      "events.event-detail.venue",
      "events.event-detail.required",
      "lead-detail.glance-edit.address",
      "lead-detail.glance-edit.client-record",
      "lead-detail.glance-edit.date",
      "lead-detail.glance-edit.end-time",
      "lead-detail.glance-edit.name",
      "lead-detail.glance-edit.no-venue",
      "lead-detail.glance-edit.salespeople",
      "lead-detail.glance-edit.start-time",
      "lead-detail.glance-edit.title",
      "lead-detail.glance-edit.venue",
      // A lead that has an event opens it; the Lead chip in At a glance is the way to the lead page.
      "events.event-status.open-lead",
      // A lead and its event share one Communication Log, with no mark for where an entry was logged.
      "communications.communication-log.on-lead",
      // An event's Operations page: its BEO opens from At a glance, Staffing is a card of the event page, and the notes are the shared Notes card.
      "event-beo.event-beo-section.generate-beo",
      "event-beo.event-beo-tile.beo",
      "event-beo.event-beo-tile.guests",
      "event-beo.event-beo-tile.none-yet",
      "event-beo.event-beo-tile.open-beo",
      "event-beo.event-beo-tile.version",
      "events.event-detail.no-notes",
      "events.event-detail.notes",
      "events.operations.none-yet",
      "events.operations.open-staffing",
      "events.operations.staffing",
      "events.operations.staffing-filled",
      "event-staffing.staff",
      "event-payments.event-payments-section.due",
      "event-payments.event-payments-section.item",
      "event-payments.event-payments-section.no-payments-recorded",
      "event-payments.event-payments-section.no-scheduled-payments",
      "event-payments.event-payments-section.payments",
      "event-payments.event-payments-section.payments-received",
      "event-payments.event-payments-section.received",
      "event-payments.event-payments-section.reference",
      "event-payments.event-payments-section.schedule",
      "event-payments.event-payments-section.status",
      "event-preparation.event-pull-list-section.lines-added-hidden.one",
      "event-preparation.event-pull-list-section.lines-added-hidden.other",
      "event-preparation.event-pull-list-section.qty.placeholder",
      "event-preparation.event-pull-list-section.regenerate",
      "event-preparation.event-pull-list-section.regenerate-pull-list",
      "event-preparation.event-pull-list-section.show-hidden-list",
      "event-preparation.pull-add-row.item.placeholder",
      "event-drinks.drinks",
      "event-activity.event-history-section.changed",
      "event-activity.event-history-section.flowbase",
      "event-activity.event-history-section.history",
      "event-activity.event-history-section.no",
      "event-activity.event-history-section.no-changes-recorded-yet",
      "event-activity.event-history-section.set-to",
      "event-activity.event-history-section.show-older-changes",
      "event-activity.event-history-section.someone",
      "event-activity.event-history-section.yes",
      "events.event-status-panel.automatic",
      "events.event-status-panel.created-as",
      "events.event-status-panel.show-older-changes",
      "events.event-status-panel.status-history",
      "event-proposals.event-proposal-plan.menu",
      "event-proposals.event-proposal-plan.payment-schedule",
      "event-proposals.event-proposal-plan.plan",
      "event-proposals.event-proposal-plan.rentals-decor-and-services",
      "event-proposals.event-proposal-plan.staffing-slots",
      "event-proposals.event-proposals-section.addendums",
      "event-proposals.event-proposals-section.and",
      "event-proposals.event-proposals-section.change-log-entries",
      "event-proposals.event-proposals-section.client-only",
      "event-proposals.event-proposals-section.no-proposals-yet",
      "event-proposals.event-proposals-section.open-sent",
      "event-proposals.event-proposals-section.proposal-version",
      "event-proposals.event-proposals-section.proposals",
      "event-proposals.event-proposals-section.signed",
      "event-proposals.event-proposals-section.signed-contracts",
      "event-proposals.sign-addendum.record-signed",
      "events.event-cards-menu.summary",
      "events.event-detail.event-details",
      "events.event-detail.guests",
      "events.event-detail.guests-count.one",
      "events.event-detail.guests-count.other",
      "events.event-detail.no-date-yet",
      "events.event-detail.no-venue",
      "events.event-detail.organization",
      "events.event-detail.person",
      "events.event-detail.photos-and-videos",
      "events.event-detail.point-of-contact",
      "events.event-detail.salespeople",
      "events.event-detail.salesperson",
      "events.event-detail.time-note",
      "events.lead-card.contact",
      "events.lead-card.name",
      "events.lead-card.open",
      "events.lead-card.received",
      "events.lead-card.source",
      "events.lead-card.status",
      "events.lead-card.title",
      "glance.when",
      "production.event-production-section.complete",
      "production.event-production-section.no-assigned-production-items-yet",
      "production.event-production-section.of-items",
      "production.event-production-section.production-list",
      // The Communication Log's form is always open, with kind buttons; the follow-up line names its state.
      "communications.communication-log.cancel",
      "communications.communication-log.follow-up-done",
      "communications.communication-log.follow-up-open",
      "communications.communication-log.log-a-conversation",
      "communications.communication-log.summary",
      "communications.communication-log.type",
      // The Create Proposal dialog has its own wording.
      "event-proposals.proposal-form.cancel",
      "event-proposals.proposal-form.files",
      "event-proposals.proposal-form.files-hint",
      "event-proposals.proposal-form.hint",
      "event-proposals.proposal-form.save-proposal",
      "event-proposals.proposal-form.title",
      // A lead's proposal row shows no version or template button, and its card has only Create Proposal.
      "event-proposals.event-proposals-section.open-proposal",
      "event-proposals.proposal-row.new-from-template",
      "event-proposals.proposal-row.no-version-yet",
      "event-proposals.proposal-row.version",
      // The lead page's event banner and its Inquiry, Contact, Source and Salesperson cards: At a glance and Details have the facts.
      "lead-detail.event-banner.canceled",
      "event-proposals.event-proposals-section.new-proposal",
      "lead-detail.proposal.new",
      "lead-detail.lead-detail.salesperson",
      "lead-detail.lead-detail.salespeople",
      "lead-detail.event-banner.event",
      "lead-detail.event-banner.open",
      "lead-detail.inquiry.event-name",
      "lead-detail.inquiry.event-type",
      "lead-detail.inquiry.event-type-none",
      "lead-detail.inquiry.guests",
      "lead-detail.inquiry.location",
      "lead-detail.inquiry.requested-date",
      "lead-detail.inquiry.start-time",
      "lead-detail.inquiry.title",
      "lead-detail.lead-detail.assign-to",
      "lead-detail.lead-detail.assignment",
      "lead-detail.lead-detail.budget",
      "lead-detail.lead-detail.channel",
      "lead-detail.lead-detail.contact",
      "lead-detail.lead-detail.email",
      "lead-detail.lead-detail.first-response",
      "lead-detail.lead-detail.lost-reason-2",
      "lead-detail.lead-detail.merged-by",
      "lead-detail.lead-detail.message",
      "lead-detail.lead-detail.name",
      "lead-detail.lead-detail.no-message",
      "lead-detail.lead-detail.not-yet",
      "lead-detail.lead-detail.on-site",
      "lead-detail.lead-detail.open-on-site",
      "lead-detail.lead-detail.open-on-source",
      "lead-detail.lead-detail.phone",
      "lead-detail.lead-detail.purchased",
      "lead-detail.lead-detail.received",
      "lead-detail.lead-detail.received-2",
      "lead-detail.lead-detail.social-handle",
      "lead-detail.lead-detail.source",
      "lead-detail.lead-detail.source-card",
      "lead-detail.lead-detail.source-lead",
      "lead-detail.lead-detail.source-lead-link",
      "lead-detail.lead-detail.source-links",
      "lead-detail.proposal.title",
      // Help's Shortcuts card lists every shortcut by its action's name.
      "help.shortcuts.close",
      "help.shortcuts.search",
      // Invoices can be sent, so nothing says they can't.
      "invoices.send-unavailable",
      // New task's Add Many tab took the place of its Add several button, and
      // the review list's rows are edited in place, with a blank row at the end.
      "task-lists.new-task-drawer.add-several",
      "tasks.add-several-tasks.title",
      "tasks.review-list.add-row",
      "tasks.review-list.done",
      "tasks.review-list.edit",
      "tasks.review-list.edit-row",
      "tasks.review-list.nobody",
      "tasks.review-list.one-date",
      "tasks.review-list.record.placeholder",
      "tasks.review-list.untitled",
      // Sound effects and Message sounds each have a switch of their own, on
      // Settings. The profile menu is Profile (a tab of Settings) and Sign out.
      "app-shell.top-header.employee-profile",
      "app-shell.top-header.manage-users",
      "app-shell.top-header.message-sounds",
      "app-shell.top-header.sound-effects",
      "app-shell.top-header.sounds",
      "nav.employee-profile",
      "settings.sounds.switch",
      // Settings' switches are rows of the General card with a one-sentence
      // hint each, and the calendar feed is gone.
      "settings.animations.hint",
      "settings.animations.switch",
      "settings.appearance.hint",
      "settings.calendar-feed.copied",
      "settings.calendar-feed.copy",
      "settings.calendar-feed.copy-failed",
      "settings.calendar-feed.get-address",
      "settings.calendar-feed.how-to",
      "settings.calendar-feed.intro",
      "settings.calendar-feed.made",
      "settings.calendar-feed.new-address",
      "settings.calendar-feed.refresh",
      "settings.calendar-feed.replace-body",
      "settings.calendar-feed.replace-confirm",
      "settings.calendar-feed.replace-title",
      "settings.calendar-feed.stop",
      "settings.calendar-feed.stop-body",
      "settings.calendar-feed.stop-confirm",
      "settings.calendar-feed.stop-title",
      "settings.calendar-feed.stopped",
      "settings.calendar-feed.title",
      "settings.sounds.hint",
      "settings.sounds.title",
      // Settings › My Templates has its own wording for them.
      "email-templates.group.mine",
      "email-templates.mine.none",
      "email-templates.shared",
      "templates.copy.cancel",
      "templates.copy.create",
      "templates.copy.name.placeholder",
      "templates.copy.open",
      "templates.mine.hint",
      "templates.mine.none",
      // The sample-data proposal pipeline, its forms and its sample attachments.
      "forms.record-form.account-owner",
      "forms.record-form.cancel",
      "forms.record-form.client",
      "forms.record-form.demo-records-are-validated-by",
      "forms.record-form.event-date",
      "forms.record-form.name",
      "forms.record-form.proposal-value",
      "forms.record-form.save",
      "proposals.open-addendums.open-addendums",
      "proposals.open-addendums.sent-proposal-version",
      "proposals.proposal-drawer.attachments",
      "proposals.proposal-drawer.cancel-loss",
      "proposals.proposal-drawer.confirm-lost",
      "proposals.proposal-drawer.confirm-marking-this-proposal-lost",
      "proposals.proposal-drawer.date-sent",
      "proposals.proposal-drawer.edit-proposal",
      "proposals.proposal-drawer.event-date",
      "proposals.proposal-drawer.last-updated",
      "proposals.proposal-drawer.loss-reason",
      "proposals.proposal-drawer.loss-reason-2",
      "proposals.proposal-drawer.owner",
      "proposals.proposal-drawer.proposal-stage",
      "proposals.proposals.drag-cards-to-move-stages",
      "proposals.proposals.events-from",
      "proposals.proposals.in-your-pipeline",
      "proposals.proposals.keep-every-opportunity-moving-forward",
      "proposals.proposals.new-proposal",
      "proposals.proposals.no-proposals",
      "proposals.proposals.open-opportunities",
      "proposals.proposals.pipeline",
      "proposals.proposals.proposals",
      "proposals.proposals.proposals-2",
      "proposals.proposals.proposals-won-this-month",
      "proposals.proposals.search-proposals.placeholder",
      "proposals.proposals.table",
      "proposals.proposals.your-business-connected",
      "shared.file-list.demo-file",
      "shared.file-list.sample-attachment-preview-only",
      // The BEO and proposal pages show their facts in At a glance, and the
      // proposal page has no form of its own fields.
      "beo-page.details.generated-from",
      "beo-page.details.notes",
      "beo-page.details.production-lead",
      "beo-page.details.title",
      "beo-page.glance.active-only",
      "beo-page.glance.active-proposal",
      "beo-page.glance.from-proposal",
      "beo-page.glance.not-active",
      "beo-page.glance.not-built-from",
      "beo-page.glance.open-active",
      "beo-page.glance.version-active",
      "beo-page.glance.version-only",
      "beo-page.more.download-pdf",
      "beo-page.more.download-word",
      "document-page.client.events-more",
      "document-page.client.events.one",
      "document-page.client.events.other",
      "document-page.client.no-contact",
      "document-page.client.none",
      "document-page.client.organization",
      "document-page.client.person",
      "document-page.client.title",
      "document-page.event.date",
      "document-page.event.event",
      "document-page.event.guests",
      "document-page.event.title",
      "document-page.event.venue",
      "event-beo.event-beo-section.from-proposal",
      "event-proposals.proposal-drawer.created-in",
      "event-proposals.proposal-drawer.current",
      "event-proposals.proposal-drawer.no-versions-uploaded-yet",
      "event-proposals.proposal-drawer.proposal-details",
      "event-proposals.proposal-drawer.salesperson",
      "event-proposals.proposal-drawer.sent-by",
      "event-proposals.proposal-drawer.someone",
      "event-proposals.proposal-drawer.version-2",
      "event-proposals.proposal-drawer.version-3",
      "event-proposals.proposal-drawer.versions",
      "proposal-more.why.no-version",
      "proposal-page.change-log.status",
      "proposal-page.details.active",
      "proposal-page.details.active-no",
      "proposal-page.details.active-yes",
      "proposal-page.details.sent",
      "proposal-page.details.sent-on",
      "proposal-page.details.signed-contract",
      "proposal-page.details.signed-on",
      "proposal-page.event.client",
      "proposal-page.event.date-and-times",
      "proposal-page.event.guests",
      "proposal-page.event.location",
      "proposal-page.event.name",
      "proposal-page.event.synced",
      "proposal-page.event.title",
      "proposal-page.event.type",
      "proposal-page.event.venue",
      "proposal-page.glance.active",
      "proposal-page.glance.addendum-sent",
      "proposal-page.glance.guests",
      "proposal-page.lines.actions",
      "proposal-page.lines.add",
      "proposal-page.lines.grand-total",
      "proposal-page.lines.kind",
      "proposal-page.lines.name",
      "proposal-page.lines.name.placeholder",
      "proposal-page.lines.no-price",
      "proposal-page.lines.none",
      "proposal-page.lines.notes",
      "proposal-page.lines.quantity",
      "proposal-page.lines.section",
      "proposal-page.lines.subtotal",
      "proposal-page.lines.title",
      "proposal-page.lines.total",
      "proposal-page.lines.unit-price",
      "proposal-page.lines.unpriced",
      "proposal-page.no-pdf-yet",
      "proposal-page.percent.add",
      "proposal-page.percent.name.placeholder",
      "proposal-page.replace.body",
      "proposal-page.replace.confirm",
      "proposal-page.replace.title",
      "proposal-page.toolbar.cancel",
      "proposal-page.toolbar.download",
      "proposal-page.toolbar.edit",
      "proposal-page.toolbar.save",
      "proposal-page.versions.upload",
      "proposals.download.browser-pdf-note",
      // A BEO has no status, approval or version of its own, one editor, and
      // copies on a device only when asked for.
      "beo-areas.beo-cleanup.cleanup-and-breakdown-checklist",
      "beo-list.table.version",
      "beo-page.change-log.after-approval",
      "beo-page.details.last-approved",
      "beo-page.details.status",
      "beo-page.document.loading",
      "beo-page.glance.changes-since-approval",
      "beo-page.glance.not-saved",
      "beo-page.glance.saved",
      "beo-page.glance.status",
      "beo-page.glance.version",
      "beo-page.glance.version-number",
      "beo-page.glance.was-at-approval",
      "beo-page.versions.approved",
      "beo-page.versions.none",
      "beo-page.versions.title",
      "beo-page.versions.version",
      "beo-print.structured.no-pdf",
      "beo-print.structured.open-pdf",
      "beo-schedule.beo-schedule.activity",
      "beo-schedule.beo-schedule.end",
      "beo-schedule.beo-schedule.event-day",
      "beo-schedule.beo-schedule.none-assigned",
      "beo-schedule.beo-schedule.nothing-scheduled",
      "beo-schedule.beo-schedule.start",
      "beo-schedule.beo-schedule.team",
      "beo-schedule.beo-schedule.where",
      "beo-schedule.beo-schedule.who",
      "beo.download.browser-pdf-note",
      "event-beo.event-beo-section.additional-notes",
      "event-beo.event-beo-section.address",
      "event-beo.event-beo-section.approve",
      "event-beo.event-beo-section.approved",
      "event-beo.event-beo-section.arrived",
      "event-beo.event-beo-section.banquet-event-order",
      "event-beo.event-beo-section.beo-title",
      "event-beo.event-beo-section.breakdown",
      "event-beo.event-beo-section.breakdown-from",
      "event-beo.event-beo-section.breakdown-to",
      "event-beo.event-beo-section.by",
      "event-beo.event-beo-section.cancel",
      "event-beo.event-beo-section.changes-after-approval",
      "event-beo.event-beo-section.client-name",
      "event-beo.event-beo-section.components",
      "event-beo.event-beo-section.components-field",
      "event-beo.event-beo-section.components.placeholder",
      "event-beo.event-beo-section.crew-arrives",
      "event-beo.event-beo-section.date",
      "event-beo.event-beo-section.dress-code",
      "event-beo.event-beo-section.edit-summary-setup-and-notes",
      "event-beo.event-beo-section.event-time",
      "event-beo.event-beo-section.event-type",
      "event-beo.event-beo-section.guests",
      "event-beo.event-beo-section.guests-field",
      "event-beo.event-beo-section.no-photos-yet",
      "event-beo.event-beo-section.no-setup-details-yet",
      "event-beo.event-beo-section.none",
      "event-beo.event-beo-section.open-beo-page",
      "event-beo.event-beo-section.request-approval",
      "event-beo.event-beo-section.save",
      "event-beo.event-beo-section.servings",
      "event-beo.event-beo-section.set-up",
      "event-beo.event-beo-section.set-up-from",
      "event-beo.event-beo-section.set-up-to",
      "event-beo.event-beo-section.setup-details",
      "event-beo.event-beo-section.someone",
      "event-beo.event-beo-section.this-is-a-preview-generate",
      "event-beo.event-beo-section.transportation-label",
      "event-beo.event-beo-section.transportation-notes",
      "event-beo.event-beo-tile.approved",
      "event-beo.marks.changed-since-approval",
      "event-beo.offline-status.available-offline-last-synced",
      "event-beo.structured.built-from",
      "event-beo.structured.no-pdf",
      "event-beo.structured.open-editor",
      "event-beo.structured.saved-pdf",
      "leads.inbox.beo-version",
      "settings.default-settings.beo-approval-warning-days",
      "settings.default-settings.beo-approval-warning-days-hint",
      "settings.default-settings.beo-key-fields",
      "settings.default-settings.beo-key-fields-hint",
      "structured-beo.approval.title",
      "structured-beo.head.not-saved",
      "structured-beo.head.request-approval",
      "structured-beo.head.save",
      "structured-beo.head.unsaved",
      "structured-beo.head.version",
      "structured-beo.phone.draft",
      "structured-beo.phone.save",
      // A note saves by itself and is titled in place, its History lists only
      // saved versions, and an empty space of notes has its own words.
      "events.event-detail.notes-history-title",
      "lead-detail.notes.cancel",
      "lead-detail.notes.edit",
      "lead-detail.notes.empty",
      "lead-detail.notes.save",
      "notes.doc.history",
      "notes.history.kind.access",
      "notes.history.kind.archive",
      "notes.history.kind.change",
      "notes.history.kind.create-event",
      "notes.history.kind.edit",
      "notes.history.kind.edit-event",
      "notes.history.kind.pin",
      "notes.history.kind.rename",
      "notes.history.kind.restore-any",
      "notes.history.kind.unarchive",
      "notes.history.kind.unpin",
      "notes.history.saves",
      "notes.list.empty",
      "notes.list.new-title.placeholder",
      "notes.note-body.unsaved",
      // A first load shows a placeholder shaped like the content, not a
      // "Loading …" line.
      "app-shell.app-shell.loading-screen",
      "attachments.attachments.loading-files",
      "beo-areas.beo-area-list.loading-the-drawing-tool",
      "beo-layout-editor.layout-editor.loading-the-plan",
      "messages.emoji.loading",
      "proposal-page.loading",
      "users.user-list.loading-users",
      // Task templates only suggest their tasks: no back-fill offer on
      // Company settings › Events, and no Apply template on the event's Tasks card.
      "settings.automatic-tasks.backfill.body.one",
      "settings.automatic-tasks.backfill.body.other",
      "settings.automatic-tasks.backfill.confirm.one",
      "settings.automatic-tasks.backfill.confirm.other",
      "settings.automatic-tasks.backfill.done",
      "settings.automatic-tasks.backfill.not-now",
      "settings.automatic-tasks.backfill.title.one",
      "settings.automatic-tasks.backfill.title.other",
      "task-lists.event-tasks-section.apply-template",
      // Company settings › Events › Automatic tasks is Suggested tasks: its title,
      // sentence and "Add automatically to" say what templates do now, as do
      // the templates page's "Suggested for" line and its editor's hints.
      "settings.automatic-tasks.title",
      "settings.automatic-tasks.hint",
      "settings.automatic-tasks.add-to",
      "settings.automatic-tasks.added-to",
      "settings.automatic-tasks.change",
      "task-templates.template-editor.automatically-apply-when-a-mapped",
      "task-templates.template-editor.automatically-apply-when-a-mapped-2",
      // The Operations page has no lead cards, and its Edit changes the event
      // with the event page's wording: a lead is edited on its own page.
      "events.event-detail.save",
      "events.operations.edit",
      "events.operations.lead",
      "events.operations.lead-summary",
      // An empty table, card or list says one line: its second line is
      // gone (some moved to the table's info tip under their own key).
      "app-shell.hidden-page.description",
      // The proposal page edits its lead's details; the lead's salespeople are
      // assigned on the lead.
      "proposal-page.event.salesperson",
      "proposal-page.event.salespeople",
      "approval-queue.empty.description",
      "beo-list.table.none-description",
      "clients.client-detail.add-contacts-from-edit",
      "content.empty.description",
      // An album's tile says its name, an event's date and its count.
      "content.album.folder-meta",
      "content.album.general-meta",
      "content.album.videos.one",
      "content.album.videos.other",
      "content.albums.hint",
      // An uploading file shows its percent.
      "content.upload.state-uploading",
      "documents.page.no-file-hint",
      "event-preparation.event-pull-list-section.nothing-to-pull-yet-hint",
      "events.event-notes.empty-hint",
      "heading-overview.empty.admin",
      "heading-overview.empty.description",
      "inventory-lists.bar-list.empty-description",
      "inventory-lists.ingredient-list.empty-description",
      "inventory-lists.inventory-list.empty-description",
      "inventory-order.reorder.everything-is-above-par",
      "kitchen-screen.event-menus.empty.description",
      "kitchen-screen.uploaded-files.empty.description",
      "kitchen-screen.uploaded-files.no-recipe-books.description",
      "marketing-events.empty-hint",
      "marketing-orders.empty-hint",
      "marketing-partners.empty-hint",
      "messages.conversation.pick-description",
      "notes.list.empty-description",
      "order-lists.items.empty-description",
      "photos.gallery.no-photos-description",
      "proposal-editor.page.pdf-only-hint",
      "proposals.library.no-proposals-description",
      "proposals.proposals.this-stage-is-ready-for",
      "sales.pricing.empty.admin",
      "sales.pricing.empty.description",
      "search.global-search.try-another-spelling-or-part",
      "search.global-search.type-a-name-email-phone",
      "settings.deleted-records.empty-hint",
      "settings.settings-history.changes-to-settings-and-lists",
      "shared.data-table.no-match-description",
      "shared.empty-state.description",
      "sops.sop-library.no-sops-description",
      "tab-notes.empty-hint",
      "task-lists.task-list.no-tasks-match-these-filters",
      "task-templates.task-templates.templates-you-add-appear-here",
      "time-tracking.time-reports.active-time-in-this-range",
      "time-tracking.time-reports.time-spent-on-an-event",
      // Add forms have no line under the title, and a chosen venue is
      // cleared with its bubble's ×; people pickers say nothing after a name.
      "events.new-event.description",
      "proposals.new-proposal.description",
      "events.new-event.no-venue",
      "shared.people-picker.no-account",
      // New task is Quick add: chips for Manager, Assignee, Due, Event and
      // Type, no Priority, no hints under fields; the Tasks page's Manager
      // filter has no label beside it.
      "task-lists.new-task-drawer.add-a-task-for-yourself",
      "task-lists.new-task-drawer.assign-to-me",
      "task-lists.new-task-drawer.due-date",
      "task-lists.new-task-drawer.due-time",
      "task-lists.new-task-drawer.pick-one-or-more-people",
      "task-lists.new-task-drawer.priority",
      "task-lists.new-task-drawer.when-you-assign-someone-else",
      "task-lists.task-dashboard-page.manager",
      // New vendor and New item have no line under the title; the portal
      // note sits behind the vendor portal field's ⓘ.
      "vendors.vendor-form.saved-to-flowbase-portal-passwords",
      "inventory-item-form.item-form-fields.saved-to-flowbase",
      // A template's list row says Live vN or Draft; "Draft changes"
      // is gone (the builder still says "Draft not published").
      "templates.list.draft",
      // "+ New client" beside the client picker everywhere; the
      // Create client opener's own wording is gone.
      "events.quick-client.create-client",
      // The SOP page has the page-wide Edit; its own Edit SOP form
      // (Title, Cancel, Save SOP, Saving…) and the loading title are gone.
      "sops.sop-detail.cancel",
      "sops.sop-detail.edit-sop",
      "sops.sop-detail.save-sop",
      "sops.sop-detail.saving",
      "sops.sop-detail.sop",
      "sops.sop-detail.title",
      // The recipe and inventory item pages have the page-wide Edit;
      // the recipe cards' own Edit, the Edit recipe drawer and Save associated
      // items are gone.
      "associated-items.save",
      "recipes.recipe-detail.edit",
      "recipes.recipe-form.edit-recipe",
      // The task page's Details form and the order list page's Save
      // edits are gone (one page-wide Edit edits both pages in place); Add
      // items adds lines to the page's unsaved Edit, worded anew.
      "tasks.task-detail.title",
      "tasks.task-detail.status",
      "tasks.task-detail.due-date",
      "tasks.task-detail.due-time",
      "tasks.reassign.assigned-to",
      "tasks.reassign.pick-one-or-more-people",
      "tasks.reassign.overseer",
      "order-lists.order-list-detail.save-edits",
      "order-lists.add-items.description",
      "inventory-order.reorder.added-here",
      // The influencer page's Edit is the page-wide Edit (no Edit
      // influencer dialog), and its page name is the shared record label.
      "influencer-page.edit",
      "influencer-page.eyebrow",
      "influencer-form.edit",
      "influencer-form.contact",
      "influencer-form.contact-hidden",
      // The BEO editor's Kitchen notes section is gone; each menu
      // group's kitchen note is under its dishes, worded "Kitchen note for …".
      "structured-beo.menu.kitchen-notes",
      // The kitchen menu page leaves out a Menu or Drinks section with nothing in it.
      "kitchen-event-menu.menu.no-dishes",
      "kitchen-event-menu.drinks.none",
      // The kitchen menu page's facts are the line under the event's name, its
      // dish tags one column, a dish's note is under its name and the name opens
      // the recipe. An event with no notes has no Event notes section.
      "kitchen-event-menu.glance.food-ready-by",
      "kitchen-event-menu.glance.servings",
      "kitchen-event-menu.glance.sales-manager",
      "kitchen-event-menu.menu.allergens",
      "kitchen-event-menu.menu.dietary",
      "kitchen-event-menu.menu.notes",
      "kitchen-event-menu.menu.recipe",
      "kitchen-event-menu.menu.open-recipe",
      "kitchen-event-menu.notes.none",
      "structured-beo.section.kitchen",
      // The event's empty Influencers card is one line, with no hint.
      "event-influencers.empty-hint",
      // An empty pull list card says "Nothing to pull yet" whether
      // or not the list was built.
      "event-preparation.event-pull-list-section.no-pull-list-yet",
      "event-preparation.event-pull-list-section.no-pull-list-yet-hint",
      // The single Salesperson dropdown and its wording are the
      // Salespeople picker now.
      "events.salesperson.choose",
      "events.salesperson.none",
      "lead-detail.lead-detail.reassign-to",
      // Marketing › Content is the content library; the old
      // gallery's folders, approval, event picker and Undo wording are gone.
      "photos.folders.add",
      "photos.folders.back",
      "photos.folders.cancel",
      "photos.folders.count.one",
      "photos.folders.count.other",
      "photos.folders.edit-title",
      "photos.folders.empty",
      "photos.folders.empty-description",
      "photos.folders.move",
      "photos.folders.name",
      "photos.folders.new-title",
      "photos.folders.next",
      "photos.folders.page",
      "photos.folders.previous",
      "photos.folders.rename",
      "photos.folders.save",
      "photos.folders.unsorted",
      "photos.folders.upload",
      "photos.gallery.approve-for-marketing",
      "photos.gallery.approved",
      "photos.gallery.approved-for-marketing-only",
      "photos.gallery.deleted.one",
      "photos.gallery.deleted.other",
      "photos.gallery.undo",
      "photos.lightbox.approve",
      "photos.lightbox.remove-approval",
      "photos.marketing.content-title",
      "photos.marketing.subtitle",
      "photos.upload.event",
      "photos.upload.find-event.placeholder",
      // Help's How do I… lines are help guides now, written by the
      // Admins (their titles and areas are data, not wording).
      "help.how-to.lead",
      "help.how-to.lead.area",
      "help.how-to.beo",
      "help.how-to.beo.area",
      "help.how-to.count",
      "help.how-to.count.area",
      "help.how-to.menu",
      "help.how-to.menu.area",
      "help.how-to.availability",
      "help.how-to.availability.area",
      // Movies and Other Events are Marketing › Events; Photos is
      // Marketing › Content.
      "nav.movies",
      "nav.other-events",
      "marketing-area.movies.title",
      "marketing-area.other-events.title",
      "photos.marketing.title",
      // The Influencers tab's placeholder line gave way to the list.
      "marketing-area.influencers.empty",
      // The Leads tables' and My Leads' badge words and "Unnamed
      // lead" give way to an empty cell and a warning triangle; the record
      // page's "n warnings" text is the triangle's accessible name.
      "dashboard.home.unnamed-lead",
      "events.record-warnings.warnings",
      "leads.inbox.needs-review",
      "leads.inbox.possible-duplicate",
      // A proposal with no version opens the editor from the default
      // template; the Proposals list's notice follows the structured template.
      "proposal-editor.page.no-version",
      "proposal-editor.page.no-version-hint",
      "proposals.library.no-template",
      "proposals.library.upload-template",
      // Status shows once, as the header's bubble; one searchable
      // Event list; the client card counts every event, not past ones.
      "proposal-page.details.status",
      "events.event-picker.find-event",
      "events.event-picker.search.placeholder",
      "document-page.client.past-events",
      // Events › BEOs and Documents › BEOs show the one BEO list
      // (beo-list.table); the BEO glance says plainly which proposal it is from.
      "beo-library.event-date",
      "beo-library.file",
      "beo-library.file.pdf",
      "beo-library.grid-view",
      "beo-library.labels.structured",
      "beo-library.list-view",
      "beo-library.name",
      "beo-library.no-file",
      "beo-library.none",
      "beo-library.none-description",
      "beo-library.search.placeholder",
      "beo-library.updated",
      "beo-page.glance.not-the-source",
      // The Sales tracker has no "Sales reports" link of its own (its
      // tab opens the reports).
      "sales.sales-tracker.sales-reports",
      // The new-item form no longer edits the old free-text category
      // outside Bar.
      "inventory-item-form.item-form-fields.legacy-category",
      // Kitchen › Menus' empty states are the shared empty state, with
      // their own title and description.
      "kitchen-screen.menus.no-menu-documents-yet",
      "kitchen-screen.menus.no-recipe-books-yet",
      // The ops page lost its event editor (client box, open-client and
      // open-venue links). Its Tasks card is the shared task table.
      // Role defaults sit in the Saved views menu.
      "calendar.calendar-page.save-role-default",
      "events.event-detail.open-client",
      "events.event-detail.open-venue",
      "events.event-form-fields.type-a-client-or-contact.placeholder",
      "task-lists.task-actions.claim",
      "task-lists.task-actions.done",
      "task-lists.task-line.due",
      "task-lists.task-line.managers",
      "task-lists.task-line.no-due-date",
      "task-lists.task-line.unassigned",
      // Time off requests are gone; My availability is the usual week
      // and Unavailable entries, added in a dialog. The person lists
      // group people by who can work instead of marking "(off)".
      "schedule.time-off.from",
      "schedule.time-off.mark-unavailable",
      "schedule.time-off.none",
      "schedule.time-off.note.placeholder",
      "schedule.time-off.remove",
      "schedule.time-off.request",
      "schedule.time-off.to",
      "schedule.time-off.unavailable",
      "staffing-sheet.people.off",
      "schedule-grid.pick.off",
      // The event Menu card no longer shows each dish's Display.
      "event-preparation.event-menu-card.display",
      // The event's Notes are one rich-text block; the Transportation,
      // Internal notes and Guest allergies fields and the kitchen allergies box are gone.
      "events.event-detail.guest-restrictions", "events.event-detail.internal", "events.event-detail.transportation",
      "events.event-form-fields.internal-notes", "events.event-form-fields.transportation-notes",
      "kitchen-event-menu.allergies.none-noted", "kitchen-event-menu.allergies.title",
      // Assignments are live at once; Staffing › Schedule has no Publish.
      "schedule.publish.button", "schedule.publish.done.one", "schedule.publish.done.other", "schedule.publish.nothing",
      // The salesperson changes in Event details' Edit (no Change
      // button), and the Operations lead section uses the salesperson picker.
      "events.salesperson.change", "events.salesperson.unassign",
      "lead-detail.lead-detail.assign", "lead-detail.lead-detail.assign-to-user-id",
      "lead-detail.lead-detail.reassign", "lead-detail.lead-detail.unassigned",
      // Archive asks the shared question (events.confirm-archive.*).
      "events.event-detail.archive-this-event", "events.event-detail.will-be-hidden-from-the",
      // The week Grid replaced Staffing › Schedule's All shifts table.
      "schedule.all-shifts.event", "schedule.all-shifts.from", "schedule.all-shifts.label", "schedule.all-shifts.none",
      "schedule.all-shifts.position", "schedule.all-shifts.staff", "schedule.all-shifts.title", "schedule.all-shifts.to",
      "schedule.shift.open",
      // Kitchen › Overview lists events, not menu lines;
      // Count mode's rows save on their own, In system and par wait for Finish.
      "kitchen-overview.table.hide-done",
      "kitchen-overview.table.menu-items",
      "kitchen-overview.table.no-menu-items",
      "stock-counts.count-line-row.below-par",
      "stock-counts.count-line-row.counted",
      "stock-counts.count-line-row.counted-2",
      "stock-counts.count-line-row.in-system",
      "stock-counts.count-line-row.optional.placeholder",
      "stock-counts.count-line-row.par",
      "stock-counts.count-line-row.recount",
      "stock-counts.count-line-row.save",
      "stock-counts.count-mode.finish-count",
      "stock-counts.count-mode.type-what-s-on-the",
      // Record pages in Option A. The SOP header facts and the
      // Task page's Priority, Checklist, Created by, Position, Completed, Linked
      // SOP, title editor and Save buttons went; so did the Review invoice
      // screen's title and Save, and the eyebrows the page header now names.
      "invoices.adjustment",
      "invoices.review-title",
      "invoices.save",
      "sops.sop-detail.standard-procedure",
      "sops.sop-detail.version",
      "tasks.reassign.save-assignment",
      "tasks.task-detail.add",
      "tasks.task-detail.add-a-checklist-item.placeholder",
      "tasks.task-detail.by",
      "tasks.task-detail.cancel-title",
      "tasks.task-detail.checklist",
      "tasks.task-detail.completed",
      "tasks.task-detail.created-by",
      "tasks.task-detail.edit-title",
      "tasks.task-detail.linked-sop",
      "tasks.task-detail.position",
      "tasks.task-detail.priority",
      "tasks.task-detail.save-notes",
      "tasks.task-detail.save-title",
      "tasks.task-detail.task",
      // The proposal page's Stage and booking, Review and Stage
      // history cards are gone; Stage is called Status.
      "event-proposals.proposal-drawer.addendum",
      "event-proposals.proposal-drawer.cancel",
      "event-proposals.proposal-drawer.change-log",
      "event-proposals.proposal-drawer.current-version",
      "event-proposals.proposal-drawer.current-version-approval",
      "event-proposals.proposal-drawer.method",
      "event-proposals.proposal-drawer.move-to-stage",
      "event-proposals.proposal-drawer.record-as-sent",
      "event-proposals.proposal-drawer.stage",
      "event-proposals.proposal-drawer.stage-history",
      "event-proposals.proposal-drawer.stages-after-revisions-are-set",
      "event-proposals.proposal-drawer.system",
      "event-proposals.proposal-drawer.version",
      "proposal-page.for-event",
      // Planning is gone (Start planning, its card and the review notice);
      // The pull list foot says "Pull {date} · All N".
      "event-preparation.event-planning-progress-section.planning",
      "event-preparation.event-planning-progress-section.planning-hasn-t-started-starting",
      "event-preparation.event-planning-progress-section.planning-is-complete",
      "event-preparation.event-planning-progress-section.planning-outputs-need-review",
      "event-preparation.event-planning-progress-section.refresh-progress",
      "event-preparation.event-planning-progress-section.start-planning",
      "event-preparation.event-planning-progress-section.start-planning-2",
      "event-preparation.event-planning-progress-section.use-the-regenerate-button-in",
      "event-preparation.event-planning-progress-section.will-move-to-preparation-and",
      "event-preparation.event-pull-list-section.of-lines-pulled-or-further",
      "event-preparation.refresh-planning-output.cancel",
      "event-preparation.refresh-planning-output.no-derived-values-changed-manual",
      "event-preparation.refresh-planning-output.preview-regeneration",
      "event-preparation.refresh-planning-output.regenerate",
      "events.event-detail.needs-refresh-since",
      "event-proposals.proposal-row.no-salesperson",
      "production.event-production-section.answer",
      "production.event-production-section.dismiss",
      "production.event-production-section.open",
      "production.event-production-section.readiness-questions",
      "production.overview.cancel",
      "production.overview.readiness-questions",
      "production.overview.save-answer",
      // My settings is the Settings gear's page, and three Company settings
      // tabs read their headings' nav names.
      "nav.my-settings",
      "settings.views.tab.my-settings",
      "settings.views.tab.events",
      "settings.views.tab.inventory",
      "settings.views.tab.templates",
      // Company settings › Records became the Lists, Events, Inventory and Imports tabs.
      "settings.records.title",
      // The calendar's personal saved views.
      "calendar.calendar-page.clear-my-view",
      // The calendar's Staff, Venue and Internal events filters.
      "calendar.calendar-page.all-staff",
      "calendar.calendar-page.all-venues",
      "labels.calendar-internal.",
      "calendar.calendar-page.save-my-view",
      // The side panels rows opened (calendar event, BEO preview,
      // kitchen card, document preview); rows open the record's page.
      "calendar.event-panel.client",
      "calendar.event-panel.create-proposal",
      "calendar.event-panel.date-time",
      "calendar.event-panel.guests",
      "calendar.event-panel.no-beo",
      "calendar.event-panel.no-proposal",
      "calendar.event-panel.open-beo",
      "calendar.event-panel.open-event",
      "calendar-detail.calendar-detail.open-event",
      "calendar.event-panel.open-proposal",
      "calendar.event-panel.owner",
      "calendar.event-panel.proposal",
      "calendar.event-panel.venue",
      "beo-list.preview.event-date",
      "beo-list.preview.guests",
      "beo-list.preview.last-edited-by",
      "beo-list.preview.lead",
      "beo-list.preview.open-beo",
      "beo-list.preview.open-in-documents",
      "beo-list.preview.print",
      "beo-list.preview.saved-in-documents",
      "beo-list.preview.version",
      "kitchen-screen.kitchen-card.contains",
      "kitchen-screen.kitchen-card.cost-per-serving",
      "kitchen-screen.kitchen-card.edit-recipe",
      "kitchen-screen.kitchen-card.ingredients",
      "kitchen-screen.kitchen-card.kicker",
      "kitchen-screen.kitchen-card.method",
      "kitchen-screen.kitchen-card.no-yield",
      "kitchen-screen.kitchen-card.print-kitchen-card",
      "kitchen-screen.kitchen-card.scale-to",
      "kitchen-screen.kitchen-card.servings-yield",
      "documents.preview.delete",
      "documents.preview.description-preview",
      "documents.preview.loading",
      "documents.preview.no-preview",
      "documents.preview.open",
      // The BEO timeline's time box reads times like "7:30 PM" (TimeInput).
      "structured-beo.timeline.time.placeholder",
      // The structured editor's "coming next" notes for Drinks and The Team.
      "structured-editor.priced.hint",
      "structured-editor.team.none",
      // The file import subtitles, reworded for PDF-only files and new leads.
      "imports.files.proposals-subtitle",
      "imports.files.beos-subtitle",
      // The Bar plan card, replaced by the Drinks card.
      "event-planning.add-tier-line.add-bar-tier",
      "event-planning.bar-plan-section.bar-plan",
      "event-planning.bar-plan-section.no-bar-planned-yet",
      "event-planning.tier-row.allocated-once-the-event-is",
      "event-planning.tier-row.by",
      "event-planning.tier-row.covered",
      "event-planning.tier-row.from",
      "event-planning.tier-row.needs",
      "event-planning.tier-row.no-matching-bar-items",
      "event-planning.tier-row.order",
      "event-planning.tier-row.per-guest-needs",
      "event-planning.tier-row.short",
      // Pull list groups (and the add row's Category) are retired;
      // each list is its own card with its own title and pullers.
      "event-preparation.event-pull-list-section.add-group",
      "event-preparation.event-pull-list-section.cancel-group-name",
      "event-preparation.event-pull-list-section.collapse-hidden",
      "event-preparation.event-pull-list-section.group-name.placeholder",
      "event-preparation.event-pull-list-section.hidden",
      "event-preparation.event-pull-list-section.pull-list",
      "event-preparation.event-pull-list-section.puller",
      "event-preparation.event-pull-list-section.readiness-check-missing-schedule-set",
      "event-preparation.event-pull-list-section.save-group-name",
      "event-preparation.event-pull-list-section.show-hidden",
      "event-preparation.pull-add-row.category",
      // The Settings sub-pages folded into the Staff, Records and History tabs.
      "archived.archived-page.subtitle",
      "archived.archived-page.title",
      "inventory-categories.add-category",
      "inventory-categories.back",
      "inventory-categories.title",
      "inventory-sections.locations-page.settings",
      "inventory-sections.locations-page.settings-eyebrow",
      "nav.archived",
      "nav.fields",
      "nav.imports",
      "nav.locations",
      "nav.roles-permissions",
      "nav.users",
      "settings.default-settings.per-guest-ratio-defaults-by",
      "settings.records.links",
      "settings.settings-history.system",
      "settings.settings-history.unable-to-load-the-change",
      "settings.settings-page.archived",
      "settings.settings-page.deleted-records",
      "settings.settings-page.fields",
      "settings.settings-page.imports",
      "settings.settings-page.inventory-categories",
      "settings.settings-page.locations",
      "settings.settings-page.manage-users",
      "settings.settings-page.roles-permissions",
      "settings.settings-page.staff-access",
      "users.user-list.invite-staff-and-manage-their",
      "users.user-list.users",
      "users.user-management.only-admin-can-manage-users",
      // The pull list's item picker and separate name box are one
      // type-ahead item box.
      "event-preparation.event-pull-list-section.item.placeholder",
      "event-preparation.event-pull-list-section.name.placeholder",
      // Both lead overviews use the shared table pager wording.
      "leads.inbox.rows-per-page",
      "leads.inbox.page-range",
      "leads.inbox.previous",
      "leads.inbox.next",
      // Staff directory stays under Staffing, not Settings.
      "settings.settings-page.staff-directory",
      // The Inventory section's shared "Equipment & stock" title (each
      // card loads under its own title now).
      "event-planning.event-planning-section.equipment-stock",
      "event-planning.planning-sections.equipment-stock",
      // A time is hour, minute and AM | PM; the one typed box's
      // placeholder and "Use a time like 7:30 PM" message went with it.
      "shared.time-input.placeholder",
      "shared.time-input.use-a-time-like",
      // Preparation is gone, so these named it and were reworded
      // under new keys (a saved edit would bring "Preparation" back).
      "event-closeout.event-closeout-section.an-event-can-be-closed",
      // The event status Preparation reads Confirmed, on internal events too, so
      // these were reworded under new keys.
      "event-closeout.event-closeout-section.an-event-can-be-closed-once-booked",
      "event-planning.need-row.allocated-once-the-event-is",
      "events-screen.calendar.events-at-negotiation-or-later-by-date",
      "events.new-event.later",
      "events.new-event.later-internal",
      // Canceling an event asks about its lead too, under its own title.
      "events.confirm-canceled.body",
      "events.confirm-canceled.title",
      // Closeout is offered on Finished events too, so this one was reworded.
      "event-closeout.event-closeout-section.an-event-can-be-closed-once-closed",
      "imports.files.beos-subtitle-2",
      // The New event form is Required and Optional only, and Edit
      // happens on the event page, so the old form's fields and buttons went.
      "events.event-form-fields.areas",
      "events.event-form-fields.dress-code",
      "events.event-form-fields.edit-event",
      "events.event-form-fields.find-client",
      "events.event-form-fields.leave-empty-to-use-the",
      "events.event-form-fields.one-per-line-left-unchanged",
      "events.event-form-fields.only-title-date-and-start-time",
      "events.event-form-fields.pick-a-preset-or-type",
      "events.event-form-fields.point-of-contact",
      "events.event-form-fields.save-event",
      "events.event-form-fields.status",
      "events.event-form-fields.title",
      // One Edit for the whole event page; Staffing has no Edit or
      // Done of its own, and an empty pull list is an empty box.
      "event-staffing.done",
      "event-staffing.edit",
      "event-preparation.event-pull-list-section.no-pull-list-yet-start",
      // A row that can be made has a "+ Create" button instead.
      "events.docs.click-to-create",
      // The Documents row's "None yet" text and "+N" proposals link
      // (each type is now a button, greyed out when nothing is attached).
      "events.docs.none-yet",
      "events.docs.more",
      // The duplicate-proposal warnings (an event's Active proposal
      // replaces them). The Documents panel's Versions heading and
      // its "earlier versions" description.
      "proposals.library.duplicate-events.one",
      "proposals.library.duplicate-events.other",
      "proposals.library.duplicate-warning",
      "documents.preview.versions",
      "documents.preview.description",
      // Budgets are text and the Leads dashboard's closed value is
      // proposal totals, not budget estimates.
      "lead-dashboard.lead-dashboard-page.average-budget-where-none-given",
      "lead-dashboard.lead-dashboard-page.dollar-figures-are-estimates-a",
      "lead-dashboard.lead-dashboard-page.est-closed-value",
      "lead-dashboard.lead-dashboard-page.no-budgets-yet-to-estimate",
      "lead-entry.new-lead-form.budget",
      // The Lead contact card's own Edit lead / Save / Cancel (the
      // page's Edit edits it) and its Needs review badge (beside the title now).
      "lead-detail.edit.cancel",
      "lead-detail.edit.edit",
      "lead-detail.edit.save",
      "lead-detail.lead-detail.needs-review",
      // The task lists' title Edit button; the title is renamed on
      // the Task details page (tasks.task-detail.edit-title).
      "task-lists.task-line.edit",
      // Load more under the API-paged list tables, now their Rows
      // per page pager (shared.data-table.*).
      "inventory-lists.inventory-list.load-more-items",
      "inventory-lists.ingredient-list.load-more-ingredients",
      "inventory-lists.bar-list.load-more-bar-items",
      "inventory-order.reorder.load-more",
      "vendors.vendor-list.load-more-vendors",
      "clients.client-list.load-more-clients",
      "venues.venue-list.load-more-venues",
      "sales.past-events.load-more",
      "calendar.calendar-list.load-more-events",
      // The drawer's version upload field, now the proposal page's
      // Upload New Version button (proposal-page.toolbar.upload).
      "event-proposals.proposal-drawer.upload-version-docx-optional-pdf",
      // The inventory item page, staff page and proposal drawer's
      // Edit buttons and edit forms, now the shared in-place Edit mode's
      // (shared.record-edit.*).
      "event-proposals.proposal-drawer.edit-details",
      "event-proposals.proposal-drawer.edit-proposal",
      "inventory-detail.inventory-detail.edit",
      "staff.staff-form.cancel",
      "staff.staff-form.employee-profile",
      "staff.staff-form.positions",
      "staff.staff-form.save",
      "staff.staff-form.staff-profile",
      "staff.staff-notes.cancel",
      "staff.staff-notes.edit",
      "staff.staff-notes.notes",
      "staff.staff-notes.save",
      "staff.staff-summary.edit",
      "staff.staff-summary.edit-details",
      // The client, venue and vendor pages' Edit button, now the
      // shared in-place Edit mode's (shared.record-edit.*).
      "clients.client-detail.edit",
      "venues.venue-detail.edit",
      "vendors.vendor-detail.edit",
      // The lead page's New event button and Add event form (a lead
      // becomes an event at Negotiation instead).
      "lead-detail.edit.new-event",
      "lead-detail.events.add",
      "lead-detail.events.cancel",
      // The sidebar's CoreOps / Catering workspace box and the
      // placeholder "f" mark the logo replaces.
      "app-shell.sidebar.coreops",
      "app-shell.sidebar.catering-workspace",
      "app-shell.sidebar.f",
      // The BEO in the team's sample layout replaces these lines and the old section labels.
      "event-beo.event-beo-section.client",
      "event-beo.event-beo-section.edit-setup-details-and-notes",
      "event-beo.event-beo-section.no-equipment-on-the-pull",
      "event-beo.event-beo-section.no-venue",
      "event-beo.event-beo-section.service",
      "event-beo.event-beo-section.transportation",
      "event-beo.event-beo-section.venue",
      "event-beo.event-beo-section.when",
      // Sales › Proposals lists every proposal, not one file per event.
      "proposals.library.empty",
      "proposals.library.empty-description",
      "proposals.library.subtitle",
      // The bell's Email settings button (Settings has an Email settings card).
      "notifications.notification-bell.email-settings",
      // The calendar's status line and the upcoming-events table's inline edits and bulk actions.
      "calendar.calendar-list.change-owner",
      "calendar.calendar-list.change-status",
      "calendar.calendar-list.click-a-cell-to-edit",
      "calendar.calendar-page.status",
      // The Tasks page's Team tasks / All tasks and Templates buttons, and the New task form's SOP.
      "task-lists.task-dashboard-page.all-tasks",
      "task-lists.task-dashboard-page.team-tasks",
      "task-lists.task-dashboard-page.templates",
      "task-lists.new-task-drawer.sop",
      // The client page's Upcoming events card is its Events card.
      "clients.client-detail.upcoming-events",
      // The client is optional on the event form.
      "events.event-form-fields.only-title-date-start-time",
      // No Open columns or links; rows open their record.
      "shared.data-table.open",
      "imports.import-log-table.open",
      "imports.import-log-table.open-record",
      "event-proposals.proposal-row.open",
      "layout.custom-card.open",
      // Reports became the Sales Time Tracking tab.
      "nav.reports",
      // Clients and Venues became Sales › Network, the Sales tracker
      // and its reports Sales › Analytics.
      "nav.clients",
      "nav.venues",
      "nav.sales-tracker",
      "nav.sales-reports",
      // The Tasks subtab's four tables replace My tasks' Overdue / Due
      // today / Upcoming groups and the bulk Mark done; the task page's
      // Pick up / Drop are the tables' buttons.
      "task-lists.dashboard-table.mark-selected-done",
      "task-lists.task-dashboard-page.nothing-coming-up",
      "task-lists.task-dashboard-page.nothing-else-due-today",
      "task-lists.task-dashboard-page.nothing-overdue",
      "task-lists.task-dashboard-page.tasks-i-manage",
      "tasks.task-detail.drop",
      "tasks.task-detail.pick-up",
      "nav.operational-reports",
      "tasks.task-detail.assign-to-me",
      // The event page's Status card; the status changes in the
      // dropdown under the title and its history is in the History card.
      "events.event-status-panel.change-status",
      "events.event-status-panel.new-status",
      "events.event-status-panel.status",
      "events.event-status-panel.why-optional",
      // The retired events list page (/events now opens Events ›
      // Overview) and its "All events" breadcrumb.
      "events.event-list.events",
      "events.event-list.events-2",
      "events.event-list.events-3",
      "events.event-list.every-proposal-beo-and-task",
      "events.event-list.from",
      "events.event-list.load-more-events",
      "events.event-list.new-event",
      "events.event-list.search-events-clients-or-venues.placeholder",
      "events.event-list.show-archived",
      "events.event-list.to",
      "nav.all-events",
      // Events › Overview has New event now, so its line no longer
      // says events start from a lead.
      "events-screen.calendar.events-at-negotiation-or-later",
      // The event hub's former log section.
      "day-of.event-day-of-section.day-of-log",
      "day-of.event-day-of-section.export-csv",
      "day-of.event-day-of-section.no-day-of-updates-yet",
      "day-of.event-day-of-section.showing-the-latest-updates",
      "day-of.event-day-of-section.system",
      "day-of.event-day-of-section.urgent",
      // The client recipe book is a stored PDF now, not a fixed card.
      "kitchen-screen.menus.client-recipe-book",
      "kitchen-screen.menus.generated-from-the-recipes",
      // The Day-of board page and tab, and the calendar's List view,
      // are gone; the calendar is Events › Overview.
      "calendar.calendar-page.list",
      "day-of.card.add",
      "day-of.card.add-a-note.placeholder",
      "day-of.card.guests",
      "day-of.card.mark-urgent",
      "day-of.card.service",
      "day-of.card.staff-count",
      "day-of.card.urgent-on",
      "day-of.checkpoint-row.clear",
      "day-of.checkpoint-row.mark-now",
      "day-of.checkpoint.actual",
      "day-of.checkpoint.no-plan",
      "day-of.checkpoint.not-yet",
      "day-of.checkpoint.planned",
      "day-of.checkpoint.record-now",
      "day-of.day-of-page.export-csv",
      "day-of.day-of-page.no-events-on-this-date",
      "day-of.day-of-page.no-staff-scheduled",
      "day-of.day-of-page.no-trucks-assigned",
      "day-of.day-of-page.today",
      "day-of.day-of-page.today-button",
      "day-of.day-of-page.today-suffix",
      "day-of.day-of-page.trucks",
      "day-of.truck-row.unassigned",
      "events-screen.day-of.live-board-for-each",
      "nav.calendar",
      "nav.day-of",
      // The Recipes page's own title, now the Kitchen heading.
      "recipes.recipe-list.recipe-book",
      "calendar-detail.calendar-detail.allergens",
      "calendar-detail.calendar-detail.close",
      "calendar-detail.calendar-detail.contact",
      "calendar-detail.calendar-detail.event-details",
      "calendar-detail.calendar-detail.guests",
      "calendar-detail.calendar-detail.lead",
      "calendar-detail.calendar-detail.loading",
      "calendar-detail.calendar-detail.menu",
      "calendar-detail.calendar-detail.no-venue-yet",
      "calendar-detail.calendar-detail.notes",
      "calendar-detail.calendar-detail.open",
      "calendar-detail.calendar-detail.setup",
      "calendar-detail.calendar-detail.staff",
      "calendar.calendar-page.calendar",
      "calendar.calendar-page.detail-mode",
      "calendar.calendar-page.events-and-the-tasks-you",
      "day-of.checkpoint-row.not-marked",
      "day-of.checkpoint-row.planned",
      "day-of.checkpoint-row.reached",
      "day-of.checkpoint-row.reached-by",
      "day-of.day-of-page.day-of-board",
      "day-of.day-of-page.next-day",
      "day-of.day-of-page.previous-day",
      "day-of.day-of-page.staff",
      "day-of.day-of-page.urgent-text-the-people-affected",
      "day-of.staff-row.save",
      "day-of.truck-row.driver",
      "day-of.truck-row.save",
      "production.production-overview-page.days",
      "production.production-overview-page.event",
      "production.production-overview-page.production-overview",
      "production.production-overview-page.team",
      "production.production-overview-page.type",
      "production.production-overview-page.upcoming-work-across-events",
      "imports.import-list.importers",
      "imports.import-list.imports",
      "inventory-lists.bar-list.all-inventory",
      "inventory-lists.bar-list.bar",
      "inventory-lists.bar-list.bar-2",
      "inventory-lists.bar-list.beer-wine-and-liquor-what",
      "inventory-lists.bar-list.count",
      "inventory-lists.inventory-list.approvals",
      "inventory-lists.inventory-list.bar",
      "inventory-lists.inventory-list.counts",
      "inventory-lists.inventory-list.ingredients",
      "inventory-lists.inventory-list.items",
      "inventory-lists.inventory-list.items-2",
      "inventory-lists.inventory-list.master-sheet",
      "inventory-lists.inventory-list.order-lists",
      "inventory-lists.inventory-list.rentals-decor-kitchen-bar-and",
      "inventory-lists.inventory-list.search-item-name-or-code.placeholder",
      "inventory-lists.inventory-list.sections",
      "inventory-lists.inventory-list.stock-supplies",
      "inventory-lists.inventory-list.supplies",
      "vendors.vendor-list.inventory",
      "vendors.vendor-list.vendors",
      // The Master sheet, Supplies, Low stock, Sections, Counts
      // list, Purchasing and Kitchen orders pages, the shortcut cards and the
      // "Stock & Supplies" eyebrows are gone; wording that now means a location.
      "inventory-detail.inventory-detail.section",
      "inventory-detail.inventory-detail.stock-by-section",
      "inventory-item-form.item-form-fields.storage-section",
      "inventory-item-form.item-form-fields.where-it-sits-in-the",
      "inventory-lists.bar-list.start-bar-count",
      "inventory-lists.ingredient-list.all-inventory",
      "inventory-lists.ingredient-list.count",
      "inventory-lists.ingredient-list.disposables-pack-sizes-stock-and",
      "inventory-lists.ingredient-list.ingredients",
      "inventory-lists.ingredient-list.kitchen",
      "inventory-lists.ingredient-list.kitchen-orders",
      "inventory-lists.ingredient-list.load-more-supplies",
      "inventory-lists.ingredient-list.low-stock",
      "inventory-lists.ingredient-list.new-supply",
      "inventory-lists.ingredient-list.search-supplies.placeholder",
      "inventory-lists.ingredient-list.start-stock-count",
      "inventory-lists.ingredient-list.supplies",
      "inventory-lists.ingredient-list.supplies-2",
      "inventory-lists.ingredient-list.supplies-3",
      "inventory-lists.ingredient-list.what-the-kitchen-buys-how",
      "inventory-lists.inventory-list.all-kinds",
      "inventory-lists.inventory-list.low-stock",
      "inventory-master.master-inventory.all-items-and-sections-grouped",
      "inventory-master.master-inventory.export-csv",
      "inventory-master.master-inventory.items",
      "inventory-master.master-inventory.master-inventory",
      "inventory-master.master-inventory.open",
      "inventory-master.master-inventory.pending",
      "inventory-master.master-inventory.save-changes",
      "inventory-master.master-inventory.search.placeholder",
      "inventory-master.master-inventory.stock-supplies",
      "inventory-master.master-inventory.submit-batch-for-approval",
      "inventory-master.status.active",
      "inventory-master.status.archived",
      "inventory-master.status.inactive",
      "inventory-master.status.pending",
      "inventory-screen.purchasing.order-lists-cover-a-date",
      "inventory-screen.shortcuts.counts-in-progress",
      "inventory-screen.shortcuts.every-item-all-kinds",
      "inventory-screen.shortcuts.items-below-par",
      "inventory-screen.shortcuts.kitchen-orders",
      "inventory-screen.shortcuts.low-stock",
      "inventory-screen.shortcuts.master-inventory",
      "inventory-screen.shortcuts.open-order-lists",
      "inventory-screen.shortcuts.sections",
      "inventory-screen.shortcuts.stock-counts",
      "inventory-screen.shortcuts.storage-sections",
      "inventory-sections.section-list.add-section",
      "inventory-sections.section-list.all-inventory",
      "inventory-sections.section-list.holds",
      "inventory-sections.section-list.new-section-name",
      "inventory-sections.section-list.sections",
      "inventory-sections.section-list.stock-supplies",
      "inventory-sections.section-list.where-stock-lives-vendor-holds",
      "inventory-stock-forms.movement-form.section",
      "inventory-stock-forms.stock-form.from-section",
      "inventory-stock-forms.stock-form.moves-stock-between-sections-and",
      "inventory-stock-forms.stock-form.records-what-you-counted-in",
      "inventory-stock-forms.stock-form.section",
      "inventory-stock-forms.stock-form.to-section",
      "kitchen-orders.kitchen-order-status.current-kitchen-purchasing-lists",
      "kitchen-orders.kitchen-order-status.order-list-status",
      "kitchen-orders.kitchen-order-status.order-lists",
      "kitchen-orders.kitchen-order-status.to",
      "nav.kitchen-orders",
      "nav.low-stock",
      "nav.master-inventory",
      "nav.purchasing",
      "nav.sections",
      "nav.stock-counts",
      "nav.supplies",
      "order-lists.order-list-detail.stock-supplies",
      "order-lists.order-lists.stock-supplies",
      "purchasing.page.vendor-orders",
      "settings.list-settings.inventory-sections",
      "stock-counts.count-list.count-a-storage-section-item",
      "stock-counts.count-list.counts",
      "stock-counts.count-list.resume-count",
      "stock-counts.count-list.start-count",
      "stock-counts.count-list.started-counted",
      "stock-counts.count-list.stock-supplies",
      "stock-counts.count-list.storage-sections",
      "stock-counts.count-mode.all-counts",
      "stock-counts.count-mode.nothing-is-kept-in-this",
      "stock-counts.low-stock-list.all-inventory",
      "stock-counts.low-stock-list.counts",
      "stock-counts.low-stock-list.ingredients-bar-stock-and-supplies",
      "stock-counts.low-stock-list.items-below-par",
      "stock-counts.low-stock-list.load-more-items",
      "stock-counts.low-stock-list.low-stock",
      "stock-counts.low-stock-list.stock-supplies",
      // The layer toggles' legend (now one Layers dropdown) and the
      // Leads table's "Owners" label in front of its owner filter.
      "calendar.calendar-page.layers",
      "leads.inbox.owners",
      // The email card's Template starts at "No template".
      "email-draft.pick",
      // The separate "Edit lead" card; its fields are edited in place.
      "lead-detail.edit.title",
      // Leads are Events records and open the Event page. Gone: the
      // lead page's Convert dialog, Linked events card, event fields (they are
      // the Event details card), the calendar panel's Open lead button and the
      // New event drawer's lead picker.
      "calendar.event-panel.open-lead",
      "events.new-event.cancel",
      "events.new-event.continue-without-lead",
      "events.new-event.date",
      "events.new-event.description",
      "events.new-event.event-name",
      "events.new-event.find-lead",
      "events.new-event.find-lead.placeholder",
      "events.new-event.lead",
      "events.new-event.no-lead",
      "events.new-event.save",
      "events.new-event.start-time",
      "events.new-event.title",
      "lead-convert.client-picker.existing-client",
      "lead-convert.client-picker.find-client",
      "lead-convert.client-picker.type-a-client-or-contact.placeholder",
      "lead-convert.confirm.description",
      "lead-convert.confirm.linked-event",
      "lead-convert.confirm.submit",
      "lead-convert.confirm.title",
      "lead-convert.convert-lead-form.a-client-with-this-email",
      "lead-convert.convert-lead-form.cancel",
      "lead-convert.convert-lead-form.client",
      "lead-convert.convert-lead-form.client-name",
      "lead-convert.convert-lead-form.client-type",
      "lead-convert.convert-lead-form.create-a-new-client",
      "lead-convert.convert-lead-form.create-anyway",
      "lead-convert.convert-lead-form.event",
      "lead-convert.convert-lead-form.event-date",
      "lead-convert.convert-lead-form.event-title",
      "lead-convert.convert-lead-form.link-to",
      "lead-convert.convert-lead-form.link-to-an-existing-client",
      "lead-convert.convert-lead-form.poc-name",
      "lead-convert.convert-lead-form.start-time",
      "lead-detail.edit.new-event",
      "lead-detail.events.add",
      "lead-detail.events.beo-version",
      "lead-detail.events.cancel",
      "lead-detail.events.title",
      "lead-detail.lead-detail.convert-and-link-to",
      "lead-detail.lead-detail.converted",
      "lead-detail.lead-detail.event",
      "lead-detail.lead-detail.event-date",
      "lead-detail.lead-detail.event-name",
      "lead-detail.lead-detail.event-time",
      "lead-detail.lead-detail.event-type",
      "lead-detail.lead-detail.guests",
      "lead-detail.lead-detail.location",
      "lead-detail.lead-detail.view-client",
      "lead-detail.lead-detail.view-event",
      "lead-detail.lead-facts.title",
      // The usage sources line no longer describes the old storage figure.
      "usage.usage-page.worker-and-query-counts-are",
      // The Word editor is read-only, so its Save, toolbar and
      // simplification warning are gone.
      "proposal-editor.save.save",
      "proposal-editor.save.saving",
      "proposal-editor.save.unsaved",
      "proposal-editor.toolbar.add-column",
      "proposal-editor.toolbar.add-row",
      "proposal-editor.toolbar.borders",
      "proposal-editor.toolbar.delete-column",
      "proposal-editor.toolbar.delete-row",
      "proposal-editor.toolbar.delete-table",
      "proposal-editor.toolbar.merge",
      "proposal-editor.toolbar.split",
      "proposal-editor.toolbar.text-color",
      "proposal-editor.warnings.intro",
      // multi-select filters read "Status", or "Status · 2", in place
      // of an "All …" first option.
      "beo-list.filters.all-owners",
      "beo-list.filters.all-statuses",
      "inventory-lists.inventory-list.all-vendors",
      "leads.inbox.all-statuses",
      "production.overview.all-events",
      "production.overview.all-teams",
      "production.overview.all-types",
      "purchasing.page.all-statuses",
      // The breadcrumb name of the removed /inventory/orders address.
      "nav.order-lists",
      // The Internal event switch and the client picker's "Internal (no
      // client)" choice: Event type makes an event internal.
      "events.client.internal-hint",
      "events.client.internal-option",
      "events.internal-switch.hint",
      "events.internal-switch.label",
      "events.new-event.no-client",
      // The old roster card (slots, breakdown, double-booking, leads form).
      "event-staff.add-slots.add-slots",
      "event-staff.conflict.another-event",
      "event-staff.conflict.event-shift-range",
      "event-staff.event-staff-section.add-shift",
      "event-staff.event-staff-section.assistants",
      "event-staff.event-staff-section.department-total-filled",
      "event-staff.event-staff-section.no-staffing-slots-yet",
      "event-staff.event-staff-section.not-named",
      "event-staff.event-staff-section.open-count",
      "event-staff.event-staff-section.production-lead",
      "event-staff.event-staff-section.production-leads",
      "event-staff.event-staff-section.staff",
      "event-staff.leads-form.assistant-production-leads",
      "event-staff.leads-form.cancel",
      "event-staff.leads-form.full-time-staff-only",
      "event-staff.leads-form.primary-production-lead",
      "event-staff.leads-form.production-leads",
      "event-staff.leads-form.save-leads",
      "event-staff.leads-form.the-primary-receives-the-event",
      "event-staff.notify-removal.send",
      "event-staff.notify-removal.skip",
      "event-staff.notify-removal.title",
      "event-staff.shift-block.double-booked-also-working",
      "event-staff.shift-block.edit-shift",
      "event-staff.shift-block.no-slots-yet",
      "event-staff.shift-block.open",
      "event-staff.shift-block.remove-shift",
      "event-staff.shift-form.activities",
      "event-staff.shift-form.add-shift",
      "event-staff.shift-form.edit-shift",
      "event-staff.shift-form.save-shift",
      // prototype-era text: the drawers' "Changes are simulated"
      // default, the footer's sample-data line, "Saved to Flowbase." subtitles.
      "shared.detail-drawer.description",
      "app-shell.app-shell.dashboard-contains-sample-data",
      "clients.client-form-fields.saved-to-flowbase",
      "recipes.recipe-form.saved-to-flowbase",
      "venues.venue-form-fields.saved-to-flowbase",
      // The time tracking notice is one line with More.
      "tracking-notice.tracking-notice.more-about-time-tracking",
      "tracking-notice.tracking-notice.time-tracking-is-on",
      // Approvals lost its WORKFLOW eyebrow; Reject asks why in a dialog.
      "approval-queue.approval-queue.workflow",
      "approval-queue.approval-queue.reason-for-rejection.placeholder",
      // The Order tab has no button to itself and one explainer.
      "inventory-order.order-tab.order-lists",
      "purchasing.page.status-moves-through",
      // Every staffing sheet row shows its date; Staff is Role, Person and Time.
      "staffing-sheet.date.same-day",
      "staffing-sheet.column.staff",
      // Invite staff is the directory's main button; its More menu holds Add without an account.
      "staff.staff-directory.add-staff-without-account",
      // Master inventory's table name repeated the page title.
      "inventory-lists.inventory-list.table-title",
      // Past events and Lost events are one page with a Show filter.
      "sales.lost-events.title",
      // Filters are pills in the shared filter row; saved views use
      // the shared Saved views menu.
      "invoices.all",
      "sops.sop-library.find-a-procedure",
      "sops.sop-library.category",
      "sales.sales-tracker.type",
      "sales.sales-tracker.stage",
      "sales.sales-tracker.salesperson",
      "sales.sales-tracker.sort",
      "sales.sales-tracker.saved-views",
      "sales.sales-tracker.save-view",
      "sales.sales-tracker.delete",
      "sales.sales-tracker.view-name.placeholder",
      "task-lists.task-list.name-these-filters-to-save.placeholder",
      "task-lists.task-list.save-view",
      "task-lists.task-list.delete-view",
      // BEO key fields is a checklist of field names, with its own hint.
      "settings.default-settings.one-field-key-per-line",
      // Staff access is always a table (role and actions in columns).
      "users.user-list.assigned-role",
      "users.user-list.primary-email",
      // App analytics is Developer's: its tag names Software Engineers, and one
      // no-access page serves every Developer tab.
      "settings.analytics.admins-only",
      "settings.analytics.no-access",
      // Collector, Usage and Operations are Developer › Connections'
      // sub-tabs, with no page heading of their own.
      "collector-health.collector-health-page.collector-health",
      "collector-health.collector-health-page.recent-site-runs-and-alert",
      "usage.usage-page.free-tier-usage",
      "usage.usage-page.approximate-current-usage-and-configurable",
      "operations.operations-page.operations",
      "operations.operations-page.failed-background-work-and-ingest",
      "operations.operations-page.failed-jobs",
      "operations.operations-page.failed",
      "operations.operations-page.you-do-not-have-access",
      // Time tracking's Summary view is By event, and People replaces
      // the Workload table.
      "time-tracking.time-reports.summary-view",
      "time-tracking.time-reports.workload",
      // By event lists each job once, opening onto its proposals, so the
      // Effort per proposal table went; By date and By event are row lists
      // that open in place, and an empty range is named.
      "time-tracking.time-reports.effort-per-proposal",
      "time-tracking.time-reports.events",
      "time-tracking.time-reports.no-event-time-yet",
      "time-tracking.time-reports.proposals",
      "time-tracking.time-reports.rows",
      // The Events, Partners and Orders tabs' "will be listed
      // here" lines gave way to their tables.
      "marketing-area.events.empty",
      "marketing-area.orders.empty",
      "marketing-area.partners.empty",
      // Record headers share one More (shared.record-header.more);
      // the Operations page's Edit lead is its Edit.
      "events.event-detail.more",
      "events.operations.edit-lead",
      // The proposal, BEO and invoice pages take the same header:
      // Documents replaces Open BEO and Open proposal, Edit is Edit, and the
      // invoice's status shows once, beside its number.
      "beo-page.header.open-proposal",
      "beo-page.more.more",
      "event-proposals.proposal-drawer.edit-document",
      "invoices.glance.sent-on",
      "invoices.glance.status",
      "proposal-more.more",
      "proposal-page.header.open-beo",
      // The staff and task pages' own More menus are the shared
      // record header's More.
      "staff.more.title",
      "tasks.task-detail.more",
      // The Marketing tabs' Notes cards gave way to Marketing ›
      // Notes' Tab notes, which name each note by its tab.
      "heading-overview.notes.title",
      // New venue's Jurisdiction has no hint.
      "venues.venue-form-fields.stored-for-future-tax-use",
      // New lead has no line under the title.
      "lead-entry.new-lead-form.log-a-lead-that-didn",
      // A task template's Event type match is Company settings › Events ›
      // Automatic tasks' "Add automatically to".
      "task-templates.template-editor.event-type",
      "task-templates.template-editor.automatically-apply-to-events-of",
      "task-templates.task-templates.automatic-match",
      // Marketing headers link to the tab's designs only, not its note.
      "marketing-tab-links.notes",
      "marketing-tab-links.notes.has-text",
      // The Marketing tables have only a search box and their add button:
      // no filters, counts or archived switches.
      "marketing-events.count",
      "marketing-events.from",
      "marketing-events.to",
      "marketing-events.show-past",
      "marketing-orders.count",
      "marketing-orders.show-archived",
      "marketing-partners.count",
      "marketing-partners.count-more",
      "marketing.influencers.count",
      "marketing.influencers.favorites-only",
      "marketing.influencers.followers.any",
      "marketing.influencers.show-archived",
      "marketing.social-leads.count",
      "marketing.social-leads.unassigned",
      // The recipe book's New recipe button is a New menu (Recipe or Menu item).
      "recipes.recipe-list.new-recipe",
      // Proposal approval, and Record addendum sent, which the proposal page doesn't offer.
      "event-proposals.proposal-drawer.record-addendum-sent",
      "event-proposals.proposal-drawer.save-addendum",
      "event-proposals.proposal-drawer.sent-date",
      "event-proposals.proposal-row.approved",
      "event-proposals.proposal-row.awaiting-approval",
      "proposal-more.approve",
      "proposal-more.awaiting-approval",
      "proposal-more.request-approval",
      "proposal-more.review.description",
      "proposal-more.review.title",
      "proposal-more.why.addendum",
      "proposal-more.why.approved",
      "proposal-more.why.pending",
      "proposal-review.proposal-review.submit-for-approval",
      "proposals.library.approved",
      // The proposal's plain notes field, now its Notes card.
      "event-proposals.proposal-drawer.notes",
      "event-proposals.proposal-form.notes",
      "proposals.new-proposal.notes",
      // The proposal's BEO field and its button.
      "proposal-more.why.generate-beo",
      "proposal-page.glance.no-beo",
      // A proposal has no status of its own: the forms open from its lead's status.
      "event-proposals.proposal-drawer.lost",
      "event-proposals.proposal-drawer.mark-lost",
      "event-proposals.proposal-drawer.marking-this-proposal-lost-is",
      "event-proposals.proposal-drawer.why-was-it-lost",
      "event-proposals.proposal-form.the-proposal-itself-is-written",
      "events.confirm-lost.reason",
      "events.confirm-lost.why",
      "events.unsent-alert.proposal",
      "imports.files.column-stage",
      "proposal-page.glance.since",
      "proposal-status.lost.title",
      "sales.sales-reports.pipeline-by-proposal-stage",
      "sales.sales-reports.stage",
      // A PDF proposal opens in the proposal editor.
      "proposal-editor.page.pdf-only",
      // A task, an influencer, a client, a vendor, an inventory item and
      // each Marketing tab keep their notes in the Notes card, which has its
      // own wording.
      "clients.client-detail.no-notes-yet",
      "clients.client-detail.notes",
      "clients.client-form-fields.notes",
      "heading-overview.notes.last-saved",
      "heading-overview.notes.save",
      "heading-overview.notes.saved",
      "influencer-page.notes",
      "inventory-detail.inventory-detail.notes",
      "inventory-item-form.item-form-fields.notes",
      "tab-notes.add",
      "tab-notes.cancel",
      "tab-notes.edit",
      "tab-notes.empty",
      "tab-notes.textbox",
      "tasks.task-detail.no-notes",
      "vendors.vendor-detail.notes",
      "vendors.vendor-form.notes",
      // Analytics › Sales has its reports.
      "analytics.sales.coming",
    ],
    blocks: [
      // A person's page: Contact and Work have what these cards had.
      "staff.detail/at-a-glance",
      "staff.detail/staff-details",
      "staff.detail/staff-skills",
      // Each Analytics › Operations report is a block of its own.
      "analytics.operations/reports",
      // Analytics › Overview has a block to a report.
      "analytics.overview/reports",
      // The Operations page shows the BEO in At a glance; its stock, truck and closeout cards are switched off.
      "events.operations/beo",
      "events.operations/staffing",
      "events.operations/equipment-holds",
      "events.operations/rental-requests",
      "events.operations/consumable-needs",
      "events.operations/trucks",
      "events.operations/closeout",
      "events.detail/payments",
      "events.payments/received",
      "events.payments/schedule",
      "events.payments/suggestions",
      "events.payments/summary",
      "events.detail/bar-pull-list",
      "events.detail/misc-pull-list",
      "events.detail/rental-pull-list",
      "events.detail/drinks",
      "events.activity/history",
      "events.activity/status-history",
      "events.operations/history",
      "events.detail/event-facts",
      "events.operations/event-facts",
      // The kitchen menu page's notes are under the dishes (event-notes), and
      // its facts are in its header.
      "kitchen.event-menu/allergies",
      "kitchen.event-menu/at-a-glance",
      // The BEO page is At a glance, the Document and the Change log.
      "beo.detail/beo-facts",
      "beo.detail/client",
      "beo.detail/event",
      "beo.detail/versions",
      // A note's History opens from the note's footer.
      "notes.doc/history",
      // Movies and Other Events are Marketing › Events.
      "marketing.movies/notes",
      "marketing.other-events/notes",
      // The pipeline table is its own tab, Sales › Pipeline (block
      // sales.pipeline/lead-table); the Overview keeps the tiles.
      "sales.overview/lead-table",
      // Export CSV is in the Sales tracker table's toolbar; the
      // "Reports and export" block is gone.
      "sales.tracker/actions",
      // The ops page has no Event details card (its facts are on the
      // event page); "booking" was listed there but never drawn.
      "events.operations/booking",
      "events.operations/event-details",
      // The Staffing card is the Schedule's Staff and Notes, with no
      // inner layout (Production Leads moved to Event details).
      "events.staff/breakdown",
      "events.staff/leads",
      "events.staff/shifts",
      // The Task page has no Checklist card (the items stay stored).
      "tasks.detail/checklist",
      // The proposal page is At a glance, Notes and the Document.
      "proposals.detail/change-log",
      "proposals.detail/client",
      "proposals.detail/event",
      "proposals.detail/history",
      "proposals.detail/proposal-facts",
      "proposals.detail/review",
      "proposals.detail/versions",
      "proposals.detail/workflow",
      // The Planning card and its page are gone.
      "events.preparation/progress",
      "events.preparation/review",
      "events.operations/planning",
      "events.detail/inventory",
      // The lead's cards are on the lead page; the event page has one
      // read-only Lead card.
      "events.operations/lead",
      "events.operations/lead-assignment",
      "events.operations/lead-contact",
      "events.operations/lead-duplicates",
      "events.operations/lead-notes",
      "events.operations/lead-payload",
      "events.operations/lead-source",
      // The event page's facts are its At a glance, whose chips open the client,
      // the venue, the lead, the proposal and the BEO.
      "events.detail/client",
      "events.detail/details",
      "events.detail/event-details",
      "events.detail/lead",
      "events.detail/production",
      "events.detail/proposal",
      "events.detail/venue",
      // These tools moved to Event operations.
      "events.detail/beo",
      "events.detail/booking",
      "events.detail/closeout",
      "events.detail/communication-log",
      "events.detail/consumable-needs",
      "events.detail/equipment-holds",
      "events.detail/files",
      "events.detail/history",
      "events.detail/lead-assignment",
      "events.detail/lead-contact",
      "events.detail/lead-duplicates",
      "events.detail/lead-notes",
      "events.detail/lead-payload",
      "events.detail/lead-source",
      "events.detail/planning",
      "events.detail/rental-requests",
      "events.detail/tasks",
      "events.detail/timeline",
      "events.detail/trucks",

      // Records' cards moved to the Lists, Events, Inventory and
      // Imports tabs (shared/settings-tabs.ts); migration 0136 moved their
      // saved layout with them.
      "settings.records/categories",
      "settings.records/drink-packages",
      "settings.inventory/drink-packages",
      "settings.records/event-cards",
      "settings.records/fields",
      "settings.records/imports",
      "settings.records/lists",
      "settings.records/locations",
      "settings.records/pull-list-buffer",
      "settings.records/ratio-defaults",
      // The Bar plan card, replaced by the Drinks card.
      "events.detail/bar-plan",
      // Blocks of the retired Settings sub-pages.
      "imports.list/importers",
      "imports.list/log",
      "inventory.categories/add",
      "inventory.categories/categories",
      "inventory.sections/add",
      "inventory.sections/filters",
      "inventory.sections/sections",
      "settings.archived/records",
      "settings.archived/roles",
      "settings.fields/fields-client",
      "settings.fields/fields-event",
      "settings.permissions/areas",
      "settings.permissions/cards",
      "settings.permissions/navigation",
      "settings.permissions/roles",
      "settings.records/records-links",
      "settings.users/invite",
      "settings.users/staff-access",
      // Each Settings tab starts with its own saved layout.
      "settings.page/staff-access",
      "settings.page/deleted-records",
      "settings.page/company",
      "settings.page/lists",
      "settings.page/defaults",
      "settings.page/history",
      "settings.page/time-tracking",
      "settings.page/email-settings",
      // Staffing › Schedule's placeholder page is the schedule page
      // (staffing.schedule) now.
      "coming-soon.page/content",
      "events.detail/docs",
      // Cards the lead page no longer has: At a glance and Details have the
      // facts. A layout saved with one goes back to the page's default.
      "leads.detail/assignment",
      "leads.detail/contact",
      "leads.detail/inquiry",
      "leads.detail/lead-facts",
      "leads.detail/linked-events",
      "leads.detail/salesperson",
      "leads.detail/source",
      "leads.detail/source-links",
      // Every BEO opens in one editor (blocks beo.structured/*): the page of its
      // parts is gone.
      "events.beo/changes",
      "events.beo/drinks",
      "events.beo/edit-notes",
      "events.beo/equipment",
      "events.beo/event",
      "events.beo/food-setup",
      "events.beo/header",
      "events.beo/layout",
      "events.beo/notes",
      "events.beo/photos",
      "events.beo/setup-cleanup",
      "events.beo/staff",
      "events.beo/status",
      "events.beo/summary",
      "events.beo/timeline",
      // The client page has no Proposal tracker and one Events card.
      "clients.detail/proposal-tracker",
      "clients.detail/upcoming-events",
      // The retired events list page.
      "events.list/list",
      "events.detail/day-of",
      "day-of.board/urgent",
      "day-of.board/events",
      // The pages and the shortcut cards that are gone.
      "inventory.counts/sections",
      "inventory.low-stock/list",
      "inventory.master/filters",
      "inventory.master/groups",
      "inventory.purchasing/filters",
      "inventory.purchasing/lists",
      "kitchen.orders/order-lists",
      "inventory.list/shortcuts",
      // Each page's filters moved into its table's organizer.
      "beos.library/filters",
      "beos.list/filters",
      "calendar.page/layers",
      "documents.library/filters",
      "documents.library/types",
      "documents.templates/filters",
      "inventory.bar/filters",
      "inventory.consumables/filters",
      "inventory.list/filters",
      "kitchen.menus/filters",
      "leads.dashboard/filters",
      "production.overview/filters",
      "proposals.library/filters",
      "recipes.client-book/filters",
      "recipes.list/filters",
      "reports.time/filters",
      "staff.list/filters",
      "tasks.all/filters",
      // The "Room to grow" placeholder page is gone (Help & resources
      // and Page not found replaced it).
      "placeholder.page/content",
      // Lost events is the Show filter of Past events.
      "sales.lost-events/table",
      // Saved views and search moved into the filter row.
      "sales.tracker/views",
      "sops.library/search",
      // Company's sub-tabs are pages of their own: Notifications
      // (settings.notifications), Defaults (settings.defaults), SMS (settings.sms).
      "settings.company/email-settings",
      // Settings' switches are one General card, and the calendar feed is gone.
      "settings.notifications/animations",
      "settings.notifications/appearance",
      "settings.notifications/calendar-feed",
      "settings.notifications/google-calendar",
      "settings.notifications/sounds",
      "settings.templates/my-proposal-templates",
      "settings.templates/my-template-builder",
      "settings.company/defaults",
      "settings.company/sms-settings",
      // Staff's Roles & access (settings.roles) and Navigation
      // (settings.staff-navigation) sub-tabs.
      "settings.staff/roles",
      "settings.staff/areas",
      "settings.staff/cards",
      "settings.staff/navigation",
      // The SMS outbox is its own sub-tab (settings.sms-outbox); System
      // status lists failed jobs, so the Operations page's list went.
      "settings.collector/sms",
      "settings.operations/jobs",
      "settings.connections/system-status",
      // The People view (reports.time/people) replaces Workload.
      "reports.time/workload",
      // By event opens each job onto its proposals: no Effort per proposal card.
      "reports.time/proposals",
      // Marketing › Overview shows four cards in place of the Notes
      // and pinned note cards; Marketing analytics starts empty. The notes text
      // stays stored (Marketing › Notes lists it).
      "marketing.overview/notes",
      "marketing.overview/pinned-note",
      "marketing.analytics/notes",
      "marketing.analytics/canva-designs",
      // A Marketing tab's notes show on Marketing › Notes (Tab notes)
      // and its Canva designs on Overview; the cards leave the tabs. The texts
      // and designs stay stored per tab.
      "marketing.socials/notes",
      "marketing.socials/canva-designs",
      "marketing.influencers/notes",
      "marketing.influencers/canva-designs",
      "marketing.photos/notes",
      "marketing.photos/canva-designs",
      // The status filters sit in the card that holds the albums.
      "marketing.photos/filters",
      "marketing.partners/notes",
      "marketing.partners/canva-designs",
      "marketing.events/notes",
      "marketing.events/canva-designs",
      "marketing.orders/notes",
      "marketing.orders/canva-designs",
      "marketing.seo/notes",
      "marketing.seo/canva-designs",
      "marketing.website/notes",
      "marketing.website/canva-designs",
      // My shifts and My availability are on Staffing › My schedule
      // (staffing.my-schedule); the Schedule page is the crew planner's.
      "staffing.schedule/my-shifts",
      "staffing.schedule/time-off",
      // Clients & Venues shows a block to each report.
      "analytics.clients-venues/reports",
      // Analytics › Sales has a card to a report.
      "analytics.sales/reports",
    ],
  },
};


// A rename's final key: follows a chain (a -> b -> c), stops on a loop.
function follow(map: Record<string, string>, key: string): string {
  const seen = new Set<string>();
  let current = key;
  while (Object.hasOwn(map, current) && !seen.has(current)) {
    seen.add(current);
    current = map[current];
  }
  return current;
}

export const resolveCopyKey = (key: string, renames: LiveEditRenames = liveEditRenames) => follow(renames.copy, key);

// The old keys that now resolve to this key.
export function copyAliases(key: string, renames: LiveEditRenames = liveEditRenames): string[] {
  return Object.keys(renames.copy).filter((old) => old !== key && resolveCopyKey(old, renames) === key);
}

// Saved wording as the code reads it now: an override saved under an old key
// shows under its new key. A row saved under the new key itself wins.
export function renameCopyOverrides(overrides: CopyOverrides, renames: LiveEditRenames = liveEditRenames): CopyOverrides {
  const result: CopyOverrides = {};
  for (const [key, text] of Object.entries(overrides)) if (resolveCopyKey(key, renames) === key) result[key] = text;
  for (const [key, text] of Object.entries(overrides)) {
    const next = resolveCopyKey(key, renames);
    if (next !== key && !(next in result)) result[next] = text;
  }
  return result;
}

export function resolveBlockId(pageKey: string, id: string, renames: LiveEditRenames = liveEditRenames): string {
  const seen = new Set<string>();
  let current = id;
  while (Object.hasOwn(renames.blocks, `${pageKey}/${current}`) && !seen.has(current)) {
    seen.add(current);
    current = renames.blocks[`${pageKey}/${current}`];
  }
  return current;
}

// A saved layout as the code reads it now: renamed built-in blocks and field
// cards take their new ids. A block already saved under the new id wins. The
// next Save of the page stores the new ids, so the entry can later be dropped.
export function renameLayoutDoc<D extends StoredLayoutDoc>(pageKey: string, doc: D, renames: LiveEditRenames = liveEditRenames): D {
  const taken = new Set(doc.blocks.filter((block) => resolveBlockId(pageKey, block.id, renames) === block.id).map((b) => b.id));
  type Block = D["blocks"][number];
  const blocks = (doc.blocks as Block[]).flatMap((block): Block[] => {
    if (block.kind !== "builtin") return [block];
    const id = resolveBlockId(pageKey, block.id, renames);
    if (id === block.id) return [block];
    if (taken.has(id)) return [];
    taken.add(id);
    return [{ ...block, id } as Block];
  });
  const fieldBoxes: LayoutDoc["fieldBoxes"] = {};
  const entries = Object.entries(doc.fieldBoxes);
  for (const [key, value] of entries) if (resolveBlockId(pageKey, key, renames) === key) fieldBoxes[key] = value;
  for (const [key, value] of entries) {
    const id = resolveBlockId(pageKey, key, renames);
    if (id !== key && !(id in fieldBoxes)) fieldBoxes[id] = value;
  }
  return { ...doc, blocks, fieldBoxes };
}
