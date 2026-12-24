import { sql } from "drizzle-orm";
import type { DbLike } from "../../db/client";
import { ApiError } from "../../hono";
import { pictureKey } from "../../attachments/picture-key";

// Permanent delete: an archived record's row goes for good,
// with the rows it owns (an event's proposals, BEO, pull list, payments, …) and
// every file stored for them. A record another record still points to (a live
// task, a client's events, a recipe on a menu) is refused with the reason.
//
// This is the one place records are hard-deleted; archived list values and
// skills are too, in their own modules (ADR-04's soft delete otherwise holds).
// The database's own foreign keys are the safety net: no key cascades, so a
// reference this map doesn't own makes the delete fail and the record is
// skipped, never orphaned. The audit log and the deletions row are kept.

type Link = { table: string; column: string };
// A column without a foreign key that points at a row from a record the purge
// doesn't own. A required column blocks on any row; a nullable one blocks on a
// live (unarchived) row and is cleared on archived ones.
type Reference = Link & { label: string; nullable: boolean };

// The rows each table's rows own, deleted with them.
const owns: Record<string, Link[]> = {
  events: [
    ...[
      "event_areas", "event_salespeople", "event_shifts", "event_status_history", "event_planning", "event_planning_steps",
      "event_planning_outputs", "event_timeline_entries", "truck_assignments", "pull_lists", "event_closeouts",
      "event_financials", "event_cost_lines",
      "reservations", "reservation_conflicts", "event_requirements", "event_bar_tiers", "consumable_allocations",
      "kitchen_menus", "contracts", "addendums", "payment_schedule_items", "payments", "invoices", "beos",
      "beo_areas", "beo_changes", "beo_checklist_items", "beo_run_of_show", "communications",
      "readiness_responses", "google_calendar_event_links", "tasks",
    ].map((table) => ({ table, column: "event_id" })),
    // Its notes, everyone's personal ones with them.
    { table: "notes_docs", column: "event_id" },
    // The event's influencer tags, and their posts with them.
    { table: "event_influencers", column: "event_id" },
  ],
  // A lead owns its sales side: its proposals, history and matches. Its event
  // is a record of its own and stays.
  leads: [
    ...["lead_salespeople", "lead_status_history", "lead_warning_dismissals", "proposals", "communications", "tasks",
      "lead_duplicates", "client_emails"].map((table) => ({ table, column: "lead_id" })),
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
      "contracts", "payment_schedule_items", "proposal_edit_locks", "proposal_signatures"].map((table) => ({ table, column: "proposal_id" })),
    { table: "notes_docs", column: "proposal_id" },
  ],
  proposal_versions: [
    { table: "proposal_version_mappings", column: "version_id" },
    { table: "proposal_mappings", column: "version_id" },
    { table: "proposal_change_log", column: "version_id" },
    { table: "contracts", column: "version_id" },
    { table: "addendums", column: "proposal_version_id" },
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
  ...Object.fromEntries(["master_inventory_items", "bar_inventory_items", "kitchen_ingredients"].map((items) => [items, [
    ...["inventory_rental_details", "inventory_service_details", "inventory_consumable_details", "inventory_stock",
      "stock_movements", "stock_count_lines", "inventory_cost_history", "notes_docs"].map((table) => ({ table, column: "item_id" })),
    ...(items === "bar_inventory_items" ? [{ table: "associated_items", column: "source_id" }] : []),
  ]])),
  stock_movements: [{ table: "stock_count_lines", column: "movement_id" }],
  recipes: [{ table: "recipe_lines", column: "recipe_id" }, { table: "associated_items", column: "source_id" }],
  sops: [{ table: "sop_versions", column: "sop_id" }],
  order_lists: [{ table: "vendor_orders", column: "order_list_id" }],
  users: [
    ...["notification_preferences", "notifications", "sms_outbox", "calendar_views", "sales_views", "task_views",
      "google_calendar_connections", "proposal_edit_locks"].map((table) => ({ table, column: "user_id" })),
    // Their personal notes, and every note about them.
    { table: "notes_docs", column: "owner_id" },
    { table: "notes_docs", column: "staff_id" },
  ],
  notifications: [{ table: "sms_outbox", column: "notification_id" }],
  google_calendar_connections: [{ table: "google_calendar_event_links", column: "connection_id" }],
};

const reference = (table: string, column: string, label: string, nullable: boolean): Reference =>
  ({ table, column, label, nullable });
