// BEOs: run of show, areas, checklist and changes.
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { beoAreaKinds, type RentalDivisionRow } from "../../../shared/beo";
import { baseColumns, oneOf, timestamptz } from "../conventions";
import { events } from "./events";
import { documentTemplates, proposals, proposalVersions } from "./sales";
import type { StructuredDocument } from "../../../shared/structured-document";

// The banquet event order: one per event. Its content is assembled
// live from the event's records; the row keeps the free-text parts nothing else
// owns yet, and the field values as of the last check (`snapshot`), which change
// tracking compares against.
const switches = ["on", "off"] as const;
const unusedStatuses = ["working_on", "pending_approval", "approved"] as const;
export const beos = pgTable(
  "beos",
  {
    ...baseColumns(),
    // One live BEO per event; a deleted (archived) one can sit beside a new one
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    // Unused, as are the approval columns: a BEO has no status and no approval.
    status: text("status", { enum: unusedStatuses }).notNull().default("working_on"),
    approvalId: uuid("approval_id"),
    approvedAt: timestamptz("approved_at"),
    approvedBy: uuid("approved_by"),
    setupDetails: text("setup_details").notNull().default(""),
    // The BEO's own Setup & cleanup transportation notes. A new BEO
    // starts empty (the event has no transportation field any more); BEOs made
    // before kept the event's text (migration 0154).
    transportationNotes: text("transportation_notes").notNull().default(""),
    cleanupChecklist: jsonb("cleanup_checklist").$type<string[]>().notNull().default([]),
    additionalNotes: text("additional_notes").notNull().default(""),
    // The Event summary's Components and the Set Up and Breakdown
    // times (New York wall clock, HH:MM).
    components: text("components").notNull().default(""),
    setupStart: text("setup_start"),
    setupEnd: text("setup_end"),
    breakdownStart: text("breakdown_start"),
    breakdownEnd: text("breakdown_end"),
    snapshot: jsonb("snapshot").$type<Record<string, string>>().notNull().default({}),
    // Whether the Run of the Show is one of its sections. Its rows can outlive it
    // (beo_run_of_show), so it comes back with them.
    runOfShowMode: text("run_of_show_mode", { enum: switches }).notNull().default("off"),
    // The Rental Division List's lines and headings, in order; null while it isn't
    // one of its sections.
    rentalDivision: jsonb("rental_division").$type<RentalDivisionRow[]>(),
    // The proposal and version it was last generated from, shown on
    // the BEO page. Null for a BEO generated from the event alone.
    sourceProposalId: uuid("source_proposal_id").references(() => proposals.id),
    sourceVersionId: uuid("source_version_id").references(() => proposalVersions.id),
    // The template it was made from, or was last changed to. Null: the default BEO
    // template, for a BEO from before there were several.
    templateId: uuid("template_id").references(() => documentTemplates.id),
    // The BEO's own structured document (shared/structured-document.ts,
    // documentType "beo", as ownBeoDocument keeps it); null until it is built
    // from a proposal or first saved in the editor (shared/beo-document.ts).
    document: jsonb("document").$type<StructuredDocument>(),
  },
  (table) => [
    uniqueIndex("beos_event_live_idx").on(table.eventId).where(sql`${table.archivedAt} is null`),
    oneOf("beos_status_check", table.status, unusedStatuses),
    oneOf("beos_run_of_show_mode_check", table.runOfShowMode, switches),
  ],
).enableRLS();
// The Run of the Show of a BEO: time of day (New York; null while it is to be set),
// cue, owner (free text: a person, a role or a vendor) and notes.
export const beoRunOfShow = pgTable(
  "beo_run_of_show",
  {
    ...baseColumns(),
    beoId: uuid("beo_id")
      .notNull()
      .references(() => beos.id),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    time: text("time"),
    cue: text("cue").notNull(),
    owner: text("owner").notNull().default(""),
    notes: text("notes").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("beo_run_of_show_beo_idx").on(table.beoId, table.sortOrder)],
).enableRLS();
// A setup area or layout area of a BEO. Its photos and plan
// images are attachments on the area (record type beo_area). scene is the
// Excalidraw JSON of an annotated layout image; the rendered PNG is an attachment.
export const beoAreas = pgTable(
  "beo_areas",
  {
    ...baseColumns(),
    beoId: uuid("beo_id")
      .notNull()
      .references(() => beos.id),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    kind: text("kind", { enum: beoAreaKinds }).notNull(),
    name: text("name").notNull(),
    notes: text("notes").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    scene: jsonb("scene").$type<Record<string, unknown>>(),
  },
  (table) => [
    index("beo_areas_beo_idx").on(table.beoId, table.kind, table.sortOrder),
    oneOf("beo_areas_kind_check", table.kind, beoAreaKinds),
  ],
).enableRLS();
// The cleanup/breakdown checklist of a BEO: items grouped by section,
// checked off with who and when.
export const beoChecklistItems = pgTable(
  "beo_checklist_items",
  {
    ...baseColumns(),
    beoId: uuid("beo_id")
      .notNull()
      .references(() => beos.id),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    section: text("section").notNull(),
    label: text("label").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    checkedAt: timestamptz("checked_at"),
    checkedBy: uuid("checked_by"),
  },
  (table) => [index("beo_checklist_items_beo_idx").on(table.beoId, table.sortOrder)],
).enableRLS();
// Every edit made to a BEO: field, old value, new value, who and when.
export const beoChanges = pgTable(
  "beo_changes",
  {
    ...baseColumns(),
    beoId: uuid("beo_id")
      .notNull()
      .references(() => beos.id),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id),
    fieldKey: text("field_key").notNull(),
    fieldLabel: text("field_label").notNull(),
    section: text("section").notNull(),
    oldValue: text("old_value").notNull().default(""),
    newValue: text("new_value").notNull().default(""),
    changedBy: uuid("changed_by"),
    // Unused: no change waits for an approval.
    marked: boolean("marked").notNull().default(true),
  },
  (table) => [
    index("beo_changes_beo_idx").on(table.beoId, table.createdAt),
    index("beo_changes_event_idx").on(table.eventId),
  ],
).enableRLS();
// Who is editing a structured BEO in the BEO editor, like the
// proposal editor's lock. One row per BEO; the editor renews
// heartbeat_at while open, and a lock not renewed for two minutes is free. No
// foreign key, so clearing BEOs in tests and imports never trips on a lock.
export const beoEditLocks = pgTable(
  "beo_edit_locks",
  {
    ...baseColumns(),
    beoId: uuid("beo_id").notNull(),
    userId: uuid("user_id").notNull(),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    heartbeatAt: timestamptz("heartbeat_at").notNull().defaultNow(),
  },
  (table) => [uniqueIndex("beo_edit_locks_beo_idx").on(table.beoId)],
).enableRLS();
