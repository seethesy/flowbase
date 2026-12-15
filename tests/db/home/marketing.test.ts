import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { CanvaDesign, SocialLinks } from "../../../shared/marketing";
import { purgeRows } from "../../../worker/records/settings/purge";

// Marketing's social links (FLOW-780) and Canva designs (FLOW-781) through the
// real API and database. Synthetic people, links and events only.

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
const admin = as("c7800000-0000-4000-8000-000000000001", "admin");
const marketer = as("c7800000-0000-4000-8000-000000000002", "marketing");
const staff = as("c7800000-0000-4000-8000-000000000003", "staff");

const noLinks = { instagram: "", facebook: "", tiktok: "", linkedin: "", partiful: "", eventbrite: "", fever: "" };
const poster = "https://www.canva.com/design/DAExample/view";

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, canva_designs, role_nav_hidden, audit_log cascade`);
  await db.execute(sql`delete from settings where key = 'socials'`);
});
afterAll(async () => {
  await db.execute(sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, canva_designs, role_nav_hidden, audit_log cascade`);
  await db.execute(sql`delete from settings where key = 'socials'`);
  await client.end();
});

describe("social links (FLOW-780)", () => {
  it("saves company-wide links that every Marketing reader sees (AC1, AC2)", async () => {
    expect(await staff.send<SocialLinks>("GET", "/api/marketing/socials")).toMatchObject({ links: noLinks, custom: [], updatedAt: null });
    const saved = await marketer.send<SocialLinks>("PUT", "/api/marketing/socials", {
      links: { ...noLinks, instagram: "https://instagram.com/example.catering", fever: "https://feverup.com/example" },
      custom: [{ id: "c7800000-0000-4000-8000-0000000000c1", name: "Threads", url: "https://threads.net/@example" }],
    });
    expect(saved.links.instagram).toBe("https://instagram.com/example.catering");
    expect(saved.custom.map((channel) => channel.name)).toEqual(["Threads"]);
    const read = await staff.send<SocialLinks>("GET", "/api/marketing/socials");
    expect(read).toMatchObject({ links: { fever: "https://feverup.com/example", facebook: "" }, custom: [{ name: "Threads" }] });
    // marketing.read alone may not change them.
    expect((await staff.call("PUT", "/api/marketing/socials", { links: noLinks, custom: [] })).status).toBe(403);
    // The change is in Settings › History's Recent changes.
    const history = await admin.send<{ subject: string }[]>("GET", "/api/settings/history");
    expect(history.map((entry) => entry.subject)).toContain("Marketing social links");
  });

  it("refuses a link that isn't https:// (AC4)", async () => {
    for (const link of ["http://instagram.com/example", "instagram.com/example", "javascript:alert(1)"]) {
      const response = await marketer.call("PUT", "/api/marketing/socials", { links: { ...noLinks, instagram: link }, custom: [] });
      expect(response.status, link).toBe(400);
    }
    const custom = await marketer.call("PUT", "/api/marketing/socials", {
      links: noLinks, custom: [{ id: "c7800000-0000-4000-8000-0000000000c2", name: "Blog", url: "ftp://example.com" }],
    });
    expect(custom.status).toBe(400);
  });

  it("shows Socials to every role once its first link is saved (FLOW-752 rule)", async () => {
    await db.insert(schema.roleNavHidden).values([
      { role: "staff", hidden: ["marketing.seo", "marketing.socials"] },
      { role: "marketing", hidden: ["marketing.socials"] },
    ]);
    // No link yet: the lists stay as they are.
    const none = await marketer.send<SocialLinks>("PUT", "/api/marketing/socials", { links: noLinks, custom: [] });
    expect(none.navHidden).toBeUndefined();
    const first = await marketer.send<SocialLinks>("PUT", "/api/marketing/socials", { links: { ...noLinks, tiktok: "https://tiktok.com/@example" }, custom: [] });
    expect(first.navHidden?.staff).toEqual(["marketing.seo"]);
    expect(first.navHidden?.marketing).toEqual([]);
    // An Admin who hides it again later keeps it hidden on the next save.
    await db.execute(sql`update role_nav_hidden set hidden = '["marketing.socials"]'::jsonb where role = 'staff'`);
    const next = await marketer.send<SocialLinks>("PUT", "/api/marketing/socials", { links: { ...noLinks, tiktok: "https://tiktok.com/@example2" }, custom: [] });
    expect(next.navHidden).toBeUndefined();
    const [row] = await db.select().from(schema.roleNavHidden).where(sql`role = 'staff'`);
    expect(row.hidden).toEqual(["marketing.socials"]);
  });
});

