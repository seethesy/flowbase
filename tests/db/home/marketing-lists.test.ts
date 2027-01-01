import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { LIST_PAGE } from "../../../shared/list-pages";
import { isOpenOrder, type MarketingOrder, type OpenOrders } from "../../../shared/marketing-orders";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { addLocalDays } from "../../../shared/time";
import type { Vendor } from "../../../shared/vendors";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import type { EmailProvider } from "../../../worker/notifications/email";
import { everyPage } from "../every-page";
import { photoVariants, storePhotos } from "../stored-photos";

// Every file link the Worker signs, counted on its way to the request's own count.
const signed = vi.hoisted(() => ({ links: 0 }));
vi.mock("../../../worker/attachments/link-count", async (original) => {
  const actual = await original<typeof import("../../../worker/attachments/link-count")>();
  return { ...actual, linkSigned: () => { signed.links += 1; actual.linkSigned(); } };
});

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
  sally: "c7900000-0000-4000-8000-000000000006",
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
const sally = as(people.sally, "salesperson");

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
    { id: people.sally, email: "sally@lists.example", name: "Sally Seller", role: "salesperson", mobile: "2025550106", status: "active" },
  ]);
  registry = createJobRegistry({ emailProvider: () => provider });
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

// A list walked to its end, asking for more rows a page than any list gives; and
// how many rows its pages then hold.
const walk = <Row,>(who: ReturnType<typeof as>, path: string, limit = 5_000) =>
  everyPage<Row>((page) => who.call("GET", page), `${path}${path.includes("?") ? "&" : "?"}limit=${limit}`);
const pageSizes = (rows: number, largest: number) =>
  Array.from({ length: Math.ceil(rows / largest) }, (_, page) => Math.min(largest, rows - page * largest));
// Sorts by the first of these numbers and texts that differ.
const inOrder = <Row,>(rows: Row[], keys: (row: Row) => (string | number)[]) =>
  rows.map((row) => ({ row, by: keys(row) })).sort((a, b) => {
    const at = a.by.findIndex((key, index) => key !== b.by[index]);
    return at < 0 ? 0 : a.by[at] < b.by[at] ? -1 : 1;
  }).map(({ row }) => row);

const newEvent = (body: Record<string, unknown> = {}) =>
  admin.send<FlowEvent>("POST", "/api/events", { title: "Movie night", date: "2030-01-15", startTime: "19:00", eventType: "Internal", marketing: true, ...body }, 201);

