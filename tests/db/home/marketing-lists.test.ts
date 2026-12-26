import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { Actor, Role } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { EventCardState } from "../../../shared/event-cards";
import type { MarketingEventRow } from "../../../shared/marketing-events";
import type { MarketingOrder } from "../../../shared/marketing-orders";
import type { Vendor } from "../../../shared/vendors";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import type { EmailProvider } from "../../../worker/notifications/email";

// Marketing › Events, Partners and Orders
// through the real API and database. Synthetic people, events, vendors and
// orders only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;
const cronEnv = { ...env, APP_URL: "https://flowbase.example" } as Bindings;

const people = {
  admin: "c7900000-0000-4000-8000-000000000001",
  marketer: "c7900000-0000-4000-8000-000000000002",
  casey: "c7900000-0000-4000-8000-000000000003",
  drew: "c7900000-0000-4000-8000-000000000004",
  noAccount: "c7900000-0000-4000-8000-000000000005",
};
const as = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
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
const admin = as(people.admin, "admin");
const marketer = as(people.marketer, "marketing");
const casey = as(people.casey, "staff");
const drew = as(people.drew, "staff");

const provider: EmailProvider = { name: "fake", async send() {} };
let registry: JobRegistry;
const drain = async () => {
  for (let i = 0; i < 20; i += 1)
    if (!(await runDueJobs(db, registry, { now: () => new Date(), env: cronEnv })).claimed) return;
};
const notificationsOf = (userId: string) => db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId));

