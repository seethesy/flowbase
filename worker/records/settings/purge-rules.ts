import type { DeletableEntity } from "../../../shared/deletions";

// What Delete permanently does with every column that can hold the id of a
// record it deletes. purge.ts reads these rules. The row goes with the record
// (owns), the column is cleared (clears), the row is a reason to keep the record
// (references, keyed, idLists), or the id stays on purpose (kept).
// tests/settings/purge-rules.test.ts compares them with the schema and fails on a
// column that is on no list: add a new one here with the outcome it needs.

// The tables each deletable record's row can be in.
export const purgeTables: Record<DeletableEntity, readonly [string, ...string[]]> = {
  lead: ["leads"],
  client: ["clients"],
  venue: ["venues"],
  event: ["events"],
  vendor: ["vendors"],
  inventory_item: ["master_inventory_items", "bar_inventory_items", "kitchen_ingredients"],
  recipe: ["recipes"],
  staff_member: ["users"],
  sop: ["sops"],
  beo: ["beos"],
  order_list: ["order_lists"],
  proposal: ["proposals"],
};
const itemTables = purgeTables.inventory_item;

// `when`: only the rows this SQL condition holds for.
export type Link = { table: string; column: string; when?: string };
// A column without a foreign key that points at a row from a record the purge
// doesn't own. A required column blocks on any row; a nullable one blocks on a
// live (unarchived) row and is cleared on archived ones.
export type Reference = Link & { label: string; nullable: boolean };

