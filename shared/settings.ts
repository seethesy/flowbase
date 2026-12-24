import { z } from "zod";
import { crmNameSchema, DEFAULT_CRM_NAME } from "./crm-name";
import { defaultHiddenEventCards } from "./event-cards";
import { email, id, text } from "./schema-primitives";
import { allergenLabels, ingredientCategories, ratioBasisSchema } from "./inventory";
import { defaultLeadSources } from "./leads";
import { internalEventType, isInternalEventType } from "./core-records";
import { historyEntrySchema } from "./audit";
import { defaultDietaryTags, defaultRecipeCategories } from "./recipes";
import { defaultPhotoTags } from "./photos";
import { defaultInvoiceEmail, invoiceEmailBody, invoiceEmailSubject } from "./invoice-email";

// Business settings and configurable lists. Admin changes them on the
// Settings screen without a deploy; every change is audited. Records keep the
// label they were saved with, so archiving a value never changes an old record.

export const listKeys = [
  "staff_position",
  "event_type",
  "service_type",
  "food_service_style",
  "dress_code",
  "lead_source",
  "vehicle",
  "recipe_category",
  "allergen",
  "dietary_tag",
  "rental_category",
  "decor_category",
  "kitchen_equipment_category",
  "ingredient_category",
  "supply_category",
  // Marketing photo tags.
  "photo_tag",
  // What an event's costs are filed under (the Financials card).
  "cost_category",
  // Why a lead was lost.
  "lost_reason",
  // A list added here also needs its label and its first values below, and an
  // entry in src/features/settings/lists/list-registry.ts.
] as const;
export const listKeySchema = z.enum(listKeys);
export type ListKey = z.infer<typeof listKeySchema>;
export const listLabels: Record<ListKey, string> = {
  staff_position: "Staff Positions",
  event_type: "Event Types",
  service_type: "Service Types",
  food_service_style: "Food Service Styles",
  dress_code: "Dress Code Presets",
  lead_source: "Lead Sources",
  vehicle: "Vehicles",
  recipe_category: "Recipe Categories",
  allergen: "Allergens",
  dietary_tag: "Dietary Tags",
  rental_category: "Rental Categories",
  decor_category: "Decor Categories",
  kitchen_equipment_category: "Kitchen Equipment Categories",
  ingredient_category: "Ingredient Categories",
  supply_category: "Supply Categories",
  photo_tag: "Photo Tags",
  cost_category: "Cost Categories",
  lost_reason: "Lost Reasons",
};

// The values a fresh database starts with (the seed migration inserts the same
// lists). The app falls back to these while the settings can't be loaded.
export const defaultListValues: Record<ListKey, readonly string[]> = {
  staff_position: [
    "Event Coordinator",
    "Catering Lead/Captain",
    "Chef on site",
    "Sous Chef",
    "Server",
    "Bartender",
    "Bathroom Attendant",
    "Driver",
    "Pull/Load crew",
    "Decor/Setup crew",
  ],
  // Internal is built in (isBuiltInListValue) and always listed last.
  event_type: ["Corporate", "Wedding", "Private", internalEventType],
  service_type: ["Full Service"],
  food_service_style: ["Stationed", "Buffet", "Plated"],
  dress_code: [],
  lead_source: defaultLeadSources,
  vehicle: ["Truck 1", "Truck 2", "Truck 3"],
  recipe_category: defaultRecipeCategories,
  allergen: Object.values(allergenLabels),
  dietary_tag: defaultDietaryTags,
  rental_category: [],
  decor_category: [],
  kitchen_equipment_category: [],
  ingredient_category: ingredientCategories,
  supply_category: [],
  photo_tag: defaultPhotoTags,
  cost_category: ["Food", "Drinks", "Staff", "Rentals", "Venue", "Travel", "Other"],
  lost_reason: ["Price", "Chose Another Caterer", "Date Not Available", "Event Canceled", "No Response", "Other"],
};

// Which category list an inventory item's category comes from. Bar categories stay
// built in (shared/inventory.ts): count rounding and bar validation depend on them.
// Services have no category list.
export function inventoryCategoryList(item: {
  kind: string;
  subtype: string | null;
}): ListKey | null {
  if (item.kind === "consumable")
    return item.subtype === "ingredient"
      ? "ingredient_category"
      : item.subtype === "supply"
        ? "supply_category"
        : null;
  if (item.kind !== "rental") return null;
  if (item.subtype === "decor") return "decor_category";
  if (item.subtype === "equipment") return "kitchen_equipment_category";
  return "rental_category";
}