describe("Canva designs (FLOW-781)", () => {
  const eventId = async (title = "Synthetic movie night") => {
    const [row] = await db.insert(schema.events).values({ title, startsAt: new Date("2026-12-20T23:00:00Z") }).returning();
    return row.id;
  };

  it("lists a tab's designs and an event's, and changes them with marketing.write (AC1, AC2)", async () => {
    const night = await eventId();
    const onOverview = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", { title: "Spring menu", url: "https://canva.link/abc123" }, 201);
    expect(onOverview).toMatchObject({ tab: "overview", eventId: null, preview: null });
    const posterDesign = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", {
      title: "Movie night poster", url: poster, tab: "socials", eventId: night,
      preview: "data:image/png;base64,iVBORw0KGgo=",
    }, 201);
    expect(posterDesign).toMatchObject({ eventTitle: "Synthetic movie night", tab: "socials" });

    const overview = await staff.send<CanvaDesign[]>("GET", "/api/marketing/designs?tab=overview");
    expect(overview.map((design) => design.title)).toEqual(["Spring menu"]);
    // Staff see the design, but not the name of an event they don't work.
    const socials = await staff.send<CanvaDesign[]>("GET", "/api/marketing/designs?tab=socials");
    expect(socials.map((design) => [design.title, design.eventTitle])).toEqual([["Movie night poster", null]]);
    expect((await staff.call("GET", `/api/marketing/designs?eventId=${night}`)).status).toBe(404);
    // The Events tab lists every design tagged with an event.
    const eventsTab = await marketer.send<CanvaDesign[]>("GET", "/api/marketing/designs?tab=events");
    expect(eventsTab.map((design) => design.title)).toEqual(["Movie night poster"]);
    const forEvent = await marketer.send<CanvaDesign[]>("GET", `/api/marketing/designs?eventId=${night}`);
    expect(forEvent.map((design) => [design.title, design.eventTitle])).toEqual([["Movie night poster", "Synthetic movie night"]]);
    // FLOW-853: ?all=true lists every design, newest first, each with its tab.
    const all = await staff.send<CanvaDesign[]>("GET", "/api/marketing/designs?all=true");
    expect(all.map((design) => [design.title, design.tab])).toEqual([["Movie night poster", "socials"], ["Spring menu", "overview"]]);

    // Staff read but don't change them.
    expect((await staff.call("POST", "/api/marketing/designs", { title: "Mine", url: poster })).status).toBe(403);
    expect((await staff.call("PATCH", `/api/marketing/designs/${onOverview.id}`, { title: "Mine" })).status).toBe(403);

    const moved = await marketer.send<CanvaDesign>("PATCH", `/api/marketing/designs/${onOverview.id}`, { tab: "website", eventId: null });
    expect(moved.tab).toBe("website");
    await marketer.send("POST", `/api/marketing/designs/${posterDesign.id}/archive`);
    expect(await marketer.send<CanvaDesign[]>("GET", `/api/marketing/designs?eventId=${night}`)).toEqual([]);
    await marketer.send("POST", `/api/marketing/designs/${posterDesign.id}/restore`);
    expect(await marketer.send<CanvaDesign[]>("GET", `/api/marketing/designs?eventId=${night}`)).toHaveLength(1);
  });

  it("refuses a link that isn't Canva's, a bad tab and a bad preview (AC3)", async () => {
    for (const link of ["https://example.com/design", "http://www.canva.com/design/x", "https://canva.com.evil.example/x"])
      expect((await marketer.call("POST", "/api/marketing/designs", { title: "Poster", url: link })).status, link).toBe(400);
    expect((await marketer.call("POST", "/api/marketing/designs", { title: "Poster", url: poster, tab: "notes" })).status).toBe(400);
    expect((await marketer.call("POST", "/api/marketing/designs", { title: "Poster", url: poster, preview: "data:text/html;base64,PGI+" })).status).toBe(400);
    expect((await staff.call("GET", "/api/marketing/designs?tab=notes")).status).toBe(400);
  });

  it("clears a design's event when the event is deleted for good", async () => {
    const night = await eventId("Synthetic purge night");
    const design = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", { title: "Poster", url: poster, eventId: night }, 201);
    await db.execute(sql`update events set archived_at = now() where id = ${night}`);
    await db.transaction((tx) => purgeRows(tx, "events", night));
    const [row] = await db.select().from(schema.canvaDesigns).where(sql`id = ${design.id}`);
    expect(row.eventId).toBeNull();
  });
});