// The rows each table's rows own, deleted with them.
export const owns: Record<string, Link[]> = {
  events: [
    ...[
      "event_areas", "event_salespeople", "event_shifts", "event_status_history", "event_planning", "event_planning_steps",
      "event_planning_outputs", "event_timeline_entries", "truck_assignments", "pull_lists", "event_closeouts",
      "event_financials", "event_cost_lines",
      "reservations", "reservation_conflicts", "event_requirements", "event_bar_tiers", "consumable_allocations",
      "kitchen_menus", "contracts", "addendums", "payment_schedule_items", "payments", "invoices", "beos",
      "beo_areas", "beo_changes", "beo_checklist_items", "beo_run_of_show", "communications",
      "readiness_responses", "readiness_questions", "google_calendar_event_links", "tasks", "action_bar_pins",
    ].map((table) => ({ table, column: "event_id" })),
    // A pay exception someone removed; a live one is a reason to keep the event.
    { table: "staff_pay_exceptions", column: "event_id", when: "archived_at is not null" },
    // The cards asking for hours on it, and hours someone deleted; live hours are
    // what people are paid for, a reason to keep the event.
    { table: "event_hours", column: "event_id" },
    { table: "hours_entries", column: "event_id", when: "archived_at is not null" },
    // Its notes, everyone's personal ones with them.
    { table: "notes_docs", column: "event_id" },
    // The event's influencer tags, and their posts with them.
    { table: "event_influencers", column: "event_id" },
  ],
  // A lead owns its sales side: its proposals, history and matches. Its event
  // is a record of its own and stays.
  leads: [
    ...["lead_salespeople", "lead_status_history", "lead_warning_dismissals", "proposals", "communications", "tasks",
      "lead_duplicates", "client_emails", "action_bar_pins"].map((table) => ({ table, column: "lead_id" })),
    { table: "lead_duplicates", column: "matched_lead_id" },
    { table: "notes_docs", column: "lead_id" },
  ],
  notes_docs: [{ table: "note_versions", column: "note_id" }],
  event_influencers: [{ table: "influencer_posts", column: "event_influencer_id" }],
  influencers: [
    { table: "notes_docs", column: "influencer_id" },
    { table: "influencer_channels", column: "influencer_id" },
    { table: "event_influencers", column: "influencer_id" },
    { table: "influencer_activity", column: "influencer_id" },
  ],
  event_shifts: [{ table: "event_staff_slots", column: "shift_id" }],
  pull_lists: [{ table: "pull_list_lines", column: "pull_list_id" }],
  pull_list_lines: [{ table: "closeout_lines", column: "pull_line_id" }],
  event_closeouts: [{ table: "closeout_lines", column: "closeout_id" }],
  reservations: [{ table: "reservation_conflicts", column: "reservation_id" }],
  kitchen_menus: [{ table: "kitchen_menu_lines", column: "menu_id" }],
  kitchen_menu_lines: [{ table: "kitchen_menu_line_assignees", column: "line_id" }],
  invoices: [{ table: "square_invoices", column: "invoice_id" }],
  proposals: [
    ...["proposal_versions", "proposal_mappings", "proposal_stage_history", "proposal_change_log", "addendums",
      "contracts", "payment_schedule_items", "proposal_edit_locks", "proposal_options", "proposal_signatures"].map((table) => ({ table, column: "proposal_id" })),
    { table: "notes_docs", column: "proposal_id" },
  ],
  proposal_versions: [
    { table: "proposal_version_mappings", column: "version_id" },
    { table: "proposal_mappings", column: "version_id" },
    { table: "proposal_change_log", column: "version_id" },
    { table: "contracts", column: "version_id" },
    { table: "addendums", column: "proposal_version_id" },
    { table: "proposal_signatures", column: "version_id" },
    { table: "proposal_options", column: "applied_version_id" },
  ],
  beos: ["beo_areas", "beo_changes", "beo_checklist_items", "beo_edit_locks", "beo_run_of_show"].map((table) => ({ table, column: "beo_id" })),
  tasks: ["task_assignees", "task_managers", "task_checklist_items", "task_comments", "notes_docs"].map((table) => ({ table, column: "task_id" })),
  clients: [
    { table: "client_contacts", column: "client_id" },
    { table: "client_salespeople", column: "client_id" },
    { table: "communications", column: "client_id" },
    { table: "notes_docs", column: "client_id" },
  ],
  venues: [
    { table: "venue_areas", column: "venue_id" },
    { table: "venue_contacts", column: "venue_id" },
  ],
  vendors: [{ table: "vendor_contacts", column: "vendor_id" }, { table: "notes_docs", column: "vendor_id" }],
  // An inventory item's details and its stock history, in any of its three tables.
  ...Object.fromEntries(itemTables.map((items) => [items, [
    ...["inventory_rental_details", "inventory_service_details", "inventory_consumable_details", "inventory_stock",
      "stock_movements", "stock_count_lines", "inventory_cost_history", "notes_docs"].map((table) => ({ table, column: "item_id" })),
    ...(items === "bar_inventory_items"
      ? [{ table: "inventory_bar_details", column: "item_id" }, { table: "associated_items", column: "source_id" }] : []),
  ]])),
  stock_movements: [{ table: "stock_count_lines", column: "movement_id" }],
  recipes: [{ table: "recipe_lines", column: "recipe_id" }, { table: "associated_items", column: "source_id" }],
  sops: [{ table: "sop_versions", column: "sop_id" }],
  order_lists: [{ table: "vendor_orders", column: "order_list_id" }],
  users: [
    ...["notification_preferences", "notifications", "sms_outbox", "calendar_views", "sales_views", "task_views",
      "google_calendar_connections", "proposal_edit_locks", "beo_edit_locks", "staff_usual_weeks", "staff_time_off", "staff_skills",
    ].map((table) => ({ table, column: "user_id" })),
    // Their places in groups and their read marker in Announcements. A direct
    // chat is the other person's too, so a place in one keeps them.
    { table: "conversation_members", column: "user_id",
      when: "conversation_id not in (select id from conversations where kind = 'direct')" },
    // Their own email templates; a company template they wrote stays (clears).
    { table: "email_templates", column: "owner_id", when: "not shared" },
    // Their personal notes, and every note about them.
    { table: "notes_docs", column: "owner_id" },
    { table: "notes_docs", column: "staff_id" },
    // Their own pay rates and exceptions, the cards asking for their hours, and
    // hours they deleted. Live hours and paychecks keep the person (references).
    { table: "staff_rates", column: "user_id" },
    { table: "staff_pay_exceptions", column: "user_id" },
    { table: "event_hours", column: "user_id" },
    { table: "hours_entries", column: "user_id", when: "archived_at is not null" },
  ],
  notifications: [{ table: "sms_outbox", column: "notification_id" }],
  google_calendar_connections: [{ table: "google_calendar_event_links", column: "connection_id" }],
};

