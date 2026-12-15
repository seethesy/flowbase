import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { auditLog, clientContacts, clients, deletions, events, venues } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { Client, FlowEvent, Venue } from "../../../shared/core-records";
import type { ClearResult, DeletedRecord, PurgeResult } from "../../../shared/deletions";

// Delete permanently works for every deleted record type and
// deletes the rows, the record's own children with it; a record still used by
// a live record is refused with the reason. Clear history does them all.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch }, FILES: { head: async () => null, delete: async () => undefined } };
const people: Record<"admin" | "sam", Actor> = {
  admin: { userId: "f4750000-0000-4000-8000-000000000001", role: "admin" },
  sam: { userId: "f4750000-0000-4000-8000-000000000002", role: "salesperson" },
};
const as = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => people[who] });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      env,
    );
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
const admin = as("admin");
const sam = as("sam");

const tables = sql`truncate table marketing_orders, deletions, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, venues, tasks, jobs cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const newClient = (name: string) =>
  admin<Client>("POST", "/api/clients", { name, kind: "organization", contacts: [{ name: "Ada", role: "primary_poc", email: `${name.toLowerCase().replace(/[^a-z]+/g, "")}@example.com` }] }, 201);
const newVenue = (name: string) => admin<Venue>("POST", "/api/venues", { name }, 201);

describe("delete permanently", () => {
  it("deletes a deleted client's rows and its contacts, and audits it", async () => {
    const juniper = await newClient("Juniper & Co.");
    await admin("POST", "/api/deletions/client", { ids: [juniper.id] });
    // Only the Admin.
    await sam("POST", "/api/deletions/client/purge", { ids: [juniper.id] }, 403);
    expect(await admin<PurgeResult>("POST", "/api/deletions/client/purge", { ids: [juniper.id] })).toEqual({ purged: [juniper.id], skipped: [] });
    expect(await db.select().from(clients).where(eq(clients.id, juniper.id))).toEqual([]);
    expect(await db.select().from(clientContacts).where(eq(clientContacts.clientId, juniper.id))).toEqual([]);
    expect(await admin<DeletedRecord[]>("GET", "/api/deletions")).toEqual([]);
    const [row] = await db.select().from(deletions).where(eq(deletions.entityId, juniper.id));
    expect(row.purgedBy).toBe(people.admin.userId);
    const audit = await db.select().from(auditLog).where(and(eq(auditLog.entityId, juniper.id), eq(auditLog.action, "update")));
    expect(audit.map((entry) => entry.changes.deletedPermanently)).toContainEqual({ before: false, after: true });
  });

  it("refuses a record still used by a live record, with the reason, and keeps it", async () => {
    const glasshouse = await newVenue("The Glasshouse");
    const juniper = await newClient("Juniper & Co.");
    await admin("POST", "/api/deletions/venue", { ids: [glasshouse.id] });
    const event = await admin<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-11-14", startTime: "18:00", clientId: juniper.id }, 201);
    // A live event pointing at the deleted venue.
    await db.update(events).set({ venueId: glasshouse.id }).where(eq(events.id, event.id));
    const result = await admin<PurgeResult>("POST", "/api/deletions/venue/purge", { ids: [glasshouse.id] });
    expect(result.purged).toEqual([]);
    expect(result.skipped).toEqual([expect.objectContaining({ id: glasshouse.id, name: "The Glasshouse", reason: expect.stringContaining("events") })]);
    expect(await db.select().from(venues).where(eq(venues.id, glasshouse.id))).toHaveLength(1);
    // Still listed and restorable.
    expect((await admin<DeletedRecord[]>("GET", "/api/deletions")).map((row) => row.entityId)).toEqual([glasshouse.id]);
  });

  it("refuses a record that isn't deleted", async () => {
    const juniper = await newClient("Juniper & Co.");
    const result = await admin<PurgeResult>("POST", "/api/deletions/client/purge", { ids: [juniper.id] });
    expect(result.skipped).toEqual([expect.objectContaining({ id: juniper.id, reason: expect.stringContaining("isn't deleted") })]);
    expect(await db.select().from(clients).where(eq(clients.id, juniper.id))).toHaveLength(1);
  });
});

describe("Clear history", () => {
  it("deletes every deleted record it can and lists the rest with the reason", async () => {
    const juniper = await newClient("Juniper & Co.");
    const acme = await newClient("Acme");
    const glasshouse = await newVenue("The Glasshouse");
    await admin("POST", "/api/deletions/client", { ids: [juniper.id] });
    await admin("POST", "/api/deletions/venue", { ids: [glasshouse.id] });
    const event = await admin<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-11-14", startTime: "18:00", clientId: acme.id }, 201);
    await db.update(events).set({ venueId: glasshouse.id }).where(eq(events.id, event.id));

    await sam("POST", "/api/deletions/clear", {}, 403);
    const result = await admin<ClearResult>("POST", "/api/deletions/clear", {});
    expect(result.purged).toEqual([{ id: juniper.id, entityType: "client" }]);
    expect(result.skipped).toEqual([expect.objectContaining({ id: glasshouse.id, entityType: "venue", reason: expect.stringContaining("events") })]);
    expect((await admin<DeletedRecord[]>("GET", "/api/deletions")).map((row) => row.entityId)).toEqual([glasshouse.id]);
  });
});
