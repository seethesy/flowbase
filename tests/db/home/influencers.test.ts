import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { EventInfluencer, Influencer, InfluencerActivity, InfluencerEvent, SocialLead, UnpostedTags } from "../../../shared/influencers";
import { fillText, type EmailFill, type EmailTemplate } from "../../../shared/email-templates";
import type { EventCardState } from "../../../shared/event-cards";
import { LIST_PAGE } from "../../../shared/list-pages";
import { defaultMatrix, setPolicyMatrix, type AreaKey, type Level } from "../../../shared/role-permissions";
import { everyPage } from "../every-page";

// Influencers, their event tags and posts, the Social
// leads view and the influencer Email button's fill and activity
// note, through the real API and database. Synthetic people only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const as = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const ids = {
  admin: "c7820000-0000-4000-8000-000000000001",
  marketer: "c7820000-0000-4000-8000-000000000002",
  partTimer: "c7820000-0000-4000-8000-000000000003",
  seller: "c7820000-0000-4000-8000-000000000004",
  otherSeller: "c7820000-0000-4000-8000-000000000005",
  manager: "c7820000-0000-4000-8000-000000000006",
};
const admin = as(ids.admin, "admin");
const marketer = as(ids.marketer, "marketing");
// Part Time Staff: marketing.read like every role, but no Contact details,
// no financials and no marketing.write.
const partTimer = as(ids.partTimer, "part_time_staff");
const seller = as(ids.seller, "salesperson");
const manager = as(ids.manager, "sales_manager");

const sunny = {
  name: "Sunny Eats",
  niche: "Food",
  area: "Brooklyn",
  email: "sunny@example.com",
  phone: "202-555-0134",
  channels: [
    { platform: "instagram", handle: "@sunny.eats", followers: 48_200, followersReadOn: "2026-12-01" },
    { platform: "tiktok", handle: "sunny.eats", followers: 12_000 },
  ],
};

const tables = "influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, events, leads, communications, audit_log";
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.execute(sql`truncate table ${sql.raw(tables)} cascade`);
  await db.insert(schema.users).values([
    { id: ids.admin, authId: "a7820000-0000-4000-8000-000000000001", email: "admin.influencers@example.com", name: "Synthetic Admin", role: "admin", mobile: "" },
    { id: ids.marketer, authId: "a7820000-0000-4000-8000-000000000002", email: "marketer.influencers@example.com", name: "Synthetic Marketer", role: "marketing", mobile: "" },
    { id: ids.partTimer, authId: "a7820000-0000-4000-8000-000000000003", email: "parttime.influencers@example.com", name: "Synthetic Part-timer", role: "part_time_staff", mobile: "" },
    { id: ids.seller, authId: "a7820000-0000-4000-8000-000000000004", email: "seller.influencers@example.com", name: "Synthetic Seller", role: "salesperson", mobile: "" },
    { id: ids.otherSeller, authId: "a7820000-0000-4000-8000-000000000005", email: "other.influencers@example.com", name: "Other Seller", role: "salesperson", mobile: "" },
    { id: ids.manager, authId: "a7820000-0000-4000-8000-000000000006", email: "manager.influencers@example.com", name: "Synthetic Manager", role: "sales_manager", mobile: "" },
  ]).onConflictDoNothing();
});
beforeEach(async () => {
  setPolicyMatrix(null);
  await db.execute(sql`truncate table ${sql.raw(tables)} cascade`);
});
afterAll(async () => {
  setPolicyMatrix(null);
  await db.execute(sql`truncate table ${sql.raw(tables)} cascade`);
  await db.execute(sql`delete from users where id in (${sql.join(Object.values(ids).map((id) => sql`${id}`), sql`, `)})`);
  await client.end();
});

// One role's levels on Roles & Access, the rest as seeded, until the next test.
const setLevels = (role: Role, levels: Partial<Record<AreaKey, Level>>) =>
  setPolicyMatrix({ ...defaultMatrix, [role]: { ...defaultMatrix[role], ...levels } });