// Columns without a foreign key pointing at each table's rows from outside.
// (Foreign keys need no entry: the database refuses the delete.)
const references: Record<string, Reference[]> = {
  events: [reference("staff_pay_exceptions", "event_id", "pay exceptions", true)],
  clients: [reference("tasks", "client_id", "tasks", true)],
  venues: [reference("leads", "venue_id", "leads", true)],
  beos: [reference("tasks", "beo_id", "tasks", true)],
  ...Object.fromEntries(["master_inventory_items", "bar_inventory_items", "kitchen_ingredients"].map((items) => [items, [
    reference("tasks", "inventory_item_id", "tasks", true),
    reference("recipe_lines", "item_id", "recipes", false),
    reference("event_requirements", "item_id", "events", false),
    reference("consumable_allocations", "item_id", "events", false),
  ]])),
  users: [
    reference("activity_sessions", "user_id", "tracked time", false),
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

// Nullable keys that only tag a row with the record (a Canva design's
// event): cleared on purge, live or archived, and never a reason to refuse.
const tags: Record<string, Link[]> = {
  // A lead and its event point at each other; deleting one for good leaves
  // the other, with the link cleared.
  events: [{ table: "canva_designs", column: "event_id" }, { table: "marketing_orders", column: "event_id" },
    { table: "leads", column: "event_id" }],
  leads: [{ table: "events", column: "lead_id" }, { table: "leads", column: "merged_into_lead_id" }],
};

// Nullable keys broken before the delete, so rows that point at each other
// inside one purge (a proposal and its current version) can go together.
const cycles: Link[] = [{ table: "proposals", column: "current_version_id" }];

// The attachments' record_type for each table's rows (shared/attachments.ts).
const attachmentTypes: Record<string, string[]> = {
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

// What a referencing table is called in the skip reason.
const tableLabels: Record<string, string> = {
  events: "events", clients: "clients", proposals: "proposals", beos: "BEOs", tasks: "tasks", task_templates: "task templates",
  reservations: "event reservations", reservation_conflicts: "event reservations", pull_list_lines: "pull lists",
  closeout_lines: "closeouts", kitchen_menu_lines: "kitchen menus", event_staff_slots: "staffing", event_timeline_entries: "timelines",
  truck_assignments: "trucks", vendor_orders: "orders", inventory_rental_details: "inventory items",
  inventory_consumable_details: "inventory items", inventory_cost_history: "price history", event_bar_tiers: "bar plans", lead_duplicates: "lead matches",
  leads: "leads", contracts: "contracts", addendums: "addendums", payment_schedule_items: "payment schedules",
};

type Rows = { id: string }[];
const ident = (name: string) => sql.identifier(name);

// Every row the root owns, table by table (the root's table first).
async function collect(db: DbLike, table: string, id: string) {
  const found = new Map<string, Set<string>>([[table, new Set([id])]]);
  const queue: [string, string[]][] = [[table, [id]]];
  while (queue.length) {
    const [parent, ids] = queue.shift()!;
    for (const link of owns[parent] ?? []) {
      const rows = (await db.execute(
        sql`select id from ${ident(link.table)} where ${ident(link.column)} = any(${uuids(ids)})`,
      )) as unknown as Rows;
      const known = found.get(link.table) ?? new Set<string>();
      const fresh = rows.map((row) => row.id).filter((each) => !known.has(each));
      if (!fresh.length) continue;
      for (const each of fresh) known.add(each);
      found.set(link.table, known);
      queue.push([link.table, fresh]);
    }
  }
  return found;
}

const uuids = (ids: Iterable<string>) => sql`array[${sql.join([...ids].map((each) => sql`${each}::uuid`), sql`, `)}]`;

// Why the root can't go: a live row outside the purge still points at it.
async function blockedBy(db: DbLike, found: Map<string, Set<string>>) {
  for (const [table, ids] of found)
    for (const ref of references[table] ?? []) {
      const own = found.get(ref.table);
      const rows = (await db.execute(sql`select id from ${ident(ref.table)}
        where ${ident(ref.column)} = any(${uuids(ids)})
        ${ref.nullable ? sql`and archived_at is null` : sql``}
        ${own ? sql`and not (id = any(${uuids(own)}))` : sql``} limit 1`)) as unknown as Rows;
      if (rows.length) return `is still used by ${ref.label}`;
    }
  return null;
}

// The foreign-key violation's referencing table, from the driver's error.
const referencingTable = (error: unknown): string | null => {
  for (let cause = error; cause; cause = (cause as { cause?: unknown }).cause) {
    const found = cause as { code?: string; detail?: string };
    if (found.code === "23503") return /from table "([^"]+)"/.exec(found.detail ?? "")?.[1] ?? "";
  }
  return null;
};

// Deletes the root row and every row it owns inside the caller's transaction,
// returning the storage keys to delete once it commits. Throws PurgeBlocked,
// with the reason, when something outside it still points at it.
export async function purgeRows(tx: DbLike, table: string, id: string): Promise<string[]> {
  const found = await collect(tx, table, id);
  const blocked = await blockedBy(tx, found);
  if (blocked) throw new PurgeBlocked(blocked);
  // Detach archived rows outside the purge that point at it without a key.
  for (const [owner, ids] of found)
    for (const ref of references[owner] ?? [])
      if (ref.nullable)
        await tx.execute(sql`update ${ident(ref.table)} set ${ident(ref.column)} = null where ${ident(ref.column)} = any(${uuids(ids)})`);
  for (const [owner, ids] of found)
    for (const tag of tags[owner] ?? [])
      await tx.execute(sql`update ${ident(tag.table)} set ${ident(tag.column)} = null where ${ident(tag.column)} = any(${uuids(ids)})`);
  // Files: attachments on any of the rows (or a proposal's generated documents, or
  // the PDF a BEO keeps in Documents, which has the BEO's id, with the older files
  // of its event that were archived with it), proposal versions' stored .docx
  // and PDF, the PDFs sent for signature, and a person's profile picture.
  const keys = new Set<string>();
  const attachmentIds: string[] = [];
  for (const [owner, ids] of found) {
    const types = attachmentTypes[owner];
    const byDocument = owner === "proposals";
    const byId = owner === "beos";
    if (!types && !byDocument && !byId) continue;
    const rows = (await tx.execute(sql`select id, variants from attachments where
      ${types ? sql`(record_type in (${sql.join(types.map((type) => sql`${type}`), sql`, `)}) and record_id = any(${uuids(ids)}))` : sql`false`}
      ${byDocument ? sql`or document_id = any(${uuids(ids)})` : sql``}
      ${byId ? sql`or (doc_type = 'beo' and (id = any(${uuids(ids)}) or exists (select 1 from beos
        where beos.id = any(${uuids(ids)}) and beos.event_id = attachments.document_id and beos.archived_at = attachments.archived_at)))` : sql``}`)) as unknown as { id: string; variants: { key: string }[] }[];
    for (const row of rows) {
      attachmentIds.push(row.id);
      for (const variant of row.variants) keys.add(variant.key);
    }
  }
  const versions = found.get("proposal_versions");
  if (versions) {
    const rows = (await tx.execute(sql`select docx, pdf from proposal_versions where id = any(${uuids(versions)})`)) as unknown as
      { docx: { key: string } | null; pdf: { key: string } | null }[];
    for (const row of rows) for (const stored of [row.docx, row.pdf]) if (stored) keys.add(stored.key);
  }
  const signatures = found.get("proposal_signatures");
  if (signatures) {
    const rows = (await tx.execute(sql`select file from proposal_signatures where id = any(${uuids(signatures)})`)) as unknown as { file: { key: string } }[];
    for (const row of rows) keys.add(row.file.key);
  }
  const people = found.get("users");
  if (people) {
    const rows = (await tx.execute(sql`select id, picture_id from users where id = any(${uuids(people)}) and picture_id is not null`)) as unknown as
      { id: string; picture_id: string }[];
    for (const row of rows) keys.add(pictureKey(row.id, row.picture_id));
  }
  for (const link of cycles) {
    const ids = found.get(link.table);
    if (ids) await tx.execute(sql`update ${ident(link.table)} set ${ident(link.column)} = null where id = any(${uuids(ids)})`);
  }
  // Rows go children first: a table whose delete still hits a key is retried
  // after the others; if a pass makes no progress, something outside the purge
  // points at it and the whole purge is refused.
  let pending = [...found.keys()].reverse();
  let lastTable = "";
  while (pending.length) {
    const left: string[] = [];
    for (const each of pending) {
      try {
        await tx.transaction(async (step) => {
          await step.execute(sql`delete from ${ident(each)} where id = any(${uuids(found.get(each)!)})`);
        });
      } catch (error) {
        const from = referencingTable(error);
        if (from === null) throw error;
        lastTable = from;
        left.push(each);
      }
    }
    if (left.length === pending.length) {
      throw new PurgeBlocked(`is still used by ${tableLabels[lastTable] ?? lastTable.replaceAll("_", " ")}`);
    }
    pending = left;
  }
  if (attachmentIds.length)
    await tx.execute(sql`delete from attachments where id = any(${uuids(attachmentIds)})`);
  return [...keys];
}

// Raised inside the purge's transaction so it rolls back; the caller skips the record.
export class PurgeBlocked extends Error {}

export const storageUnavailable = () =>
  new ApiError(503, "STORAGE_UNAVAILABLE", "File storage isn't available, so the files can't be deleted yet.");
