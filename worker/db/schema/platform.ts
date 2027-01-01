// App-wide tables: settings and lists, jobs, audit, imports, notifications, usage, live-edit wording and layouts, deletions and attachments.
import { sql } from "drizzle-orm";
import { contentStatuses } from "../../../shared/content";
import { bigint, boolean, date, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { type StoredLayoutDoc } from "../../../shared/layout";
import { listKeys, storedSettingKeys } from "../../../shared/settings";
import { importStatuses } from "../../../shared/imports";
import { storedNotificationTypes } from "../../../shared/notifications";
import { deletableEntities } from "../../../shared/deletions";
import { areaNoteKeys } from "../../../shared/area-notes";
import { fieldRecordTypes } from "../../../shared/field-availability";
import { backupRestoreResults, backupRunStatuses } from "../../../shared/backup-runs";
import { usageEventKinds, usageRecordKinds } from "../../../shared/app-usage";
import type { GuideStep } from "../../../shared/help-guides";
import type { Mark } from "../../../shared/photo-markup";
import { baseColumns, oneOf, timestamptz } from "../conventions";

const attachmentStatuses = ["pending", "ready"] as const;
// Business settings: one row per settings group (company profile,
// defaults), its value validated by shared/settings.ts. A missing row means the
// built-in defaults.
export const settings = pgTable(
  "settings",
  {
    ...baseColumns(),
    key: text("key", { enum: storedSettingKeys }).notNull().unique(),
    value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  },
  (table) => [oneOf("settings_key_check", table.key, storedSettingKeys)],
).enableRLS();
// Configurable lists: event types, positions, vehicles, categories...
// Archived values stay on old records and are not offered for new ones. Labels are
// unique per list among active values.
export const listValues = pgTable(
  "list_values",
  {
    ...baseColumns(),
    listKey: text("list_key", { enum: listKeys }).notNull(),
    label: text("label").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("list_values_list_idx").on(table.listKey, table.sortOrder),
    uniqueIndex("list_values_label_idx")
      .on(table.listKey, sql`lower(${table.label})`)
      .where(sql`${table.archivedAt} is null`),
    oneOf("list_values_list_key_check", table.listKey, listKeys),
  ],
).enableRLS();
// Outbox and work queue. Domain events and background work are rows here,
// written in the same transaction as the change they describe, and run by the cron.
export const jobStatuses = [
  "pending",
  "running",
  "succeeded",
  "failed",
] as const;
export const jobs = pgTable(
  "jobs",
  {
    ...baseColumns(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    runAt: timestamptz("run_at").notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    status: text("status", { enum: jobStatuses }).notNull().default("pending"),
    lastError: text("last_error"),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    lockedAt: timestamptz("locked_at"),
    // Set while its handler is at work. A job still marked so once its lock is
    // stale was cut off with its run.
    startedAt: timestamptz("started_at"),
    completedAt: timestamptz("completed_at"),
  },
  (table) => [
    index("jobs_status_run_at_idx").on(table.status, table.runAt),
    oneOf("jobs_status_check", table.status, jobStatuses),
  ],
).enableRLS();
// Audit log: one append-only row per create, update, archive or restore
// of a core record, written in the same transaction as the change. changes holds
// only the fields that changed, keyed by their API name. The API never updates or
// deletes these rows; created_by is the actor.
export const auditActions = ["create", "update", "archive", "restore"] as const;
export type AuditChanges = Record<string, { before: unknown; after: unknown }>;
export const auditLog = pgTable(
  "audit_log",
  {
    ...baseColumns(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    action: text("action", { enum: auditActions }).notNull(),
    changes: jsonb("changes").$type<AuditChanges>().notNull(),
  },
  (table) => [
    index("audit_log_entity_idx").on(
      table.entityType,
      table.entityId,
      table.createdAt,
    ),
    // Files (worker/attachments/file-history.ts): the ones a History shows, and
    // the ones added to a record, which are listed together.
    index("audit_log_file_on_idx")
      .using("gin", sql`(${table.changes}->'file'->'after'->'on') jsonb_path_ops`)
      .where(sql`${table.entityType} = 'attachment'`),
    index("audit_log_file_added_idx")
      .on(sql`(${table.changes}->'file'->'after'->>'recordId')`, table.createdAt)
      .where(sql`${table.entityType} = 'attachment' and ${table.action} = 'create'`),
    oneOf("audit_log_action_check", table.action, auditActions),
  ],
).enableRLS();
// Data imports: one log row per import run of a module importer: who
// (created_by), when (created_at), the file and the row counts. Stock movements
// that set imported starting quantities link here (link_type "import").
export const importLogs = pgTable(
  "import_logs",
  {
    ...baseColumns(),
    module: text("module").notNull(),
    fileName: text("file_name").notNull(),
    status: text("status", { enum: importStatuses })
      .notNull()
      .default("running"),
    rowCount: integer("row_count").notNull().default(0),
    created: integer("created").notNull().default(0),
    updated: integer("updated").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    completedAt: timestamptz("completed_at"),
  },
  (table) => [
    index("import_logs_module_idx").on(table.module, table.createdAt),
    oneOf("import_logs_status_check", table.status, importStatuses),
  ],
).enableRLS();
// The record each external key imported to, per module: a re-run
// updates that record instead of creating another. record_id has no foreign key
// because each module imports into its own table.
export const importKeys = pgTable(
  "import_keys",
  {
    ...baseColumns(),
    module: text("module").notNull(),
    externalKey: text("external_key").notNull(),
    recordId: uuid("record_id").notNull(),
    // The import that last wrote the record.
    importId: uuid("import_id")
      .notNull()
      .references(() => importLogs.id),
  },
  (table) => [
    uniqueIndex("import_keys_module_key_idx").on(table.module, table.externalKey),
  ],
).enableRLS();
// Attachments: file metadata linked to any record; the bytes live in
// Supabase Storage.
// variants lists the stored objects: a photo's "thumb" and "display" sizes, or a
// document's "original".
export type AttachmentVariant = {
  name: "thumb" | "display" | "original";
  key: string;
  contentType: string;
  size: number;
};
export const photoFolders = pgTable("photo_folders", {
  ...baseColumns(),
  name: text("name").notNull(),
}, (table) => [uniqueIndex("photo_folders_name_idx").on(table.name)]).enableRLS();

export const attachments = pgTable(
  "attachments",
  {
    ...baseColumns(),
    recordType: text("record_type").notNull(),
    recordId: uuid("record_id").notNull(),
    group: text("group").notNull().default(""),
    fileName: text("file_name").notNull(),
    // One document may have several immutable file versions.
    documentId: uuid("document_id"),
    displayName: text("display_name"),
    docType: text("doc_type").notNull().default("other"),
    versionNumber: integer("version_number").notNull().default(1),
    protected: boolean("protected").notNull().default(false),
    caption: text("caption").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    // Photo galleries: tags and the photo's own date (null
    // means the upload date). approved_for_marketing is retired (
    // content_status replaced it; migration 0187 copied it); a later release
    // drops the column.
    approvedForMarketing: boolean("approved_for_marketing").notNull().default(false),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    photoDate: date("photo_date", { mode: "string" }),
    photoFolderId: uuid("photo_folder_id").references(() => photoFolders.id),
    // Content library: where an item is on its way to being posted,
    // who moved it there and when; a video's length in seconds.
    contentStatus: text("content_status", { enum: contentStatuses }).notNull().default("new"),
    contentStatusAt: timestamptz("content_status_at"),
    contentStatusBy: uuid("content_status_by"),
    mediaSeconds: integer("media_seconds"),
    status: text("status", { enum: attachmentStatuses })
      .notNull()
      .default("pending"),
    variants: jsonb("variants").$type<AttachmentVariant[]>().notNull(),
  },
  (table) => [
    index("attachments_record_idx").on(table.recordType, table.recordId),
    index("attachments_document_idx").on(table.documentId, table.versionNumber),
    oneOf("attachments_status_check", table.status, attachmentStatuses),
    oneOf("attachments_content_status_check", table.contentStatus, contentStatuses),
  ],
).enableRLS();
// The drawing over a photo (shared/photo-markup.ts), a layer of its own beside the
// file it is drawn on: a new version of the photo starts without one.
export const photoMarkups = pgTable("photo_markups", {
  ...baseColumns(),
  attachmentId: uuid("attachment_id").notNull().unique().references(() => attachments.id, { onDelete: "cascade" }),
  marks: jsonb("marks").$type<Mark[]>().notNull(),
}).enableRLS();
// Notifications: one row per recipient per domain event. source_key is
// the event job's idempotency key, so a retried job never notifies anyone twice.
// emailed_at is set once the email is accepted by the provider.
export const notifications = pgTable(
  "notifications",
  {
    ...baseColumns(),
    userId: uuid("user_id").notNull(),
    type: text("type", { enum: storedNotificationTypes }).notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    link: text("link"),
    sourceKey: text("source_key").notNull(),
    readAt: timestamptz("read_at"),
    emailedAt: timestamptz("emailed_at"),
  },
  (table) => [
    uniqueIndex("notifications_source_user_idx").on(
      table.sourceKey,
      table.userId,
    ),
    index("notifications_user_created_idx").on(table.userId, table.createdAt),
    oneOf("notifications_type_check", table.type, storedNotificationTypes),
  ],
).enableRLS();
// Email and SMS choices per user and notification type. No row means off.
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    ...baseColumns(),
    userId: uuid("user_id").notNull(),
    type: text("type", { enum: storedNotificationTypes }).notNull(),
    email: boolean("email").notNull(),
    sms: boolean("sms").notNull().default(false),
  },
  (table) => [
    uniqueIndex("notification_preferences_user_type_idx").on(
      table.userId,
      table.type,
    ),
    oneOf("notification_preferences_type_check", table.type, storedNotificationTypes),
  ],
).enableRLS();
// Stub SMS delivery log. A provider can later replace the recorder while keeping
// the same consent, cap and idempotency rules.
export const smsOutbox = pgTable(
  "sms_outbox",
  {
    ...baseColumns(),
    notificationId: uuid("notification_id").notNull(),
    userId: uuid("user_id").notNull(),
    mobile: text("mobile").notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["recorded", "sent", "failed"] }).notNull().default("recorded"),
    provider: text("provider").notNull().default("stub"),
  },
  (table) => [
    uniqueIndex("sms_outbox_notification_idx").on(table.notificationId),
    index("sms_outbox_created_idx").on(table.createdAt),
    oneOf("sms_outbox_status_check", table.status, ["recorded", "sent", "failed"]),
  ],
).enableRLS();
// Approximate free-tier use. Period is UTC day, UTC month, or "current" for
// storage snapshots; each update is an atomic counter or replacement.
export const usageCounters = pgTable(
  "usage_counters",
  {
    ...baseColumns(),
    metric: text("metric").notNull(),
    period: text("period").notNull(),
    value: numeric("value").notNull().default("0"),
  },
  (table) => [uniqueIndex("usage_counters_metric_period_idx").on(table.metric, table.period)],
).enableRLS();
// Speech to text (/api/transcribe): one row per clip sent to the engine, so
// cost and use can be seen and the per-person limits counted. Counts only:
// never the audio or the transcript. user_id has no foreign key, so the count
// outlives a removed person.
export const transcriptionUsage = pgTable(
  "transcription_usage",
  {
    ...baseColumns(),
    userId: uuid("user_id").notNull(),
    seconds: integer("seconds").notNull(),
    engine: text("engine").notNull(),
    ok: boolean("ok").notNull(),
  },
  (table) => [index("transcription_usage_user_created_idx").on(table.userId, table.createdAt)],
).enableRLS();
// App usage analytics (shared/app-usage.ts): one row per event the browser
// sent, kept 30 days. Counts, timings and codes only: no text, no user id,
// no record id, no address. person_code, record_code and job_code are keyed
// hashes the server makes with USAGE_CODE_SECRET. created_by and updated_by
// stay null.
export const usageEvents = pgTable(
  "usage_events",
  {
    ...baseColumns(),
    occurredAt: timestamptz("occurred_at").notNull(),
    sessionCode: text("session_code").notNull(),
    personCode: text("person_code").notNull(),
    role: text("role").notNull(),
    screen: text("screen").notNull(),
    kind: text("kind", { enum: usageEventKinds }).notNull(),
    name: text("name"),
    durationMs: integer("duration_ms"),
    count: integer("count"),
    recordKind: text("record_kind", { enum: usageRecordKinds }),
    recordCode: text("record_code"),
    // The job the record belongs to: its lead, or its event when it has no lead.
    jobCode: text("job_code"),
    errorCode: text("error_code"),
  },
  (table) => [
    index("usage_events_occurred_idx").on(table.occurredAt),
    index("usage_events_job_idx").on(table.jobCode, table.occurredAt),
    oneOf("usage_events_kind_check", table.kind, usageEventKinds),
    oneOf("usage_events_record_kind_check", table.recordKind, usageRecordKinds),
  ],
).enableRLS();
// Daily totals of usage_events, one row per New York day, kind, screen,
// name, error code and role, kept 12 months. role is "" when the row
// would describe fewer than 3 people.
export const usageDailyTotals = pgTable(
  "usage_daily_totals",
  {
    ...baseColumns(),
    day: date("day", { mode: "string" }).notNull(),
    kind: text("kind", { enum: usageEventKinds }).notNull(),
    screen: text("screen").notNull(),
    name: text("name").notNull().default(""),
    errorCode: text("error_code").notNull().default(""),
    role: text("role").notNull().default(""),
    people: integer("people").notNull(),
    events: integer("events").notNull(),
    durationMs: bigint("duration_ms", { mode: "number" }).notNull().default(0),
    medianDurationMs: integer("median_duration_ms"),
    countTotal: integer("count_total").notNull().default(0),
    medianCount: integer("median_count"),
  },
  (table) => [
    uniqueIndex("usage_daily_totals_key_idx").on(table.day, table.kind, table.screen, table.name, table.errorCode, table.role),
    oneOf("usage_daily_totals_kind_check", table.kind, usageEventKinds),
  ],
).enableRLS();
// Admin live text editing: the admin's wording for a built-in string,
// keyed by its <T id>. A missing row means the default in code. Reset deletes the
// row (wording, not record data, so nothing is kept). updated_by is the editor.
export const uiCopy = pgTable("ui_copy", {
  ...baseColumns(),
  key: text("key").notNull().unique(),
  text: text("text").notNull(),
}).enableRLS();
// Bulk delete: a deleted record is archived and has an open row
// here (restored_at null), which hides it from the Show archived lists. An Admin
// restores it from Company settings › History; Undo restores it at once. Rows are kept
// after a restore as the record of what happened. name is the record's label at
// deletion, for the Archived view.
export const deletions = pgTable(
  "deletions",
  {
    ...baseColumns(),
    entityType: text("entity_type", { enum: deletableEntities }).notNull(),
    entityId: uuid("entity_id").notNull(),
    name: text("name").notNull().default(""),
    deletedAt: timestamptz("deleted_at").notNull().defaultNow(),
    deletedBy: uuid("deleted_by"),
    restoredAt: timestamptz("restored_at"),
    restoredBy: uuid("restored_by"),
    // Deleted permanently from Company settings › History (rows and files removed).
    purgedAt: timestamptz("purged_at"),
    purgedBy: uuid("purged_by"),
  },
  (table) => [
    index("deletions_entity_idx").on(table.entityType, table.entityId),
    index("deletions_open_idx").on(table.deletedAt).where(sql`${table.restoredAt} is null`),
    oneOf("deletions_entity_type_check", table.entityType, deletableEntities),
  ],
).enableRLS();
// Admin live layout editing: one saved layout per page, shared by
// everyone. `layout` is a LayoutDoc (shared/layout.ts); no row means the code
// default. Base columns keep who saved it and when.
export const uiLayout = pgTable("ui_layout", {
  ...baseColumns(),
  pageKey: text("page_key").notNull().unique(),
  layout: jsonb("layout").$type<StoredLayoutDoc>().notNull(),
}).enableRLS();
// Not read or written: a Marketing tab's notes are rows of notes_docs. Holds
// the text they were made from, one per key in shared/area-notes.ts.
export const areaNotes = pgTable(
  "area_notes",
  {
    ...baseColumns(),
    key: text("key", { enum: areaNoteKeys }).notNull().unique(),
    body: text("body").notNull().default(""),
  },
  (table) => [oneOf("area_notes_key_check", table.key, areaNoteKeys)],
).enableRLS();
// Help guides: the "How do I…" tutorials. `steps` is the ordered
// list of GuideStep (shared/help-guides.ts): title, rich text, an optional
// screenshot attachment and the data-guide target the walkthrough rings.
// `roles` empty = everyone who may open the page; `version` guards saves.
export const helpGuides = pgTable(
  "help_guides",
  {
    ...baseColumns(),
    title: text("title").notNull(),
    area: text("area").notNull(),
    path: text("path").notNull(),
    roles: jsonb("roles").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    sortOrder: integer("sort_order").notNull().default(0),
    published: boolean("published").notNull().default(false),
    steps: jsonb("steps").$type<GuideStep[]>().notNull().default(sql`'[]'::jsonb`),
    version: integer("version").notNull().default(1),
  },
  (table) => [index("help_guides_sort_idx").on(table.sortOrder)],
).enableRLS();
// Company settings › Fields: per record type, the registry field keys the
// Admin made unavailable. No row means every field is available.
export const fieldAvailability = pgTable(
  "field_availability",
  {
    ...baseColumns(),
    recordType: text("record_type", { enum: fieldRecordTypes }).notNull().unique(),
    unavailable: jsonb("unavailable").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (table) => [oneOf("field_availability_record_type_check", table.recordType, fieldRecordTypes)],
).enableRLS();

// Nightly backup results, one row per run, posted by the ops backup
// job to POST /api/ingest/backup-runs. Counts and timings only, no business
// data. Kept 90 days (worker/jobs/cleanup.ts); Admin-only to read.
export const backupRuns = pgTable(
  "backup_runs",
  {
    ...baseColumns(),
    runId: uuid("run_id").notNull().unique(),
    startedAt: timestamptz("started_at").notNull(),
    finishedAt: timestamptz("finished_at").notNull(),
    status: text("status", { enum: backupRunStatuses }).notNull(),
    dumpBytes: bigint("dump_bytes", { mode: "number" }).notNull().default(0),
    restore: text("restore", { enum: backupRestoreResults }).notNull(),
    tables: integer("tables"),
    expectedTables: integer("expected_tables"),
    migrations: integer("migrations"),
    expectedMigrations: integer("expected_migrations"),
    filesCopied: integer("files_copied").notNull().default(0),
    filesFailed: integer("files_failed").notNull().default(0),
    error: text("error").notNull().default(""),
  },
  (table) => [
    index("backup_runs_finished_idx").on(table.finishedAt),
    oneOf("backup_runs_status_check", table.status, backupRunStatuses),
    oneOf("backup_runs_restore_check", table.restore, backupRestoreResults),
  ],
).enableRLS();

// Durable heartbeat and per-problem notification transitions.
export const systemHealth = pgTable("system_health", {
  ...baseColumns(),
  key: text("key").notNull().unique(),
  active: boolean("active").notNull().default(false),
  // A scheduled check: when the failures in a row began.
  failingSince: timestamptz("failing_since"),
  lastNotifiedAt: timestamptz("last_notified_at"),
  lastCompletedAt: timestamptz("last_completed_at"),
}).enableRLS();