const newEvent = async (title: string, extra: Partial<typeof schema.events.$inferInsert> = {}) => {
  const [row] = await db.insert(schema.events).values({ title, startsAt: new Date("2026-12-20T23:00:00Z"), ...extra }).returning();
  return row.id;
};

describe("influencers", () => {
  it("adds an influencer with channels, names the largest channel, and stars it", async () => {
    const created = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
    expect(created).toMatchObject({ name: "Sunny Eats", niche: "Food", favorite: false, workedWithUs: false, eventCount: 0, canEdit: true });
    expect(created.channels.map((channel) => [channel.platform, channel.handle, channel.followers])).toEqual([
      ["instagram", "sunny.eats", 48_200], ["tiktok", "sunny.eats", 12_000],
    ]);
    expect(created.largest).toMatchObject({ platform: "instagram", followers: 48_200, url: "https://www.instagram.com/sunny.eats/" });

    const plain = await marketer.send<Influencer>("POST", "/api/influencers", { name: "Quiet Creator" }, 201);
    const starred = await marketer.send<Influencer>("POST", `/api/influencers/${plain.id}/favorite`, { favorite: true });
    expect(starred.favorite).toBe(true);
    // Favorites first, then by name.
    const list = await marketer.send<Influencer[]>("GET", "/api/influencers");
    expect(list.map((one) => one.name)).toEqual(["Quiet Creator", "Sunny Eats"]);

    // Edit replaces the channels and keeps the rest.
    const edited = await marketer.send<Influencer>("PATCH", `/api/influencers/${created.id}`, {
      area: "Queens", channels: [{ platform: "youtube", handle: "https://www.youtube.com/@sunny.eats", followers: 500 }],
    });
    expect(edited).toMatchObject({ area: "Queens", niche: "Food" });
    expect(edited.channels.map((channel) => [channel.platform, channel.handle])).toEqual([["youtube", "sunny.eats"]]);
    expect(edited.largest?.platform).toBe("youtube");

    // Archive takes it off the list; Show archived and Restore bring it back.
    await marketer.send("POST", `/api/influencers/${plain.id}/archive`, {});
    expect((await marketer.send<Influencer[]>("GET", "/api/influencers")).map((one) => one.name)).toEqual(["Sunny Eats"]);
    expect((await marketer.send<Influencer[]>("GET", "/api/influencers?archived=true")).map((one) => one.name)).toEqual(["Quiet Creator"]);
    await marketer.send("POST", `/api/influencers/${plain.id}/restore`, {});
    expect((await marketer.send<Influencer[]>("GET", "/api/influencers")).length).toBe(2);
  });

  it("lets every Marketing reader see them, hides contact details by role, and keeps writes to marketing.write", async () => {
    const created = await admin.send<Influencer>("POST", "/api/influencers", sunny, 201);
    const seen = await partTimer.send<Influencer>("GET", `/api/influencers/${created.id}`);
    expect(seen).toMatchObject({ name: "Sunny Eats", email: null, phone: null, canEdit: false, totalRevenueCents: null });
    expect((await admin.send<Influencer>("GET", `/api/influencers/${created.id}`)).email).toBe("sunny@example.com");
    expect((await partTimer.call("POST", "/api/influencers", { name: "Mine" })).status).toBe(403);
    expect((await partTimer.call("PATCH", `/api/influencers/${created.id}`, { name: "Mine" })).status).toBe(403);
    expect((await partTimer.call("POST", `/api/influencers/${created.id}/favorite`, { favorite: true })).status).toBe(403);
    expect((await marketer.call("POST", "/api/influencers", { name: "" })).status).toBe(400);
    expect((await marketer.call("GET", "/api/influencers/00000000-0000-4000-8000-000000000000")).status).toBe(404);
  });
});

