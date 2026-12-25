import { z } from "zod";
import { email, id, text, timestamp } from "./schema-primitives";

// Vendor and distributor directory: the businesses Flowbase deals with.
// Contacts and the business's account number are FT+ only. Portal
// passwords are never stored: there is no field for one, and the API rejects any
// field named like a password.
export const vendorTypes = [
  "food_distributor",
  "beverage_distributor",
  "rental_vendor",
  // e.g. a DJ who appears on a BEO timeline.
  "event_partner",
  // Marketing's partners (partners are vendors).
  "photographer",
  "videographer",
] as const;
export const vendorTypeSchema = z.enum(vendorTypes);
export type VendorType = z.infer<typeof vendorTypeSchema>;
export const vendorTypeLabels: Record<VendorType, string> = {
  food_distributor: "Food Distributor",
  beverage_distributor: "Beverage Distributor",
  rental_vendor: "Rental Vendor",
  event_partner: "Event Partner",
  photographer: "Photographer",
  videographer: "Videographer",
};
// The types Marketing › Partners lists. They have no ordering
// (portal, cutoff, minimum order, delivery days, lead time, instructions).
export const partnerVendorTypes = ["photographer", "videographer", "event_partner"] as const satisfies readonly VendorType[];
export type PartnerVendorType = (typeof partnerVendorTypes)[number];
export const isPartnerType = (type: string): type is PartnerVendorType =>
  (partnerVendorTypes as readonly string[]).includes(type);

// Where Marketing stands with a partner. Every vendor carries it;
// it shows for the partner types.
export const vendorMarketingStatuses = ["potential", "worked_with", "not_a_fit"] as const;
export const vendorMarketingStatusSchema = z.enum(vendorMarketingStatuses);
export type VendorMarketingStatus = z.infer<typeof vendorMarketingStatusSchema>;
export const vendorMarketingStatusLabels: Record<VendorMarketingStatus, string> = {
  potential: "Potential",
  worked_with: "Worked With",
  not_a_fit: "Not a Fit",
};