const tables = sql`truncate table marketing_orders, canva_designs, attachments, event_card_choices, kitchen_menu_line_assignees, kitchen_menu_lines, kitchen_menus, recipes, event_timeline_entries, notifications, notification_preferences, vendor_contacts, vendors, event_areas, event_status_history, events, venues, audit_log, ingest_receipts, jobs, users cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values([
    { id: people.admin, email: "admin@lists.example", name: "Admin", role: "admin", mobile: "2025550101", status: "active" },
    { id: people.marketer, email: "marketer@lists.example", name: "Mara Marketer", role: "marketing", mobile: "2025550102", status: "active" },
    { id: people.casey, email: "casey@lists.example", name: "Casey Staff", role: "staff", mobile: "2025550103", status: "active" },
    { id: people.drew, email: "drew@lists.example", name: "Drew Staff", role: "staff", mobile: "2025550104", status: "active" },
    { id: people.noAccount, email: "", name: "No Account", role: "part_time_staff", mobile: "2025550105", status: "active", hasAccount: false },
  ]);
  registry = createJobRegistry({ emailProvider: () => provider });
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const newEvent = (body: Record<string, unknown> = {}) =>
  admin.send<FlowEvent>("POST", "/api/events", { title: "Movie night", date: "2027-01-15", startTime: "19:00", eventType: "Internal", marketing: true, ...body }, 201);

describe("Marketing › Events", () => {
  it("lists only flagged events, upcoming first, past on request", async () => {
    const night = await newEvent();
    expect(night).toMatchObject({ internal: true, marketing: true, status: "preparation", posterAttachmentId: null });
    const later = await newEvent({ title: "Pop-up", date: "2027-02-01" });
    const gone = await newEvent({ title: "Last winter's night", date: "2026-01-10" });
    await newEvent({ title: "Staff training", marketing: false });

    const upcoming = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events");
    expect(upcoming.rows.map((row) => row.title)).toEqual(["Movie night", "Pop-up"]);
    expect(upcoming.rows[0]).toMatchObject({
      id: night.id, date: "2027-01-15", startTime: "19:00", status: "preparation", internal: true,
      poster: null, menuDishes: null, scheduleCount: 0, designCount: 0,
    });
    const past = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events?past=true");
    expect(past.rows.map((row) => row.id)).toEqual([gone.id]);
    // Status and internal filters, and a date range.
    const done = await admin.send<FlowEvent>("POST", `/api/events/${later.id}/status`, { status: "finished" });
    expect(done.status).toBe("finished");
    const finished = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events?status=finished");
    expect(finished.rows.map((row) => row.id)).toEqual([later.id]);
    const none = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events?internal=hidden");
    expect(none.rows).toEqual([]);
    const january = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events?from=2027-01-01&to=2027-01-31");
    expect(january.rows.map((row) => row.id)).toEqual([night.id]);
    // marketing.read is everyone's, but the viewer's event scope still applies:
    // Staff see only the events they work. A bad filter is refused.
    expect((await casey.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events")).rows).toEqual([]);
    expect((await marketer.call("GET", "/api/marketing/events?from=yesterday")).status).toBe(400);
  });

  it("lists an event once it is shown on Marketing, and takes it off again, each in the event's History", async () => {
    const dinner = await newEvent({ title: "Board dinner", marketing: false });
    const titles = async () => (await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events")).rows.map((row) => row.title);
    const path = `/api/events/${dinner.id}/marketing`;
    expect(await titles()).toEqual([]);
    expect(await admin.send<FlowEvent>("PUT", path, { marketing: true })).toMatchObject({ title: "Board dinner", marketing: true });
    expect(await titles()).toEqual(["Board dinner"]);
    // The same again writes nothing.
    await admin.send("PUT", path, { marketing: true });
    await admin.send("PUT", path, { marketing: false });
    expect(await titles()).toEqual([]);
    const history = await admin.send<{ changes: Record<string, unknown> }[]>("GET", `/api/events/${dinner.id}/history`);
    expect(history.slice(0, 2).map((entry) => entry.changes)).toEqual([
      { marketing: { before: true, after: false } }, { marketing: { before: false, after: true } },
    ]);
    // Events write changes it; Marketing's own write doesn't, and Staff can't.
    expect((await marketer.call("PUT", path, { marketing: true })).status).toBe(403);
    expect((await casey.call("PUT", path, { marketing: true })).status).toBe(403);
    expect((await admin.call("PUT", path, { marketing: true, title: "Other" })).status).toBe(400);
  });

  it("takes one of the event's files as its poster, counts the menu and schedule", async () => {
    const night = await newEvent();
    const other = await newEvent({ title: "Other", marketing: false });
    const [poster] = await db.insert(schema.attachments).values({
      recordType: "event", recordId: night.id, fileName: "poster.jpg", status: "ready",
      variants: [{ name: "thumb", key: "thumb.jpg", contentType: "image/jpeg", size: 10 }, { name: "display", key: "display.jpg", contentType: "image/jpeg", size: 20 }],
    }).returning();
    const [elsewhere] = await db.insert(schema.attachments).values({
      recordType: "event", recordId: other.id, fileName: "elsewhere.pdf", status: "ready",
      variants: [{ name: "original", key: "elsewhere.pdf", contentType: "application/pdf", size: 10 }],
    }).returning();
    // Another event's file is refused; marketing.write may set the poster.
    expect((await marketer.call("PUT", `/api/events/${night.id}/poster`, { attachmentId: elsewhere.id })).status).toBe(400);
    const flagged = await marketer.send<FlowEvent>("PUT", `/api/events/${night.id}/poster`, { attachmentId: poster.id });
    expect(flagged.posterAttachmentId).toBe(poster.id);
    expect((await casey.call("PUT", `/api/events/${night.id}/poster`, { attachmentId: poster.id })).status).toBe(403);
    // The Poster card asks for the poster with its links, and for the names alone of
    // the event's files, each version, album photo and invoice among them.
    const pdf = { status: "ready" as const, recordType: "event", recordId: night.id, variants: [{ name: "original" as const, key: "file.pdf", contentType: "application/pdf", size: 10 }] };
    const plan = crypto.randomUUID();
    await db.insert(schema.attachments).values([
      { ...pdf, id: plan, documentId: plan, fileName: "plan.pdf" }, { ...pdf, documentId: plan, versionNumber: 2, fileName: "plan-2.pdf" },
      { ...pdf, fileName: "invoice.pdf", group: "invoice", docType: "invoice" }, { ...pdf, fileName: "beo.pdf", group: "generated", docType: "beo" },
      { ...pdf, fileName: "sending.pdf", status: "pending" as const }, { ...pdf, fileName: "deleted.pdf", archivedAt: new Date() },
    ]);
    const names = `/api/attachments/names?recordType=event&recordId=${night.id}`;
    const listed = await admin.send<{ id: string; fileName: string }[]>("GET", names);
    expect(listed.map((file) => file.fileName).sort()).toEqual(["beo.pdf", "invoice.pdf", "plan-2.pdf", "plan.pdf", "poster.jpg"]);
    expect(Object.keys(listed[0]).sort()).toEqual(["fileName", "id"]);
    // Marketing doesn't see payments, so not the invoice either.
    expect((await marketer.send<{ fileName: string }[]>("GET", names)).map((file) => file.fileName)).not.toContain("invoice.pdf");

    await db.insert(schema.eventTimelineEntries).values([
      { eventId: night.id, kind: "event", startsAt: new Date("2027-01-16T00:00:00Z"), endsAt: new Date("2027-01-16T00:30:00Z"), activity: "Doors open" },
      { eventId: night.id, kind: "event", startsAt: new Date("2027-01-16T00:30:00Z"), endsAt: new Date("2027-01-16T02:30:00Z"), activity: "Film" },
    ]);
    const dishes = await db.insert(schema.recipes).values([
      { name: "Popcorn", category: "snack" }, { name: "Sliders", category: "main" }, { name: "Brownies", category: "dessert" },
    ]).returning();
    const [menu] = await db.insert(schema.kitchenMenus).values({ eventId: night.id }).returning();
    await db.insert(schema.kitchenMenuLines).values(dishes.map((dish) => ({ menuId: menu.id, recipeId: dish.id, course: dish.category })));
    const list = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events");
    expect(list.rows[0]).toMatchObject({ scheduleCount: 2, menuDishes: 3 });
    expect(list.rows[0].poster).toMatchObject({ attachmentId: poster.id, kind: "photo", fileName: "poster.jpg" });

    // The Poster card shows by default on a flagged event and not on others.
    const cards = await admin.send<EventCardState>("GET", `/api/events/${night.id}/cards`);
    expect(cards.hidden).not.toContain("poster");
    const otherCards = await admin.send<EventCardState>("GET", `/api/events/${other.id}/cards`);
    expect(otherCards.hidden).toContain("poster");
    // Cleared again.
    const cleared = await admin.send<FlowEvent>("PUT", `/api/events/${night.id}/poster`, { attachmentId: null });
    expect(cleared.posterAttachmentId).toBeNull();
  });
});

describe("Marketing › Partners", () => {
  const partner = {
    name: "Lens & Light", type: "photographer", marketingStatus: "worked_with",
    handles: [{ platform: "instagram", handle: "@lensandlight" }, { platform: "website", handle: "lensandlight.example" }],
  };

  it("adds partner vendors with handles and a Marketing status, and lists them by type and status", async () => {
    const created = await marketer.call("POST", "/api/vendors", partner);
    expect([200, 201], await created.clone().text()).toContain(created.status);
    const saved = (await created.json()) as Vendor;
    expect(saved).toMatchObject({ type: "photographer", marketingStatus: "worked_with", handles: partner.handles });
    const video = await admin.call("POST", "/api/vendors", { name: "Reel Crew", type: "videographer" });
    expect([200, 201]).toContain(video.status);
    await admin.call("POST", "/api/vendors", { name: "Imperio Foods", type: "food_distributor" });

    const partners = await casey.send<Vendor[]>("GET", "/api/vendors?type=photographer&type=videographer&type=event_partner");
    expect(partners.map((vendor) => [vendor.name, vendor.marketingStatus])).toEqual([["Lens & Light", "worked_with"], ["Reel Crew", "potential"]]);
    const worked = await casey.send<Vendor[]>("GET", "/api/vendors?marketingStatus=worked_with");
    expect(worked.map((vendor) => vendor.name)).toEqual(["Lens & Light"]);
    // Handles are kept as typed, trimmed, up to 20.
    const updated = await marketer.send<Vendor>("PUT", `/api/vendors/${saved.id}`, {
      ...partner, type: "event_partner", handles: [{ platform: "tiktok", handle: " @lens " }],
    });
    expect(updated).toMatchObject({ type: "event_partner", handles: [{ platform: "tiktok", handle: "@lens" }] });
    const tooMany = await marketer.call("PUT", `/api/vendors/${saved.id}`, {
      ...partner, handles: Array.from({ length: 21 }, (_, i) => ({ platform: "other", handle: `h${i}` })),
    });
    expect(tooMany.status).toBe(400);
  });

  it("lets marketing.write add and edit only partner types", async () => {
    expect((await marketer.call("POST", "/api/vendors", { name: "Imperio Foods", type: "food_distributor" })).status).toBe(403);
    const lens = await marketer.call("POST", "/api/vendors", partner);
    expect([200, 201]).toContain(lens.status);
    const { id } = (await lens.json()) as Vendor;
    // Nor may a partner be turned into a distributor by Marketing.
    expect((await marketer.call("PUT", `/api/vendors/${id}`, { ...partner, type: "food_distributor" })).status).toBe(403);
    // Staff with neither permission read only.
    expect((await casey.call("POST", "/api/vendors", partner)).status).toBe(403);
    // Inventory (vendors.write) edits any vendor, partners included.
    const moved = await admin.send<Vendor>("PUT", `/api/vendors/${id}`, { ...partner, type: "rental_vendor" });
    expect(moved.type).toBe("rental_vendor");
    expect((await marketer.call("PUT", `/api/vendors/${id}`, { ...partner })).status).toBe(403);
  });
});

describe("Marketing › Orders", () => {
  const order = { title: "200 movie night flyers", orderedFrom: "UPS Store", trackingNumber: "1Z999AA10123456784", status: "placed", placedOn: "2026-12-01" };

  it("tracks orders by hand, open ones first, with a UPS tracking link", async () => {
    const flyers = await marketer.send<MarketingOrder>("POST", "/api/marketing/orders", order, 201);
    expect(flyers).toMatchObject({
      placed: true, status: "placed", trackingUrl: "https://www.ups.com/track?tracknum=1Z999AA10123456784",
      pickupBy: null, event: null, canEdit: true, canMarkPickedUp: true,
    });
    const night = await newEvent();
    const signs = await marketer.send<MarketingOrder>("POST", "/api/marketing/orders", { title: "Yard signs", eventId: night.id, costCents: 12_050 }, 201);
    expect(signs).toMatchObject({ placed: false, status: "not_placed", trackingUrl: null, event: { id: night.id, title: "Movie night" }, costCents: 12_050 });
    const done = await marketer.send<MarketingOrder>("POST", "/api/marketing/orders", { ...order, title: "Old banners", status: "picked_up", placedOn: "2026-12-05" }, 201);
    expect(done.status).toBe("picked_up");

    const list = await casey.send<MarketingOrder[]>("GET", "/api/marketing/orders");
    expect(list.map((each) => each.title)).toEqual(["Yard signs", "200 movie night flyers", "Old banners"]);
    expect(list[0]).toMatchObject({ canEdit: false, canMarkPickedUp: false });
    const placed = await marketer.send<MarketingOrder[]>("GET", "/api/marketing/orders?status=placed");
    expect(placed.map((each) => each.id)).toEqual([flyers.id]);
    const forNight = await marketer.send<MarketingOrder[]>("GET", `/api/marketing/orders?eventId=${night.id}`);
    expect(forNight.map((each) => each.id)).toEqual([signs.id]);
    // Staff read, but don't add or change.
    expect((await casey.call("POST", "/api/marketing/orders", order)).status).toBe(403);
    expect((await casey.call("PUT", `/api/marketing/orders/${flyers.id}`, order)).status).toBe(403);
    // Archive takes it off the list; Show archived finds it.
    await marketer.send<MarketingOrder>("POST", `/api/marketing/orders/${done.id}/archive`, {});
    expect((await marketer.send<MarketingOrder[]>("GET", "/api/marketing/orders")).map((each) => each.id)).toEqual([signs.id, flyers.id]);
    expect((await marketer.send<MarketingOrder[]>("GET", "/api/marketing/orders?archived=true")).map((each) => each.id)).toEqual([done.id]);
  });

  it("tells the pickup person when the order is ready, not when named, who may then mark it picked up", async () => {
    const flyers = await marketer.send<MarketingOrder>("POST", "/api/marketing/orders", { ...order, pickupById: people.casey, pickupDate: "2026-12-12" }, 201);
    expect(flyers.pickupBy).toEqual({ id: people.casey, name: "Casey Staff" });
    await drain();
    expect(await notificationsOf(people.casey)).toEqual([]);

    // Ready: one notice. Saving again without a change makes none.
    await marketer.send<MarketingOrder>("POST", `/api/marketing/orders/${flyers.id}/status`, { status: "ready" });
    await marketer.send<MarketingOrder>("PUT", `/api/marketing/orders/${flyers.id}`, { ...order, status: "ready", pickupById: people.casey, pickupDate: "2026-12-12" });
    await drain();
    const notices = await notificationsOf(people.casey);
    expect(notices.map((notice) => [notice.type, notice.link])).toEqual([["pickup_ready", `/marketing/orders?order=${flyers.id}`]]);
    expect(notices[0].title).toContain("UPS Store");
    expect(await notificationsOf(people.drew)).toEqual([]);

    // Casey sees Picked up and may pick only that; Drew may not touch it.
    const mine = await casey.send<MarketingOrder>("GET", `/api/marketing/orders/${flyers.id}`);
    expect(mine).toMatchObject({ canEdit: false, canMarkPickedUp: true });
    expect((await casey.call("POST", `/api/marketing/orders/${flyers.id}/status`, { status: "canceled" })).status).toBe(403);
    expect((await drew.call("POST", `/api/marketing/orders/${flyers.id}/status`, { status: "picked_up" })).status).toBe(403);
    const picked = await casey.send<MarketingOrder>("POST", `/api/marketing/orders/${flyers.id}/status`, { status: "picked_up" });
    expect(picked.status).toBe("picked_up");

    // Only active staff with an account can be named.
    expect((await marketer.call("POST", "/api/marketing/orders", { ...order, pickupById: people.noAccount })).status).toBe(400);
    // Naming someone else on an order that isn't ready tells nobody.
    await marketer.send<MarketingOrder>("PUT", `/api/marketing/orders/${flyers.id}`, { ...order, status: "picked_up", pickupById: people.drew });
    await drain();
    expect(await notificationsOf(people.drew)).toEqual([]);
  });
});