const reference = (table: string, column: string, label: string, nullable: boolean): Reference =>
  ({ table, column, label, nullable });
// Columns without a foreign key pointing at each table's rows from outside.
export const references: Record<string, Reference[]> = {
  events: [
    reference("staff_pay_exceptions", "event_id", "pay exceptions", false),
    reference("hours_entries", "event_id", "worked hours", false),
  ],
  clients: [reference("tasks", "client_id", "tasks", true)],
  venues: [reference("leads", "venue_id", "leads", true)],
  beos: [reference("tasks", "beo_id", "tasks", true)],
  ...Object.fromEntries(itemTables.map((items) => [items, [
    reference("tasks", "inventory_item_id", "tasks", true),
    reference("recipe_lines", "item_id", "recipes", false),
    reference("recipes", "stock_item_id", "recipes", true),
    // Cleared on a live template, it would suggest its tasks for every event.
    reference("task_templates", "match_catalog_id", "task templates", true),
    reference("event_requirements", "item_id", "events", false),
    reference("consumable_allocations", "item_id", "events", false),
  ]])),
  users: [
    reference("activity_sessions", "user_id", "tracked time", false),
    reference("hours_entries", "user_id", "worked hours", false),
    reference("paychecks", "user_id", "paychecks", false),
    reference("task_assignees", "user_id", "tasks", false),
    reference("task_managers", "user_id", "tasks", false),
    reference("kitchen_menu_line_assignees", "user_id", "kitchen menus", false),
    reference("events", "assigned_salesperson_id", "events", true),
    reference("event_salespeople", "user_id", "events", false),
    reference("leads", "assigned_salesperson_id", "leads", true),
    reference("lead_salespeople", "user_id", "leads", false),
    reference("events", "production_lead_id", "events", true),
    reference("clients", "assigned_salesperson_id", "clients", true),
    reference("client_salespeople", "user_id", "clients", false),
    reference("proposals", "assigned_salesperson_id", "proposals", true),
    reference("kitchen_menu_lines", "in_charge_staff_id", "kitchen menus", true),
    reference("marketing_orders", "pickup_by_id", "Marketing orders", true),
    reference("approval_requests", "requester_id", "approvals", true),
  ],
};