// A vendor's social handles: any number of rows, a platform and the
// handle or link as typed ("@example", "example" or a full address).
export const handlePlatforms = ["instagram", "tiktok", "facebook", "youtube", "linkedin", "website", "other"] as const;
export const handlePlatformSchema = z.enum(handlePlatforms);
export type HandlePlatform = z.infer<typeof handlePlatformSchema>;
export const handlePlatformLabels: Record<HandlePlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  facebook: "Facebook",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  website: "Website",
  other: "Other",
};
export const MAX_HANDLES = 20;
export const vendorHandleSchema = z.object({
  platform: handlePlatformSchema,
  handle: text(300).min(1, "Type the handle or link."),
});
export type VendorHandle = z.infer<typeof vendorHandleSchema>;
// The profile a handle opens: a full address as typed, else the platform's
// profile page for the handle (without its "@"). Null when there is no page
// to open (an "Other" handle that isn't an address).
export function handleLink({ platform, handle }: VendorHandle): string | null {
  const typed = handle.trim();
  if (/^https?:\/\//i.test(typed)) return typed;
  const name = typed.replace(/^@/, "");
  if (!name) return null;
  switch (platform) {
    case "instagram": return `https://www.instagram.com/${encodeURIComponent(name)}/`;
    case "tiktok": return `https://www.tiktok.com/@${encodeURIComponent(name)}`;
    case "facebook": return `https://www.facebook.com/${encodeURIComponent(name)}`;
    case "youtube": return `https://www.youtube.com/@${encodeURIComponent(name)}`;
    case "linkedin": return `https://www.linkedin.com/in/${encodeURIComponent(name)}`;
    case "website": return `https://${name}`;
    case "other":
    default: return null;
  }
}
// What the chip shows: the handle as typed, or an address's host and path.
export const handleText = ({ handle }: VendorHandle) => handle.trim().replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");

export const weekdaySchema = z.enum([
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
]);
export type Weekday = z.infer<typeof weekdaySchema>;
export const weekdayLabels: Record<Weekday, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

// Key names that look like a password, a passcode or another secret.
const passwordKey = /pass(word|wd|code|phrase)?|pwd|secret/i;
// The path of the first key in the value named like a password, or null.
export function passwordFieldPath(value: unknown, path: string[] = []): string | null {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = passwordFieldPath(item, [...path, String(index)]);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;
  for (const [key, child] of Object.entries(value)) {
    if (passwordKey.test(key)) return [...path, key].join(".");
    const found = passwordFieldPath(child, [...path, key]);
    if (found) return found;
  }
  return null;
}

const portalUrl = text(500).refine(
  (value) => value === "" || /^https?:\/\/\S+$/i.test(value),
  "Enter the portal address, starting with https://.",
);

export const vendorContactInputSchema = z.object({
  id: id.optional(),
  name: z.string().trim().min(1, "Contact name is required.").max(200),
  // Free text: sales rep, account manager, dispatch…
  role: text(100).default(""),
  email: email.default(""),
  phone: text(40).default(""),
});
export type VendorContactInput = z.input<typeof vendorContactInputSchema>;

export const vendorFieldsSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(200),
  type: vendorTypeSchema,
  portalUrl: portalUrl.default(""),
  // FT+ only; omitted keeps the stored value.
  accountNumber: text(100).optional(),
  // FT+ only; omitted keeps the stored contacts.
  contacts: z.array(vendorContactInputSchema).max(20).optional(),
  // e.g. "Tuesday 2 pm for Thursday delivery".
  orderCutoff: text(200).default(""),
  deliveryDays: z
    .array(weekdaySchema)
    .max(7)
    .default([])
    .refine(
      (days) => new Set(days).size === days.length,
      "Pick each delivery day once.",
    ),
  minimumOrderCents: z.number().int().min(0).max(100_000_000).nullable().default(null),
  // Days' notice the vendor needs before a delivery or rental.
  leadTimeDays: z.number().int().min(0).max(365).nullable().default(null),
  orderingInstructions: text(5000).default(""),
  // Text a new vendor is made with becomes its first Company note. Ignored on
  // update: notes are written on the vendor's Notes card, through /api/notes.
  notes: text(5000).default(""),
  // Social handles and Marketing's status. Omitted keeps the stored
  // handles; the status defaults to Potential.
  handles: z.array(vendorHandleSchema).max(MAX_HANDLES, "Add at most 20 handles.").optional(),
  marketingStatus: vendorMarketingStatusSchema.default("potential"),
});
export type VendorInput = z.input<typeof vendorFieldsSchema>;
// What the API accepts: the vendor fields, after refusing anything named like a
// password anywhere in the body.
export const vendorInputSchema = z
  .unknown()
  .superRefine((value, ctx) => {
    const path = passwordFieldPath(value);
    if (path)
      ctx.addIssue({
        code: "custom",
        message: `Portal passwords are never stored. Remove the "${path}" field.`,
      });
  })
  .pipe(vendorFieldsSchema);

// What the vendor supplies: consumables they're the preferred vendor for,
// and rentals sub-rented from them.
export const vendorItemSchema = z.object({
  id,
  name: z.string(),
  code: z.string(),
  kind: z.enum(["rental", "consumable", "service"]),
  subtype: z.string().nullable(),
  relation: z.enum(["supplies", "sub_rental"]),
});
export type VendorItem = z.infer<typeof vendorItemSchema>;

export const vendorContactSchema = z.object({
  id,
  name: z.string(),
  role: z.string(),
  email: z.string(),
  phone: z.string(),
});
export const vendorSchema = z.object({
  id,
  name: z.string(),
  type: vendorTypeSchema,
  portalUrl: z.string(),
  // null when the caller isn't FT+.
  accountNumber: z.string().nullable(),
  contacts: z.array(vendorContactSchema).nullable(),
  orderCutoff: z.string(),
  deliveryDays: z.array(weekdaySchema),
  minimumOrderCents: z.number().int().nullable(),
  leadTimeDays: z.number().int().nullable(),
  orderingInstructions: z.string(),
  // The vendor's Company notes as one text, read-only.
  notes: z.string(),
  handles: z.array(vendorHandleSchema),
  marketingStatus: vendorMarketingStatusSchema,
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Vendor = z.infer<typeof vendorSchema>;
// The vendor page: the vendor and the items they supply.
export const vendorDetailSchema = vendorSchema.extend({
  items: z.array(vendorItemSchema),
});
export type VendorDetail = z.infer<typeof vendorDetailSchema>;
