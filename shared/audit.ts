import { z } from "zod";
import { fileEntrySchema } from "./file-history";

export const historyEntrySchema = z.object({
  id: z.uuid(),
  action: z.enum(["create", "update", "archive", "restore"]),
  actorId: z.uuid().nullable(),
  actorName: z.string().nullable().optional(),
  at: z.iso.datetime(),
  changes: z.record(
    z.string(),
    z.object({ before: z.unknown(), after: z.unknown() }),
  ),
  // A file linked to the record, on a history that lists its files.
  file: fileEntrySchema.optional(),
});
// Record history, returned by GET /api/{clients,venues,events}/<id>/history,
// GET /api/inventory/items/<id>/history, GET /api/leads/<id>/history,
// GET /api/recipes/<id>/history and GET /api/vendors/<id>/history
export type AuditEntity =
  // A file on any record (shared/file-history.ts).
  | "attachment"
  // The drawing over a photo, by the photo's id.
  | "photo_markup"
  | "client"
  | "venue"
  | "event"
  // The event's staff roster.
  | "event_shift"
  | "event_staff_slot"
  // Staff availability: Unavailable entries and the usual week.
  | "staff_time_off"
  | "staff_usual_week"
  // Staff skills: categories, skills, a person's skills, and the skills once
  // suggested for a position (old entries only).
  | "skill_category"
  | "skill"
  | "staff_skill"
  | "position_skills"
  // The event timeline, its payment schedule and the payments
  // recorded against it.
  | "event_timeline_entry"
  | "payment_schedule_item"
  | "payment"
  | "invoice"
  | "user"
  // Staff pay as it was kept before rates (old entries only), and per-event /
  // per-project pay exceptions.
  | "staff_pay"
  | "staff_pay_exception"
  // Pay rates: a position's (its list value's id) and a person's own; the pay
  // schedule; worked hours, the cards asking for an event's, and payroll.
  | "position_pay"
  | "staff_rate"
  | "pay_schedule"
  | "hours_entry"
  | "event_hours"
  | "payroll"
  | "sop"
  // A BEO deleted from the BEOs tab and restored.
  | "beo"
  // An order list: its title and dates, and its delete and restore.
  | "order_list"
  | "setting"
  | "list_value"
  | "recipe"
  | "inventory_item"
  | "inventory_section"
  // The vendor directory.
  | "vendor"
  | "lead"
  // Saved page layouts: save and reset.
  | "ui_layout"
  // The roles and permissions matrix: one row per save, before and after.
  | "role_permissions"
  // Which roles see each sidebar heading and tab: one row per save.
  | "role_nav_hidden"
  // Stored roles: created, renamed, archived and restored.
  | "role"
  // Which registry fields each record type offers: one row per save.
  | "field_availability"
  // Notes docs: created, edited, archived, restored, pinned.
  | "notes_doc"
  // Sales › Pricing's price list.
  | "price_list_item"
  // Kitchen › Packages.
  | "drink_package"
  | "food_package"
  // Company settings › Company › Templates: created, draft saved, published, made default.
  | "document_template"
  // Email templates, the company's and people's own: created, edited, deleted.
  | "email_template"
  // An email the app sent to a client: queued, sent again, and each status it reached.
  | "client_email"
  // Proposals and their versions.
  | "proposal"
  | "proposal_option"
  | "contract"
  | "addendum"
  // One create row per stock movement.
  | "stock_movement"
  // Tasks and their comments; checklist changes are task updates.
  | "task"
  | "task_comment"
  // Task templates and their items.
  | "task_template"
  // Approval requests: created, then decided or withdrawn.
  | "approval_request"
  // Equipment holds, their conflicts and resolutions, and
  // the consumables an event needs.
  | "reservation"
  | "reservation_conflict"
  | "event_requirements"
  // Vendor orders recorded from an approved order list and their deliveries
  | "vendor_order"
  // The pull list and its lines, the kitchen menu and its lines,
  // and an event's planning run.
  | "pull_list"
  | "pull_list_line"
  | "kitchen_menu"
  | "kitchen_menu_line"
  // What the kitchen changed by hand on an event's Kitchen BEO: one row per save.
  | "kitchen_beo"
  | "event_planning"
  | "truck"
  | "truck_assignment"
  // Marketing's Canva design links and UPS orders.
  | "canva_design"
  | "marketing_order"
  // Influencers, their event tags and posts.
  | "influencer"
  | "event_influencer"
  | "influencer_post";
// A row deleted for good is an update holding `deletedPermanently`
// (writePermanentDelete in worker/audit/log.ts).
export const isPermanentDelete = (entry: Pick<HistoryEntry, "changes">) =>
  entry.changes.deletedPermanently?.after === true;
export type HistoryEntry = {
  id: string;
  action: "create" | "update" | "archive" | "restore";
  // The user who made the change; null when the system made it.
  actorId: string | null;
  actorName?: string | null;
  at: string;
  // Changed fields by their API name, with only what the caller may see.
  changes: Record<string, { before: unknown; after: unknown }>;
  file?: z.infer<typeof fileEntrySchema>;
};