// Foreign keys pointing at a purged row from outside: the database refuses the
// delete, and this is what the reason calls the row that is in the way.
export const keyed: Record<string, string> = {
  "beos.source_proposal_id": "BEOs",
  "beos.source_version_id": "BEOs",
  "chat_messages.sender_id": "messages",
  "conversation_members.user_id": "messages",
  "clients.possible_duplicate_of_id": "clients",
  "closeout_lines.item_id": "closeouts",
  "contracts.attachment_id": "contracts",
  "event_bar_tiers.reorder_item_id": "bar plans",
  "event_inventory_links.item_id": "events",
  "event_staff_slots.assignee_id": "staffing",
  "event_staff_slots.notified_assignee_id": "staffing",
  "event_staff_slots.proposal_id": "staffing",
  "event_timeline_entries.proposal_id": "timelines",
  "event_timeline_entries.who_user_id": "timelines",
  "event_timeline_entries.who_vendor_id": "timelines",
  "events.client_id": "events",
  "events.merged_into_event_id": "events",
  "events.poc_contact_id": "events",
  "events.venue_id": "events",
  "inventory_consumable_details.preferred_vendor_id": "inventory items",
  "inventory_cost_history.vendor_id": "price history",
  "inventory_rental_details.supplier_id": "inventory items",
  "inventory_rental_details.vendor_id": "inventory items",
  "kitchen_menu_lines.recipe_id": "kitchen menus",
  "lead_duplicates.matched_client_id": "lead matches",
  "leads.client_id": "leads",
  "proposals.client_id": "proposals",
  "pull_list_lines.bar_item_id": "pull lists",
  "pull_list_lines.item_id": "pull lists",
  "reservation_conflicts.item_id": "event reservations",
  "reservations.item_id": "event reservations",
  "reservations.kit_reservation_id": "event reservations",
  "stock_movements.corrects_id": "stock history",
  "task_templates.sop_id": "task templates",
  "tasks.sop_id": "tasks",
  "truck_assignments.driver_id": "trucks",
  "truck_assignments.load_task_id": "trucks",
  "vendor_orders.vendor_id": "orders",
};
// What the reason calls a row of this table.
export const labelOf = (table: string): string =>
  Object.entries(keyed).find(([column]) => column.startsWith(`${table}.`))?.[1]
  ?? Object.values(references).flat().find((each) => each.table === table)?.label
  ?? "other records";

// Lists of ids inside a JSON column. A list with `path` is an array of ids there:
// it blocks on a live row and loses the id on an archived one. Without one the id
// sits inside a line of a kit, a package or an event's drinks, and any row blocks.
export type IdList = Link & { label: string; path?: readonly string[] };
export const idLists: Record<string, IdList[]> = {
  users: [
    { table: "events", column: "assistant_lead_ids", label: "events", path: [] },
    { table: "truck_assignments", column: "loader_ids", label: "trucks", path: [] },
  ],
  ...Object.fromEntries(itemTables.map((items) => [items, [
    { table: "inventory_rental_details", column: "components", label: "inventory items" },
    { table: "inventory_service_details", column: "includes", label: "inventory items" },
    { table: "drink_packages", column: "lines", label: "drink packages" },
    { table: "event_drinks", column: "value", label: "events" },
  ]])),
  recipes: [
    { table: "drink_packages", column: "menu_items", label: "drink packages" },
    { table: "food_packages", column: "menu_items", label: "food packages" },
    { table: "event_drinks", column: "value", label: "events" },
  ],
};
// Lists of ids that only name the record: they lose the id, and are never a
// reason to refuse.
export const clearedLists: Record<string, (Link & { path: readonly string[] })[]> = {
  users: [{ table: "settings", column: "value", path: ["defaultTaskManagers", "userIds"] }],
};

// Nullable keys that only tag a row with the record (a Canva design's
// event): cleared on purge, live or archived, and never a reason to refuse.
// `also`: SQL for the columns that go with it.
export const clears: Record<string, (Link & { also?: string })[]> = {
  // A lead and its event point at each other; deleting one for good leaves
  // the other, with the link cleared.
  events: [{ table: "canva_designs", column: "event_id" }, { table: "marketing_orders", column: "event_id" },
    { table: "leads", column: "event_id" }],
  leads: [{ table: "events", column: "lead_id" }, { table: "leads", column: "merged_into_lead_id" }],
  tasks: [{ table: "communications", column: "follow_up_task_id" }],
  client_contacts: [{ table: "leads", column: "poc_contact_id" }],
  proposal_versions: [{ table: "client_emails", column: "proposal_version_id" }],
  attachments: [{ table: "events", column: "poster_attachment_id" }, { table: "proposal_signatures", column: "attachment_id" }],
  users: [
    { table: "email_templates", column: "owner_id" },
    { table: "task_template_items", column: "assignee_id", also: "assign_to = 'nobody'" },
  ],
};

// Nullable keys broken before the delete, so rows that point at each other
// inside one purge (a proposal and its current version) can go together.
export const cycles: Link[] = [{ table: "proposals", column: "current_version_id" }];