describe("Marketing › Events", () => {
  it("lists only flagged events, upcoming first, past on request", async () => {
    const night = await newEvent();
    expect(night).toMatchObject({ internal: true, marketing: true, status: "preparation", posterAttachmentId: null });
    const later = await newEvent({ title: "Pop-up", date: "2030-02-01" });
    const gone = await newEvent({ title: "Last winter's night", date: "2026-01-10" });
    await newEvent({ title: "Staff training", marketing: false });

    const upcoming = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events");
    expect(upcoming.rows.map((row) => row.title)).toEqual(["Movie night", "Pop-up"]);
    expect(upcoming.rows[0]).toMatchObject({
      id: night.id, date: "2030-01-15", startTime: "19:00", status: "preparation", internal: true,
      poster: null, menuDishes: null, scheduleCount: 0, designCount: 0,
    });
    const past = await marketer.send<MarketingEventRow[]>("GET", "/api/marketing/events/past");
    expect(past.map((row) => row.id)).toEqual([gone.id]);
    // Status and internal filters, and a date range.
    const done = await admin.send<FlowEvent>("POST", `/api/events/${later.id}/status`, { status: "finished" });
    expect(done.status).toBe("finished");
    const finished = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events?status=finished");
    expect(finished.rows.map((row) => row.id)).toEqual([later.id]);
    const none = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events?internal=hidden");
    expect(none.rows).toEqual([]);
    const january = await marketer.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events?from=2030-01-01&to=2030-01-31");
    expect(january.rows.map((row) => row.id)).toEqual([night.id]);
    // marketing.read is everyone's, but the viewer's event scope still applies:
    // Staff see only the events they work. A bad filter is refused.
    expect((await casey.send<{ rows: MarketingEventRow[] }>("GET", "/api/marketing/events")).rows).toEqual([]);
    expect((await marketer.call("GET", "/api/marketing/events?from=yesterday")).status).toBe(400);
    expect((await marketer.call("GET", "/api/marketing/events/past?from=yesterday")).status).toBe(400);
  });

  // Every second one is Casey's, two start at the same time, every third is
  // finished, every fifth internal; and some that the list leaves out.
  const manyPast = async (length: number) => {
    const values = Array.from({ length }, (_, index): typeof schema.events.$inferInsert => ({
      title: `Past night ${index}`, marketing: true, startsAt: new Date(Date.UTC(2026, 5, 1 - Math.floor(index / 2), 23)),
      status: index % 3 ? "preparation" : "finished", internal: index % 5 === 0, productionLeadId: index % 4 < 2 ? people.casey : people.drew,
    }));
    const made = await db.insert(schema.events).values(values).returning();
    await db.insert(schema.events).values([
      { ...values[0], title: "Not on Marketing", marketing: false }, { ...values[0], title: "Archived", archivedAt: new Date() },
      { ...values[0], title: "Coming", startsAt: new Date("2030-03-01T23:00:00Z") },
    ]);
    return inOrder(made, (event) => [-event.startsAt.getTime(), event.id]);
  };
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

  it("answers every past event once, the most recent first, 300 a page at most", async () => {
    const events = await manyPast(700);
    expect(LIST_PAGE.pastMarketingEvents).toBeLessThanOrEqual(300);
    for (const [who, expected] of [[admin, events], [casey, events.filter((event) => event.productionLeadId === people.casey)]] as const) {
      const { pages, rows } = await walk<MarketingEventRow>(who, "/api/marketing/events/past");
      expect(ids(rows)).toEqual(ids(expected));
      expect(pages.map((page) => page.length)).toEqual(pageSizes(expected.length, LIST_PAGE.pastMarketingEvents));
      expect((await walk<MarketingEventRow>(who, "/api/marketing/events/past")).pages).toEqual(pages);
    }
  });

  it("filters the past and the coming events by status, days and internal, the past ones in pages", async () => {
    const past = await manyPast(120);
    const coming = await db.insert(schema.events).values(Array.from({ length: 40 }, (_, index) => ({
      title: `Coming night ${index}`, marketing: true, startsAt: new Date(Date.UTC(2030, 0, 1 + index, 23)),
      status: index % 3 ? "preparation" as const : "finished" as const, internal: index % 5 === 0,
    }))).returning();
    const day = (event: { startsAt: Date }) => event.startsAt.toISOString().slice(0, 10);
    const cases: [string, (event: (typeof past)[number]) => boolean][] = [
      ["status=finished", (event) => event.status === "finished"],
      ["status=finished&status=preparation", () => true],
      ["internal=only", (event) => event.internal],
      ["internal=hidden", (event) => !event.internal],
      ["from=2026-04-20&to=2026-05-20", (event) => day(event) >= "2026-04-20" && day(event) <= "2026-05-20"],
      ["from=2030-01-05&to=2030-01-20&status=finished&internal=hidden", (event) => day(event) >= "2030-01-05" && day(event) <= "2030-01-20" && event.status === "finished" && !event.internal],
    ];
    for (const [query, fits] of cases) {
      const paged = await walk<MarketingEventRow>(marketer, `/api/marketing/events/past?${query}`, 25);
      expect(ids(paged.rows), query).toEqual(ids(past.filter(fits)));
      expect(paged.pages.every((page) => page.length <= 25)).toBe(true);
      const ahead = (await marketer.send<{ rows: MarketingEventRow[] }>("GET", `/api/marketing/events?${query}`)).rows.filter((row) => row.title !== "Coming");
      expect(ids(ahead), query).toEqual(ids(coming.filter(fits)));
    }
  });

  it("signs one link for each poster that is a picture and none for a PDF, 300 a page at most", async () => {
    const events = await manyPast(420);
    // Every fourth event of the 120 oldest has a PDF, and every other one a picture.
    const isPdf = (index: number) => index >= 300 && index % 4 === 0;
    const posters = await storePhotos(db, people.admin, events.map((event, index) => ({
      recordType: "event", recordId: event.id, fileName: isPdf(index) ? "poster.pdf" : "poster.jpg",
      variants: isPdf(index)
        ? [{ name: "original" as const, key: `synthetic/${index}/poster.pdf`, contentType: "application/pdf", size: 90_000 }]
        : photoVariants(String(index), ["thumb", "display"]),
    })));
    await db.execute(sql`update events set poster_attachment_id = attachments.id from attachments where attachments.record_id = events.id and attachments.id = any(${`{${posters.join(",")}}`}::uuid[])`);

    const captureError = vi.fn();
    const app = createApp({ withDb, captureError, resolveActor: async () => ({ userId: people.admin, role: "admin" }) });
    const files = {
      ...env, STORAGE_BUCKET: "files", SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3", SUPABASE_S3_REGION: "us-east-1",
      SUPABASE_S3_ACCESS_KEY_ID: "key", SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
    } as Bindings;
    const links: number[] = [];
    const { pages, rows } = await everyPage<MarketingEventRow>(async (path) => {
      signed.links = 0;
      const response = await app.request(path, {}, files);
      links.push(signed.links);
      return response;
    }, "/api/marketing/events/past?limit=5000");
    expect(rows).toHaveLength(420);
    expect(rows.map(({ poster }) => [poster?.kind, poster?.fileName, poster?.url?.split("?")[0].split("/synthetic/")[1] ?? null, Boolean(poster?.urlsExpireAt)]))
      .toEqual(rows.map((_, index) => (isPdf(index) ? ["document", "poster.pdf", null, false] : ["photo", "poster.jpg", `${index}/thumb.jpg`, true])));
    expect(links).toEqual(pages.map((page) => page.filter((row) => row.poster?.kind === "photo").length));
    expect(links[0]).toBe(LIST_PAGE.pastMarketingEvents);
    expect(Math.max(...links)).toBeLessThanOrEqual(300);
    expect(captureError).not.toHaveBeenCalled();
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
      { eventId: night.id, kind: "event", startsAt: new Date("2030-01-16T00:00:00Z"), endsAt: new Date("2030-01-16T00:30:00Z"), activity: "Doors open" },
      { eventId: night.id, kind: "event", startsAt: new Date("2030-01-16T00:30:00Z"), endsAt: new Date("2030-01-16T02:30:00Z"), activity: "Film" },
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

  // Several placed on a day, some with no day placed, and two added at a time; for
  // every third an event, for every fourth a person.
  const manyOrders = async (length: number, eventId: string | null = null) => {
    const statuses = ["placed", "picked_up", "ready", "canceled", "not_placed"] as const;
    const made = await db.insert(schema.marketingOrders).values(Array.from({ length }, (_, index) => ({
      title: `Synthetic order ${index}`, status: statuses[index % 5], placedOn: index % 7 ? addLocalDays("2026-04-01", index % 90) : null,
      createdAt: new Date(Date.UTC(2026, 5, 1, 12, Math.floor(index / 2))),
      pickupById: index % 4 ? null : people.casey, eventId: index % 3 ? null : eventId,
      archivedAt: index % 10 === 9 ? new Date() : null,
    }))).returning();
    return inOrder(made, (order) => [
      isOpenOrder(order.status) ? 0 : 1, -Date.parse(order.placedOn ?? "2026-06-01"), -order.createdAt.getTime(), order.id,
    ]);
  };
  const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

  it("answers every order once, open ones first and then the newest placed, a full page at a time", async () => {
    const all = await manyOrders(1_334);
    const live = all.filter((order) => !order.archivedAt);
    expect(live.length).toBeGreaterThan(1_200);
    // Everyone who reads Marketing gets every order.
    for (const who of [admin, casey]) {
      const { pages, rows } = await walk<MarketingOrder>(who, "/api/marketing/orders");
      expect(ids(rows)).toEqual(ids(live));
      expect(pages.map((page) => page.length)).toEqual(pageSizes(live.length, LIST_PAGE.marketingOrders));
      expect((await walk<MarketingOrder>(who, "/api/marketing/orders")).pages).toEqual(pages);
    }
  });

  it("filters the orders by status, archived, event and pickup person, in pages", async () => {
    const night = await newEvent();
    const all = await manyOrders(200, night.id);
    const cases: [string, (order: (typeof all)[number]) => boolean][] = [
      ["status=placed", (order) => !order.archivedAt && order.status === "placed"],
      ["status=placed&status=canceled", (order) => !order.archivedAt && ["placed", "canceled"].includes(order.status)],
      ["archived=true", (order) => Boolean(order.archivedAt)],
      [`eventId=${night.id}`, (order) => !order.archivedAt && order.eventId === night.id],
      [`pickupBy=${people.casey}`, (order) => !order.archivedAt && order.pickupById === people.casey],
      [`status=ready&pickupBy=${people.casey}&eventId=${night.id}`, (order) => !order.archivedAt && order.status === "ready" && order.pickupById === people.casey && order.eventId === night.id],
    ];
    for (const [query, fits] of cases) {
      const { pages, rows } = await walk<MarketingOrder>(marketer, `/api/marketing/orders?${query}`, 15);
      expect(all.filter(fits).length, query).toBeGreaterThan(0);
      expect(ids(rows), query).toEqual(ids(all.filter(fits)));
      expect(pages.every((page) => page.length <= 15)).toBe(true);
    }
    const [named] = (await walk<MarketingOrder>(marketer, `/api/marketing/orders?eventId=${night.id}&pickupBy=${people.casey}`)).rows;
    expect(named).toMatchObject({ event: { id: night.id, title: "Movie night" }, pickupBy: { id: people.casey, name: "Casey Staff" } });
  });

  describe("for an event", () => {
    // Sally is a salesperson who opens only her own events, and edits Marketing.
    beforeEach(() => setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, marketing_photos: "write" } }));
    afterEach(() => setPolicyMatrix(null));
    const signsFor = (eventId: string) =>
      marketer.send<MarketingOrder>("POST", "/api/marketing/orders", { title: "Yard signs", eventId, pickupById: people.casey, notes: "Two sided" }, 201);
    const toSave = { title: "Yard signs", pickupById: people.casey };

    it("names it to the people who may open it, and to nobody else in any answer", async () => {
      const night = await newEvent();
      const signs = await signsFor(night.id);
      const path = `/api/marketing/orders/${signs.id}`;
      const reads = async (who: typeof admin) => [
        (await who.send<MarketingOrder[]>("GET", "/api/marketing/orders"))[0],
        await who.send<MarketingOrder>("GET", path),
        (await who.send<OpenOrders>("GET", "/api/marketing/orders/open")).orders[0],
      ];
      const named = { id: night.id, title: "Movie night" }, unnamed = { id: night.id, title: null };
      for (const who of [admin, marketer])
        expect((await reads(who)).map((each) => each.event)).toEqual([named, named, named]);
      const others = [
        ...await reads(sally), ...await reads(casey),
        await sally.send<MarketingOrder>("PUT", path, { ...toSave, eventId: night.id }),
        await sally.send<MarketingOrder>("POST", `${path}/status`, { status: "ready" }),
        await casey.send<MarketingOrder>("POST", `${path}/status`, { status: "picked_up" }),
        await sally.send<MarketingOrder>("POST", `${path}/archive`, {}),
        ...await sally.send<MarketingOrder[]>("GET", "/api/marketing/orders?archived=true"),
        await sally.send<MarketingOrder>("POST", `${path}/restore`, {}),
      ];
      expect(others.map((each) => each.event)).toEqual(others.map(() => unnamed));
      expect(JSON.stringify(others)).not.toContain("Movie night");

      const own = await newEvent({ title: "Garden party", salespeopleIds: [people.sally] });
      expect(await sally.send<MarketingOrder>("POST", "/api/marketing/orders", { title: "Menus", eventId: own.id }, 201))
        .toMatchObject({ event: { id: own.id, title: "Garden party" } });

      // A deleted event keeps its name for the people who open it.
      await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.id, night.id));
      expect((await admin.send<MarketingOrder>("GET", path)).event).toEqual(named);
      expect((await sally.send<MarketingOrder>("GET", path)).event).toEqual(unnamed);
    });

    it("keeps it until another one or none is picked, and takes only one the person may open", async () => {
      const night = await newEvent(), other = await newEvent({ title: "Staff party" });
      const own = await newEvent({ title: "Garden party", salespeopleIds: [people.sally] });
      const signs = await signsFor(night.id);
      const path = `/api/marketing/orders/${signs.id}`;
      const eventNow = async () => (await admin.send<MarketingOrder>("GET", path)).event;

      await sally.send("PUT", path, { ...toSave, eventId: night.id, notes: "One sided" });
      expect(await admin.send<MarketingOrder>("GET", path)).toMatchObject({ notes: "One sided", event: { id: night.id, title: "Movie night" } });
      expect((await sally.call("PUT", path, { ...toSave, eventId: other.id })).status).toBe(404);
      expect(await eventNow()).toMatchObject({ id: night.id });
      await sally.send("PUT", path, { ...toSave, eventId: own.id });
      expect(await eventNow()).toEqual({ id: own.id, title: "Garden party" });
      // The one it had is new to the order again.
      expect((await sally.call("PUT", path, { ...toSave, eventId: night.id })).status).toBe(404);
      await sally.send("PUT", path, { ...toSave, eventId: null });
      expect(await eventNow()).toBeNull();
    });

    it("answers one event's orders only to the people who may open it", async () => {
      const night = await newEvent();
      const signs = await signsFor(night.id);
      const path = `/api/marketing/orders?eventId=${night.id}`;
      for (const who of [admin, marketer]) expect(ids(await who.send<MarketingOrder[]>("GET", path))).toEqual([signs.id]);
      for (const who of [sally, casey]) expect((await who.call("GET", path)).status).toBe(404);
      expect((await admin.call("GET", "/api/marketing/orders?eventId=not-an-event")).status).toBe(404);
    });
  });

  it("answers how many orders are open and the five to pick up soonest", async () => {
    // By title: the pickup date, and the minute it was added.
    const open: [string, string | null, number][] = [
      ["No date, added first", null, 0], ["Eighth", "2027-02-08", 1], ["Second, added later", "2027-01-05", 9], ["Second", "2027-01-05", 3],
      ["First", "2027-01-02", 8], ["Fourth", "2027-01-20", 2], ["Fifth", "2027-02-01", 4], ["Sixth", "2027-02-02", 5], ["Seventh", "2027-02-03", 6],
      ["Ninth", "2027-02-09", 7], ["Tenth", "2027-02-10", 10], ["No date, added last", null, 11],
    ];
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 15, minute));
    await db.insert(schema.marketingOrders).values([
      ...open.map(([title, pickupDate, minute]) => ({ title, pickupDate, status: "ready" as const, createdAt: at(minute) })),
      { title: "Picked up", pickupDate: "2027-01-01", status: "picked_up" as const },
      { title: "Canceled", pickupDate: "2027-01-01", status: "canceled" as const },
      { title: "Archived", pickupDate: "2027-01-01", status: "ready" as const, archivedAt: new Date() },
    ]);
    const card = await casey.send<OpenOrders>("GET", "/api/marketing/orders/open");
    expect(card.count).toBe(12);
    expect(card.orders.map((each) => each.title)).toEqual(["First", "Second", "Second, added later", "Fourth", "Fifth"]);
    // Those with no pickup date come last, the one added first before the other.
    await db.update(schema.marketingOrders).set({ status: "picked_up" }).where(sql`pickup_date > '2027-01-10'`);
    const rest = await casey.send<OpenOrders>("GET", "/api/marketing/orders/open");
    expect(rest.count).toBe(5);
    expect(rest.orders.map((each) => each.title)).toEqual(["First", "Second", "Second, added later", "No date, added first", "No date, added last"]);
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
