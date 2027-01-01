// Influencers, their channels, the events they are tagged on and
// their posts, and what was done with them.
import { sql } from "drizzle-orm";
import { boolean, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { influencerPlatforms, type InfluencerRole } from "../../../shared/influencers";
import { baseColumns, oneOf } from "../conventions";
import { trigram } from "./common";
import { events } from "./events";

// A local influencer Marketing keeps in touch with. Email and phone are contact
// details (contacts.read); favorite is the priority-list star; worked_with_us
// is set by hand and also reads true once they are tagged on an event.
export const influencers = pgTable(
  "influencers",
  {
    ...baseColumns(),
    name: text("name").notNull(),
    niche: text("niche").notNull().default(""),
    area: text("area").notNull().default(""),
    bio: text("bio").notNull().default(""),
    photoUrl: text("photo_url").notNull().default(""),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    // Not read or written: the influencer's notes are rows of notes_docs.
    // Holds the text they were made from.
    notes: text("notes").notNull().default(""),
    favorite: boolean("favorite").notNull().default(false),
    workedWithUs: boolean("worked_with_us").notNull().default(false),
  },
  (table) => [
    trigram("influencers_name_trgm_idx", table.name),
    index("influencers_favorite_idx").on(table.favorite).where(sql`${table.archivedAt} is null`),
  ],
).enableRLS();

// One social channel of an influencer: the platform, the bare handle, an
// optional profile link, and the followers count with the day it was read.
export const influencerChannels = pgTable(
  "influencer_channels",
  {
    ...baseColumns(),
    influencerId: uuid("influencer_id").notNull().references(() => influencers.id),
    platform: text("platform", { enum: influencerPlatforms }).notNull(),
    handle: text("handle").notNull(),
    link: text("link").notNull().default(""),
    followers: integer("followers"),
    followersReadOn: date("followers_read_on", { mode: "string" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("influencer_channels_influencer_idx").on(table.influencerId),
    index("influencer_channels_handle_idx").on(sql`lower(${table.handle})`).where(sql`${table.archivedAt} is null`),
    oneOf("influencer_channels_platform_check", table.platform, influencerPlatforms),
  ],
).enableRLS();

// An influencer tagged on an event: their own link, apart from the
// client or lead. Internal events can be tagged too. One live link per pair.
export const eventInfluencers = pgTable(
  "event_influencers",
  {
    ...baseColumns(),
    eventId: uuid("event_id").notNull().references(() => events.id),
    influencerId: uuid("influencer_id").notNull().references(() => influencers.id),
    // What they did: posted, attended, hosted, partnered (several allowed).
    roles: jsonb("roles").$type<InfluencerRole[]>().notNull().default([]),
    note: text("note").notNull().default(""),
  },
  (table) => [
    uniqueIndex("event_influencers_pair_idx").on(table.eventId, table.influencerId).where(sql`${table.archivedAt} is null`),
    index("event_influencers_influencer_idx").on(table.influencerId),
  ],
).enableRLS();

// A post an influencer made about an event, with its typed results.
export const influencerPosts = pgTable(
  "influencer_posts",
  {
    ...baseColumns(),
    eventInfluencerId: uuid("event_influencer_id").notNull().references(() => eventInfluencers.id),
    url: text("url").notNull().default(""),
    platform: text("platform", { enum: influencerPlatforms }).notNull().default("instagram"),
    postedOn: date("posted_on", { mode: "string" }),
    views: integer("views"),
    likes: integer("likes"),
    comments: integer("comments"),
    linkClicks: integer("link_clicks"),
  },
  (table) => [
    index("influencer_posts_link_idx").on(table.eventInfluencerId),
    oneOf("influencer_posts_platform_check", table.platform, influencerPlatforms),
  ],
).enableRLS();

// What was done with an influencer: an email drafted from a
// template, an event tag. Shown newest first on their page.
export const influencerActivityKinds = ["email", "event", "note"] as const;
export const influencerActivity = pgTable(
  "influencer_activity",
  {
    ...baseColumns(),
    influencerId: uuid("influencer_id").notNull().references(() => influencers.id),
    kind: text("kind", { enum: influencerActivityKinds }).notNull(),
    // The event of an entry about a tag; empty when it isn't known or was deleted for
    // good. Its name is read from the event, for the people who may open it, and never
    // stands in `summary`.
    eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
    summary: text("summary").notNull(),
  },
  (table) => [
    index("influencer_activity_influencer_idx").on(table.influencerId, table.createdAt),
    index("influencer_activity_event_idx").on(table.eventId),
    oneOf("influencer_activity_kind_check", table.kind, influencerActivityKinds),
  ],
).enableRLS();