// Files: purge.ts finds a record's attachments by these two columns.
export const fileKeys = ["attachments.record_id", "attachments.document_id"];
// The attachments' record_type for each table's rows (shared/attachments.ts).
export const attachmentTypes: Record<string, string[]> = {
  events: ["event"],
  leads: ["lead"],
  clients: ["client"],
  venues: ["venue"],
  vendors: ["vendor"],
  recipes: ["recipe"],
  sops: ["sop"],
  tasks: ["task"],
  beo_areas: ["beo_area"],
  master_inventory_items: ["inventory_item"],
  bar_inventory_items: ["inventory_item"],
  kitchen_ingredients: ["inventory_item"],
};

// staff_pay keeps a person by full name, and so does an exception whose name
// matched no one: purge.ts deletes both with the last person of that name.
export const payTables = ["staff_pay", "staff_pay_exceptions"];

const WHO = "says who did something; the row stays without a name";
const OTHER = "points at something that is never deleted this way";
// Ids that stay on purpose, with why. Every table's created_by and updated_by
// are here too, without being named: they say who did something.
export const kept: Record<string, string> = {
  "approval_requests.decided_by": WHO,
  "attachments.content_status_by": WHO,
  "beo_changes.changed_by": WHO,
  "beo_checklist_items.checked_by": WHO,
  "beos.approved_by": WHO,
  "deletions.deleted_by": WHO,
  "deletions.purged_by": WHO,
  "deletions.restored_by": WHO,
  "event_planning.started_by": WHO,
  "events.merged_by": WHO,
  "events.no_restrictions_by": WHO,
  "event_hours.decided_by": WHO,
  "hours_entries.approved_by": WHO,
  "lead_duplicates.resolved_by": WHO,
  "leads.merged_by": WHO,
  "payrolls.approved_by": WHO,
  "payrolls.reopened_by": WHO,
  "pull_list_lines.status_by": WHO,
  "readiness_responses.responded_by": WHO,
  "reservation_conflicts.resolved_by": WHO,
  "staff_time_off.changed_by": WHO,
  "staff_usual_weeks.changed_by": WHO,
  "task_checklist_items.done_by": WHO,
  "tasks.completed_by": WHO,

  "activity_sessions.client_session_id": OTHER,
  "backup_runs.run_id": OTHER,
  "beos.approval_id": OTHER,
  "client_emails.resend_of_id": "the email it repeats is on the same lead and goes with it",
  "client_emails.template_id": "the email keeps the template's name beside it",
  "collector_runs.run_id": OTHER,
  "document_templates.live_version_id": OTHER,
  "beos.template_id": OTHER,
  "document_templates.event_type_ids": "a type that is gone matches no event, and the list of templates leaves it out",
  "hours_entries.payroll_id": OTHER,
  "hours_entries.position_id": OTHER,
  "invoices.document_id": "the invoice's own number for its PDF",
  "paychecks.payroll_id": OTHER,
  "position_pay.position_id": OTHER,
  "position_rates.position_id": OTHER,
  "position_skills.position_id": OTHER,
  "position_skills.skill_id": OTHER,
  "staff_pay_exceptions.payroll_id": OTHER,
  "staff_rates.position_id": OTHER,
  "staff_time_off.approval_id": OTHER,
  "stock_movements.transfer_id": "pairs the two halves of one item's transfer, which go together",
  "tasks.template_item_id": OTHER,
  "users.auth_id": OTHER,
  "users.picture_id": "names the person's stored picture, which goes with them",

  "activity_sessions.record_id": "the time a person worked stays counted after the record is gone",
  "approval_requests.subject_id": "the decision stays, with its summary in words",
  "audit_log.entity_id": "the history of a deleted record stays",
  "deletions.entity_id": "the record of the deletion itself, with the name",
  "document_templates.owner_id": "proposals use the template's versions, and without an owner it would turn into a company template",
  "import_keys.record_id": "the same row imported again is recognised",
  "stock_movements.link_id": "stock moved for an event or an order stays moved after it is gone",
  "transcription_usage.user_id": "the count outlives a removed person",
};