describe("event tags and posts", () => {
  it("tags an influencer on an event, sums their posts and lists the event on their page", async () => {
    const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
    const night = await newEvent("Synthetic movie night", { guestCount: 80, status: "preparation", assignedSalespersonId: ids.seller });
    const tagged = await marketer.send<EventInfluencer[]>("POST", `/api/events/${night}/influencers`, {
      influencerId: influencer.id, roles: ["posted", "attended"], note: "Two reels",
    }, 201);
    expect(tagged).toHaveLength(1);
    expect(tagged[0]).toMatchObject({ name: "Sunny Eats", roles: ["posted", "attended"], note: "Two reels", posts: [] });
    expect(tagged[0].largest?.handle).toBe("sunny.eats");
    // Tagged twice is refused.
    expect((await marketer.call("POST", `/api/events/${night}/influencers`, { influencerId: influencer.id })).status).toBe(409);

    const link = tagged[0].id;
    await marketer.send("POST", `/api/events/${night}/influencers/${link}/posts`, { url: "https://www.instagram.com/p/one/", platform: "instagram", postedOn: "2026-11-01", views: 2000, likes: 150, linkClicks: 12 }, 201);
    const withPosts = await marketer.send<EventInfluencer[]>("POST", `/api/events/${night}/influencers/${link}/posts`, { platform: "tiktok", postedOn: "2026-11-03", views: 1500, linkClicks: 8 }, 201);
    expect(withPosts[0].posts).toHaveLength(2);

    const edited = await marketer.send<EventInfluencer[]>("PATCH", `/api/events/${night}/influencers/${link}`, { roles: ["hosted"], note: "" });
    expect(edited[0]).toMatchObject({ roles: ["hosted"], note: "" });

    // The influencer's page: the event with its numbers; worked with us now.
    const events = await marketer.send<InfluencerEvent[]>("GET", `/api/influencers/${influencer.id}/events`);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ eventId: night, title: "Synthetic movie night", guestCount: 80, roles: ["hosted"], postCount: 2, views: 3500, linkClicks: 20, lastPostedOn: "2026-11-03" });
    // No invoice yet, and Marketing may not see payments anyway.
    expect(events[0].revenueCents).toBeNull();
    const refreshed = await marketer.send<Influencer>("GET", `/api/influencers/${influencer.id}`);
    expect(refreshed).toMatchObject({ workedWithUs: true, eventCount: 1 });
    expect(refreshed.lastEventAt).not.toBeNull();
    // The tag is in the influencer's activity.
    const activity = await marketer.send<InfluencerActivity[]>("GET", `/api/influencers/${influencer.id}/activity`);
    expect(activity.map((entry) => [entry.kind, entry.summary])).toEqual([["event", "Tagged on Synthetic movie night"]]);

    // Staff can't see an event they don't work, nor tag anyone.
    expect((await partTimer.call("GET", `/api/events/${night}/influencers`)).status).toBe(404);
    expect((await marketer.call("POST", `/api/events/${night}/influencers`, { influencerId: "00000000-0000-4000-8000-000000000000" })).status).toBe(404);

    // Remove takes the tag and its posts off the event and the page.
    const removedPost = await marketer.send<EventInfluencer[]>("DELETE", `/api/events/${night}/influencers/${link}/posts/${withPosts[0].posts[0].id}`);
    expect(removedPost[0].posts).toHaveLength(1);
    const removed = await marketer.send<EventInfluencer[]>("DELETE", `/api/events/${night}/influencers/${link}`);
    expect(removed).toEqual([]);
    expect(await marketer.send<InfluencerEvent[]>("GET", `/api/influencers/${influencer.id}/events`)).toEqual([]);
  });

  describe("in the influencer's activity", () => {
    const activityOf = (who: typeof admin, id: string) => who.send<InfluencerActivity[]>("GET", `/api/influencers/${id}/activity`);
    const said = (entries: InfluencerActivity[]) => entries.map((entry) => entry.summary);

    it("names the event to the people who may open it, and tells anyone else only that there was one", async () => {
      const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
      const night = await newEvent("Synthetic movie night");
      await marketer.send("POST", `/api/events/${night}/influencers`, { influencerId: influencer.id }, 201);
      await marketer.send("POST", "/api/email-templates/used", { influencerId: influencer.id, subject: "Brunch on Sunday" }, 201);
      const named = await activityOf(admin, influencer.id);
      expect(said(named)).toEqual(["Email drafted: Brunch on Sunday", "Tagged on Synthetic movie night"]);
      expect(await activityOf(marketer, influencer.id)).toEqual(named);
      // The same entries, with their time and maker.
      for (const who of [seller, partTimer])
        expect(await activityOf(who, influencer.id)).toEqual([named[0], { ...named[1], summary: "Tagged on an event" }]);
      expect(named[1].actorName).toBe("Synthetic Marketer");
    });

    it("follows the event's name, and stays when the tag is removed and when the event is deleted", async () => {
      const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
      const night = await newEvent("Synthetic movie night");
      const [link] = await marketer.send<EventInfluencer[]>("POST", `/api/events/${night}/influencers`, { influencerId: influencer.id }, 201);
      await db.update(schema.events).set({ title: "Synthetic film night" }).where(sql`id = ${night}`);
      const renamed = await activityOf(admin, influencer.id);
      expect(said(renamed)).toEqual(["Tagged on Synthetic film night"]);
      await marketer.send("DELETE", `/api/events/${night}/influencers/${link.id}`);
      expect(await activityOf(admin, influencer.id)).toEqual(renamed);
      await db.update(schema.events).set({ archivedAt: new Date() }).where(sql`id = ${night}`);
      expect(await activityOf(admin, influencer.id)).toEqual(renamed);
    });

    it("passes on no stored text of an entry that has no event", async () => {
      const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
      await db.insert(schema.influencerActivity).values({ influencerId: influencer.id, kind: "event", summary: "Tagged on Synthetic secret night", createdBy: ids.marketer });
      for (const who of [admin, marketer, seller, partTimer])
        expect(said(await activityOf(who, influencer.id))).toEqual(["Tagged on an event"]);
    });
  });
});

