import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { CalendarFeed } from "../../../shared/calendar";
import type { EventStatus } from "../../../shared/core-records";
import { setPolicyMatrix } from "../../../shared/role-permissions";

// Private calendar feed against Postgres: the address works without signing
// in and holds only what its person may see (their events and their own
// shifts), never client or venue contact details; a new address or turning
// it off stops the old one at once.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch }, APP_URL: "https://flowbase.example" };

const people = {
  sam: "c6900000-0000-4000-8000-000000000001",
  sue: "c6900000-0000-4000-8000-000000000002",
  pat: "c6900000-0000-4000-8000-000000000003",
};
type Who = keyof typeof people;
const roleOf: Record<Who, Role> = { sam: "salesperson", sue: "salesperson", pat: "part_time_staff" };
const signedInAs = (who: Who) => {
  const actor: Actor = { userId: people[who], role: roleOf[who] };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async <T>(method: string, path: string, status = 200) => {
    const response = await app.request(path, { method }, env);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
// A calendar app fetching the feed: no Flowbase sign-in.
const anonymous = createApp({ withDb, resolveActor: async () => null });
const fetchFeed = (path: string) => anonymous.request(path, {}, env);
const newFeed = (who: Who) => signedInAs(who)<CalendarFeed>("POST", "/api/calendar/feed", 201);

const tables = sql`truncate table calendar_feeds, marketing_orders, event_staff_slots, event_shifts, event_salespeople, events, venue_contacts, venues, client_contacts, clients, audit_log, jobs cascade`;
const inDays = (days: number, hour = 21) => {
  const day = new Date(Date.now() + days * 86_400_000);
  day.setUTCHours(hour, 0, 0, 0);
  return day;
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db
    .insert(schema.users)
    .values(
      (Object.keys(people) as Who[]).map((who, i) => ({
        id: people[who],
        email: `${who}@calendar-feed.example`,
        name: who[0].toUpperCase() + who.slice(1),
        role: roleOf[who],
        mobile: `20255597${i}`,
        status: "active" as const,
      })),
    )
    .onConflictDoNothing({ target: schema.users.id });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.update(schema.users).set({ status: "active" }).where(inArray(schema.users.id, Object.values(people)));
  setPolicyMatrix(null);
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

// Sam's gala (Pending) at a venue with contacts, for a client with contacts;
// Sue's brunch; Sam's canceled dinner; Pat works the gala's setup day.
async function seed() {
  const [venue] = await db
    .insert(schema.venues)
    .values({ name: "Riverside Hall", address: "12 Example Way", parkingNotes: "Gate code 4321" })
    .returning();
  await db.insert(schema.venueContacts).values({ venueId: venue.id, name: "Vera Venue", role: "manager", email: "vera@venue.example", phone: "202-555-0101" });
  const [juniper] = await db.insert(schema.clients).values({ name: "Juniper & Co.", kind: "organization" }).returning();
  await db.insert(schema.clientContacts).values({ clientId: juniper.id, name: "Cora Client", role: "primary_poc", email: "cora@client.example", phone: "202-555-0102" });
  const event = async (title: string, status: EventStatus, owner: Who, days: number) => {
    const [row] = await db
      .insert(schema.events)
      .values({
        title,
        status,
        clientId: juniper.id,
        venueId: venue.id,
        assignedSalespersonId: people[owner],
        startsAt: inDays(days),
        endsAt: new Date(inDays(days).getTime() + 5 * 3_600_000),
      })
      .returning();
    return row;
  };
  const gala = await event("Fall gala, with toasts; and a band", "pending", "sam", 7);
  const brunch = await event("Board brunch", "preparation", "sue", 9);
  const dinner = await event("Canceled dinner", "canceled", "sam", 8);
  const [setup] = await db
    .insert(schema.eventShifts)
    .values({ eventId: gala.id, kind: "setup", startsAt: inDays(6, 18), endsAt: inDays(6, 22) })
    .returning();
  await db.insert(schema.eventStaffSlots).values([
    { shiftId: setup.id, position: "Server", department: "service", assigneeId: people.pat },
    { shiftId: setup.id, position: "Server", department: "service", sortOrder: 1 },
  ]);
  return { gala, brunch, dinner, setup };
}

// The feed's VEVENT blocks by UID.
const entriesOf = (ics: string) =>
  new Map(
    ics
      .replace(/\r\n /g, "")
      .split("BEGIN:VEVENT\r\n")
      .slice(1)
      .map((block) => [/^UID:(.+)$/m.exec(block)![1].trim(), block] as const),
  );

describe("calendar feed", () => {
  it("answers without signing in with only the person's events and own shifts, and no contact details", async () => {
    const { gala, brunch, dinner, setup } = await seed();
    const sams = await newFeed("sam");
    expect(sams.path).toMatch(/^\/api\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
    const response = await fetchFeed(sams.path!);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    const ics = await response.text();
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    const entries = entriesOf(ics);
    // A salesperson: their own events, not Sue's, never a Canceled one, and
    // no shift (they work none).
    expect([...entries.keys()]).toEqual([`event-${gala.id}@flowbase`]);
    const entry = entries.get(`event-${gala.id}@flowbase`)!;
    expect(entry).toContain("SUMMARY:Fall gala\\, with toasts\\; and a band\r\n");
    expect(entry).toContain("LOCATION:Riverside Hall\r\n");
    expect(entry).toContain("STATUS:TENTATIVE\r\n");
    expect(entry).toContain(`URL:https://flowbase.example/#/events/${gala.id}\r\n`);
    expect(ics).not.toContain(brunch.id);
    expect(ics).not.toContain(dinner.id);
    // Names, addresses, notes, emails and phones of clients and venues never.
    for (const secret of ["Juniper", "Cora", "cora@", "Vera", "vera@", "202-555", "12 Example Way", "4321"])
      expect(ics, secret).not.toContain(secret);

    // Part-time staff: the event they work, and their own shift on it.
    const pats = await newFeed("pat");
    const patEntries = entriesOf(await (await fetchFeed(pats.path!)).text());
    expect([...patEntries.keys()].sort()).toEqual([`event-${gala.id}@flowbase`, `shift-${setup.id}@flowbase`].sort());
    const shift = patEntries.get(`shift-${setup.id}@flowbase`)!;
    expect(shift).toContain("SUMMARY:Setup Day: Fall gala\\, with toasts\\; and a band\r\n");
    expect(shift).toContain("Your shift: Server");
    expect(shift).toContain(`DTSTART:${inDays(6, 18).toISOString().replace(/\.\d{3}/, "").replace(/[-:]/g, "")}\r\n`);

    // Sue's feed is hers alone, and her settings show only her own address.
    const sues = await newFeed("sue");
    expect(sues.path).not.toBe(sams.path);
    expect([...entriesOf(await (await fetchFeed(sues.path!)).text()).keys()]).toEqual([`event-${brunch.id}@flowbase`]);
    expect(await signedInAs("sue")<CalendarFeed>("GET", "/api/calendar/feed")).toEqual(sues);
  });

  it("stops the old address at once when the person makes a new one or turns it off", async () => {
    await seed();
    const ask = signedInAs("sam");
    expect(await ask<CalendarFeed>("GET", "/api/calendar/feed")).toEqual({ path: null, createdAt: null });
    const first = await newFeed("sam");
    expect(await ask<CalendarFeed>("GET", "/api/calendar/feed")).toEqual(first);
    expect((await fetchFeed(first.path!)).status).toBe(200);

    const second = await newFeed("sam");
    expect(second.path).not.toBe(first.path);
    expect((await fetchFeed(first.path!)).status).toBe(404);
    expect((await fetchFeed(second.path!)).status).toBe(200);

    expect(await ask<CalendarFeed>("DELETE", "/api/calendar/feed")).toEqual({ path: null, createdAt: null });
    expect((await fetchFeed(second.path!)).status).toBe(404);
    expect(await ask<CalendarFeed>("GET", "/api/calendar/feed")).toEqual({ path: null, createdAt: null });
    // Turning off with none is fine.
    expect(await ask<CalendarFeed>("DELETE", "/api/calendar/feed")).toEqual({ path: null, createdAt: null });

    // The history records each address made and turned off, never its token.
    const history = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityType, "calendar_feed"), eq(schema.auditLog.createdBy, people.sam)));
    expect(history.map((row) => row.action).sort()).toEqual(["archive", "archive", "create", "create"]);
    const token = (path: string) => path.split("/").pop()!.replace(".ics", "");
    for (const row of history) {
      expect(JSON.stringify(row)).not.toContain(token(first.path!));
      expect(JSON.stringify(row)).not.toContain(token(second.path!));
    }
  });

  it("answers 404 for a made-up address and for a person who left", async () => {
    await seed();
    expect((await fetchFeed(`/api/calendar/feed/${"a".repeat(43)}.ics`)).status).toBe(404);
    expect((await fetchFeed("/api/calendar/feed/not-a-token")).status).toBe(404);
    const feed = await newFeed("sam");
    await db.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, people.sam));
    expect((await fetchFeed(feed.path!)).status).toBe(404);
    await db.update(schema.users).set({ status: "active" }).where(eq(schema.users.id, people.sam));
    expect((await fetchFeed(feed.path!)).status).toBe(200);
  });

  it("makes the address only for someone signed in who may see the calendar", async () => {
    const signedOut = await anonymous.request("/api/calendar/feed", { method: "POST" }, env);
    expect(signedOut.status).toBe(401);
  });
});
