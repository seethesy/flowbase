// Events, staffing, timeline, planning, trucks, pull lists, closeout and Google Calendar copies.
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { type JSONContent } from "@tiptap/core";
import { roles } from "../../../shared/access";
import type { CalendarFilter } from "../../../shared/calendar";
import { eventStatuses } from "../../../shared/core-records";
import { departments, shiftKinds } from "../../../shared/event-staff";
import { timelineKinds, timelineWhoKinds } from "../../../shared/event-timeline";
import { planningStepStatuses, planningSteps } from "../../../shared/planning";
import { pullListKeys, pullStatuses } from "../../../shared/pull-list";
import type { StoredEventDrinks } from "../../../shared/drinks";
import type { EventTabChoices } from "../../../shared/event-tabs";
import { linkedInventorySources } from "../../../shared/linked-inventory";
import { type RentalRequestSettings } from "../../../shared/rental-requests";
import { truckStatuses } from "../../../shared/trucks";
import { designTabs } from "../../../shared/marketing";
import { marketingOrderStatuses } from "../../../shared/marketing-orders";
import { paymentMethods } from "../../../shared/payments";
import { baseColumns, moneyCents, oneOf, timestamptz } from "../conventions";
import { users } from "./access";
import { quantity, trigram } from "./common";
import { barInventoryItems, inventoryLocations, masterInventoryItems, vendors } from "./inventory";
import { leadChannels } from "../../../shared/leads";
import { leads } from "./leads";
import { clientContacts, clients, proposals, venues } from "./sales";
import { tasks } from "./tasks";