// With no choice of its own, an event shows the Influencers card only
// when it is on Marketing › Events or has someone tagged; the event's own
// choice wins both ways.
describe("the event page's Influencers card", () => {
  const hidden = async (eventId: string) => (await admin.send<EventCardState>("GET", `/api/events/${eventId}/cards`)).hidden;

  it("shows on a marketing event and on an event with someone tagged, and nowhere else", async () => {
    const plain = await newEvent("Synthetic plain dinner");
    const popUp = await newEvent("Synthetic pop-up", { marketing: true });
    const tasting = await newEvent("Synthetic tasting");
    // Not a marketing event and no one tagged.
    expect(await hidden(plain)).toContain("influencers");
    // On Marketing › Events, even with no one tagged.
    expect(await hidden(popUp)).not.toContain("influencers");
    // Someone tagged and no choice stored.
    const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
    const [tag] = await marketer.send<EventInfluencer[]>("POST", `/api/events/${tasting}/influencers`, { influencerId: influencer.id }, 201);
    expect(await hidden(tasting)).not.toContain("influencers");
    // A removed tag no longer counts.
    await marketer.send("DELETE", `/api/events/${tasting}/influencers/${tag.id}`);
    expect(await hidden(tasting)).toContain("influencers");
  });

  it("follows the event's own choice over the rule", async () => {
    const plain = await newEvent("Synthetic plain dinner");
    const tasting = await newEvent("Synthetic tasting");
    const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
    await marketer.send("POST", `/api/events/${tasting}/influencers`, { influencerId: influencer.id }, 201);
    const shown = await admin.send<EventCardState>("PUT", `/api/events/${plain}/cards`, { cards: { influencers: true } });
    expect(shown.hidden).not.toContain("influencers");
    const off = await admin.send<EventCardState>("PUT", `/api/events/${tasting}/cards`, { cards: { influencers: false } });
    expect(off.hidden).toContain("influencers");
    expect(await hidden(tasting)).toContain("influencers");
    // Canva designs is a card the event can hide too.
    expect((await admin.send<EventCardState>("PUT", `/api/events/${plain}/cards`, { cards: { "canva-designs": false } })).hidden).toContain("canva-designs");
  });
});

