import { z } from "zod";
import { text } from "./schema-primitives";

// Marketing's own records (E19): the social channel links and the
// Canva design links.

// A link must be an https:// address with a host. Anything else is refused.
export function isHttpsLink(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.length > 0;
  } catch {
    return false;
  }
}
const HTTPS_MESSAGE = "Use a link that starts with https://.";
export const httpsLinkSchema = text(1000).refine(isHttpsLink, HTTPS_MESSAGE);
// A built-in channel's link, or "" for none.
const channelLinkSchema = text(1000).refine((value) => value === "" || isHttpsLink(value), HTTPS_MESSAGE).default("");

// ---- Socials -----------------------------------------------------

// The built-in channels, in the order their buttons show.
export const socialChannels = [
  { key: "instagram", name: "Instagram" },
  { key: "facebook", name: "Facebook" },
  { key: "tiktok", name: "TikTok" },
  { key: "linkedin", name: "LinkedIn" },
  { key: "partiful", name: "Partiful" },
  { key: "eventbrite", name: "Eventbrite" },
  { key: "fever", name: "Fever" },
] as const;
export type SocialChannelKey = (typeof socialChannels)[number]["key"];
export const MAX_CUSTOM_CHANNELS = 20;

export const customChannelSchema = z
  .object({
    id: z.string().uuid(),
    name: text(60).min(1, "Name the channel."),
    url: httpsLinkSchema,
  })
  .strict();
export type CustomChannel = z.infer<typeof customChannelSchema>;

// PUT /api/marketing/socials: every link at once (company-wide, one settings
// row). A built-in channel with "" has no link.
export const socialLinksInputSchema = z
  .object({
    links: z
      .object({
        instagram: channelLinkSchema,
        facebook: channelLinkSchema,
        tiktok: channelLinkSchema,
        linkedin: channelLinkSchema,
        partiful: channelLinkSchema,
        eventbrite: channelLinkSchema,
        fever: channelLinkSchema,
      })
      .strict(),
    custom: z.array(customChannelSchema).max(MAX_CUSTOM_CHANNELS, "Add at most 20 channels.").default([]),
  })
  .strict();
export type SocialLinksInput = z.infer<typeof socialLinksInputSchema>;
export const emptySocialLinks = (): SocialLinksInput => socialLinksInputSchema.parse({ links: {} });

// GET /api/marketing/socials, and PUT's answer. `navHidden` comes back when the
// save showed Socials to every role (the first link saved, rule).
export const socialLinksSchema = socialLinksInputSchema.extend({
  updatedAt: z.string().nullable(),
  updatedByName: z.string().nullable(),
  navHidden: z.record(z.string(), z.array(z.string())).optional(),
});
export type SocialLinks = z.infer<typeof socialLinksSchema>;

// How many links are saved, built-in and added.
export const savedLinkCount = (value: Pick<SocialLinksInput, "links" | "custom">) =>
  Object.values(value.links).filter(Boolean).length + value.custom.length;

// ---- Canva designs ------------------------------------------------

// The Marketing tabs a design can belong to (every tab with its own page but
// Notes). Overview is the default.
export const designTabs = [
  "overview", "socials", "influencers", "content", "partners", "events", "orders", "seo", "website", "analytics",
] as const;
export const designTabSchema = z.enum(designTabs);
export type DesignTab = z.infer<typeof designTabSchema>;
export const designTabNames: Record<DesignTab, string> = {
  overview: "Overview",
  socials: "Socials",
  influencers: "Influencers",
  content: "Content",
  partners: "Partners",
  events: "Events",
  orders: "Orders",
  seo: "SEO",
  website: "Website",
  analytics: "Analytics",
};

// No Canva sign-in, so a design is a saved Canva link.
export function isCanvaLink(value: string): boolean {
  if (!isHttpsLink(value)) return false;
  const host = new URL(value).hostname.toLowerCase();
  return host === "www.canva.com" || host === "canva.link";
}
export const canvaLinkSchema = text(1000).refine(isCanvaLink, "Use a Canva link: https://www.canva.com/… or https://canva.link/….");

// The preview picture someone uploads: the browser scales it down and it is stored
// inline, like the company logo. No list carries it: a row says whether its design
// has one, and a tile asks for it by itself.
export const MAX_PREVIEW_LENGTH = 150_000;
export const PREVIEW_SIZE = 480;
export const designPreviewSchema = z
  .string()
  .max(MAX_PREVIEW_LENGTH, "This preview is too large. Try a smaller picture.")
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Use a PNG, JPEG or WebP picture.");

const designFields = {
  title: text(200).min(1, "Give the design a title."),
  url: canvaLinkSchema,
  tab: designTabSchema,
  eventId: z.string().uuid().nullable(),
  preview: designPreviewSchema.nullable(),
};
export const canvaDesignInputSchema = z
  .object({
    ...designFields,
    tab: designFields.tab.default("overview"),
    eventId: designFields.eventId.default(null),
    preview: designFields.preview.default(null),
  })
  .strict();
export type CanvaDesignInput = z.infer<typeof canvaDesignInputSchema>;
// A change holds only what changes. It has no defaults: a `.partial()` of the
// schema above would fill in, and so store, each one the request leaves out.
export const canvaDesignPatchSchema = z.object(designFields).partial().strict();
export type CanvaDesignPatch = z.infer<typeof canvaDesignPatchSchema>;

export const canvaDesignSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  url: z.string(),
  tab: designTabSchema,
  eventId: z.string().uuid().nullable(),
  eventTitle: z.string().nullable(),
  hasPreview: z.boolean(),
  updatedAt: z.string(),
});
export type CanvaDesign = z.infer<typeof canvaDesignSchema>;
export const canvaDesignListSchema = z.array(canvaDesignSchema);

// GET /api/marketing/designs/counts: how many designs there are, and how many show
// under each tab's chip on Marketing › Overview and on its "Designs (n)" link: the
// tab's own and, on Events, also every design tagged with an event.
export const designCountsSchema = z.object({
  total: z.number().int(),
  tabs: z.record(designTabSchema, z.number().int()),
});
export type DesignCounts = z.infer<typeof designCountsSchema>;

// GET /api/marketing/designs/<id>/preview: the design's picture, or null.
export const designPictureSchema = z.object({ preview: z.string().nullable() });