export const events = pgTable(
  "events",
  {
    ...baseColumns(),
    title: text("title").notNull(),
    eventType: text("event_type").notNull().default(""),
    serviceType: text("service_type").notNull().default(""),
    foodServiceStyle: text("food_service_style").notNull().default(""),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at"),
    venueId: uuid("venue_id").references(() => venues.id),
    address: text("address").notNull().default(""),
    guestCount: integer("guest_count"),
    servingsCount: integer("servings_count"),
    clientId: uuid("client_id").references(() => clients.id),
    // The lead this event was made from (leads.event_id points back); null
    // for an event made without a lead (New event, an import, internal).
    leadId: uuid("lead_id").references((): AnyPgColumn => leads.id),
    pocContactId: uuid("poc_contact_id").references(() => clientContacts.id),
    assignedSalespersonId: uuid("assigned_salesperson_id"),
    productionLeadId: uuid("production_lead_id"),
    assistantLeadIds: jsonb("assistant_lead_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    dressCode: text("dress_code").notNull().default(""),
    // Staffing › Schedule's sheet: an internal shift with no client
    // (a prep day), the phases as free-text lines ("7AM–10AM Early load-in") and
    // the staffing notes.
    internal: boolean("internal").notNull().default(false),
    // "Show on Marketing › Events", and the event's current poster:
    // one of its file attachments (attachments.id; no key, because attachments
    // point at their record by (record_type, record_id) without one either).
    // The Menu and Pull List cards' tabs added or removed by hand
    // (shared/event-tabs.ts); a tab not named follows the event.
    cardTabs: jsonb("card_tabs").$type<EventTabChoices>().notNull().default({}),
    marketing: boolean("marketing").notNull().default(false),
    posterAttachmentId: uuid("poster_attachment_id"),
    // Guest restrictions: tags picked from the Settings lists `allergen` and
    // `dietary_tag` (by label, as a recipe's are), one line for the kitchen, and
    // who confirmed that the client reported none. restrictions_saved_at is their
    // last save, apart from the event's own updated_at.
    guestAllergies: jsonb("guest_allergies").$type<string[]>().notNull().default([]),
    guestDietary: jsonb("guest_dietary").$type<string[]>().notNull().default([]),
    restrictionsDetail: text("restrictions_detail").notNull().default(""),
    noRestrictionsAt: timestamptz("no_restrictions_at"),
    noRestrictionsBy: uuid("no_restrictions_by"),
    restrictionsSavedAt: timestamptz("restrictions_saved_at"),
    staffingPhases: jsonb("staffing_phases").$type<string[]>().notNull().default([]),
    staffingNotes: text("staffing_notes").notNull().default(""),
    // A free-text note beside the start and end times, e.g. "guests 6:30, band
    // until 11" (C). The times themselves stay real times.
    timeNote: text("time_note").notNull().default(""),
    // Venue arrival time on the event date.
    arrivesAt: timestamptz("arrives_at"),
    // Not read or written: the event's notes are rows of notes_docs. Holds the
    // text they were made from.
    eventNotes: jsonb("event_notes").$type<JSONContent>(),
    status: text("status", { enum: eventStatuses })
      .notNull()
      .default("preparation"),
    // When the client signed the event's first DocuSign contract. Set only
    // by recording that contract, never by a status change.
    bookedAt: timestamptz("booked_at"),
    // Whether the people assigned on it are asked for their hours once it has
    // ended. Off for the events that had ended before the app asked anyone.
    asksHours: boolean("asks_hours").notNull().default(true),
    planningStaleAt: timestamptz("planning_stale_at"),
    rentalRequests: jsonb("rental_requests").$type<RentalRequestSettings[]>().notNull().default([]),
    // How the event started (leadChannels): "app" or "import" for one made
    // without a lead, else its lead's channel. The other columns from here to
    // merged_by held the lead's details while a lead and its event were one
    // record; leads has them now and nothing reads or writes these (date_tbd,
    // payment_method and budget_cents aside: date_tbd and payment_method are
    // the event's own).
    receivedAt: timestamptz("received_at").notNull().defaultNow(),
    channel: text("channel", { enum: leadChannels }).notNull().default("manual"),
    source: text("source").notNull().default(""),
    sourceLeadId: text("source_lead_id").notNull().default(""),
    sourceLeadUrl: text("source_lead_url").notNull().default(""),
    purchased: boolean("purchased").notNull().default(false),
    contactName: text("contact_name").notNull().default(""),
    contactEmail: text("contact_email").notNull().default(""),
    contactPhone: text("contact_phone").notNull().default(""),
    // Digits only, for search and duplicate matching.
    contactPhoneDigits: text("contact_phone_digits").notNull().default(""),
    // No event date given yet (its lead had none): starts_at holds a stand-in
    // date and the event reads "No date yet" until one is given.
    dateTbd: boolean("date_tbd").notNull().default(false),
    notes: jsonb("notes").$type<JSONContent>(),
    // The budget as typed or as the source gave it ("$3–5k"); "" when
    // none. budget_cents is the number it replaced, copied into budget by
    // migration 0116 and no longer read or written; a later release drops it.
    budget: text("budget").notNull().default(""),
    budgetCents: moneyCents("budget_cents"),
    // How the client means to pay, picked when the record moves to
    // Closing (optional). Pre-selects the method when a payment is recorded.
    paymentMethod: text("payment_method", { enum: paymentMethods }),
    message: text("message").notNull().default(""),
    // The lead's social handle (bare, no "@") for a lead from
    // Instagram, Facebook, TikTok or LinkedIn; "" otherwise.
    socialHandle: text("social_handle").notNull().default(""),
    rawPayload: jsonb("raw_payload"),
    lostReason: text("lost_reason").notNull().default(""),
    firstRespondedAt: timestamptz("first_responded_at"),
    // Set when this record was merged into another. The merged one is
    // archived but kept, with its source record and raw payload.
    mergedIntoEventId: uuid("merged_into_event_id").references((): AnyPgColumn => events.id),
    mergedAt: timestamptz("merged_at"),
    mergedBy: uuid("merged_by"),
  },
  (table) => [
    index("events_starts_at_idx").on(table.startsAt),
    index("events_marketing_idx").on(table.startsAt).where(sql`${table.marketing} and ${table.archivedAt} is null`),
    index("events_received_at_idx").on(table.receivedAt),
    index("events_status_idx").on(table.status),
    index("events_source_idx").on(table.source, table.sourceLeadId),
    index("events_contact_email_lower_idx").on(sql`lower(${table.contactEmail})`),
    index("events_contact_phone_idx").on(table.contactPhoneDigits),
    trigram("events_contact_name_trgm_idx", table.contactName),
    oneOf("events_channel_check", table.channel, leadChannels),
    index("events_client_idx").on(table.clientId),
    uniqueIndex("events_lead_idx").on(table.leadId).where(sql`${table.leadId} is not null`),
    index("events_venue_idx").on(table.venueId),
    index("events_salesperson_idx").on(table.assignedSalespersonId),
    trigram("events_title_trgm_idx", table.title),
    oneOf("events_status_check", table.status, eventStatuses),
    // "None reported" is never set while the event has tags.
    check("events_no_restrictions_check",
      sql`${table.noRestrictionsAt} is null or (${table.guestAllergies} = '[]'::jsonb and ${table.guestDietary} = '[]'::jsonb)`),
    oneOf("events_payment_method_check", table.paymentMethod, paymentMethods),
  ],
).enableRLS();
// An event's salespeople, in order. The first is the lead
// salesperson, mirrored in events.assigned_salesperson_id (kept readable for
// one release); migration 0183's events_sync_salespeople trigger keeps a row
// written only through that column in step (one entry).
export const eventSalespeople = pgTable(
  "event_salespeople",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    userId: uuid("user_id").notNull(),
    position: integer("position").notNull().default(0),
  },
  (table) => [
    uniqueIndex("event_salespeople_event_user_idx").on(table.eventId, table.userId),
    index("event_salespeople_user_idx").on(table.userId),
  ],
).enableRLS();
// Areas used for this event's layouts: copied from the venue, or added per event.
export const eventAreas = pgTable(
  "event_areas",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("event_areas_event_idx").on(table.eventId)],
).enableRLS();
// The event's staff roster: shifts on the pull/load day, the setup day
// and the event day, each with its own times and activities.
export const eventShifts = pgTable(
  "event_shifts",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    kind: text("kind", { enum: shiftKinds }).notNull(),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at").notNull(),
    activities: text("activities").notNull().default(""),
  },
  (table) => [
    index("event_shifts_event_idx").on(table.eventId),
    oneOf("event_shifts_kind_check", table.kind, shiftKinds),
    check("event_shifts_ends_after_start", sql`${table.endsAt} > ${table.startsAt}`),
  ],
).enableRLS();
// A staffing slot on a shift: a position, open until someone is assigned to it.
export const eventStaffSlots = pgTable(
  "event_staff_slots",
  {
    ...baseColumns(),
    shiftId: uuid("shift_id")
      .notNull()
      .references(() => eventShifts.id),
    position: text("position").notNull(),
    department: text("department", { enum: departments }).notNull(),
    assigneeId: uuid("assignee_id").references(() => users.id),
    sortOrder: integer("sort_order").notNull().default(0),
    proposalId: uuid("proposal_id").references(() => proposals.id),
    proposalSlotKey: text("proposal_slot_key"),
    // A free-text person when no user fills the role ("Ian or John"),
    // and a free-text time ("7AM–3PM"); empty uses the shift's times.
    personName: text("person_name").notNull().default(""),
    timeText: text("time_text").notNull().default(""),
    // A side note on the position ("lead server", "float"), shown
    // under the role; empty: none.
    note: text("note").notNull().default(""),
    // What the person on the role was last told (null: nobody). The
    // schedule notice sweep compares it with the role now and tells each person
    // once their roles have been quiet for 10 minutes.
    notifiedAssigneeId: uuid("notified_assignee_id").references(() => users.id),
    notifiedDetail: jsonb("notified_detail").$type<{ date: string; position: string; time: string; eventTitle: string }>(),
  },
  (table) => [
    index("event_staff_slots_shift_idx").on(table.shiftId),
    index("event_staff_slots_notified_idx").on(table.notifiedAssigneeId),
    index("event_staff_slots_assignee_idx").on(table.assigneeId),
    uniqueIndex("event_staff_slots_proposal_key_idx")
      .on(table.proposalId, table.proposalSlotKey)
      .where(sql`${table.proposalSlotKey} is not null and ${table.archivedAt} is null`),
    oneOf("event_staff_slots_department_check", table.department, departments),
  ],
).enableRLS();
// The event timeline and production schedule: time ranges on any day the
// event involves, each with an activity, who does it (a staff member, a role, or an
// outside vendor) and where (an event area, by name). proposal_id and source_key
// record the mapped proposal line an entry came from, so the line is suggested once.
export const eventTimelineEntries = pgTable(
  "event_timeline_entries",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    kind: text("kind", { enum: timelineKinds }).notNull(),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at").notNull(),
    activity: text("activity").notNull(),
    whoType: text("who_type", { enum: timelineWhoKinds }),
    whoUserId: uuid("who_user_id").references(() => users.id),
    whoRole: text("who_role"),
    whoVendorId: uuid("who_vendor_id").references(() => vendors.id),
    areaName: text("area_name").notNull().default(""),
    // The BEO editor's "Who / notes" free text.
    notes: text("notes").notNull().default(""),
    proposalId: uuid("proposal_id").references(() => proposals.id),
    sourceKey: text("source_key"),
  },
  (table) => [
    index("event_timeline_entries_event_idx").on(table.eventId, table.startsAt),
    uniqueIndex("event_timeline_entries_source_idx")
      .on(table.proposalId, table.sourceKey)
      .where(sql`${table.sourceKey} is not null and ${table.archivedAt} is null`),
    oneOf("event_timeline_entries_kind_check", table.kind, timelineKinds),
    oneOf("event_timeline_entries_who_type_check", table.whoType, timelineWhoKinds),
    check("event_timeline_entries_ends_after_start", sql`${table.endsAt} > ${table.startsAt}`),
    // Exactly the one column its who_type names is set.
    check(
      "event_timeline_entries_who_check",
      sql`(${table.whoType} is null and ${table.whoUserId} is null and ${table.whoRole} is null and ${table.whoVendorId} is null)
        or (${table.whoType} = 'staff' and ${table.whoUserId} is not null and ${table.whoRole} is null and ${table.whoVendorId} is null)
        or (${table.whoType} = 'role' and ${table.whoRole} is not null and ${table.whoUserId} is null and ${table.whoVendorId} is null)
        or (${table.whoType} = 'vendor' and ${table.whoVendorId} is not null and ${table.whoUserId} is null and ${table.whoRole} is null)`,
    ),
  ],
).enableRLS();
// Status history: one row per status change of an event: who
// (created_by; null for the system), when (created_at), from and to, and why.
export const eventStatusHistory = pgTable(
  "event_status_history",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    // null for the status the event was created with.
    fromStatus: text("from_status", { enum: eventStatuses }),
    toStatus: text("to_status", { enum: eventStatuses }).notNull(),
    reason: text("reason").notNull().default(""),
    // false when the system moved the event along the forward chain.
    manual: boolean("manual").notNull().default(true),
  },
  (table) => [
    index("event_status_history_event_idx").on(table.eventId),
    oneOf("event_status_history_from_status_check", table.fromStatus, eventStatuses),
    oneOf("event_status_history_to_status_check", table.toStatus, eventStatuses),
  ],
).enableRLS();
// Start planning. One row per event once planning has started, and one
// row per step with where it stands. Each step runs as its own job.
export const eventPlanning = pgTable("event_planning", {
  ...baseColumns(),
  eventId: uuid("event_id")
    .notNull()
    .unique()
    .references(() => events.id),
  startedAt: timestamptz("started_at").notNull().defaultNow(),
  startedBy: uuid("started_by"),
}).enableRLS();
export const eventPlanningSteps = pgTable(
  "event_planning_steps",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    step: text("step", { enum: planningSteps }).notNull(),
    status: text("status", { enum: planningStepStatuses })
      .notNull()
      .default("pending"),
    detail: text("detail").notNull().default(""),
    completedAt: timestamptz("completed_at"),
  },
  (table) => [
    uniqueIndex("event_planning_steps_event_step_idx").on(table.eventId, table.step),
    oneOf("event_planning_steps_step_check", table.step, planningSteps),
    oneOf("event_planning_steps_status_check", table.status, planningStepStatuses),
  ],
).enableRLS();
export const planningOutputKinds = ["pull_list", "requirements", "order_list", "kitchen_menu", "beo", "truck_log"] as const;
export const eventPlanningOutputs = pgTable("event_planning_outputs", {
  ...baseColumns(),
  eventId: uuid("event_id").notNull().references(() => events.id),
  kind: text("kind", { enum: planningOutputKinds }).notNull(),
  cause: text("cause").notNull(),
  before: jsonb("before").$type<Record<string, string>>().notNull().default({}),
  staleAt: timestamptz("stale_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("event_planning_outputs_event_kind_idx").on(table.eventId, table.kind),
  oneOf("event_planning_outputs_kind_check", table.kind, planningOutputKinds),
]).enableRLS();
export const trucks = pgTable("trucks", {
  ...baseColumns(),
  name: text("name").notNull().unique(),
  status: text("status", { enum: truckStatuses }).notNull().default("available"),
}, (table) => [oneOf("trucks_status_check", table.status, truckStatuses)]).enableRLS();
export const truckAssignments = pgTable("truck_assignments", {
  ...baseColumns(),
  truckId: uuid("truck_id").notNull().references(() => trucks.id),
  eventId: uuid("event_id").notNull().references(() => events.id),
  departsAt: timestamptz("departs_at").notNull(),
  returnsAt: timestamptz("returns_at").notNull(),
  driverId: uuid("driver_id").references(() => users.id),
  loaderIds: jsonb("loader_ids").$type<string[]>().notNull().default([]),
  loadTaskId: uuid("load_task_id").references(() => tasks.id),
  conflictAcknowledgedAt: timestamptz("conflict_acknowledged_at"),
  conflictMessage: text("conflict_message"),
}, (table) => [
  index("truck_assignments_truck_window_idx").on(table.truckId, table.departsAt, table.returnsAt),
  index("truck_assignments_event_idx").on(table.eventId),
  check("truck_assignments_window_check", sql`${table.returnsAt} > ${table.departsAt}`),
]).enableRLS();
// Readiness answers and dismissals remain attached to an event until the source
// situation changes. A changed signature reopens the question.
export const readinessResponses = pgTable("readiness_responses", {
  ...baseColumns(),
  eventId: uuid("event_id").notNull(),
  checkKey: text("check_key").notNull(),
  signature: text("signature").notNull(),
  state: text("state", { enum: ["answered", "dismissed"] }).notNull(),
  response: text("response").notNull().default(""),
  respondedBy: uuid("responded_by").notNull(),
  respondedAt: timestamptz("responded_at").notNull(),
}, (table) => [
  uniqueIndex("readiness_responses_event_key_idx").on(table.eventId, table.checkKey),
  oneOf("readiness_responses_state_check", table.state, ["answered", "dismissed"]),
]).enableRLS();
// Questions asked by people alongside automatically generated checks.
export const readinessQuestions = pgTable("readiness_questions", {
  ...baseColumns(),
  eventId: uuid("event_id").notNull(),
  question: text("question").notNull(),
  dueAt: timestamptz("due_at"),
}, (table) => [index("readiness_questions_event_idx").on(table.eventId)]).enableRLS();
// The pull list: one per event, with a scheduled pull time.
// Its lines sit on three lists (Rental, Bar, Misc), each with its own pullers
// (pull_list_pullers); the schedule stays one per event.
export const pullLists = pgTable("pull_lists", {
  ...baseColumns(),
  eventId: uuid("event_id")
    .notNull()
    .unique()
    .references(() => events.id),
  scheduledAt: timestamptz("scheduled_at"),
  generatedAt: timestamptz("generated_at"),
  // The Subitem the Admin picked for an associated Item set to "Each
  // event picks", by the Item's name in lower case -> Master Inventory item id.
  // Kept through regenerations.
  subitemPicks: jsonb("subitem_picks").$type<Record<string, string>>().notNull().default({}),
}).enableRLS();
// The sections one of the event's pull lists is split into, named for what the
// items are for ("Decor"), in order. Each belongs to one list, where its name is
// used once, whatever the case. Rows go with their pull list.
export const pullListGroups = pgTable(
  "pull_list_groups",
  {
    ...baseColumns(),
    pullListId: uuid("pull_list_id")
      .notNull()
      .references(() => pullLists.id, { onDelete: "cascade" }),
    list: text("list").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
  },
  (table) => [
    uniqueIndex("pull_list_groups_name_idx").on(table.pullListId, table.list, sql`lower(${table.name})`),
    oneOf("pull_list_groups_list_check", table.list, pullListKeys),
  ],
).enableRLS();
// A line is a catalog item or, for something not in the catalog, a name. A null
// quantity is TBD. source_key ties a generated line to the proposal line it came
// from; hand-made lines have none. An archived row is a line someone removed: it
// stays so regenerating doesn't bring it back (the audit log has who and when).
export const pullListLines = pgTable(
  "pull_list_lines",
  {
    ...baseColumns(),
    pullListId: uuid("pull_list_id")
      .notNull()
      .references(() => pullLists.id),
    truckId: uuid("truck_id").references(() => trucks.id),
    // Which of the event's pull lists the line is on (rental, bar or
    // misc; shared/pull-list.ts pullListKeys). The column kept its old name from
    // the groups the lists replaced.
    list: text("line_group").notNull(),
    itemId: uuid("item_id").references(() => masterInventoryItems.id),
    // The Bar Pull List also takes Bar Inventory items.
    barItemId: uuid("bar_item_id").references(() => barInventoryItems.id),
    name: text("name").notNull().default(""),
    // Where the item is stored.
    sectionId: uuid("section_id").references(() => inventoryLocations.id),
    // The section of the list it is in (pull_list_groups); null is none, and a
    // removed section leaves its lines without one.
    groupId: uuid("group_id").references(() => pullListGroups.id, { onDelete: "set null" }),
    // Its place among the lines of its section, or of the lines without one.
    // Lines with the same place are in order of name, so a list nobody has
    // arranged is alphabetical.
    position: integer("position").notNull().default(0),
    quantity: quantity("quantity"),
    notes: text("notes").notNull().default(""),
    // Where the line is unloaded on site (buffet, bar, kitchen…).
    unload: text("unload").notNull().default(""),
    status: text("status", { enum: pullStatuses }).notNull().default("to_pull"),
    setupDay: boolean("setup_day").notNull().default(false),
    sourceKey: text("source_key"),
    // Changed by hand since it was generated.
    edited: boolean("edited").notNull().default(false),
    statusBy: uuid("status_by"),
    statusAt: timestamptz("status_at"),
  },
  (table) => [
    index("pull_list_lines_list_idx").on(table.pullListId),
    index("pull_list_lines_group_idx").on(table.groupId),
    uniqueIndex("pull_list_lines_source_idx")
      .on(table.pullListId, table.sourceKey)
      .where(sql`${table.sourceKey} is not null`),
    oneOf("pull_list_lines_status_check", table.status, pullStatuses),
    oneOf("pull_list_lines_list_check", table.list, pullListKeys),
    check("pull_list_lines_one_item_check", sql`${table.itemId} is null or ${table.barItemId} is null`),
    check(
      "pull_list_lines_quantity_check",
      sql`${table.quantity} is null or ${table.quantity} >= 0`,
    ),
  ],
).enableRLS();
// Who pulls each of the event's pull lists (Rental, Bar, Misc).
// Rows go with their pull list or user.
export const pullListPullers = pgTable(
  "pull_list_pullers",
  {
    ...baseColumns(),
    pullListId: uuid("pull_list_id")
      .notNull()
      .references(() => pullLists.id, { onDelete: "cascade" }),
    list: text("list").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("pull_list_pullers_line_idx").on(table.pullListId, table.list, table.userId),
    oneOf("pull_list_pullers_list_check", table.list, pullListKeys),
  ],
).enableRLS();
// An event's own choice to show or hide one of its cards, for
// everyone who opens it. A card with no row follows the Settings default.
export const eventCardChoices = pgTable(
  "event_card_choices",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    cardId: text("card_id").notNull(),
    shown: boolean("shown").notNull(),
  },
  (table) => [uniqueIndex("event_card_choices_card_idx").on(table.eventId, table.cardId)],
).enableRLS();
// An event's Drinks tab: the drink packages it picked (with this
// event's own quantity changes and removed items) and items added just for it.
// The event's linked inventory items (a hidden event field): Master
// Inventory rental items with a quantity, an own unit price (null: the item's
// rental price) and a client note, in order. The proposal's Rentals come from
// it. Associated lines record what the sync last set and the menu
// items or drinks that brought them, so a hand change is kept.
export const eventInventoryLinks = pgTable(
  "event_inventory_links",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    itemId: uuid("item_id")
      .notNull()
      .references(() => masterInventoryItems.id),
    quantity: quantity("quantity").notNull(),
    unitPriceCents: moneyCents("unit_price_cents"),
    note: text("note").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    source: text("source", { enum: linkedInventorySources }).notNull().default("manual"),
    generatedQuantity: quantity("generated_quantity"),
    associatedFrom: jsonb("associated_from").$type<string[]>().notNull().default([]),
  },
  (table) => [
    uniqueIndex("event_inventory_links_item_idx").on(table.eventId, table.itemId).where(sql`${table.archivedAt} is null`),
    oneOf("event_inventory_links_source_check", table.source, linkedInventorySources),
    check("event_inventory_links_quantity_positive", sql`${table.quantity} > 0`),
  ],
).enableRLS();
export const eventDrinks = pgTable(
  "event_drinks",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    value: jsonb("value").$type<StoredEventDrinks>().notNull().default({ packages: [], extras: [] }),
  },
  (table) => [uniqueIndex("event_drinks_event_idx").on(table.eventId)],
).enableRLS();
// Post-event closeout: one per event, with what came back of each pull
// line. The stock movements it created link to the event.
export const eventCloseouts = pgTable("event_closeouts", {
  ...baseColumns(),
  eventId: uuid("event_id")
    .notNull()
    .unique()
    .references(() => events.id),
  notes: text("notes").notNull().default(""),
  // Sub-rented items returned to their vendors, with the final notes for each.
  subRentals: jsonb("sub_rentals")
    .$type<{ vendorId: string; notes: string }[]>()
    .notNull()
    .default([]),
}).enableRLS();
export const closeoutLines = pgTable(
  "closeout_lines",
  {
    ...baseColumns(),
    closeoutId: uuid("closeout_id")
      .notNull()
      .references(() => eventCloseouts.id),
    pullLineId: uuid("pull_line_id")
      .notNull()
      .references(() => pullListLines.id),
    itemId: uuid("item_id").references(() => masterInventoryItems.id),
    name: text("name").notNull().default(""),
    pulled: quantity("pulled").notNull().default(0),
    returned: quantity("returned").notNull().default(0),
    damaged: quantity("damaged").notNull().default(0),
    missing: quantity("missing").notNull().default(0),
    used: quantity("used").notNull().default(0),
    leftover: quantity("leftover").notNull().default(0),
  },
  (table) => [
    uniqueIndex("closeout_lines_closeout_line_idx").on(table.closeoutId, table.pullLineId),
  ],
).enableRLS();
// What a Finished event made and cost, for the Financials card. One row per
// event once someone types its revenue or marks its costs complete; null revenue
// means the card shows the invoice's (or the proposal's) total. `costs_complete`
// is someone saying every cost is in: reports count the event's profit only then.
export const eventFinancials = pgTable(
  "event_financials",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .unique()
      .references(() => events.id),
    revenueCents: moneyCents("revenue_cents"),
    costsComplete: boolean("costs_complete").notNull().default(false),
  },
  (table) => [check("event_financials_revenue_not_negative", sql`${table.revenueCents} >= 0`)],
).enableRLS();
// The event's cost lines, in the order they were added. The category is its
// label (the Cost categories list), kept when the category is removed.
export const eventCostLines = pgTable(
  "event_cost_lines",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    category: text("category").notNull().default(""),
    note: text("note").notNull().default(""),
    amountCents: moneyCents("amount_cents").notNull().default(0),
  },
  (table) => [
    index("event_cost_lines_event_idx").on(table.eventId, table.createdAt),
    check("event_cost_lines_amount_not_negative", sql`${table.amountCents} >= 0`),
  ],
).enableRLS();
// Per-user Google Calendar sync. One connection per user: the
// refresh token encrypted with AES-GCM (worker/google/crypto.ts) and the
// "Flowbase events" calendar the app created in their account. Disconnecting
// archives the row and deletes the token. The user's own Google events are
// never stored.
export const googleCalendarConnections = pgTable(
  "google_calendar_connections",
  {
    ...baseColumns(),
    // No foreign keys to users or events here: other code and tests truncate
    // those tables without this one.
    userId: uuid("user_id").notNull(),
    refreshTokenCipher: text("refresh_token_cipher"),
    calendarId: text("calendar_id"),
    // The name the calendar was last given, so a new CRM name renames it once.
    calendarName: text("calendar_name"),
    // Set when Google refused the refresh token: the user must reconnect.
    needsReconnectAt: timestamptz("needs_reconnect_at"),
    lastSyncedAt: timestamptz("last_synced_at"),
  },
  (table) => [
    uniqueIndex("google_calendar_connections_user_idx")
      .on(table.userId)
      .where(sql`${table.archivedAt} is null`),
  ],
).enableRLS();
// OAuth states the Google Calendar callback has spent: a state works
// once, so a replayed callback links nothing. Rows past their expiry are
// deleted by the next callback.
export const googleOauthStates = pgTable(
  "google_oauth_states",
  {
    ...baseColumns(),
    nonce: text("nonce").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
  },
  (table) => [uniqueIndex("google_oauth_states_nonce_idx").on(table.nonce)],
).enableRLS();
// The Google event each Flowbase event was copied to, per user, and a
// fingerprint of what was sent, so unchanged events aren't sent again.
export const googleCalendarEventLinks = pgTable(
  "google_calendar_event_links",
  {
    ...baseColumns(),
    connectionId: uuid("connection_id").notNull().references(() => googleCalendarConnections.id),
    eventId: uuid("event_id").notNull(),
    googleEventId: text("google_event_id").notNull(),
    fingerprint: text("fingerprint").notNull(),
  },
  (table) => [
    uniqueIndex("google_calendar_event_links_event_idx")
      .on(table.connectionId, table.eventId)
      .where(sql`${table.archivedAt} is null`),
  ],
).enableRLS();
// Calendar default views: a person's own saved filters (userId) or
// the Admin's default for a role (role), one each. A person's own view wins.
// No foreign key on userId, as with saved task and sales views.
export const calendarViews = pgTable(
  "calendar_views",
  {
    ...baseColumns(),
    userId: uuid("user_id"),
    role: text("role", { enum: roles }),
    filter: jsonb("filter").$type<CalendarFilter>().notNull(),
  },
  (table) => [
    check("calendar_views_owner_check", sql`num_nonnulls(${table.userId}, ${table.role}) = 1`),
    oneOf("calendar_views_role_check", table.role, roles),
    uniqueIndex("calendar_views_user_idx").on(table.userId).where(sql`${table.archivedAt} is null and ${table.userId} is not null`),
    uniqueIndex("calendar_views_role_idx").on(table.role).where(sql`${table.archivedAt} is null and ${table.role} is not null`),
  ],
).enableRLS();
// Canva designs: saved Canva links (no Canva sign-in)
// with a title, the Marketing tab they belong to, an optional event and an
// optional preview picture, stored inline (a small data: URL, like the logo).
export const canvaDesigns = pgTable(
  "canva_designs",
  {
    ...baseColumns(),
    title: text("title").notNull(),
    url: text("url").notNull(),
    tab: text("tab", { enum: designTabs }).notNull().default("overview"),
    eventId: uuid("event_id").references(() => events.id),
    preview: text("preview"),
  },
  (table) => [
    oneOf("canva_designs_tab_check", table.tab, designTabs),
    index("canva_designs_tab_idx").on(table.tab).where(sql`${table.archivedAt} is null`),
    index("canva_designs_event_idx").on(table.eventId).where(sql`${table.archivedAt} is null`),
  ],
).enableRLS();
// Marketing › Orders: UPS orders for prints, signs and
// merch, typed by hand (no UPS API). Who picks it up is a user; the event is
// an optional tag; the cost is optional.
export const marketingOrders = pgTable(
  "marketing_orders",
  {
    ...baseColumns(),
    title: text("title").notNull(),
    placed: boolean("placed").notNull().default(false),
    placedOn: date("placed_on", { mode: "string" }),
    orderedFrom: text("ordered_from").notNull().default(""),
    trackingNumber: text("tracking_number").notNull().default(""),
    status: text("status", { enum: marketingOrderStatuses }).notNull().default("not_placed"),
    pickupById: uuid("pickup_by_id").references(() => users.id),
    pickupDate: date("pickup_date", { mode: "string" }),
    eventId: uuid("event_id").references(() => events.id),
    costCents: moneyCents("cost_cents"),
    notes: text("notes").notNull().default(""),
  },
  (table) => [
    oneOf("marketing_orders_status_check", table.status, marketingOrderStatuses),
    index("marketing_orders_status_idx").on(table.status).where(sql`${table.archivedAt} is null`),
    index("marketing_orders_pickup_idx").on(table.pickupById).where(sql`${table.archivedAt} is null`),
    index("marketing_orders_event_idx").on(table.eventId).where(sql`${table.archivedAt} is null`),
  ],
).enableRLS();