describe("social leads", () => {
  const newLead = (eventName: string, values: Partial<typeof schema.leads.$inferInsert>) =>
    db.insert(schema.leads).values({ eventName, ...values });

  it("lists leads from a social source with their handle and matches a saved influencer", async () => {
    const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
    await newLead("Birthday dinner", { source: "Instagram", socialHandle: "@Sunny.Eats", name: "Synthetic Lead", email: "lead@example.com", phone: "202-555-0199", message: "Can you do 40 people?", status: "negotiation", assignedSalespersonId: ids.seller });
    await newLead("Office party", { source: "TikTok", socialHandle: "party.planner", name: "Other Lead", status: "closed", assignedSalespersonId: ids.otherSeller });
    await newLead("Phone lead", { source: "Phone", name: "Phone Lead", status: "negotiation" });
    await newLead("Lost one", { source: "Facebook", name: "Lost Lead", status: "lost" });

    const all = await marketer.send<SocialLead[]>("GET", "/api/marketing/social-leads");
    expect(all.map((lead) => [lead.source, lead.handle, lead.name, lead.closed])).toEqual([
      ["Facebook", "", "Lost Lead", "lost"],
      ["TikTok", "party.planner", "Other Lead", "yes"],
      ["Instagram", "Sunny.Eats", "Synthetic Lead", "no"],
    ]);
    const dinner = all.find((lead) => lead.name === "Synthetic Lead")!;
    expect(dinner).toMatchObject({ platform: "instagram", url: "https://www.instagram.com/Sunny.Eats/", inquiry: "Can you do 40 people?", salesperson: { id: ids.seller, name: "Synthetic Seller" } });
    expect(dinner.influencer).toEqual({ id: influencer.id, name: "Sunny Eats" });
    // Contact details follow contacts.read.
    expect(dinner).toMatchObject({ email: "lead@example.com", phone: "202-555-0199" });
    setLevels("marketing", { contacts: "none" });
    expect((await marketer.send<SocialLead[]>("GET", "/api/marketing/social-leads")).find((lead) => lead.name === "Synthetic Lead")).toMatchObject({ email: null, phone: null });
    setPolicyMatrix(null);
    // The lead keeps its handle through the lead routes too (still an ordinary lead).
    const lead = await admin.send<{ socialHandle: string; source: string }>("GET", `/api/leads/${dinner.id}`);
    expect(lead).toMatchObject({ source: "Instagram", socialHandle: "@Sunny.Eats" });
    const changed = await admin.send<{ socialHandle: string }>("PUT", `/api/leads/${dinner.id}`, { socialHandle: "@sunny.eats.nyc" });
    expect(changed.socialHandle).toBe("@sunny.eats.nyc");
  });

  // Names of the social leads someone gets, sorted.
  const namesFor = async (who: ReturnType<typeof as>) => (await who.send<SocialLead[]>("GET", "/api/marketing/social-leads")).map((lead) => lead.name).sort();
  const seedOwners = async () => {
    await newLead("Birthday dinner", { source: "Instagram", name: "Seller's", status: "negotiation", assignedSalespersonId: ids.seller });
    await newLead("Office party", { source: "TikTok", name: "Colleague's", status: "closed", assignedSalespersonId: ids.otherSeller });
    await newLead("Picnic", { source: "LinkedIn", name: "Nobody's", status: "p_creation" });
    await newLead("Phone lead", { source: "Phone", name: "Phone Lead", status: "negotiation" });
  };
  const everyone = ["Colleague's", "Nobody's", "Seller's"];

  it("gives a person who reads leads the ones they may read, Marketing all of them and nobody else any", async () => {
    await seedOwners();
    for (const who of [admin, manager, marketer]) expect(await namesFor(who)).toEqual(everyone);
    // Their own, and neither a colleague's nor one without a salesperson.
    expect(await namesFor(seller)).toEqual(["Seller's"]);
    for (const who of [partTimer, as(ids.partTimer, "staff"), as(ids.partTimer, "kitchen_lead")])
      await who.send("GET", "/api/marketing/social-leads", undefined, 403);
  });

  it("follows the Leads and Marketing Photos levels of Roles & Access", async () => {
    await seedOwners();
    const list = "/api/marketing/social-leads";
    // No leads, and no change to Marketing either.
    setLevels("salesperson", { leads: "none", marketing_photos: "read" });
    await seller.send("GET", list, undefined, 403);
    setLevels("salesperson", { leads: "none", marketing_photos: "write" });
    expect(await namesFor(seller)).toEqual(everyone);
    setLevels("salesperson", { leads: "read" });
    expect(await namesFor(seller)).toEqual(everyone);
    // Leads at Own decides, whatever the level of Marketing Photos.
    await newLead("Brunch", { source: "Facebook", name: "Marketer's", assignedSalespersonId: ids.marketer });
    setLevels("marketing", { leads: "own" });
    expect(await namesFor(marketer)).toEqual(["Marketer's"]);
    setLevels("marketing", { leads: "none", marketing_photos: "read" });
    await marketer.send("GET", list, undefined, 403);
  });

  it("answers every social lead once, the newest first, a full page at a time, to a salesperson only their own", async () => {
    // Two are received at a time, and every other one is the seller's.
    const values = Array.from({ length: 1_200 }, (_, index): typeof schema.leads.$inferInsert => ({
      eventName: `Synthetic party ${index}`, name: `Lead ${index}`, source: ["Instagram", "Facebook", "TikTok", "LinkedIn"][index % 4], socialHandle: `@lead.${index}`,
      receivedAt: new Date(Date.UTC(2026, 3, 1, 12, -Math.floor(index / 2))), assignedSalespersonId: index % 2 ? ids.seller : ids.otherSeller,
    }));
    const made = await db.insert(schema.leads).values(values).returning();
    await db.insert(schema.leads).values([{ ...values[0], source: "Phone" }, { ...values[0], archivedAt: new Date() }]);
    const newestFirst = made.sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime() || (a.id < b.id ? 1 : -1));
    for (const [who, expected] of [[admin, newestFirst], [seller, newestFirst.filter((lead) => lead.assignedSalespersonId === ids.seller)]] as const) {
      const walk = () => everyPage<SocialLead>((path) => who.call("GET", path), "/api/marketing/social-leads?limit=5000");
      const { pages, rows } = await walk();
      expect(rows.map((lead) => lead.id)).toEqual(expected.map((lead) => lead.id));
      expect(pages[0]).toHaveLength(LIST_PAGE.socialLeads);
      expect(pages.slice(0, -1).every((page) => page.length === LIST_PAGE.socialLeads)).toBe(true);
      expect((await walk()).pages).toEqual(pages);
    }
  });

  it("seeds Instagram, Facebook, TikTok and LinkedIn as lead sources (migration 0185)", async () => {
    const rows = await db.execute<{ label: string }>(sql`select label from list_values where list_key = 'lead_source' and archived_at is null order by sort_order`);
    const values = rows.map((row) => row.label);
    for (const source of ["Instagram", "Facebook", "TikTok", "LinkedIn"]) expect(values).toContain(source);
  });
});