// A built-in value can't be renamed or archived and is listed last. The one
// built-in value is the Event types list's Internal: choosing it makes an event
// internal.
export const isBuiltInListValue = (value: { listKey: ListKey; label: string }) =>
  value.listKey === "event_type" && isInternalEventType(value.label);
export const listValueSchema = z.object({
  id,
  listKey: listKeySchema,
  label: z.string(),
  sortOrder: z.number().int(),
  archived: z.boolean(),
  builtIn: z.boolean().optional(),
});
export type ListValue = z.infer<typeof listValueSchema>;
const label = text(100).min(1, "Enter a value.");
export const listValueInputSchema = z.object({ label });
// Renames a value; records saved earlier keep the old label.
export const listValueUpdateSchema = z.object({ label });

// Printed documents' header. The logo is a small image the browser
// resizes and re-encodes before saving, kept inline with the profile.
export const MAX_LOGO_LENGTH = 200_000;
export const logoSchema = z
  .string()
  .max(MAX_LOGO_LENGTH, "Use a smaller logo image.")
  .regex(
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/,
    "Upload a PNG, JPEG or WebP image.",
  );
export const companyProfileSchema = z.object({
  name: text(200).min(1, "Company name is required."),
  // What the CRM calls itself, apart from the company's name.
  crmName: crmNameSchema.default(DEFAULT_CRM_NAME),
  website: text(200).default(""),
  salesContact: text(500).default(""),
  logo: logoSchema.nullable().default(null),
  address: text(500).default(""),
  // Printed in the invoice header under the address; blank prints nothing.
  email: email.default(""),
  phone: text(50).default(""),
  invoicePaymentText: z.object({
    card: text(4000).default("Pay online through the Square link in your email"),
    zelle: text(4000).default(""), ach: text(4000).default(""), wire: text(4000).default(""),
    check: text(4000).default(""), cash: text(4000).default(""),
  }).default({ card: "Pay online through the Square link in your email", zelle: "", ach: "", wire: "", check: "", cash: "" }),
  // What an emailed invoice says (fields in braces, shared/invoice-email.ts),
  // and an address copied on every one; blank copies nobody extra.
  invoiceEmail: z.object({ subject: invoiceEmailSubject, body: invoiceEmailBody, cc: email.default("") }).default(defaultInvoiceEmail),
  // Days a client has to pay a card invoice sent through Square.
  invoiceDueDays: z.number("Enter how many days a client has to pay a card invoice.").int("Enter whole days.").min(0, "Enter 0 days or more.").max(365, "Enter 365 days or fewer.").default(7),
});
export type CompanyProfile = z.infer<typeof companyProfileSchema>;
// PUT /api/settings/company. A page loaded before the CRM had a name of its own
// sends none, which keeps the saved one.
export const companyProfileInputSchema = companyProfileSchema.extend({ crmName: crmNameSchema.optional() });
export type CompanyProfileInput = z.infer<typeof companyProfileInputSchema>;

const keyList = z.array(text(100).min(1)).max(100);

// A section of the BEO's cleanup/breakdown checklist: a heading and its
// items. The settings template is copied to each new BEO.
export const cleanupSectionSchema = z.object({
  section: text(100).min(1, "Name the section."),
  items: z.array(text(300).min(1, "Describe the item.")).max(50),
});
export type CleanupSection = z.infer<typeof cleanupSectionSchema>;
export const defaultCleanupTemplate: CleanupSection[] = [
  { section: "Kitchen", items: ["Wipe down stations and equipment", "Pack leftover food and label it", "Take out the trash"] },
  { section: "Service area", items: ["Strip linens", "Clear and sweep the floor", "Return chafers and serving pieces"] },
  { section: "Decor", items: ["Take down and pack decor", "Collect candles, signs and florals"] },
  { section: "Load-out", items: ["Count and load rentals", "Walk the space for left-behind items", "Lock up and hand back the venue"] },
];
const days = z.number().int().min(0).max(30);
// Minutes between the times a time box suggests.
export const timeIntervalChoices = [5, 10, 15, 30, 60] as const;
// Included in the Supabase Pro plan: Storage size, and the default
// gp3 database disk per project.
export const SUPABASE_PRO_STORAGE_BYTES = 100 * 1024 ** 3;
export const SUPABASE_PRO_DISK_BYTES = 8 * 1024 ** 3;

