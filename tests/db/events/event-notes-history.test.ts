import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { HistoryEntry } from "../../../shared/audit";
import type { VersionContent, VersionEntry } from "../../../shared/version-history";
import { noteFromText } from "../../../shared/notes";

// The event Notes card's History: only the event's changes to its
// notes, grouped into sittings; View for whoever can open the event, Restore
// for whoever may edit it, saved as an edit of the event. Synthetic people and
// text only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: { id: "a8130000-0000-4000-8000-000000000001", role: "admin", name: "Avery Admin" },
  manager: { id: "a8130000-0000-4000-8000-000000000002", role: "sales_manager", name: "Morgan Manager" },
  // Marketing opens every event but doesn't edit it.
  marketer: { id: "a8130000-0000-4000-8000-000000000003", role: "marketing", name: "Riley Reader" },
} as const;
const as = (who: keyof typeof people) => {
  const actor: Actor = { userId: people[who].id, role: people[who].role as Role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = method === "POST" && !path.includes("/notes-versions/") ? 201 : 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = as("admin");
const manager = as("manager");
const marketer = as("marketer");

// The event page's Edit save: the event's own fields with the changes.
const save = async (who: ReturnType<typeof as>, id: string, changes: Record<string, unknown>) => {
  const event = await who.send<FlowEvent>("GET", `/api/events/${id}`);
  return who.send<FlowEvent>("PUT", `/api/events/${id}`, {
    title: event.title, date: event.date, startTime: event.startTime, endTime: event.endTime,
    clientId: event.client?.id ?? null, pocContactId: event.pocContactId, guestCount: event.guestCount,
    eventNotes: event.eventNotes, ...changes, updatedAt: event.updatedAt,
  });
};
const notes = (value: string) => noteFromText(value);
const history = (who: ReturnType<typeof as>, id: string) => who.send<VersionEntry[]>("GET", `/api/events/${id}/notes-history`);
const newEvent = () => admin.send<FlowEvent>("POST", "/api/events", { title: "Garden party", date: "2026-12-20", startTime: "17:00" });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  for (const person of Object.values(people))
    await db.insert(schema.users).values({
      id: person.id, email: `${person.role}@notes-history.example`, name: person.name, role: person.role, mobile: "2025558130", status: "active" as const,
    }).onConflictDoUpdate({ target: schema.users.id, set: { role: sql`excluded.role`, name: sql`excluded.name`, status: "active", archivedAt: null } });
});
afterAll(async () => {
  await client.end();
});

describe("event notes history", () => {
  it("lists two people's edits to the notes as two entries with their authors", async () => {
    const event = await newEvent();
    await save(admin, event.id, { eventNotes: notes("Gate code 4411") });
    await save(manager, event.id, { eventNotes: notes("Gate code 4412") });
    const entries = await history(marketer, event.id);
    expect(entries.map((entry) => [entry.kind, entry.actorName])).toEqual([["edit", "Morgan Manager"], ["edit", "Avery Admin"]]);
  });

  it("restores the older entry as an edit of the event, shown in its History", async () => {
    const event = await newEvent();
    await save(admin, event.id, { eventNotes: notes("Two vans") });
    const current = await save(manager, event.id, { eventNotes: notes("Three vans") });
    const [, older] = await history(admin, event.id);
    const version = await marketer.send<VersionContent>("GET", `/api/events/${event.id}/notes-versions/${older.id}`);
    expect(JSON.stringify(version.content)).toContain("Two vans");
    const restored = await manager.send<FlowEvent>("POST", `/api/events/${event.id}/notes-versions/${older.id}/restore`, { updatedAt: current.updatedAt });
    expect(JSON.stringify(restored.eventNotes)).toContain("Two vans");
    const [change] = await admin.send<HistoryEntry[]>("GET", `/api/events/${event.id}/history`);
    expect(change.actorId).toBe(people.manager.id);
    expect(Object.keys(change.changes)).toEqual(expect.arrayContaining(["eventNotes", "notesRestoredFrom"]));
    expect((await history(admin, event.id))[0]).toMatchObject({ kind: "restore", actorId: people.manager.id, restoredFrom: older.to });
    // A restore from an older version of the event is refused, as its Save is.
    const stale = await admin.call("POST", `/api/events/${event.id}/notes-versions/${older.id}/restore`, { updatedAt: current.updatedAt });
    expect(stale.status).toBe(409);
  });

  it("shows History and View to someone who can open the event but refuses their Restore", async () => {
    const event = await newEvent();
    const saved = await save(admin, event.id, { eventNotes: notes("Nut allergy at table 4") });
    const [entry] = await history(marketer, event.id);
    expect((await marketer.send<VersionContent>("GET", `/api/events/${event.id}/notes-versions/${entry.id}`)).id).toBe(entry.id);
    expect((await marketer.call("POST", `/api/events/${event.id}/notes-versions/${entry.id}/restore`, { updatedAt: saved.updatedAt })).status).toBe(403);
  });

  it("leaves the notes history out of other changes to the event", async () => {
    const event = await newEvent();
    await save(admin, event.id, { eventNotes: notes("Set up by 4") });
    await save(manager, event.id, { guestCount: 120 });
    const entries = await history(admin, event.id);
    expect(entries).toHaveLength(1);
    expect(entries[0].actorId).toBe(people.admin.id);
    // The event's full History still lists the guest count.
    const [latest] = await admin.send<HistoryEntry[]>("GET", `/api/events/${event.id}/history`);
    expect(Object.keys(latest.changes)).toContain("guestCount");
  });
});