describe("the influencer Email button", () => {
  it("fills an Influencers template from the influencer and notes the draft in their activity", async () => {
    const influencer = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
    const templates = await marketer.send<EmailTemplate[]>("GET", "/api/email-templates?audience=influencers");
    const invitation = templates.find((template) => template.name === "Invitation to an event")!;
    const clientsTemplate = (await admin.send<EmailTemplate[]>("GET", "/api/email-templates?audience=clients"))[0];

    // Without Contact details, To stays empty.
    const fill = await partTimer.send<EmailFill>("GET", `/api/email-templates/fill?influencerId=${influencer.id}`);
    expect(fill.to).toBe("");
    expect(fill.values).toMatchObject({ influencer_name: "Sunny Eats", influencer_handle: "@sunny.eats", event_name: "", sender_name: "Synthetic Part-timer", your_name: "Synthetic Part-timer" });
    // A template saved with {{sender_name}} still fills it.
    expect(fillText("Warmly, {{sender_name}}", fill.values)).toBe("Warmly, Synthetic Part-timer");
    // Those who see Contact details get the email filled in.
    expect((await marketer.send<EmailFill>("GET", `/api/email-templates/fill?influencerId=${influencer.id}`)).to).toBe("sunny@example.com");

    const note = await marketer.send<InfluencerActivity>("POST", `/api/email-templates/${invitation.id}/used`, { influencerId: influencer.id }, 201);
    expect(note).toMatchObject({ kind: "email", summary: "Email drafted from Invitation to an event", actorName: "Synthetic Marketer" });
    const activity = await partTimer.send<InfluencerActivity[]>("GET", `/api/influencers/${influencer.id}/activity`);
    expect(activity.map((entry) => entry.summary)).toEqual(["Email drafted from Invitation to an event"]);
    // An email written without a template is noted with its subject.
    await marketer.send<InfluencerActivity>("POST", "/api/email-templates/used", { influencerId: influencer.id, subject: "Brunch on Sunday" }, 201);
    expect((await partTimer.send<InfluencerActivity[]>("GET", `/api/influencers/${influencer.id}/activity`)).map((entry) => entry.summary))
      .toContain("Email drafted: Brunch on Sunday");
    // Only Influencers templates are drafted from an influencer; a Clients
    // template is not even visible to someone without clients.read.
    expect((await marketer.call("POST", `/api/email-templates/${clientsTemplate.id}/used`, { influencerId: influencer.id })).status).toBe(404);
    expect((await marketer.call("GET", "/api/email-templates/fill?influencerId=not-an-id")).status).toBe(400);
  });
});

