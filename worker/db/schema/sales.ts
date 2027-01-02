// Clients, venues, proposals, contracts, payments and communications.
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from "drizzle-orm/pg-core";
import { paymentMethods, scheduleKinds } from "../../../shared/payments";
import { pipelineStatuses } from "../../../shared/pipeline";
import { type ProposalMapping } from "../../../shared/proposal-mapping";
import { communicationKinds } from "../../../shared/communications";
import { emailAudiences } from "../../../shared/email-templates";
import { clientEmailKinds, clientEmailStatuses } from "../../../shared/client-emails";
import type { JSONContent } from "@tiptap/core";
import { priceBases, priceCategories } from "../../../shared/pricing";
import { documentTypes, type TemplateContent } from "../../../shared/document-template";
import type { StructuredDocument } from "../../../shared/structured-document";
import type { OptionLines } from "../../../shared/proposal-options";
import { signatureStatuses, type SignatureFields, type SignatureHistory } from "../../../shared/signatures";
import { baseColumns, moneyCents, oneOf, timestamptz } from "../conventions";
import { trigram } from "./common";
import { events } from "./events";
import { leads } from "./leads";
import { attachments } from "./platform";

// Values of enum-like text columns that have no shared name elsewhere; each
// column also gets a oneOf() CHECK constraint.
const clientKinds = ["person", "organization"] as const;
const clientContactRoles = [
  "primary_poc",
  "billing",
  "venue_manager",
  "event_coordinator",
] as const;
const jurisdictions = ["DC", "MD", "VA"] as const;
const venueContactRoles = ["manager", "coordinator"] as const;
// Core records. People columns (assigned salesperson, Production
// Leads) retain stable staff ids, including assignments made before sign-in shipped.
export const clients = pgTable(
  "clients",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    kind: text("kind", { enum: clientKinds }).notNull(),
    assignedSalespersonId: uuid("assigned_salesperson_id"),
    // Not read or written: the client's notes are rows of notes_docs. Holds
    // the text they were made from.
    notes: text("notes").notNull().default(""),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    // Set when a salesperson created a client matching one they can't see.
    possibleDuplicateOfId: uuid("possible_duplicate_of_id").references(
      (): AnyPgColumn => clients.id,
    ),
    // The client in Square's customer directory, once an invoice went out there.
    squareCustomerId: text("square_customer_id"),
  },
  (table) => [
    index("clients_salesperson_idx").on(table.assignedSalespersonId),
    trigram("clients_name_trgm_idx", table.name),
    oneOf("clients_kind_check", table.kind, clientKinds),
  ],
).enableRLS();
// A client's salespeople, in order (as event_salespeople is an event's); the
// first is the lead salesperson, which clients.assigned_salesperson_id mirrors
// for one release. The clients_sync_salespeople trigger keeps a row written
// only through that column in step (one entry).
export const clientSalespeople = pgTable(
  "client_salespeople",
  {
    ...baseColumns(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    userId: uuid("user_id").notNull(),
    position: integer("position").notNull().default(0),
  },
  (table) => [
    uniqueIndex("client_salespeople_client_user_idx").on(table.clientId, table.userId),
    index("client_salespeople_user_idx").on(table.userId),
  ],
).enableRLS();
export const clientContacts = pgTable(
  "client_contacts",
  {
    ...baseColumns(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    name: text("name").notNull(),
    role: text("role", { enum: clientContactRoles }).notNull(),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    // Digits only, for duplicate matching.
    phoneDigits: text("phone_digits").notNull().default(""),
    notes: text("notes").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("client_contacts_client_idx").on(table.clientId),
    index("client_contacts_email_idx").on(table.email),
    index("client_contacts_email_lower_idx").on(sql`lower(${table.email})`),
    index("client_contacts_phone_idx").on(table.phoneDigits),
    trigram("client_contacts_name_trgm_idx", table.name),
    oneOf("client_contacts_role_check", table.role, clientContactRoles),
  ],
).enableRLS();
export const venues = pgTable(
  "venues",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    address: text("address").notNull().default(""),
    // Stored for future tax use.
    jurisdiction: text("jurisdiction", { enum: jurisdictions }),
    loadInNotes: text("load_in_notes").notNull().default(""),
    parkingNotes: text("parking_notes").notNull().default(""),
  },
  (table) => [
    trigram("venues_name_trgm_idx", table.name),
    oneOf("venues_jurisdiction_check", table.jurisdiction, jurisdictions),
  ],
).enableRLS();
export const venueAreas = pgTable(
  "venue_areas",
  {
    ...baseColumns(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("venue_areas_venue_idx").on(table.venueId)],
).enableRLS();
export const venueContacts = pgTable(
  "venue_contacts",
  {
    ...baseColumns(),
    venueId: uuid("venue_id")
      .notNull()
      .references(() => venues.id),
    name: text("name").notNull(),
    role: text("role", { enum: venueContactRoles }).notNull(),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("venue_contacts_venue_idx").on(table.venueId),
    oneOf("venue_contacts_role_check", table.role, venueContactRoles),
  ],
).enableRLS();
// Proposals: one or more per lead; a proposal's status is its lead's.
// current_version_id points at the version marked current; null before the
// first upload. client_id and assigned_salesperson_id follow the lead
// (the proposals_follow_lead and leads_sync_proposals triggers).
export const proposals = pgTable(
  "proposals",
  {
    ...baseColumns(),
    leadId: uuid("lead_id")
      .notNull()
      .references((): AnyPgColumn => leads.id),
    clientId: uuid("client_id").references(() => clients.id),
    title: text("title").notNull(),
    assignedSalespersonId: uuid("assigned_salesperson_id"),
    // Unused: a proposal's notes are notes_docs rows.
    notes: text("notes").notNull().default(""),
    // Unused: a proposal has no status of its own, and Lost's reason is the lead's.
    stage: text("stage", { enum: pipelineStatuses })
      .notNull()
      .default("p_creation"),
    lostReason: text("lost_reason").notNull().default(""),
    currentVersionId: uuid("current_version_id").references(
      (): AnyPgColumn => proposalVersions.id,
    ),
    sentAt: timestamptz("sent_at"),
    sentMethod: text("sent_method"),
    // The lead's Active proposal; at most one live one per lead.
    active: boolean("active").notNull().default(false),
  },
  (table) => [
    index("proposals_lead_idx").on(table.leadId),
    uniqueIndex("proposals_active_lead_idx").on(table.leadId).where(sql`${table.active} and ${table.archivedAt} is null`),
    index("proposals_salesperson_idx").on(table.assignedSalespersonId),
    oneOf("proposals_stage_check", table.stage, pipelineStatuses),
  ],
).enableRLS();
// The statuses proposals had while they had their own: read in the proposal's
// change log, never added to. One row per change: who (created_by; null for
// the system), when (created_at), from and to, and why.
export const proposalStageHistory = pgTable(
  "proposal_stage_history",
  {
    ...baseColumns(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references(() => proposals.id),
    // null for the stage the proposal was created in.
    fromStage: text("from_stage"),
    toStage: text("to_stage").notNull(),
    reason: text("reason").notNull().default(""),
    // false when an action (upload, sending, booking) set the stage.
    manual: boolean("manual").notNull().default(true),
  },
  (table) => [
    index("proposal_stage_history_proposal_idx").on(table.proposalId),
  ],
).enableRLS();
// Structured document templates: the Admin's proposal and BEO
// templates. `draft` is what the builder edits; Publish copies it into a new
// document_template_versions row, which never changes again. One template per
// document type is the default (a partial unique index keeps it to one).
export const documentTemplates = pgTable(
  "document_templates",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    documentType: text("document_type", { enum: documentTypes }).notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    draft: jsonb("draft").$type<TemplateContent>().notNull(),
    liveVersionId: uuid("live_version_id"),
    // A personal proposal template's owner; null for a company template. Only
    // company templates are ever the default, so the index below is one
    // default company template per type.
    ownerId: uuid("owner_id"),
    // The company template whose style a personal one follows: the one it was
    // copied from, else the default when it was started from scratch.
    sourceTemplateId: uuid("source_template_id").references((): AnyPgColumn => documentTemplates.id),
    // The event types (list_values) whose new BEOs start from a company BEO template.
    // A type is on one template at most; one that was deleted since matches nothing.
    eventTypeIds: uuid("event_type_ids").array().notNull().default([]),
  },
  (table) => [
    oneOf("document_templates_document_type_check", table.documentType, documentTypes),
    uniqueIndex("document_templates_default_idx").on(table.documentType).where(sql`${table.isDefault} and ${table.archivedAt} is null`),
    index("document_templates_owner_idx").on(table.ownerId),
    index("document_templates_source_idx").on(table.sourceTemplateId),
    check("document_templates_personal_check", sql`${table.ownerId} is null or (${table.documentType} = 'proposal' and not ${table.isDefault})`),
  ],
).enableRLS();
export const documentTemplateVersions = pgTable(
  "document_template_versions",
  {
    ...baseColumns(),
    templateId: uuid("template_id").notNull().references(() => documentTemplates.id),
    number: integer("number").notNull(),
    content: jsonb("content").$type<TemplateContent>().notNull(),
  },
  (table) => [uniqueIndex("document_template_versions_number_idx").on(table.templateId, table.number)],
).enableRLS();
// Proposal versions (ADR-16): each finalized upload, immutable once ready.
// A version gets its number when its upload completes, so an abandoned upload
// leaves no gap; created_by and completed_at are the uploader and upload time.
export type ProposalFile = {
  key: string;
  fileName: string;
  contentType: string;
  size: number;
};
// A version Flowbase filled in from the Admin's
// proposal template, with the values it used and the [placeholders] left blank.
import type { ProposalPricing } from "../../../shared/proposal-pricing";
export type ProposalDraft = { values: Record<string, string>; unfilled: string[] };
const proposalVersionStatuses = ["pending", "ready"] as const;
export const proposalVersions = pgTable(
  "proposal_versions",
  {
    ...baseColumns(),
    proposalId: uuid("proposal_id")
      .notNull()
      .references((): AnyPgColumn => proposals.id),
    number: integer("number"),
    status: text("status", { enum: proposalVersionStatuses })
      .notNull()
      .default("pending"),
    // Null for a PDF-only version (pdf is then set).
    docx: jsonb("docx").$type<ProposalFile>(),
    pdf: jsonb("pdf").$type<ProposalFile>(),
    completedAt: timestamptz("completed_at"),
    sentAt: timestamptz("sent_at"),
    sentMethod: text("sent_method"),
    // Null for an uploaded version.
    draft: jsonb("draft").$type<ProposalDraft>(),
    // The priced line items and totals a generated version was made
    // with. Null for a version uploaded or saved from the document editor.
    pricing: jsonb("pricing").$type<ProposalPricing>(),
    // A version made in the structured editor: its document and the
    // template version it was made from. Null for uploaded or Word-edited ones.
    document: jsonb("document").$type<StructuredDocument>(),
    templateVersionId: uuid("template_version_id").references((): AnyPgColumn => documentTemplateVersions.id),
  },
  (table) => [
    uniqueIndex("proposal_versions_number_idx").on(table.proposalId, table.number),
    oneOf("proposal_versions_status_check", table.status, proposalVersionStatuses),
    check("proposal_versions_has_file", sql`${table.docx} is not null or ${table.pdf} is not null`),
    check(
      "proposal_versions_ready_numbered",
      sql`${table.status} = 'pending' or (${table.number} is not null and ${table.completedAt} is not null)`,
    ),
  ],
).enableRLS();
// A what-if beside a lead's proposal: its own lines and guest count, priced like a
// version. Nothing else reads this table, so an option is on no proposal list,
// event, BEO or sales figure until it is applied as a version. revision goes up
// with each change of its lines or guests: applied_version_id is the version made
// from revision applied_revision. No foreign keys, so clearing proposals in tests
// and imports never trips on one; deleting a proposal for good takes its options.
export const proposalOptions = pgTable(
  "proposal_options",
  {
    ...baseColumns(),
    proposalId: uuid("proposal_id").notNull(),
    name: text("name").notNull(),
    guestCount: integer("guest_count"),
    lines: jsonb("lines").$type<OptionLines>().notNull(),
    revision: integer("revision").notNull().default(1),
    appliedVersionId: uuid("applied_version_id"),
    appliedRevision: integer("applied_revision"),
    appliedAt: timestamptz("applied_at"),
  },
  (table) => [index("proposal_options_proposal_idx").on(table.proposalId)],
).enableRLS();
// Who is editing a proposal's document in Flowbase. One row per
// proposal; the editor renews heartbeat_at while open, and a lock not renewed
// for two minutes is free. started_at is when this person began. No foreign
// key, so clearing proposals in tests and imports never trips on a lock.
export const proposalEditLocks = pgTable(
  "proposal_edit_locks",
  {
    ...baseColumns(),
    proposalId: uuid("proposal_id").notNull(),
    userId: uuid("user_id").notNull(),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    heartbeatAt: timestamptz("heartbeat_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("proposal_edit_locks_proposal_idx").on(table.proposalId)],
).enableRLS();
// A version sent to the client to sign: one DocuSign envelope. The status and
// its history come from DocuSign's webhook (shared/signatures.ts). A proposal
// sent again has another row. No foreign keys, so clearing proposals in tests
// and imports never trips on one; deleting a proposal for good takes its rows.
export const proposalSignatures = pgTable(
  "proposal_signatures",
  {
    ...baseColumns(),
    proposalId: uuid("proposal_id").notNull(),
    versionId: uuid("version_id").notNull(),
    status: text("status", { enum: signatureStatuses }).notNull().default("preparing"),
    // Null until DocuSign has made the envelope.
    envelopeId: text("envelope_id"),
    signerName: text("signer_name").notNull(),
    signerEmail: text("signer_email").notNull(),
    // The PDF that was sent, and where its signature and date go.
    file: jsonb("file").$type<ProposalFile>().notNull(),
    fields: jsonb("fields").$type<SignatureFields>().notNull(),
    history: jsonb("history").$type<SignatureHistory>().notNull().default([]),
    // The signed copy, on the lead's documents.
    attachmentId: uuid("attachment_id"),
  },
  (table) => [
    index("proposal_signatures_proposal_idx").on(table.proposalId, table.createdAt),
    uniqueIndex("proposal_signatures_envelope_idx").on(table.envelopeId),
    oneOf("proposal_signatures_status_check", table.status, signatureStatuses),
  ],
).enableRLS();
// The confirmed mapping for a proposal's current Word version.
export const proposalMappings = pgTable(
  "proposal_mappings",
  {
    ...baseColumns(),
    proposalId: uuid("proposal_id").notNull().references(() => proposals.id),
    versionId: uuid("version_id").notNull().references(() => proposalVersions.id),
    data: jsonb("data").$type<ProposalMapping>().notNull(),
  },
  (table) => [uniqueIndex("proposal_mappings_proposal_idx").on(table.proposalId)],
).enableRLS();
export const proposalVersionMappings = pgTable("proposal_version_mappings", {
  ...baseColumns(),
  versionId: uuid("version_id").notNull().references(() => proposalVersions.id).unique(),
  data: jsonb("data").$type<ProposalMapping>().notNull(),
}).enableRLS();
export const proposalChangeLog = pgTable("proposal_change_log", {
  ...baseColumns(),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id),
  versionId: uuid("version_id").notNull().references(() => proposalVersions.id),
  path: text("path").notNull(),
  oldValue: jsonb("old_value"),
  newValue: jsonb("new_value"),
}, (table) => [index("proposal_change_log_proposal_idx").on(table.proposalId, table.createdAt)]).enableRLS();
export const contracts = pgTable("contracts", {
  ...baseColumns(),
  eventId: uuid("event_id").notNull().references(() => events.id),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id),
  versionId: uuid("version_id").notNull().references(() => proposalVersions.id),
  signedAt: timestamptz("signed_at").notNull(),
  clientSigner: text("client_signer").notNull(),
  salespersonSigner: text("salesperson_signer").notNull(),
  cardOnFile: boolean("card_on_file").notNull().default(false),
  cardLast4: text("card_last_4"),
  attachmentId: uuid("attachment_id").references(() => attachments.id),
}, (table) => [index("contracts_event_idx").on(table.eventId)]).enableRLS();
export const addendums = pgTable("addendums", {
  ...baseColumns(),
  eventId: uuid("event_id").notNull().references(() => events.id),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id),
  proposalVersionId: uuid("proposal_version_id").notNull().references(() => proposalVersions.id),
  changeIds: jsonb("change_ids").$type<string[]>().notNull().default([]),
  sentAt: timestamptz("sent_at").notNull(),
  signedAt: timestamptz("signed_at"),
  reminderSentAt: timestamptz("reminder_sent_at"),
}, (table) => [index("addendums_event_idx").on(table.eventId)]).enableRLS();
// The payment schedule: what the client owes and when. due_date is a
// New York calendar date. proposal_id and source_key work like the timeline's.
export const paymentScheduleItems = pgTable(
  "payment_schedule_items",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    kind: text("kind", { enum: scheduleKinds }).notNull(),
    label: text("label").notNull().default(""),
    amountCents: moneyCents("amount_cents").notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    proposalId: uuid("proposal_id").references(() => proposals.id),
    sourceKey: text("source_key"),
    // The due date the "payment due" and "payment overdue" reminders went out
    // for. Each goes out once per due date; moving the date allows one more.
    dueRemindedFor: date("due_reminded_for", { mode: "string" }),
    overdueRemindedFor: date("overdue_reminded_for", { mode: "string" }),
  },
  (table) => [
    index("payment_schedule_items_event_idx").on(table.eventId, table.dueDate),
    uniqueIndex("payment_schedule_items_source_idx")
      .on(table.proposalId, table.sourceKey)
      .where(sql`${table.sourceKey} is not null and ${table.archivedAt} is null`),
    oneOf("payment_schedule_items_kind_check", table.kind, scheduleKinds),
    check("payment_schedule_items_amount_positive", sql`${table.amountCents} > 0`),
  ],
).enableRLS();
// A payment received and recorded by hand. created_by is who recorded it.
// No card numbers: the reference is refused when it looks like one, and the table
// has no column for card data.
export const payments = pgTable(
  "payments",
  {
    ...baseColumns(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    method: text("method", { enum: paymentMethods }).notNull(),
    amountCents: moneyCents("amount_cents").notNull(),
    receivedOn: date("received_on", { mode: "string" }).notNull(),
    reference: text("reference").notNull().default(""),
    note: text("note").notNull().default(""),
  },
  (table) => [
    index("payments_event_idx").on(table.eventId, table.receivedOn),
    oneOf("payments_method_check", table.method, paymentMethods),
    check("payments_amount_positive", sql`${table.amountCents} > 0`),
  ],
).enableRLS();
// Client communication log: one row per call, email, text, meeting or
// note, against exactly one lead, client or event. created_by is who logged it.
// A follow-up date makes a task (follow_up_task_id) in the task engine.
export const communications = pgTable(
  "communications",
  {
    ...baseColumns(),
    // Plain ids, like a task's links: no foreign keys, so records stay clearable.
    leadId: uuid("lead_id"),
    clientId: uuid("client_id"),
    eventId: uuid("event_id"),
    kind: text("kind", { enum: communicationKinds }).notNull(),
    occurredAt: timestamptz("occurred_at").notNull(),
    summary: text("summary").notNull(),
    followUpDate: date("follow_up_date", { mode: "string" }),
    followUpTaskId: uuid("follow_up_task_id"),
  },
  (table) => [
    index("communications_lead_idx").on(table.leadId, table.occurredAt),
    index("communications_client_idx").on(table.clientId, table.occurredAt),
    index("communications_event_idx").on(table.eventId, table.occurredAt),
    oneOf("communications_kind_check", table.kind, communicationKinds),
    check(
      "communications_one_record_check",
      sql`num_nonnulls(${table.leadId}, ${table.clientId}, ${table.eventId}) = 1`,
    ),
  ],
).enableRLS();
// Email templates: Company settings › Company › Templates and Settings › My Templates. `body`
// is rich text with {{field}} tokens; `shared` false keeps one to its owner.
// Seeded templates carry a seed_key, so a deleted one is never seeded again.
export const emailTemplates = pgTable(
  "email_templates",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    audience: text("audience", { enum: emailAudiences }).notNull(),
    subject: text("subject").notNull().default(""),
    body: jsonb("body").$type<JSONContent>().notNull(),
    ownerId: uuid("owner_id"),
    shared: boolean("shared").notNull().default(true),
    seedKey: text("seed_key"),
  },
  (table) => [
    index("email_templates_audience_idx").on(table.audience),
    uniqueIndex("email_templates_seed_key_idx").on(table.seedKey),
    oneOf("email_templates_audience_check", table.audience, emailAudiences),
  ],
).enableRLS();
// Emails the app sends to a client itself: one row per email, stored before it
// is sent. `identity` names the one thing the email is about (an inquiry, a
// proposal version), so the same thing is never emailed twice. created_by is
// who started it; null means it was automatic. `body` is the message as sent;
// `attachments` point at stored files, which are never copied.
export type ClientEmailAttachment = { key: string; fileName: string; contentType: string; size: number };
export const clientEmails = pgTable(
  "client_emails",
  {
    ...baseColumns(),
    kind: text("kind", { enum: clientEmailKinds }).notNull(),
    identity: text("identity").notNull(),
    // Plain ids, like a communication's links: no foreign keys, so records stay clearable.
    leadId: uuid("lead_id").notNull(),
    proposalVersionId: uuid("proposal_version_id"),
    toEmail: text("to_email").notNull().default(""),
    replyTo: text("reply_to").notNull().default(""),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull().default(""),
    templateId: uuid("template_id"),
    templateName: text("template_name").notNull().default(""),
    label: text("label").notNull(),
    attachments: jsonb("attachments").$type<ClientEmailAttachment[]>().notNull().default([]),
    status: text("status", { enum: clientEmailStatuses }).notNull().default("queued"),
    reason: text("reason").notNull().default(""),
    // Sent while test mode was on: it went to the shared inbox only.
    testMode: boolean("test_mode").notNull().default(false),
    providerMessageId: text("provider_message_id"),
    // When the provider last reported on it; set means the status is the provider's.
    providerEventAt: timestamptz("provider_event_at"),
    // A hard bounce or a complaint: the address gets nothing more until it changes.
    blocksAddress: boolean("blocks_address").notNull().default(false),
    attempts: integer("attempts").notNull().default(0),
    // Set while one attempt is talking to the provider, so two never overlap.
    sendingAt: timestamptz("sending_at"),
    sentAt: timestamptz("sent_at"),
    resendOfId: uuid("resend_of_id"),
  },
  (table) => [
    uniqueIndex("client_emails_identity_idx").on(table.identity),
    uniqueIndex("client_emails_provider_message_idx").on(table.providerMessageId),
    index("client_emails_lead_idx").on(table.leadId, table.createdAt),
    index("client_emails_to_idx").on(sql`lower(${table.toEmail})`, table.createdAt),
    oneOf("client_emails_kind_check", table.kind, clientEmailKinds),
    oneOf("client_emails_status_check", table.status, clientEmailStatuses),
  ],
).enableRLS();
// Saved sales tracker filters belong to the person who created them.
export const salesViews = pgTable("sales_views", {
  ...baseColumns(),
  userId: uuid("user_id").notNull(),
  name: text("name").notNull(),
  filter: jsonb("filter").$type<import("../../../shared/sales").SalesFilter>().notNull(),
}, (table) => [index("sales_views_user_idx").on(table.userId, table.createdAt)]).enableRLS();

