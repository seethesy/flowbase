import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import { LIST_PAGE } from "../../../shared/list-pages";
import { designTabs, type CanvaDesign, type DesignCounts, type SocialLinks } from "../../../shared/marketing";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { purgeRows } from "../../../worker/records/settings/purge";
import { everyPage } from "../every-page";

// Marketing's social links and Canva designs through the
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
const salesperson = as("c7800000-0000-4000-8000-000000000004", "salesperson");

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

describe("social links", () => {
  it("saves company-wide links that every Marketing reader sees", async () => {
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
    // The change is in Company settings › History's Recent changes.
    const history = await admin.send<{ subject: string }[]>("GET", "/api/settings/history");
    expect(history.map((entry) => entry.subject)).toContain("Marketing social links");
  });

  it("refuses a link that isn't https://", async () => {
    for (const link of ["http://instagram.com/example", "instagram.com/example", "javascript:alert(1)"]) {
      const response = await marketer.call("PUT", "/api/marketing/socials", { links: { ...noLinks, instagram: link }, custom: [] });
      expect(response.status, link).toBe(400);
    }
    const custom = await marketer.call("PUT", "/api/marketing/socials", {
      links: noLinks, custom: [{ id: "c7800000-0000-4000-8000-0000000000c2", name: "Blog", url: "ftp://example.com" }],
    });
    expect(custom.status).toBe(400);
  });

  it("shows Socials to every role once its first link is saved (rule)", async () => {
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

describe("Canva designs", () => {
  const eventId = async (title = "Synthetic movie night") => {
    const [row] = await db.insert(schema.events).values({ title, startsAt: new Date("2026-12-20T23:00:00Z") }).returning();
    return row.id;
  };
  const picture = "data:image/png;base64,iVBORw0KGgo=";
  const pictureOf = async (who: ReturnType<typeof as>, id: string) =>
    (await who.send<{ preview: string | null }>("GET", `/api/marketing/designs/${id}/preview`)).preview;
  const noDesigns = Object.fromEntries(designTabs.map((tab) => [tab, 0]));

  it("lists a tab's designs and an event's, and changes them with marketing.write", async () => {
    const night = await eventId();
    const onOverview = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", { title: "Spring menu", url: "https://canva.link/abc123" }, 201);
    expect(onOverview).toMatchObject({ tab: "overview", eventId: null, hasPreview: false });
    const posterDesign = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", {
      title: "Movie night poster", url: poster, tab: "socials", eventId: night,
      preview: picture,
    }, 201);
    expect(posterDesign).toMatchObject({ eventTitle: "Synthetic movie night", tab: "socials", hasPreview: true });
    // The row says it has a picture and doesn't carry it, here as in every list.
    expect(posterDesign).not.toHaveProperty("preview");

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
    // ?all=true lists every design, newest first, each with its tab.
    const all = await staff.send<CanvaDesign[]>("GET", "/api/marketing/designs?all=true");
    expect(all.map((design) => [design.title, design.tab])).toEqual([["Movie night poster", "socials"], ["Spring menu", "overview"]]);
    // Without a tab or an event, the Overview tab's.
    expect(await staff.send<CanvaDesign[]>("GET", "/api/marketing/designs")).toEqual(overview);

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

  it("answers every design once, and one tab's, the newest first, a full page at a time and without a picture", async () => {
    const night = await eventId();
    // Two are added at a time; every tenth is on Events, every third for an event.
    const made = await db.insert(schema.canvaDesigns).values(Array.from({ length: 600 }, (_, index) => ({
      title: `Synthetic design ${index}`, url: poster, tab: designTabs[index % designTabs.length], eventId: index % 3 ? null : night, preview: picture,
      createdAt: new Date(Date.UTC(2026, 3, 1, 12, -Math.floor(index / 2))),
    }))).returning();
    await db.insert(schema.canvaDesigns).values({ title: "Removed", url: poster, tab: "events", archivedAt: new Date() });
    const newestFirst = made.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
    const inEvents = newestFirst.filter((design) => design.tab === "events" || design.eventId === night);
    const onOrders = newestFirst.filter((design) => design.tab === "orders");
    expect(inEvents.length).toBeGreaterThan(200);
    for (const [query, limit, expected] of [["all=true", 5_000, newestFirst], ["tab=events", 100, inEvents], ["tab=orders", 25, onOrders]] as const) {
      const walk = () => everyPage<CanvaDesign>((path) => staff.call("GET", path), `/api/marketing/designs?${query}&limit=${limit}`);
      const { pages, rows } = await walk();
      expect(rows.map((design) => design.id), query).toEqual(expected.map((design) => design.id));
      expect(pages.length, query).toBe(Math.ceil(expected.length / Math.min(limit, LIST_PAGE.canvaDesigns)));
      expect(rows.every((design) => design.hasPreview)).toBe(true);
      expect(JSON.stringify(rows)).not.toContain("data:image");
      expect((await walk()).pages).toEqual(pages);
    }
    // An event's stay whole.
    const forEvent = await admin.send<CanvaDesign[]>("GET", `/api/marketing/designs?eventId=${night}&limit=10`);
    expect(forEvent.map((design) => design.id)).toEqual(newestFirst.filter((design) => design.eventId === night).map((design) => design.id));
    expect(JSON.stringify(forEvent)).not.toContain("data:image");
    // The numbers are those of the lists, whatever tab a tagged design is on.
    expect(await staff.send<DesignCounts>("GET", "/api/marketing/designs/counts")).toEqual({
      total: 600, tabs: { ...Object.fromEntries(designTabs.map((tab) => [tab, 60])), events: inEvents.length },
    });
  });

  it("keeps the picture, the tab and the event a change leaves out, and takes one away when told to", async () => {
    const night = await eventId();
    const design = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", { title: "Poster", url: poster, tab: "socials", eventId: night, preview: picture }, 201);
    const renamed = await marketer.send<CanvaDesign>("PATCH", `/api/marketing/designs/${design.id}`, { title: "New name" });
    expect(renamed).toMatchObject({ title: "New name", url: poster, tab: "socials", eventId: night, eventTitle: "Synthetic movie night", hasPreview: true });
    expect(renamed).not.toHaveProperty("preview");
    // A browser asks for the picture again when this moves.
    expect(renamed.updatedAt).not.toBe(design.updatedAt);
    expect(await pictureOf(marketer, design.id)).toBe(picture);

    const other = "data:image/jpeg;base64,AAAA";
    await marketer.send("PATCH", `/api/marketing/designs/${design.id}`, { preview: other });
    expect(await pictureOf(marketer, design.id)).toBe(other);
    expect(await marketer.send<CanvaDesign>("PATCH", `/api/marketing/designs/${design.id}`, { preview: null })).toMatchObject({ tab: "socials", eventId: night, hasPreview: false });
    expect(await pictureOf(marketer, design.id)).toBeNull();
    expect(await marketer.send<CanvaDesign>("PATCH", `/api/marketing/designs/${design.id}`, { eventId: null })).toMatchObject({ tab: "socials", eventId: null, eventTitle: null });
    // History names the picture without holding it.
    const history = JSON.stringify(await db.select().from(schema.auditLog));
    expect(history).toContain('"picture"');
    expect(history).not.toContain("data:image");
  });

  it("keeps the event of a design whose title is changed by a person who can't open the event", async () => {
    const night = await eventId();
    const { id } = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", { title: "Poster", url: poster, tab: "socials", eventId: night }, 201);
    setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, marketing_photos: "write" } });
    try {
      expect(await salesperson.send<CanvaDesign>("PATCH", `/api/marketing/designs/${id}`, { title: "New name", url: poster, tab: "socials" }))
        .toMatchObject({ title: "New name", eventId: night, eventTitle: null });
      expect((await salesperson.call("PATCH", `/api/marketing/designs/${id}`, { eventId: await eventId("Another night") })).status).toBe(404);
    } finally {
      setPolicyMatrix(null);
    }
    const [design] = await admin.send<CanvaDesign[]>("GET", "/api/marketing/designs?tab=socials");
    expect(design).toMatchObject({ title: "New name", eventId: night, eventTitle: "Synthetic movie night" });
  });

  it("gives the numbers and a picture to whoever reads Marketing, also of an event they can't open, and to nobody else", async () => {
    const night = await eventId();
    const tagged = await marketer.send<CanvaDesign>("POST", "/api/marketing/designs", { title: "Poster", url: poster, tab: "socials", eventId: night, preview: picture }, 201);
    expect((await staff.call("GET", `/api/events/${night}`)).status).toBe(404);
    expect(await staff.send<DesignCounts>("GET", "/api/marketing/designs/counts")).toEqual({ total: 1, tabs: { ...noDesigns, socials: 1, events: 1 } });
    expect(await pictureOf(staff, tagged.id)).toBe(picture);

    // A role whose Marketing level is None.
    setPolicyMatrix({ ...defaultMatrix, staff: { ...defaultMatrix.staff, marketing_photos: "none" } });
    try {
      for (const path of ["/counts", `/${tagged.id}/preview`, "?all=true"])
        expect((await staff.call("GET", `/api/marketing/designs${path}`)).status, path).toBe(403);
    } finally {
      setPolicyMatrix(null);
    }

    // A removed design has no picture to give, and none is counted.
    await marketer.send("POST", `/api/marketing/designs/${tagged.id}/archive`);
    expect((await staff.call("GET", `/api/marketing/designs/${tagged.id}/preview`)).status).toBe(404);
    expect(await staff.send<DesignCounts>("GET", "/api/marketing/designs/counts")).toEqual({ total: 0, tabs: noDesigns });
  });

  it("refuses a link that isn't Canva's, a bad tab and a bad preview", async () => {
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