describe("Marketing › Overview's Tagged, not posted yet", () => {
  const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000);
  it("lists tags with no post on events from 60 days ago on, most recent event first, and drops one once a post is recorded", async () => {
    const sunnyEats = await marketer.send<Influencer>("POST", "/api/influencers", sunny, 201);
    const quiet = await marketer.send<Influencer>("POST", "/api/influencers", { name: "Quiet Creator" }, 201);
    const coming = await newEvent("Synthetic coming night", { startsAt: daysFromNow(5) });
    const recent = await newEvent("Synthetic recent night", { startsAt: daysFromNow(-10) });
    const old = await newEvent("Synthetic old night", { startsAt: daysFromNow(-90) });
    const tag = async (eventId: string, influencerId: string) =>
      (await marketer.send<EventInfluencer[]>("POST", `/api/events/${eventId}/influencers`, { influencerId }, 201))
        .find((row) => row.influencerId === influencerId)!.id;
    const comingSunny = await tag(coming, sunnyEats.id);
    await tag(recent, quiet.id);
    const recentSunny = await tag(recent, sunnyEats.id);
    await tag(old, quiet.id);

    const before = await marketer.send<UnpostedTags>("GET", "/api/influencers/unposted");
    expect(before.count).toBe(3);
    expect(before.rows.map((row) => [row.eventTitle, row.name])).toEqual([
      ["Synthetic coming night", "Sunny Eats"],
      ["Synthetic recent night", "Quiet Creator"],
      ["Synthetic recent night", "Sunny Eats"],
    ]);
    expect(before.rows[0]).toMatchObject({ linkId: comingSunny, influencerId: sunnyEats.id, eventId: coming });

    // Recording a post takes the tag off the card.
    await marketer.send("POST", `/api/events/${recent}/influencers/${recentSunny}/posts`, { platform: "instagram", views: 900 }, 201);
    const after = await marketer.send<UnpostedTags>("GET", "/api/influencers/unposted");
    expect(after.count).toBe(2);
    expect(after.rows.map((row) => row.linkId)).not.toContain(recentSunny);

    // Only events the viewer can open count: a salesperson sees their own.
    expect(await seller.send<UnpostedTags>("GET", "/api/influencers/unposted")).toEqual({ count: 0, rows: [] });
    // An archived event's tags leave too.
    await db.update(schema.events).set({ archivedAt: new Date() }).where(sql`${schema.events.id} = ${coming}`);
    expect((await marketer.send<UnpostedTags>("GET", "/api/influencers/unposted")).count).toBe(1);
  });
});
