// Leads, the lead collector and lead duplicates.
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { pipelineStatuses } from "../../../shared/pipeline";
import { leadChannels, leadWarningKinds } from "../../../shared/leads";
import { type JSONContent } from "@tiptap/core";
import { baseColumns, moneyCents, oneOf, timestamptz } from "../conventions";
import { trigram } from "./common";
import { jobs } from "./platform";
import { clients } from "./sales";

// Raw payloads pushed by outside systems. One row per source record;
// processing happens in the job named by job_id.
export const ingestReceipts = pgTable(
  "ingest_receipts",
  {
    ...baseColumns(),
    source: text("source").notNull(),
    sourceRecordId: text("source_record_id").notNull(),
    body: text("body").notNull(),
    jobId: uuid("job_id").references(() => jobs.id),
    processedAt: timestamptz("processed_at"),
  },
  (table) => [
    uniqueIndex("ingest_receipts_source_record_idx").on(
      table.source,
      table.sourceRecordId,
    ),
  ],
).enableRLS();
// A lead: who inquired and what they asked for, worked through the sales
// statuses and holding the proposals. Its event (the job) is made when it
// reaches Closing or Closed; event_id points at it and events.lead_id points
// back, one to one.
export const leadStatuses = pipelineStatuses;
export const leads = pgTable(
  "leads",
  {
    ...baseColumns(),
    receivedAt: timestamptz("received_at").notNull().defaultNow(),
    // How it started (leadChannels). "app" is a lead made for a record that
    // was added in the app; like "import" it is never flagged Needs review.
    channel: text("channel", { enum: leadChannels }).notNull().default("manual"),
    source: text("source").notNull().default(""),
    sourceLeadId: text("source_lead_id").notNull().default(""),
    sourceLeadUrl: text("source_lead_url").notNull().default(""),
    purchased: boolean("purchased").notNull().default(false),
    // The person who inquired.
    name: text("name").notNull().default(""),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    // Digits only, for search and duplicate matching.
    phoneDigits: text("phone_digits").notNull().default(""),
    company: text("company").notNull().default(""),
    // What they asked for. No event date yet: event_date is null. Times are
    // New York wall-clock times ("HH:mm"); null when none was given.
    eventName: text("event_name").notNull().default(""),
    eventType: text("event_type").notNull().default(""),
    eventDate: date("event_date", { mode: "string" }),
    startTime: text("start_time"),
    endTime: text("end_time"),
    guestCount: integer("guest_count"),
    location: text("location").notNull().default(""),
    // The venue picked for the proposal (venues.id) and the client's point of
    // contact (client_contacts.id). Plain ids, like a task's links.
    venueId: uuid("venue_id"),
    pocContactId: uuid("poc_contact_id"),
    // The budget as typed or as the source gave it ("$3–5k"); "" when none.
    budget: text("budget").notNull().default(""),
    message: text("message").notNull().default(""),
    // How the food is served, from the event's Food service style list. The
    // event takes it when it is made, and holds it from then on.
    foodServiceStyle: text("food_service_style").notNull().default(""),
    // Their social handle (bare, no "@") for a lead from Instagram, Facebook,
    // TikTok or LinkedIn; "" otherwise.
    socialHandle: text("social_handle").notNull().default(""),
    // Not read or written: the lead's notes are rows of notes_docs. Holds the
    // text they were made from.
    notes: jsonb("notes").$type<JSONContent>(),
    rawPayload: jsonb("raw_payload"),
    status: text("status", { enum: leadStatuses }).notNull().default("inquiry"),
    // What was entered when it was lost, kept when it is reopened: a value of the
    // Lost reasons list, who it went to, what they had to spend, and a note.
    // Each may be empty.
    lostCategory: text("lost_category").notNull().default(""),
    lostCompetitor: text("lost_competitor").notNull().default(""),
    lostBudgetCents: moneyCents("lost_budget_cents"),
    lostReason: text("lost_reason").notNull().default(""),
    firstRespondedAt: timestamptz("first_responded_at"),
    // The lead salesperson: the first of lead_salespeople, which the
    // leads_sync_salespeople trigger keeps in step with this column.
    assignedSalespersonId: uuid("assigned_salesperson_id"),
    clientId: uuid("client_id").references(() => clients.id),
    // The lead's event, null until one is made. A plain id (events.lead_id
    // carries the foreign key), unique among leads.
    eventId: uuid("event_id"),
    // Set when this lead was merged into another. The merged lead is
    // archived but kept, with its source record and raw payload.
    mergedIntoLeadId: uuid("merged_into_lead_id").references((): AnyPgColumn => leads.id),
    mergedAt: timestamptz("merged_at"),
    mergedBy: uuid("merged_by"),
    // When an inquiry came in from outside that New Inquiry Received hasn't told
    // anyone about yet; null once it has, and for every other lead.
    noticeWaitingSince: timestamptz("notice_waiting_since"),
  },
  (table) => [
    index("leads_received_at_idx").on(table.receivedAt),
    index("leads_status_idx").on(table.status),
    index("leads_salesperson_idx").on(table.assignedSalespersonId),
    index("leads_source_idx").on(table.source, table.sourceLeadId),
    index("leads_email_lower_idx").on(sql`lower(${table.email})`),
    index("leads_phone_idx").on(table.phoneDigits),
    index("leads_client_idx").on(table.clientId),
    index("leads_notice_waiting_idx").on(table.noticeWaitingSince).where(sql`${table.noticeWaitingSince} is not null`),
    uniqueIndex("leads_event_idx").on(table.eventId).where(sql`${table.eventId} is not null`),
    trigram("leads_name_trgm_idx", table.name),
    trigram("leads_event_name_trgm_idx", table.eventName),
    oneOf("leads_channel_check", table.channel, leadChannels),
    oneOf("leads_status_check", table.status, leadStatuses),
    check("leads_lost_budget_not_negative", sql`${table.lostBudgetCents} >= 0`),
  ],
).enableRLS();
// A lead's salespeople, in order. The first is the lead salesperson,
// mirrored in leads.assigned_salesperson_id.
export const leadSalespeople = pgTable(
  "lead_salespeople",
  {
    ...baseColumns(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id),
    userId: uuid("user_id").notNull(),
    position: integer("position").notNull().default(0),
  },
  (table) => [
    uniqueIndex("lead_salespeople_lead_user_idx").on(table.leadId, table.userId),
    index("lead_salespeople_user_idx").on(table.userId),
  ],
).enableRLS();
// A lead's status changes: who (created_by; null for the system), when
// (created_at), from and to, and why.
export const leadStatusHistory = pgTable(
  "lead_status_history",
  {
    ...baseColumns(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id),
    // null for the status the lead arrived with.
    fromStatus: text("from_status", { enum: leadStatuses }),
    toStatus: text("to_status", { enum: leadStatuses }).notNull(),
    reason: text("reason").notNull().default(""),
    // false when the system made the change.
    manual: boolean("manual").notNull().default(true),
  },
  (table) => [
    index("lead_status_history_lead_idx").on(table.leadId),
    oneOf("lead_status_history_from_status_check", table.fromStatus, leadStatuses),
    oneOf("lead_status_history_to_status_check", table.toStatus, leadStatuses),
  ],
).enableRLS();
// Lead collector runs: one row per site per run, posted by the collector.
// Collector health and alerts build on these.
export const collectorRunStatuses = [
  "ok",
  "needs_login",
  "blocked",
  "error",
] as const;
export const collectorRuns = pgTable(
  "collector_runs",
  {
    ...baseColumns(),
    runId: uuid("run_id").notNull(),
    site: text("site").notNull(),
    startedAt: timestamptz("started_at").notNull(),
    finishedAt: timestamptz("finished_at").notNull(),
    leadsFound: integer("leads_found").notNull().default(0),
    status: text("status", { enum: collectorRunStatuses }).notNull(),
    message: text("message").notNull().default(""),
  },
  (table) => [
    uniqueIndex("collector_runs_run_site_idx").on(table.runId, table.site),
    index("collector_runs_site_started_idx").on(table.site, table.startedAt),
    oneOf("collector_runs_status_check", table.status, collectorRunStatuses),
  ],
).enableRLS();
export const collectorSites = pgTable(
  "collector_sites",
  {
    ...baseColumns(),
    site: text("site").notNull().unique(),
    noLeadsGapHours: integer("no_leads_gap_hours").notNull().default(48),
    failureThreshold: integer("failure_threshold").notNull().default(3),
    alertState: text("alert_state").notNull().default("ok"),
  },
).enableRLS();
// Possible duplicates: a lead matched to an earlier lead, or to a client,
// by email or phone, or by name and event date. Open until someone merges the
// leads or dismisses the match.
export const leadDuplicateReasons = [
  "email",
  "phone",
  "name_event_date",
] as const;
export const leadDuplicateStatuses = ["open", "merged", "dismissed"] as const;
export const leadDuplicates = pgTable(
  "lead_duplicates",
  {
    ...baseColumns(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id),
    matchedLeadId: uuid("matched_lead_id").references(() => leads.id),
    matchedClientId: uuid("matched_client_id").references(() => clients.id),
    reason: text("reason", { enum: leadDuplicateReasons }).notNull(),
    status: text("status", { enum: leadDuplicateStatuses })
      .notNull()
      .default("open"),
    resolvedAt: timestamptz("resolved_at"),
    resolvedBy: uuid("resolved_by"),
  },
  (table) => [
    index("lead_duplicates_lead_idx").on(table.leadId),
    index("lead_duplicates_matched_lead_idx").on(table.matchedLeadId),
    index("lead_duplicates_status_idx").on(table.status),
    uniqueIndex("lead_duplicates_lead_pair_idx")
      .on(table.leadId, table.matchedLeadId)
      .where(sql`${table.matchedLeadId} is not null`),
    uniqueIndex("lead_duplicates_client_pair_idx")
      .on(table.leadId, table.matchedClientId)
      .where(sql`${table.matchedClientId} is not null`),
    oneOf("lead_duplicates_reason_check", table.reason, leadDuplicateReasons),
    oneOf("lead_duplicates_status_check", table.status, leadDuplicateStatuses),
  ],
).enableRLS();
// Dismissed lead warnings: one row per cause dismissed, for
// everyone; created_by and created_at are who dismissed it and when. Needs
// review's causes are "no_date" and "no_contact"; Possible duplicate's are
// lead_duplicates ids. A Needs review cause that stops being true has its
// dismissal archived (the lead_warning_dismissals_follow_lead trigger on
// leads), so it shows again when it comes back; a new duplicate is a new cause.
export const leadWarningDismissals = pgTable(
  "lead_warning_dismissals",
  {
    ...baseColumns(),
    // No foreign key, so the many tests that truncate leads by name needn't
    // list this table; a lead is never deleted (archived instead).
    leadId: uuid("lead_id").notNull(),
    warning: text("warning", { enum: leadWarningKinds }).notNull(),
    cause: text("cause").notNull(),
  },
  (table) => [
    uniqueIndex("lead_warning_dismissals_live_idx")
      .on(table.leadId, table.warning, table.cause)
      .where(sql`${table.archivedAt} is null`),
    oneOf("lead_warning_dismissals_warning_check", table.warning, leadWarningKinds),
  ],
).enableRLS();