export const businessDefaultsSchema = z.object({
  pullListBufferPercent: z.number().finite().min(0).max(1000).default(0),
  defaultTaskManagers: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("all_admins"), userIds: z.array(id).default([]) }),
    z.object({ mode: z.literal("people"), userIds: z.array(id).max(20).refine((ids) => new Set(ids).size === ids.length, "List each manager once.") }),
  ]).default({ mode: "all_admins", userIds: [] }),
  // Days a rental stays reserved before and after its event.
  rentalBufferDaysBefore: days.default(1),
  rentalBufferDaysAfter: days.default(1),
  // Suggested per-guest/table/event quantity for a new item in a category.
  ratioDefaults: z
    .array(
      z.object({
        category: text(100).min(1, "Pick a category."),
        quantity: z
          .number()
          .finite()
          .positive("Enter a quantity above 0.")
          .max(10_000),
        basis: ratioBasisSchema,
      }),
    )
    .max(200)
    .default([])
    .refine(
      (rows) =>
        new Set(rows.map((row) => row.category.toLowerCase())).size ===
        rows.length,
      "Each category can have one ratio default.",
    ),
  paymentTerms: text(2000).default(""),
  addendumReminderDays: z.number().int().min(1).max(30).default(3),
  // Days before a payment's due date the assigned salesperson is reminded
  paymentReminderDays: days.default(3),
  readinessStartDays: z.object({
    responsibility: days.default(14), schedule: days.default(14), resource: days.default(14),
    quantity: days.default(14), data_gap: days.default(14),
  }).default({ responsibility: 14, schedule: 14, resource: 14, quantity: 14, data_gap: 14 }),
  productionEscalationHours: z.number().int().min(1).max(720).default(24),
  balanceWarningDays: days.default(3),
  // Notification types (shared/notifications.ts keys) sent by SMS as
  // well as in the app and by email.
  urgentNotificationTypes: keyList.default(["staff_assigned", "collector_failure", "production_urgent"]),
  // SMS messages the app may send in a calendar month; 0 sends none.
  monthlySmsCap: z.number().int().min(0).max(100_000).default(1000),
  hideCompletedTasksAfterDays: z.number().int().min(0).max(90).default(7),
  // Supabase Pro includes 100 GB of Storage and an 8 GB database disk
  // per project ("Manage Storage size usage", "Manage Disk size usage").
  freeTierLimits: z.object({
    workerRequests: z.number().int().positive().default(100_000),
    dbQueries: z.number().int().positive().default(100_000),
    storageBytes: z.number().int().positive().default(SUPABASE_PRO_STORAGE_BYTES),
    supabaseBytes: z.number().int().positive().default(SUPABASE_PRO_DISK_BYTES),
    githubMinutes: z.number().int().positive().default(2_000),
  }).default({ workerRequests: 100_000, dbQueries: 100_000,
    storageBytes: SUPABASE_PRO_STORAGE_BYTES, supabaseBytes: SUPABASE_PRO_DISK_BYTES,
    githubMinutes: 2_000 }),
  // Minutes without typing or clicking before time tracking stops (default 5).
  idleCutoffMinutes: z.number().int().min(1).max(60).default(5),
  // Every time box suggests times this many minutes apart.
  timeIntervalMinutes: z.number().int()
    .refine((value) => (timeIntervalChoices as readonly number[]).includes(value), "Pick 5, 10, 15, 30 or 60 minutes.")
    .default(15),
  // Events with at least this many guests get a run-of-show section on their BEO
  // unless it is turned on or off by hand.
  runOfShowGuestThreshold: z.number().int().min(1).max(10_000).default(150),
  // The cleanup checklist every new BEO starts from.
  cleanupTemplate: z.array(cleanupSectionSchema).max(20).default(defaultCleanupTemplate),
  // Event cards an event hides until someone shows them there
  // (Company settings › Records › Event cards).
  hiddenEventCards: keyList.default([...defaultHiddenEventCards]),
});
export type BusinessDefaults = z.infer<typeof businessDefaultsSchema>;