const NAMED = "keeps the name beside the id";
// JSON columns with an id inside that stays on purpose, with why. The schema
// doesn't show what is inside a JSON column, so each one is on this list, on
// idLists or clearedLists, or on jsonWithoutIds.
export const keptJson: Record<string, string> = {
  "addendums.change_ids": "names changes of its own proposal, which go with it",
  "approval_requests.proposed_change": "what was asked for, as it was asked",
  "audit_log.changes": "the history says what the values were",
  "beo_areas.scene": "the drawing's pictures are the BEO's own",
  "beos.document": NAMED,
  "calendar_views.filter": "a saved filter that names a deleted record finds nothing",
  "event_closeouts.sub_rentals": "notes on a vendor's return, read only while the vendor is there",
  "events.rental_requests": "read only while the event rents from that vendor",
  "invoices.content": "its line ids are its own",
  "jobs.payload": "a job whose record is gone does nothing",
  "notes_docs.content": NAMED,
  "note_versions.content": NAMED,
  "order_lists.lines": NAMED,
  "paychecks.detail": "an approved payroll stays as it was paid",
  "proposal_change_log.new_value": NAMED,
  "proposal_change_log.old_value": NAMED,
  "proposal_mappings.data": NAMED,
  "proposal_options.lines": NAMED,
  "proposal_version_mappings.data": NAMED,
  "proposal_versions.document": NAMED,
  "beos.rental_division": "a line copied from a pull list line that is gone stays as it was copied",
  "pull_lists.subitem_picks": "a pick whose item is gone is asked for again",
  "reservation_conflicts.resolution": NAMED,
  "sales_views.filter": "a saved filter that names a deleted record finds nothing",
  "task_create_requests.created_ids": "answers one request sent twice, minutes apart",
  "task_views.filter": "a saved filter that names a deleted record finds nothing",
  "ui_layout.layout": "a card's filter that names a deleted record finds nothing",
  "vendor_orders.lines": NAMED,
  "vendor_orders.receipts": "what arrived, by the order's own lines",
};
// JSON columns that hold no id of a record that can be deleted.
export const jsonWithoutIds: readonly string[] = [
  "associated_items.items", "attachments.tags", "attachments.variants", "bar_inventory_items.flags",
  "beos.cleanup_checklist", "beos.snapshot", "client_emails.attachments", "clients.tags", "dashboard_layouts.layout",
  "document_template_versions.content", "document_templates.draft", "drink_packages.pricing", "email_templates.body",
  "event_hours.lines",
  "event_influencers.roles", "event_inventory_links.associated_from", "event_planning_outputs.before",
  "event_staff_slots.notified_detail", "events.card_tabs", "events.event_notes", "events.guest_allergies",
  "events.guest_dietary", "events.notes", "events.raw_payload", "events.staffing_phases",
  "field_availability.unavailable", "help_guides.roles", "help_guides.steps", "hours_entries.last_change", "inventory_consumable_details.allergens",
  "inventory_rental_details.colors", "inventory_service_details.addons", "invoices.company", "invoices.template",
  "kitchen_ingredients.flags", "leads.notes", "leads.raw_payload", "master_inventory_items.flags",
  "notes_docs.edit_roles", "position_pay.former_names", "proposal_signatures.fields", "proposal_signatures.file", "proposal_signatures.history",
  "proposal_versions.docx", "proposal_versions.draft", "proposal_versions.pdf", "proposal_versions.pricing",
  "recipes.allergens", "recipes.dietary_tags", "recipes.other_categories", "recipes.steps", "role_nav_hidden.hidden",
  "sop_versions.content", "sops.content", "staff_usual_weeks.days", "task_create_requests.skipped",
  "task_templates.auto_event_types", "users.positions", "users.shortcuts", "vendors.delivery_days", "vendors.handles",
];
