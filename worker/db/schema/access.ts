// Staff accounts and the roles and permissions matrix.
import { sql } from "drizzle-orm";
import { boolean, check, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { roles } from "../../../shared/access";
import { areaKeys, levels } from "../../../shared/role-permissions";
import { userStatuses } from "../../../shared/users";
import { appearances } from "../../../shared/appearance";
import type { DashboardLayout } from "../../../shared/dashboard-layout";
import type { ShortcutChanges } from "../../../shared/shortcuts";
import { baseColumns, oneOf, timestamptz } from "../conventions";

// Every table: spread baseColumns() and finish with .enableRLS() (see conventions.ts).
// CI fails if a migrated table in the public schema lacks RLS.

// Roles as stored records. The ten built-in roles are seeded with
// their keys and labels (migration); an Admin adds more. A custom role is "based
// on" a built-in role, which supplies the behavior code still hard-wires.
// Software Engineer is based on Admin. Every table that names a role refers to
// roles.key, so an unknown role can't be stored.
export const roleRecords = pgTable(
  "roles",
  {
    ...baseColumns(),
    key: text("key").notNull().unique(),
    label: text("label").notNull(),
    builtIn: boolean("built_in").notNull().default(false),
    basedOn: text("based_on", { enum: roles }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [oneOf("roles_based_on_check", table.basedOn, roles)],
).enableRLS();

// Allowlist and durable staff identity. Never delete on deactivation: assignments
// and audit entries continue to refer to this id and stored Google display name.
export const users = pgTable(
  "users",
  {
    ...baseColumns(),
    email: text("email").notNull(),
    secondaryEmail: text("secondary_email"),
    name: text("name").notNull().default(""),
    authId: uuid("auth_id").unique(),
    role: text("role").notNull().references(() => roleRecords.key, { onUpdate: "cascade" }),
    mobile: text("mobile").notNull(),
    status: text("status", { enum: userStatuses }).notNull().default("pending"),
    invitedAt: timestamptz("invited_at").notNull().defaultNow(),
    activatedAt: timestamptz("activated_at"),
    // Staff directory: Admin's notes, the positions this person can work
    // (staff_position list labels) and when they opted in to SMS (null: not opted in).
    // Unused: the notes about someone are notes_docs rows.
    notes: text("notes").notNull().default(""),
    positions: jsonb("positions").$type<string[]>().notNull().default([]),
    smsConsentAt: timestamptz("sms_consent_at"),
    // Staff without a Flowbase account: no email, never invited,
    // can't sign in and never notified. Their role is stored as the least
    // privileged one and shown blank; it grants nothing because they never sign in.
    hasAccount: boolean("has_account").notNull().default(true),
    // Profile details Admin keeps for every staff member: a mailing
    // address (follows the mobile number's rule) and drives / has a car, Yes, No
    // or not set (null). The staff ID isn't stored: it comes from the phone number.
    address: text("address").notNull().default(""),
    drives: boolean("drives"),
    hasCar: boolean("has_car"),
    // Shown on proposals' "The Team" section; optional, readable by the
    // directory. Admin edits them; anyone else's own change goes to Admin approval.
    proposalTitle: text("proposal_title").notNull().default(""),
    proposalBio: text("proposal_bio").notNull().default(""),
    // When this person pressed Got it on the time tracking notice
    // (null: not yet), so it stays dismissed on every device and browser.
    trackingNoticeSeenAt: timestamptz("tracking_notice_seen_at"),
    // The newest version whose after-update note this person has seen
    // or closed (null: never recorded), so it shows once per version.
    seenVersion: text("seen_version"),
    // How Flowbase looks for this person (Light, Dark or Match my
    // device), on their user so it follows them to every device.
    appearance: text("appearance", { enum: appearances }).notNull().default("system"),
    // Whether the app plays its sound effects (presses, saves, deletes,
    // errors, page changes; off by default), its first-load sound and its
    // new-message sound (both on by default) for this person, on their user so
    // the choices follow them to every device.
    soundEffects: boolean("sound_effects").notNull().default(false),
    firstLoadSound: boolean("first_load_sound").notNull().default(true),
    messageSounds: boolean("message_sounds").notNull().default(true),
    // Unused: the single switch Sound effects and Message sounds replace. It stays until a later
    // release, because the version still serving while migrations run reads it.
    sounds: boolean("sounds").notNull().default(true),
    // Whether the app shows its animations to this person (on by default),
    // on their user so it follows them to every device.
    animations: boolean("animations").notNull().default(true),
    // Their profile picture: a random id, new with every upload, that names the
    // stored file (worker/attachments/picture-key.ts). Null: their initials show.
    pictureId: uuid("picture_id"),
    // Whether this person sees people's pictures (on by default) or only
    // initials, on their user so it follows them to every device.
    showProfilePictures: boolean("show_profile_pictures").notNull().default(true),
    // The keyboard shortcuts this person changed (shared/shortcuts.ts), on
    // their user so they follow them to every device; {} is the defaults.
    shortcuts: jsonb("shortcuts").$type<ShortcutChanges>().notNull().default({}),
  },
  (table) => [
    // Staff without accounts have no email, so only real addresses are unique.
    uniqueIndex("users_email_idx").on(sql`lower(${table.email})`).where(sql`${table.email} <> ''`),
    oneOf("users_status_check", table.status, userStatuses),
    oneOf("users_appearance_check", table.appearance, appearances),
  ],
).enableRLS();
// Each person's own home Dashboard arrangement (shared/dashboard-layout.ts):
// one row per person, gone with them. No row means the Admin's layout.
export const dashboardLayouts = pgTable("dashboard_layouts", {
  ...baseColumns(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  layout: jsonb("layout").$type<DashboardLayout>().notNull(),
}).enableRLS();
// The lead or event each person pinned to the action bar
// (shared/action-bar-pin.ts): one row per person, gone with them. Exactly one
// of lead_id and event_id is set, whichever was pinned; plain ids, so a
// record that goes away leaves the row to be cleared when it is next read.
export const actionBarPins = pgTable("action_bar_pins", {
  ...baseColumns(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  leadId: uuid("lead_id"),
  eventId: uuid("event_id"),
}, (table) => [
  check("action_bar_pins_one_record_check", sql`(${table.leadId} is null) <> (${table.eventId} is null)`),
]).enableRLS();
// Roles and permissions: the level (none, read, own, write) each role
// has in each area. The Worker loads it per request (cached, invalidated on
// save) and shared/policy.ts reads it; rows are seeded from the built-in rules,
// so day-one behavior is unchanged. Admin's rows are locked to write.
export const rolePermissions = pgTable(
  "role_permissions",
  {
    ...baseColumns(),
    role: text("role").notNull().references(() => roleRecords.key, { onUpdate: "cascade" }),
    area: text("area", { enum: areaKeys as [string, ...string[]] }).notNull(),
    level: text("level", { enum: levels }).notNull(),
  },
  (table) => [
    uniqueIndex("role_permissions_role_area_idx").on(table.role, table.area),
    oneOf("role_permissions_area_check", table.area, areaKeys),
    oneOf("role_permissions_level_check", table.level, levels),
  ],
).enableRLS();
// Which roles see each sidebar heading and tab: one row per role with
// the nav keys it hides (shared/nav-visibility.ts). No row means the role sees
// everything its permissions allow. The API answers by area; only a photo gallery
// that belongs to one page closes with it (worker/attachments/visible-files.ts).
export const roleNavHidden = pgTable(
  "role_nav_hidden",
  {
    ...baseColumns(),
    role: text("role").notNull().unique().references(() => roleRecords.key, { onUpdate: "cascade" }),
    hidden: jsonb("hidden").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  },
  () => [],
).enableRLS();