export const settingKeys = ["company", "defaults"] as const;
export type SettingKey = (typeof settingKeys)[number];
// Every key the settings table stores: the groups above, which GET /api/settings
// returns, Marketing's social links, which have their own route
// (worker/records/home/marketing-socials.ts) because marketing.write saves them,
// the App analytics collection switch (worker/records/settings/app-usage.ts),
// Analytics' yearly targets (worker/records/analytics/targets.ts), and the
// automated client email switches (worker/records/settings/automated-emails.ts).
export const storedSettingKeys = [...settingKeys, "socials", "usage", "targets", "automated_emails"] as const;
export const settingSchemas = {
  company: companyProfileSchema,
  defaults: businessDefaultsSchema,
} as const;
export const defaultCompanyProfile: CompanyProfile = {
  name: "Flowbase Catering & Events",
  crmName: DEFAULT_CRM_NAME,
  website: "www.example.com",
  salesContact: "Sales · sales@example.com · (555) 010-0100",
  logo: null,
  address: "",
  email: "",
  phone: "",
  invoicePaymentText: { card: "Pay online through the Square link in your email", zelle: "", ach: "", wire: "", check: "", cash: "" },
  invoiceEmail: defaultInvoiceEmail,
  invoiceDueDays: 7,
};
export const defaultBusinessDefaults: BusinessDefaults =
  businessDefaultsSchema.parse({});

// DELETE /api/settings/lists/<key>/archived: how many values went.
export const listDeleteResultSchema = z.object({ deleted: z.number().int() });

// GET /api/settings/history: recent setting and list changes, newest first, and
// the skills and skill categories deleted for good.
export const settingsHistoryEntrySchema = historyEntrySchema.extend({
  entityType: z.enum(["setting", "list_value", "skill", "skill_category"]),
  entityId: id,
  // What changed, e.g. "Company profile" or "Event Types: Wedding".
  subject: z.string(),
});
export type SettingsHistoryEntry = z.infer<typeof settingsHistoryEntrySchema>;

export const businessSettingsSchema = z.object({
  company: companyProfileSchema,
  defaults: businessDefaultsSchema,
  // Every list, archived values included (flagged), in display order.
  lists: z.record(listKeySchema, listValueSchema.array()),
});
export type BusinessSettings = z.infer<typeof businessSettingsSchema>;

// Built-in settings for when the API can't be reached (first load errors).
export const fallbackSettings: BusinessSettings = {
  company: defaultCompanyProfile,
  defaults: defaultBusinessDefaults,
  lists: Object.fromEntries(
    listKeys.map((key) => [
      key,
      defaultListValues[key].map((label, index) => ({
        id: `00000000-0000-4000-8000-${String(listKeys.indexOf(key) * 1000 + index).padStart(12, "0")}`,
        listKey: key,
        label,
        sortOrder: index,
        archived: false,
        builtIn: isBuiltInListValue({ listKey: key, label }),
      })),
    ]),
  ) as Record<ListKey, ListValue[]>,
};

// The options a form offers: active values, plus the record's current value when
// it is archived or was entered before the list existed, so saving an old record
// never drops its value.
// An event's type choices: the Event types list as listOptions gives it,
// with the built-in Internal last.
export function eventTypeOptions(values: readonly ListValue[] | undefined, current = "") {
  const options = listOptions(values, current);
  return [
    ...options.filter((option) => !isInternalEventType(option.label)),
    ...options.filter((option) => isInternalEventType(option.label)),
  ];
}

export function listOptions(
  values: readonly ListValue[] | undefined,
  current: string | readonly string[] = [],
): { label: string; archived: boolean }[] {
  const active = (values ?? []).filter((value) => !value.archived);
  const known = new Set(active.map((value) => value.label));
  const kept = (typeof current === "string" ? [current] : current).filter(
    (value) => value && !known.has(value),
  );
  return [
    ...active.map((value) => ({ label: value.label, archived: false })),
    ...[...new Set(kept)].map((value) => ({ label: value, archived: true })),
  ];
}
