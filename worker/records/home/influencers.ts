import { and, asc, desc, eq, gte, inArray, isNull, notExists, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { Actor } from "../../../shared/access";
import { LIST_PAGE } from "../../../shared/list-pages";
import {
  closedValue,
  isSocialSource,
  largestChannel,
  normalizeHandle,
  platformOfSource,
  profileUrl,
  socialLeadSources,
  UNPOSTED_DAYS,
  UNPOSTED_ROWS,
  type EventInfluencer,
  type EventInfluencerInput,
  type EventInfluencerPatch,
  type Influencer,
  type InfluencerActivity,
  type InfluencerChannel,
  type InfluencerEvent,
  type InfluencerInput,
  type InfluencerPatch,
  type InfluencerPost,
  type InfluencerPostInput,
  type SocialLead,
  type UnpostedTags,
} from "../../../shared/influencers";
import { influencerChannelInputSchema } from "../../../shared/influencers";
import { can, socialLeadScope } from "../../../shared/policy";
import { addLocalDays, businessTimeToUtc, businessToday } from "../../../shared/time";
import { canSeeField, canSeePayments } from "../../../shared/visibility";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { eventInfluencers, events, influencerActivity, influencerChannels, influencerPosts, influencers, invoices, leads, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { keyset, stopAt, type Limited, type Page, type PageRequest } from "../core/paging";
import { findVisibleEvent, opensForActor, visibleEvents } from "../events/events";
import { ownLeads } from "../leads/leads";
import { recordNotesText, writeFirstNoteText } from "../notes/record-notes";

// Influencers: the list, the page, Add and edit, the favorite star;
// their event tags and posts; the Social leads view;
// what was done with them. marketing.read reads everything here but the social
// leads, which have their own rule (socialLeadScope); marketing.write changes it
// (the routes check both). Email and phone follow
// the contact-details rule; revenue follows who may see an event's financials.

type InfluencerRow = typeof influencers.$inferSelect;
type ChannelRow = typeof influencerChannels.$inferSelect;
type LinkRow = typeof eventInfluencers.$inferSelect;
type PostRow = typeof influencerPosts.$inferSelect;

const live = (table: { archivedAt: PgColumn }) => isNull(table.archivedAt);

const toChannel = (row: ChannelRow): InfluencerChannel => ({
  id: row.id,
  platform: row.platform,
  handle: row.handle,
  link: row.link,
  followers: row.followers,
  followersReadOn: row.followersReadOn,
  url: profileUrl(row.platform, row.handle, row.link),
});
const toPost = (row: PostRow): InfluencerPost => ({
  id: row.id,
  url: row.url,
  platform: row.platform,
  postedOn: row.postedOn,
  views: row.views,
  likes: row.likes,
  comments: row.comments,
  linkClicks: row.linkClicks,
});

// The audit snapshot: the record with its channels, no contact details hidden
// (history redacts per reader).
async function influencerSnapshot(tx: DbLike, id: string) {
  const [row] = await tx.select().from(influencers).where(eq(influencers.id, id));
  if (!row) throw notFound("Influencer");
  const channels = await tx.select().from(influencerChannels)
    .where(and(eq(influencerChannels.influencerId, id), live(influencerChannels)))
    .orderBy(asc(influencerChannels.sortOrder));
  return {
    name: row.name, niche: row.niche, area: row.area, bio: row.bio, photoUrl: row.photoUrl, email: row.email,
    phone: row.phone, favorite: row.favorite, workedWithUs: row.workedWithUs,
    channels: channels.map((channel) => `${channel.platform} @${channel.handle}${channel.followers === null ? "" : ` (${channel.followers})`}`),
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

// Channels of several influencers, live ones in the saved order.
async function channelsOf(db: DbLike, ids: string[]) {
  const map = new Map<string, InfluencerChannel[]>();
  if (!ids.length) return map;
  const rows = await db.select().from(influencerChannels)
    .where(and(inArray(influencerChannels.influencerId, ids), live(influencerChannels)))
    .orderBy(asc(influencerChannels.sortOrder), asc(influencerChannels.createdAt));
  for (const row of rows) map.set(row.influencerId, [...(map.get(row.influencerId) ?? []), toChannel(row)]);
  return map;
}

// Per influencer, how many live events they are tagged on, the latest
// one's date, and the invoice total of those events (null for a viewer who may
// not see financials company-wide).
async function eventFacts(db: DbLike, actor: Actor, ids: string[]) {
  const facts = new Map<string, { count: number; last: Date | null; revenue: number | null }>();
  if (!ids.length) return facts;
  const seesRevenue = canSeeField(actor, "financials");
  const rows = await db
    .select({
      influencerId: eventInfluencers.influencerId,
      count: sql<number>`count(*)::int`,
      last: sql<Date | null>`max(${events.startsAt})`,
      revenue: sql<number>`coalesce(sum(${invoices.amountTotal}), 0)::int`,
    })
    .from(eventInfluencers)
    .innerJoin(events, and(eq(events.id, eventInfluencers.eventId), isNull(events.archivedAt)))
    .leftJoin(invoices, and(eq(invoices.eventId, events.id), isNull(invoices.archivedAt)))
    .where(and(inArray(eventInfluencers.influencerId, ids), live(eventInfluencers)))
    .groupBy(eventInfluencers.influencerId);
  for (const row of rows) facts.set(row.influencerId, { count: row.count, last: row.last ? new Date(row.last) : null, revenue: seesRevenue ? row.revenue : null });
  return facts;
}

function toInfluencer(
  row: InfluencerRow,
  actor: Actor,
  channels: InfluencerChannel[],
  facts: { count: number; last: Date | null; revenue: number | null } | undefined,
  notes: string,
): Influencer {
  const seesContacts = can(actor, "contacts.read");
  return {
    id: row.id,
    name: row.name,
    niche: row.niche,
    area: row.area,
    bio: row.bio,
    photoUrl: row.photoUrl,
    email: seesContacts ? row.email : null,
    phone: seesContacts ? row.phone : null,
    notes,
    favorite: row.favorite,
    workedWithUs: row.workedWithUs || (facts?.count ?? 0) > 0,
    channels,
    largest: largestChannel(channels),
    eventCount: facts?.count ?? 0,
    lastEventAt: facts?.last?.toISOString() ?? null,
    totalRevenueCents: facts?.revenue ?? null,
    canEdit: can(actor, "marketing.write"),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function toInfluencers(db: DbLike, actor: Actor, rows: InfluencerRow[]): Promise<Influencer[]> {
  const ids = rows.map((row) => row.id);
  // Notes are the Company notes of each one's Notes card, as one text.
  const [channels, facts, notes] = await Promise.all([channelsOf(db, ids), eventFacts(db, actor, ids), recordNotesText(db, "influencer", ids)]);
  return rows.map((row) => toInfluencer(row, actor, channels.get(row.id) ?? [], facts.get(row.id), notes.get(row.id) ?? ""));
}

// GET /api/influencers: every live influencer, favorites first then by name.
// The list's filters (platform, favorites, followers) run in the browser.
export async function listInfluencers(db: DbLike, actor: Actor, options: { archived?: boolean } = {}): Promise<Influencer[]> {
  const rows = await db.select().from(influencers)
    .where(options.archived ? sql`${influencers.archivedAt} is not null` : live(influencers))
    .orderBy(desc(influencers.favorite), asc(sql`lower(${influencers.name})`), asc(influencers.id));
  return toInfluencers(db, actor, rows);
}

async function findInfluencer(db: DbLike, id: string, { archived = false, lock = false } = {}) {
  const query = db.select().from(influencers)
    .where(and(eq(influencers.id, id), archived ? sql`${influencers.archivedAt} is not null` : live(influencers)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw notFound("Influencer");
  return row;
}

// The influencer's Notes card: Marketing reads its Company notes (an archived
// influencer's too), and marketing.write changes them while the influencer is
// live, as with the rest of the page.
export async function mayWriteInfluencerNotes(db: DbLike, actor: Actor, id: string): Promise<boolean> {
  const [row] = await db.select({ archivedAt: influencers.archivedAt }).from(influencers).where(eq(influencers.id, id));
  if (!row) throw notFound("Influencer");
  return can(actor, "marketing.write") && !row.archivedAt;
}

export async function getInfluencer(db: DbLike, actor: Actor, id: string): Promise<Influencer> {
  const [row] = await db.select().from(influencers).where(eq(influencers.id, id));
  if (!row) throw notFound("Influencer");
  const [one] = await toInfluencers(db, actor, [row]);
  return one;
}

const writes = (actor: Actor) => {
  if (!can(actor, "marketing.write")) throw forbidden();
};

// Replaces an influencer's channels with the given rows (handles bare, in order).
async function saveChannels(tx: DbLike, actor: Actor, influencerId: string, channels: InfluencerInput["channels"]) {
  const parsed = (channels ?? []).map((channel) => influencerChannelInputSchema.parse(channel));
  await tx.update(influencerChannels)
    .set({ archivedAt: new Date(), updatedBy: actor.userId })
    .where(and(eq(influencerChannels.influencerId, influencerId), live(influencerChannels)));
  if (!parsed.length) return;
  await tx.insert(influencerChannels).values(parsed.map((channel, index) => ({
    influencerId,
    platform: channel.platform,
    handle: normalizeHandle(channel.handle),
    link: channel.link,
    followers: channel.followers,
    followersReadOn: channel.followersReadOn,
    sortOrder: index,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  })));
}

export async function createInfluencer(db: Db, actor: Actor, input: InfluencerInput): Promise<Influencer> {
  writes(actor);
  const { channels, notes, ...fields } = input;
  const id = await db.transaction(async (tx) => {
    const [row] = await tx.insert(influencers)
      .values({ ...fields, name: fields.name.trim(), createdBy: actor.userId, updatedBy: actor.userId })
      .returning({ id: influencers.id });
    await saveChannels(tx, actor, row.id, channels);
    await writeFirstNoteText(tx, actor, "influencer", row.id, notes);
    await writeAudit(tx, actor, { entityType: "influencer", entityId: row.id, action: "create", before: null, after: await influencerSnapshot(tx, row.id) });
    return row.id;
  });
  return getInfluencer(db, actor, id);
}

export async function updateInfluencer(db: Db, actor: Actor, id: string, patch: InfluencerPatch): Promise<Influencer> {
  writes(actor);
  const { channels, ...fields } = patch;
  await db.transaction(async (tx) => {
    await findInfluencer(tx, id, { lock: true });
    const before = await influencerSnapshot(tx, id);
    await tx.update(influencers)
      .set({ ...fields, ...(fields.name !== undefined && { name: fields.name.trim() }), updatedBy: actor.userId })
      .where(eq(influencers.id, id));
    if (channels !== undefined) await saveChannels(tx, actor, id, channels);
    await writeAudit(tx, actor, { entityType: "influencer", entityId: id, action: "update", before, after: await influencerSnapshot(tx, id) });
  });
  return getInfluencer(db, actor, id);
}

// The favorite star, one click from the list or the page.
export const setFavorite = (db: Db, actor: Actor, id: string, favorite: boolean) =>
  updateInfluencer(db, actor, id, { favorite });

// Delete (and Undo): the influencer is archived, never deleted.
export async function setInfluencerArchived(db: Db, actor: Actor, id: string, archived: boolean): Promise<{ id: string }> {
  writes(actor);
  await db.transaction(async (tx) => {
    await findInfluencer(tx, id, { archived: !archived, lock: true });
    const before = await influencerSnapshot(tx, id);
    await tx.update(influencers)
      .set({ archivedAt: archived ? new Date() : null, updatedBy: actor.userId })
      .where(eq(influencers.id, id));
    await writeAudit(tx, actor, { entityType: "influencer", entityId: id, action: archived ? "archive" : "restore", before, after: await influencerSnapshot(tx, id) });
  });
  return { id };
}

// ---- Activity -------------------------------------------------------

// Writes one entry and answers it in the Activity list's shape, actor's name
// included, so the Email card can show it straight away. A tag's entry is written
// with the tag (addEventInfluencer).
export async function addInfluencerActivity(tx: DbLike, actor: Actor, influencerId: string, kind: "email" | "note", summary: string): Promise<InfluencerActivity> {
  const [row] = await tx.insert(influencerActivity)
    .values({ influencerId, kind, summary, createdBy: actor.userId, updatedBy: actor.userId })
    .returning();
  const [who] = await tx.select({ name: users.name }).from(users).where(eq(users.id, actor.userId)).limit(1);
  return activityEntry(row, who?.name ?? null);
}
// What an entry about a tag says: the event's name for a person who may open it, and
// for anyone else only that there was one.
const taggedOn = (eventTitle: string | null) => `Tagged on ${eventTitle ?? "an event"}`;
// An entry about a tag never passes on its stored text.
const activityEntry = (entry: typeof influencerActivity.$inferSelect, actorName: string | null, eventTitle: string | null = null): InfluencerActivity => ({
  id: entry.id,
  kind: entry.kind,
  summary: entry.kind === "event" ? taggedOn(eventTitle) : entry.summary,
  actorName,
  at: entry.createdAt.toISOString(),
});

const MAX_ACTIVITY = 200;
export async function listInfluencerActivity(db: DbLike, actor: Actor, id: string): Promise<Limited<InfluencerActivity>> {
  await getInfluencer(db, actor, id);
  const { rows, more } = stopAt(await db
    .select({ entry: influencerActivity, actorName: users.name, eventTitle: events.title })
    .from(influencerActivity)
    .leftJoin(users, eq(users.id, influencerActivity.createdBy))
    .leftJoin(events, and(eq(events.id, influencerActivity.eventId), opensForActor(actor)))
    .where(and(eq(influencerActivity.influencerId, id), live(influencerActivity)))
    .orderBy(desc(influencerActivity.createdAt), desc(influencerActivity.id))
    .limit(MAX_ACTIVITY + 1), MAX_ACTIVITY);
  return { rows: rows.map(({ entry, actorName, eventTitle }) => activityEntry(entry, actorName, eventTitle)), more };
}

// ---- Event links ------------------------------------------------------

const linkSnapshot = (row: LinkRow) => ({
  eventId: row.eventId,
  influencerId: row.influencerId,
  roles: row.roles,
  note: row.note,
  archivedAt: row.archivedAt?.toISOString() ?? null,
});
const postSnapshot = (row: PostRow) => ({
  eventInfluencerId: row.eventInfluencerId, url: row.url, platform: row.platform, postedOn: row.postedOn,
  views: row.views, likes: row.likes, comments: row.comments, linkClicks: row.linkClicks,
});

async function postsOf(db: DbLike, linkIds: string[]) {
  const map = new Map<string, InfluencerPost[]>();
  if (!linkIds.length) return map;
  const rows = await db.select().from(influencerPosts)
    .where(and(inArray(influencerPosts.eventInfluencerId, linkIds), live(influencerPosts)))
    .orderBy(asc(influencerPosts.postedOn), asc(influencerPosts.createdAt));
  for (const row of rows) map.set(row.eventInfluencerId, [...(map.get(row.eventInfluencerId) ?? []), toPost(row)]);
  return map;
}

// The influencers tagged on one event, with their posts (the event page's
// Influencers card). The event must be one the viewer can open.
export async function listEventInfluencers(db: DbLike, actor: Actor, eventId: string): Promise<EventInfluencer[]> {
  await findVisibleEvent(db, actor, eventId);
  const rows = await db
    .select({ link: eventInfluencers, influencer: influencers })
    .from(eventInfluencers)
    .innerJoin(influencers, eq(influencers.id, eventInfluencers.influencerId))
    .where(and(eq(eventInfluencers.eventId, eventId), live(eventInfluencers)))
    .orderBy(asc(eventInfluencers.createdAt));
  const [channels, posts] = await Promise.all([
    channelsOf(db, rows.map((row) => row.influencer.id)),
    postsOf(db, rows.map((row) => row.link.id)),
  ]);
  return rows.map(({ link, influencer }) => ({
    id: link.id,
    eventId: link.eventId,
    influencerId: link.influencerId,
    name: influencer.name,
    photoUrl: influencer.photoUrl,
    largest: largestChannel(channels.get(influencer.id) ?? []),
    roles: link.roles,
    note: link.note,
    posts: posts.get(link.id) ?? [],
  }));
}

async function findLink(tx: DbLike, eventId: string, linkId: string) {
  const [row] = await tx.select().from(eventInfluencers)
    .where(and(eq(eventInfluencers.id, linkId), eq(eventInfluencers.eventId, eventId), live(eventInfluencers)))
    .for("update");
  if (!row) throw notFound("Influencer tag");
  return row;
}

export async function addEventInfluencer(db: Db, actor: Actor, eventId: string, input: EventInfluencerInput): Promise<EventInfluencer[]> {
  writes(actor);
  await db.transaction(async (tx) => {
    await findVisibleEvent(tx, actor, eventId);
    const influencer = await findInfluencer(tx, input.influencerId);
    const [taken] = await tx.select({ id: eventInfluencers.id }).from(eventInfluencers)
      .where(and(eq(eventInfluencers.eventId, eventId), eq(eventInfluencers.influencerId, input.influencerId), live(eventInfluencers)));
    if (taken) throw new ApiError(409, "ALREADY_EXISTS", `${influencer.name} is already tagged on this event.`);
    const [row] = await tx.insert(eventInfluencers)
      .values({ eventId, influencerId: input.influencerId, roles: input.roles ?? [], note: input.note ?? "", createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "event_influencer", entityId: row.id, action: "create", before: null, after: linkSnapshot(row) });
    await tx.insert(influencerActivity)
      .values({ influencerId: input.influencerId, kind: "event", eventId, summary: taggedOn(null), createdBy: actor.userId, updatedBy: actor.userId });
  });
  return listEventInfluencers(db, actor, eventId);
}

export async function updateEventInfluencer(db: Db, actor: Actor, eventId: string, linkId: string, patch: EventInfluencerPatch): Promise<EventInfluencer[]> {
  writes(actor);
  await db.transaction(async (tx) => {
    await findVisibleEvent(tx, actor, eventId);
    const before = await findLink(tx, eventId, linkId);
    const [row] = await tx.update(eventInfluencers)
      .set({ ...patch, updatedBy: actor.userId })
      .where(eq(eventInfluencers.id, linkId))
      .returning();
    await writeAudit(tx, actor, { entityType: "event_influencer", entityId: linkId, action: "update", before: linkSnapshot(before), after: linkSnapshot(row) });
  });
  return listEventInfluencers(db, actor, eventId);
}

// Remove: the tag is archived with its posts.
export async function removeEventInfluencer(db: Db, actor: Actor, eventId: string, linkId: string): Promise<EventInfluencer[]> {
  writes(actor);
  await db.transaction(async (tx) => {
    await findVisibleEvent(tx, actor, eventId);
    const before = await findLink(tx, eventId, linkId);
    const now = new Date();
    const [row] = await tx.update(eventInfluencers).set({ archivedAt: now, updatedBy: actor.userId }).where(eq(eventInfluencers.id, linkId)).returning();
    await tx.update(influencerPosts).set({ archivedAt: now, updatedBy: actor.userId })
      .where(and(eq(influencerPosts.eventInfluencerId, linkId), live(influencerPosts)));
    await writeAudit(tx, actor, { entityType: "event_influencer", entityId: linkId, action: "archive", before: linkSnapshot(before), after: linkSnapshot(row) });
  });
  return listEventInfluencers(db, actor, eventId);
}

export async function addInfluencerPost(db: Db, actor: Actor, eventId: string, linkId: string, input: InfluencerPostInput): Promise<EventInfluencer[]> {
  writes(actor);
  await db.transaction(async (tx) => {
    await findVisibleEvent(tx, actor, eventId);
    await findLink(tx, eventId, linkId);
    const [row] = await tx.insert(influencerPosts)
      .values({ eventInfluencerId: linkId, ...input, createdBy: actor.userId, updatedBy: actor.userId })
      .returning();
    await writeAudit(tx, actor, { entityType: "influencer_post", entityId: row.id, action: "create", before: null, after: postSnapshot(row) });
  });
  return listEventInfluencers(db, actor, eventId);
}

export async function removeInfluencerPost(db: Db, actor: Actor, eventId: string, linkId: string, postId: string): Promise<EventInfluencer[]> {
  writes(actor);
  await db.transaction(async (tx) => {
    await findVisibleEvent(tx, actor, eventId);
    await findLink(tx, eventId, linkId);
    const [before] = await tx.select().from(influencerPosts)
      .where(and(eq(influencerPosts.id, postId), eq(influencerPosts.eventInfluencerId, linkId), live(influencerPosts)));
    if (!before) throw notFound("Post");
    const [row] = await tx.update(influencerPosts).set({ archivedAt: new Date(), updatedBy: actor.userId }).where(eq(influencerPosts.id, postId)).returning();
    await writeAudit(tx, actor, { entityType: "influencer_post", entityId: postId, action: "archive", before: postSnapshot(before), after: postSnapshot(row) });
  });
  return listEventInfluencers(db, actor, eventId);
}

// Marketing › Overview's "Tagged, not posted yet": live tags of live
// influencers on events the viewer can open, dated UNPOSTED_DAYS ago or later
// (business days), with no live post. Most recent event first.
export async function listUnpostedTags(db: DbLike, actor: Actor, now = new Date()): Promise<UnpostedTags> {
  const since = businessTimeToUtc(addLocalDays(businessToday(now), -UNPOSTED_DAYS), "00:00");
  const posted = db.select({ id: influencerPosts.id }).from(influencerPosts)
    .where(and(eq(influencerPosts.eventInfluencerId, eventInfluencers.id), live(influencerPosts)));
  const rows = await db
    .select({ linkId: eventInfluencers.id, influencerId: influencers.id, name: influencers.name, eventId: events.id, eventTitle: events.title, startsAt: events.startsAt })
    .from(eventInfluencers)
    .innerJoin(influencers, and(eq(influencers.id, eventInfluencers.influencerId), live(influencers)))
    .innerJoin(events, and(eq(events.id, eventInfluencers.eventId), isNull(events.archivedAt), visibleEvents(actor), gte(events.startsAt, since)))
    .where(and(live(eventInfluencers), notExists(posted)))
    .orderBy(desc(events.startsAt), asc(influencers.name), asc(eventInfluencers.id));
  return {
    count: rows.length,
    rows: rows.slice(0, UNPOSTED_ROWS).map((row) => ({ ...row, startsAt: row.startsAt.toISOString() })),
  };
}

// The influencer page's Events table: one row per tagged event the viewer can
// open. Revenue is the event's invoice total, for those who may see its
// financials; Tickets sold stays "—" until ticket sales are linked.
export async function listInfluencerEvents(db: DbLike, actor: Actor, id: string): Promise<InfluencerEvent[]> {
  await getInfluencer(db, actor, id);
  const rows = await db
    .select({
      link: eventInfluencers,
      event: { id: events.id, title: events.title, startsAt: events.startsAt, status: events.status, internal: events.internal, guestCount: events.guestCount, assignedSalespersonId: events.assignedSalespersonId },
      invoiceTotal: invoices.amountTotal,
    })
    .from(eventInfluencers)
    .innerJoin(events, and(eq(events.id, eventInfluencers.eventId), isNull(events.archivedAt), visibleEvents(actor)))
    .leftJoin(invoices, and(eq(invoices.eventId, events.id), isNull(invoices.archivedAt)))
    .where(and(eq(eventInfluencers.influencerId, id), live(eventInfluencers)))
    .orderBy(desc(events.startsAt), desc(events.id));
  const posts = await postsOf(db, rows.map((row) => row.link.id));
  return rows.map(({ link, event, invoiceTotal }) => {
    const own = posts.get(link.id) ?? [];
    const sum = (key: "views" | "linkClicks") => (own.some((post) => post[key] !== null) ? own.reduce((total, post) => total + (post[key] ?? 0), 0) : null);
    return {
      linkId: link.id,
      eventId: event.id,
      title: event.title,
      startsAt: event.startsAt.toISOString(),
      status: event.status,
      internal: event.internal,
      roles: link.roles,
      note: link.note,
      guestCount: event.guestCount,
      ticketsSold: null,
      revenueCents: canSeePayments(actor, { assignedSalespersonId: event.assignedSalespersonId }) ? (invoiceTotal ?? null) : null,
      postCount: own.length,
      views: sum("views"),
      linkClicks: sum("linkClicks"),
      lastPostedOn: own.reduce<string | null>((latest, post) => (post.postedOn && (!latest || post.postedOn > latest) ? post.postedOn : latest), null),
    };
  });
}

// ---- Social leads -----------------------------------------------------

const socialLeadRows = (db: DbLike) =>
  db
    .select({
      id: leads.id,
      source: leads.source,
      handle: leads.socialHandle,
      name: leads.name,
      phone: leads.phone,
      email: leads.email,
      message: leads.message,
      notes: leads.notes,
      status: leads.status,
      createdAt: leads.receivedAt,
      salespersonId: leads.assignedSalespersonId,
      salespersonName: users.name,
    })
    .from(leads)
    .leftJoin(users, eq(users.id, leads.assignedSalespersonId));
type SocialLeadRow = Awaited<ReturnType<typeof socialLeadRows>>[number];

// The live leads whose source is Instagram, Facebook, TikTok or LinkedIn, for
// Marketing › Influencers › Social Leads. socialLeadScope says whose: a person
// who reads leads gets the ones they may read, anyone else with marketing.write
// all of them, and nobody else any (403). Phone and email follow the
// contact-details rule. One page at a time, the newest lead first.
export async function listSocialLeads(db: DbLike, actor: Actor, request: PageRequest = {}): Promise<Page<SocialLead>> {
  const scope = socialLeadScope(actor);
  if (scope === "none") throw forbidden();
  const list = keyset<SocialLeadRow>([
    { column: leads.receivedAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
    { column: leads.id, type: "uuid", desc: true, of: (row) => row.id },
  ], request, LIST_PAGE.socialLeads);
  const rows = await socialLeadRows(db)
    .where(and(isNull(leads.archivedAt), inArray(leads.source, [...socialLeadSources]), scope === "own" ? ownLeads(actor.userId) : undefined, list.where))
    .orderBy(...list.orderBy)
    .limit(list.limit);
  return list.page(rows, async (kept) => {
    const handles = kept.map((row) => normalizeHandle(row.handle).toLowerCase()).filter(Boolean);
    const matches = handles.length
      ? await db.select({ handle: influencerChannels.handle, id: influencers.id, name: influencers.name })
        .from(influencerChannels)
        .innerJoin(influencers, and(eq(influencers.id, influencerChannels.influencerId), live(influencers)))
        .where(and(live(influencerChannels), inArray(sql`lower(${influencerChannels.handle})`, handles)))
      : [];
    const byHandle = new Map(matches.map((match) => [match.handle.toLowerCase(), { id: match.id, name: match.name }]));
    const seesContacts = can(actor, "contacts.read");
    return kept.map((row): SocialLead => {
      const platform = isSocialSource(row.source) ? platformOfSource(row.source) : null;
      const handle = normalizeHandle(row.handle);
      return {
        id: row.id,
        source: row.source,
        platform,
        handle,
        url: platform && handle ? profileUrl(platform, handle) : null,
        name: row.name,
        phone: seesContacts ? row.phone : null,
        email: seesContacts ? row.email : null,
        inquiry: (row.message || plainText(row.notes)).trim(),
        salesperson: row.salespersonId ? { id: row.salespersonId, name: row.salespersonName ?? "" } : null,
        status: row.status,
        closed: closedValue(row.status),
        createdAt: row.createdAt.toISOString(),
        influencer: byHandle.get(handle.toLowerCase()) ?? null,
      };
    });
  });
}

// The lead's notes (TipTap JSON) as one line of text.
function plainText(doc: unknown): string {
  const walk = (node: unknown): string => {
    if (!node || typeof node !== "object") return "";
    const value = node as { type?: string; text?: string; content?: unknown[] };
    if (value.type === "text") return value.text ?? "";
    return (value.content ?? []).map(walk).join(value.type === "paragraph" ? "" : " ");
  };
  return walk(doc).replace(/\s+/g, " ");
}
