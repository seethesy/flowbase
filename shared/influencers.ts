import { z } from "zod";
import { socialLeadSources, type SocialLeadSource } from "./leads";
import { email, id, localDate, text, timestamp } from "./schema-primitives";

// Influencers (FLOW-782): local influencers Marketing works with, their social
// channels and followers, a favorite star for the priority list, the events
// they are tagged on (FLOW-784) and what those events did. marketing.read sees
// them; marketing.write adds, edits, stars and tags.

// ---- Channels -----------------------------------------------------------------

export const influencerPlatforms = ["instagram", "tiktok", "facebook", "youtube", "linkedin", "x", "other"] as const;
export const influencerPlatformSchema = z.enum(influencerPlatforms);
export type InfluencerPlatform = z.infer<typeof influencerPlatformSchema>;
export const influencerPlatformLabels: Record<InfluencerPlatform, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  facebook: "Facebook",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  x: "X",
  other: "Other",
};

// A handle as typed ("@name", "name" or a profile link) to its bare form.
export function normalizeHandle(value: string): string {
  const trimmed = value.trim();
  const fromLink = trimmed.match(/^(?:https?:\/\/)?(?:www\.)?[a-z0-9.-]+\.[a-z]{2,}\/(?:@)?([^/?#\s]+)/i);
  const bare = (fromLink ? fromLink[1] : trimmed).replace(/^@+/, "").replace(/\/+$/, "");
  return bare;
}
export const handleLabel = (handle: string) => (handle ? `@${normalizeHandle(handle)}` : "");

// The profile page a handle opens, for the platforms whose address is known.
// Other platforms have none unless a link was saved.
export function profileUrl(platform: InfluencerPlatform, handle: string, link = ""): string | null {
  if (link) return link;
  const name = normalizeHandle(handle);
  if (!name) return null;
  const encoded = encodeURIComponent(name);
  switch (platform) {
    case "instagram": return `https://www.instagram.com/${encoded}/`;
    case "tiktok": return `https://www.tiktok.com/@${encoded}`;
    case "facebook": return `https://www.facebook.com/${encoded}`;
    case "youtube": return `https://www.youtube.com/@${encoded}`;
    case "linkedin": return `https://www.linkedin.com/in/${encoded}/`;
    case "x": return `https://x.com/${encoded}`;
    default: return null;
  }
}

export const MAX_CHANNELS = 12;
export const influencerChannelInputSchema = z
  .object({
    platform: influencerPlatformSchema,
    handle: text(120).min(1, "Enter the handle."),
    // A profile link for a platform whose address isn't built from the handle.
    link: text(1000).default(""),
    followers: z.number().int().min(0).max(10_000_000_000).nullable().default(null),
    // The day the followers count was read.
    followersReadOn: localDate.nullable().default(null),
  })
  .strict();
export type InfluencerChannelInput = z.input<typeof influencerChannelInputSchema>;
export const influencerChannelSchema = z.object({
  id,
  platform: influencerPlatformSchema,
  handle: z.string(),
  link: z.string(),
  followers: z.number().nullable(),
  followersReadOn: z.string().nullable(),
  // The profile page the chip opens (null when none is known).
  url: z.string().nullable(),
});
export type InfluencerChannel = z.infer<typeof influencerChannelSchema>;

// The channel with the most followers, so the Followers column says which
// channel is largest (Art, Q21). Null without a counted channel.
export function largestChannel<C extends { followers: number | null }>(channels: readonly C[]): C | null {
  let best: C | null = null;
  for (const channel of channels)
    if (channel.followers !== null && (best === null || channel.followers > (best.followers ?? -1))) best = channel;
  return best;
}

// 48,200 → "48.2k"; 1,250,000 → "1.3M"; under a thousand as is.
export function formatFollowers(count: number | null | undefined): string {
  if (count === null || count === undefined) return "—";
  if (count >= 1_000_000) return `${trimZero((count / 1_000_000).toFixed(1))}M`;
  if (count >= 1_000) return `${trimZero((count / 1_000).toFixed(1))}k`;
  return String(count);
}
const trimZero = (value: string) => value.replace(/\.0$/, "");

// The Followers filter's steps.
export const followerSteps = [
  { value: "5000", label: "5k+" },
  { value: "10000", label: "10k+" },
  { value: "50000", label: "50k+" },
] as const;

// ---- Influencers ---------------------------------------------------------------

// The fields without their defaults: a patch (PATCH /api/influencers/:id)
// leaves out what it doesn't change, and Zod 4's .partial() would fill a
// defaulted field in, wiping it.
const influencerFields = {
  name: text(200).min(1, "Enter a name."),
  niche: text(120),
  area: text(120),
  bio: text(2000),
  photoUrl: text(1000),
  email,
  phone: text(40),
  notes: text(10_000),
  favorite: z.boolean(),
  workedWithUs: z.boolean(),
  channels: influencerChannelInputSchema.array().max(MAX_CHANNELS, `Add at most ${MAX_CHANNELS} channels.`),
};
export const influencerInputSchema = z
  .object({
    name: influencerFields.name,
    niche: influencerFields.niche.default(""),
    area: influencerFields.area.default(""),
    bio: influencerFields.bio.default(""),
    photoUrl: influencerFields.photoUrl.default(""),
    email: influencerFields.email.default(""),
    phone: influencerFields.phone.default(""),
    notes: influencerFields.notes.default(""),
    favorite: influencerFields.favorite.default(false),
    workedWithUs: influencerFields.workedWithUs.default(false),
    channels: influencerFields.channels.default([]),
  })
  .strict();
export type InfluencerInput = z.input<typeof influencerInputSchema>;
export const influencerPatchSchema = z.object(influencerFields).partial().strict();
export type InfluencerPatch = z.input<typeof influencerPatchSchema>;
export const favoriteInputSchema = z.object({ favorite: z.boolean() }).strict();

// One row of the Influencers list, and the page's record. Email and phone are
// null for a viewer without contacts.read; totalRevenueCents null without
// costs.read (FLOW-784).
export const influencerSchema = z.object({
  id,
  name: z.string(),
  niche: z.string(),
  area: z.string(),
  bio: z.string(),
  photoUrl: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  notes: z.string(),
  favorite: z.boolean(),
  // Set by hand, or true once they are tagged on an event (FLOW-784).
  workedWithUs: z.boolean(),
  channels: influencerChannelSchema.array(),
  // The channel with the most followers, if any were counted.
  largest: influencerChannelSchema.nullable(),
  // FLOW-784: from the event links.
  eventCount: z.number().int(),
  lastEventAt: timestamp.nullable(),
  totalRevenueCents: z.number().int().nullable(),
  // Whether the viewer may change this influencer (marketing.write).
  canEdit: z.boolean(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Influencer = z.infer<typeof influencerSchema>;
export const influencerListSchema = influencerSchema.array();

// ---- Event links (FLOW-784) -----------------------------------------------------

export const influencerRoles = ["posted", "attended", "hosted", "partnered"] as const;
export const influencerRoleSchema = z.enum(influencerRoles);
export type InfluencerRole = z.infer<typeof influencerRoleSchema>;
export const influencerRoleLabels: Record<InfluencerRole, string> = {
  posted: "Posted",
  attended: "Attended",
  hosted: "Hosted",
  partnered: "Partnered",
};
export const rolesLabel = (roles: readonly InfluencerRole[]) => roles.map((role) => influencerRoleLabels[role]).join(", ") || "—";

export const influencerPostInputSchema = z
  .object({
    url: text(2000).default(""),
    platform: influencerPlatformSchema.default("instagram"),
    postedOn: localDate.nullable().default(null),
    views: z.number().int().min(0).nullable().default(null),
    likes: z.number().int().min(0).nullable().default(null),
    comments: z.number().int().min(0).nullable().default(null),
    linkClicks: z.number().int().min(0).nullable().default(null),
  })
  .strict();
export type InfluencerPostInput = z.input<typeof influencerPostInputSchema>;
export const influencerPostSchema = z.object({
  id,
  url: z.string(),
  platform: influencerPlatformSchema,
  postedOn: z.string().nullable(),
  views: z.number().nullable(),
  likes: z.number().nullable(),
  comments: z.number().nullable(),
  linkClicks: z.number().nullable(),
});
export type InfluencerPost = z.infer<typeof influencerPostSchema>;

const eventInfluencerFields = {
  roles: influencerRoleSchema.array().max(influencerRoles.length),
  note: text(2000),
};
export const eventInfluencerInputSchema = z
  .object({
    influencerId: id,
    roles: eventInfluencerFields.roles.default([]),
    note: eventInfluencerFields.note.default(""),
  })
  .strict();
export type EventInfluencerInput = z.input<typeof eventInfluencerInputSchema>;
// Same as above: no defaults, so a note-only patch keeps the roles.
export const eventInfluencerPatchSchema = z.object(eventInfluencerFields).partial().strict();
export type EventInfluencerPatch = z.input<typeof eventInfluencerPatchSchema>;

// Sums over a link's posts; a result nobody typed stays null.
export const postTotals = (posts: readonly Pick<InfluencerPost, "views" | "likes" | "comments" | "linkClicks">[]) => {
  const sum = (key: "views" | "likes" | "comments" | "linkClicks") =>
    posts.some((post) => post[key] !== null) ? posts.reduce((total, post) => total + (post[key] ?? 0), 0) : null;
  return { views: sum("views"), likes: sum("likes"), comments: sum("comments"), linkClicks: sum("linkClicks") };
};

// One influencer tagged on an event (the event page's Influencers card).
export const eventInfluencerSchema = z.object({
  id,
  eventId: id,
  influencerId: id,
  name: z.string(),
  photoUrl: z.string(),
  largest: influencerChannelSchema.nullable(),
  roles: influencerRoleSchema.array(),
  note: z.string(),
  posts: influencerPostSchema.array(),
});
export type EventInfluencer = z.infer<typeof eventInfluencerSchema>;
export const eventInfluencerListSchema = eventInfluencerSchema.array();

// Marketing › Overview's "Tagged, not posted yet" card: a person tagged on an
// event dated UNPOSTED_DAYS ago or later with no post recorded for that tag,
// most recent event first. `count` is every such tag; `rows` the first few.
export const UNPOSTED_DAYS = 60;
export const UNPOSTED_ROWS = 5;
export const unpostedTagSchema = z.object({
  linkId: id,
  influencerId: id,
  name: z.string(),
  eventId: id,
  eventTitle: z.string(),
  startsAt: timestamp,
});
export type UnpostedTag = z.infer<typeof unpostedTagSchema>;
export const unpostedTagsSchema = z.object({ count: z.number().int().nonnegative(), rows: z.array(unpostedTagSchema) });
export type UnpostedTags = z.infer<typeof unpostedTagsSchema>;

// One row of the influencer page's Events table. revenueCents is null for a
// viewer without costs.read; ticketsSold stays null until FLOW-631.
export const influencerEventSchema = z.object({
  linkId: id,
  eventId: id,
  title: z.string(),
  startsAt: timestamp,
  status: z.string(),
  internal: z.boolean(),
  roles: influencerRoleSchema.array(),
  note: z.string(),
  guestCount: z.number().nullable(),
  ticketsSold: z.number().nullable(),
  revenueCents: z.number().int().nullable(),
  postCount: z.number().int(),
  views: z.number().nullable(),
  linkClicks: z.number().nullable(),
  // FLOW-834: the latest Posted on of its posts (null when none has a date).
  lastPostedOn: localDate.nullable(),
});
export type InfluencerEvent = z.infer<typeof influencerEventSchema>;
export const influencerEventListSchema = influencerEventSchema.array();

// FLOW-834: the influencer page's At a glance. Followers adds up every channel
// with a count (null when none has one); Last post is the latest Posted on
// across the events they are tagged on.
export function followerTotal(channels: readonly Pick<InfluencerChannel, "followers">[]): { total: number | null; counted: number } {
  const counted = channels.filter((channel) => channel.followers !== null);
  return { total: counted.length ? counted.reduce((sum, channel) => sum + (channel.followers ?? 0), 0) : null, counted: counted.length };
}
export const lastPostedOn = (events: readonly Pick<InfluencerEvent, "lastPostedOn">[]): string | null =>
  events.reduce<string | null>((latest, event) => (event.lastPostedOn && (!latest || event.lastPostedOn > latest) ? event.lastPostedOn : latest), null);

// ---- Activity ------------------------------------------------------------------

// What was done with an influencer, newest first: an email drafted from a
// template (FLOW-809), an event tag (FLOW-784).
export const influencerActivitySchema = z.object({
  id,
  kind: z.enum(["email", "event", "note"]),
  summary: z.string(),
  actorName: z.string().nullable(),
  at: timestamp,
});
export type InfluencerActivity = z.infer<typeof influencerActivitySchema>;
export const influencerActivityListSchema = influencerActivitySchema.array();

// ---- Social leads (FLOW-783) -----------------------------------------------------

export { socialLeadSources };
export const isSocialSource = (source: string): source is SocialLeadSource =>
  (socialLeadSources as readonly string[]).includes(source);
// The channel a social source is, for its icon and profile link.
export const platformOfSource = (source: string): InfluencerPlatform | null => {
  switch (source) {
    case "Instagram": return "instagram";
    case "Facebook": return "facebook";
    case "TikTok": return "tiktok";
    case "LinkedIn": return "linkedin";
    default: return null;
  }
};

// The Closed column: Yes once the event is Closed or later, Lost when lost,
// otherwise No.
export const closedValues = ["yes", "no", "lost"] as const;
export type ClosedValue = (typeof closedValues)[number];
export const closedLabels: Record<ClosedValue, string> = { yes: "Yes", no: "No", lost: "Lost" };
export function closedValue(status: string): ClosedValue {
  if (status === "lost") return "lost";
  return status === "closed" || status === "finished" ? "yes" : "no";
}

export const socialLeadSchema = z.object({
  id,
  source: z.string(),
  platform: influencerPlatformSchema.nullable(),
  handle: z.string(),
  // The handle's profile page.
  url: z.string().nullable(),
  name: z.string(),
  // null for a viewer without contacts.read.
  phone: z.string().nullable(),
  email: z.string().nullable(),
  inquiry: z.string(),
  salesperson: z.object({ id, name: z.string() }).nullable(),
  status: z.string(),
  closed: z.enum(closedValues),
  createdAt: timestamp,
  // FLOW-783: a saved influencer with the same handle.
  influencer: z.object({ id, name: z.string() }).nullable(),
});
export type SocialLead = z.infer<typeof socialLeadSchema>;
export const socialLeadListSchema = socialLeadSchema.array();

// Handles compare bare and case-blind.
export const sameHandle = (a: string, b: string) =>
  normalizeHandle(a).toLowerCase() !== "" && normalizeHandle(a).toLowerCase() === normalizeHandle(b).toLowerCase();