// Sales › Pricing: the Admin's price list of packages, per-guest
// rates, minimums and fees. `amount` is cents, or hundredths of a percent when
// the basis is "percent".
export const priceListItems = pgTable(
  "price_list_items",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    category: text("category", { enum: priceCategories }).notNull(),
    basis: text("basis", { enum: priceBases }).notNull(),
    amount: integer("amount").notNull(),
    description: text("description").notNull().default(""),
  },
  (table) => [
    oneOf("price_list_items_category_check", table.category, priceCategories),
    oneOf("price_list_items_basis_check", table.basis, priceBases),
    check("price_list_items_amount_check", sql`${table.amount} >= 0`),
  ],
).enableRLS();

// One invoice per event, retained through re-finishing.
export const invoices = pgTable("invoices", {
  ...baseColumns(),
  eventId: uuid("event_id").notNull().references(() => events.id).unique(),
  number: text("number").notNull().unique(),
  status: text("status", { enum: ["pending", "sent", "paid"] }).notNull().default("pending"),
  amountTotal: moneyCents("amount_total").notNull(),
  balanceDue: moneyCents("balance_due").notNull(),
  method: text("method", { enum: paymentMethods }),
  sentAt: timestamptz("sent_at"), paidAt: timestamptz("paid_at"),
  // The Square invoice the client can pay now, and its page. Square's link is
  // temporary: an old one lets the client ask Square for a new one.
  squareInvoiceId: text("square_invoice_id"),
  squareInvoiceUrl: text("square_invoice_url"),
  // How many invoice numbers this invoice has used up in Square.
  squareSends: integer("square_sends").notNull().default(0),
  // Gmail's id of the last email that carried the invoice.
  gmailMessageId: text("gmail_message_id"),
  // Set while a send is running, so two presses can't send it twice.
  sendingAt: timestamptz("sending_at"),
  documentId: uuid("document_id").notNull(),
  needsLines: boolean("needs_lines").notNull().default(false),
  content: jsonb("content").$type<import("../../../shared/invoices").InvoiceContent>().notNull(),
  template: jsonb("template").$type<TemplateContent>().notNull(),
  company: jsonb("company").$type<{ name: string; address: string; logo: string | null; email?: string; phone?: string }>().notNull(),
  eventTitle: text("event_title").notNull(), eventDate: date("event_date").notNull(),
  clientName: text("client_name").notNull(), recipient: text("recipient").notNull(),
}, (table) => [
  oneOf("invoices_status_check", table.status, ["pending", "sent", "paid"]),
  oneOf("invoices_method_check", table.method, paymentMethods),
  check("invoices_amount_nonnegative", sql`${table.amountTotal} >= 0 and ${table.balanceDue} >= 0`),
]).enableRLS();
// Every invoice made in Square for one of ours, kept after it is canceled: a
// payment made on an old one still finds its way here. At most one is open.
export const squareInvoices = pgTable("square_invoices", {
  ...baseColumns(),
  invoiceId: uuid("invoice_id").notNull(),
  squareInvoiceId: text("square_invoice_id").notNull(),
  amountCents: moneyCents("amount_cents").notNull(),
  // What of Square's payments is already in the payment log.
  paidCents: moneyCents("paid_cents").notNull().default(0),
  canceledAt: timestamptz("canceled_at"),
}, (table) => [
  uniqueIndex("square_invoices_square_id_idx").on(table.squareInvoiceId),
  uniqueIndex("square_invoices_open_idx").on(table.invoiceId).where(sql`${table.canceledAt} is null`),
  index("square_invoices_invoice_idx").on(table.invoiceId),
]).enableRLS();
