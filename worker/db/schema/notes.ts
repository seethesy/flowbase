// The notes store: notes of pages, records and Marketing tabs, and the personal notes' saved versions.
import { sql } from "drizzle-orm";
import { boolean, check, index, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { type JSONContent } from "@tiptap/core";
import { areaNoteKeys } from "../../../shared/area-notes";
import { noteHeadings, noteSpaces } from "../../../shared/notes";
import { versionKinds } from "../../../shared/version-history";
import { baseColumns, oneOf, timestamptz } from "../conventions";

// A note belongs to one place: a record (an event, a lead, a proposal, a task,
// an influencer, a client, a vendor or an inventory item), a person's profile,
// a Marketing tab, or a page. A page's Company note is a Note placed in live
// edit (source "<page>:<item>") or one made on a Notes tab (no source); a
// personal one names the Notes tab's heading in page.
// space never changes. A personal note has an owner, and nothing that would
// show it to anyone else: no pin, edit roles or source.
//
// edit_roles: role keys that may edit a page's Company note, null for every
// role. A record's Company notes follow the record's own rules instead. The
// source of a record's note marks the one its form, intake and importer write
// ("event:<id>", "lead:<id>", "client:<id>" and so on). At most one live note
// is pinned (the Notes cards' note).
export const notesDocs = pgTable(
  "notes_docs",
  {
    ...baseColumns(),
    title: text("title").notNull(),
    content: jsonb("content").$type<JSONContent>().notNull(),
    editRoles: jsonb("edit_roles").$type<string[] | null>(),
    pinned: boolean("pinned").notNull().default(false),
    source: text("source").unique(),
    space: text("space", { enum: noteSpaces }).notNull().default("company"),
    // No foreign keys on the owner, the records and the person, as elsewhere:
    // tests and tools truncate those tables by name. Deleting one of their rows
    // for good deletes its notes (worker/records/settings/purge.ts).
    ownerId: uuid("owner_id"),
    page: text("page", { enum: noteHeadings }),
    eventId: uuid("event_id"),
    leadId: uuid("lead_id"),
    proposalId: uuid("proposal_id"),
    // The person the note is about, on their profile.
    staffId: uuid("staff_id"),
    taskId: uuid("task_id"),
    influencerId: uuid("influencer_id"),
    clientId: uuid("client_id"),
    vendorId: uuid("vendor_id"),
    itemId: uuid("item_id"),
    // The Marketing tab a tab note belongs to (shared/area-notes.ts).
    tab: text("tab", { enum: areaNoteKeys }),
  },
  (table) => [
    uniqueIndex("notes_docs_one_pinned_idx").on(table.pinned).where(sql`${table.pinned} and ${table.archivedAt} is null`),
    index("notes_docs_event_idx").on(table.eventId),
    index("notes_docs_lead_idx").on(table.leadId),
    index("notes_docs_proposal_idx").on(table.proposalId),
    index("notes_docs_staff_idx").on(table.staffId),
    index("notes_docs_owner_idx").on(table.ownerId),
    index("notes_docs_task_idx").on(table.taskId),
    index("notes_docs_influencer_idx").on(table.influencerId),
    index("notes_docs_client_idx").on(table.clientId),
    index("notes_docs_vendor_idx").on(table.vendorId),
    index("notes_docs_item_idx").on(table.itemId),
    index("notes_docs_tab_idx").on(table.tab),
    oneOf("notes_docs_space_check", table.space, noteSpaces),
    oneOf("notes_docs_page_check", table.page, noteHeadings),
    oneOf("notes_docs_tab_check", table.tab, areaNoteKeys),
    // A personal note names its owner and its one place; a Company note on a
    // page names neither.
    check("notes_docs_place_check", sql`case when ${table.space} = 'personal'
      then ${table.ownerId} is not null and num_nonnulls(${table.page}, ${table.eventId}, ${table.leadId}, ${table.proposalId}, ${table.staffId}, ${table.taskId}, ${table.influencerId}, ${table.clientId}, ${table.vendorId}, ${table.itemId}, ${table.tab}) = 1
      else ${table.ownerId} is null and ${table.page} is null and num_nonnulls(${table.eventId}, ${table.leadId}, ${table.proposalId}, ${table.staffId}, ${table.taskId}, ${table.influencerId}, ${table.clientId}, ${table.vendorId}, ${table.itemId}, ${table.tab}) <= 1 end`),
    check("notes_docs_personal_check", sql`${table.space} <> 'personal' or (not ${table.pinned} and ${table.editRoles} is null and ${table.source} is null)`),
    check("notes_docs_pinned_check", sql`not ${table.pinned} or num_nonnulls(${table.eventId}, ${table.leadId}, ${table.proposalId}, ${table.staffId}, ${table.taskId}, ${table.influencerId}, ${table.clientId}, ${table.vendorId}, ${table.itemId}, ${table.tab}) = 0`),
  ],
).enableRLS();

// A personal note's saved versions. They are kept here and not in the audit log,
// which others can read: a personal note's audit rows say only that something
// happened. A Company note's versions are its audit rows.
export const noteVersions = pgTable(
  "note_versions",
  {
    ...baseColumns(),
    noteId: uuid("note_id").notNull().references(() => notesDocs.id),
    kind: text("kind", { enum: versionKinds }).notNull(),
    // The text the save left.
    content: jsonb("content").$type<JSONContent>().notNull(),
    // The time of the version a restore brought back.
    restoredFrom: timestamptz("restored_from"),
  },
  (table) => [
    index("note_versions_note_idx").on(table.noteId, table.createdAt),
    oneOf("note_versions_kind_check", table.kind, versionKinds),
  ],
).enableRLS();
