import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { attachments, auditLog, clientContacts, clients, deletions, events, leads, users, venues } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { Client, FlowEvent, Venue } from "../../../shared/core-records";
import type { ClearResult, DeletedCount, DeletedRecord, PurgeResult } from "../../../shared/deletions";
import type { Lead } from "../../../shared/leads";

// Delete permanently works for every deleted record type and
// deletes the rows, the record's own children with it; a record still used by
// a live record is refused with the reason. Clear history does them all.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch }, FILES: { head: async () => null, delete: vi.fn<(keys: string | string[]) => Promise<void>>(async () => undefined) } };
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

const tables = sql`truncate table marketing_orders, deletions, audit_log, event_status_history, event_salespeople, events, lead_salespeople, lead_status_history, leads, client_contacts, clients, venues, tasks, jobs cascade`;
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

  it("refuses a venue or a person a live lead still points at", async () => {
    const glasshouse = await newVenue("The Glasshouse");
    const seller = "f4750000-0000-4000-8000-000000000009";
    await db.insert(users).values({ id: seller, email: "seller@purge.example", role: "salesperson", name: "Synthetic seller", mobile: "555-0109" })
      .onConflictDoNothing();
    const lead = await admin<Lead>("POST", "/api/leads", { source: "Phone", name: "Caller", email: "caller@purge.example" }, 201);
    await db.update(leads).set({ venueId: glasshouse.id, assignedSalespersonId: seller }).where(eq(leads.id, lead.id));
    await admin("POST", "/api/deletions/venue", { ids: [glasshouse.id] });
    await admin("POST", "/api/deletions/staff_member", { ids: [seller] });

    const venue = await admin<PurgeResult>("POST", "/api/deletions/venue/purge", { ids: [glasshouse.id] });
    expect(venue).toEqual({ purged: [], skipped: [expect.objectContaining({ id: glasshouse.id, reason: expect.stringContaining("leads") })] });
    const person = await admin<PurgeResult>("POST", "/api/deletions/staff_member/purge", { ids: [seller] });
    expect(person).toEqual({ purged: [], skipped: [expect.objectContaining({ id: seller, reason: expect.stringContaining("leads") })] });
    expect(await db.select({ venueId: leads.venueId, seller: leads.assignedSalespersonId }).from(leads).where(eq(leads.id, lead.id)))
      .toEqual([{ venueId: glasshouse.id, seller }]);
    await db.delete(schema.leadSalespeople).where(eq(schema.leadSalespeople.leadId, lead.id));
    await db.delete(schema.leadStatusHistory).where(eq(schema.leadStatusHistory.leadId, lead.id));
    await db.delete(leads).where(eq(leads.id, lead.id));
    await db.delete(users).where(eq(users.id, seller));
  });

  it("refuses a vendor whose price is in an item's price history", async () => {
    const [vendor] = await db.insert(schema.vendors).values({ name: "Synthetic Orchard", type: "food_distributor" }).returning();
    const [price] = await db.insert(schema.inventoryCostHistory).values({ itemId: "f4750000-0000-4000-8000-0000000000a1", unitCostCents: 1200,
      source: "manual", vendorId: vendor.id, vendorName: vendor.name }).returning();
    await admin("POST", "/api/deletions/vendor", { ids: [vendor.id] });
    const purge = () => admin<PurgeResult>("POST", "/api/deletions/vendor/purge", { ids: [vendor.id] });
    expect(await purge()).toEqual({ purged: [], skipped: [expect.objectContaining({ id: vendor.id, name: "Synthetic Orchard", reason: expect.stringContaining("price history") })] });
    expect(await db.select().from(schema.vendors).where(eq(schema.vendors.id, vendor.id))).toHaveLength(1);
    // Without the price it goes.
    await db.delete(schema.inventoryCostHistory).where(eq(schema.inventoryCostHistory.id, price.id));
    expect((await purge()).purged).toEqual([vendor.id]);
  });

  it("refuses a record that isn't deleted", async () => {
    const juniper = await newClient("Juniper & Co.");
    const result = await admin<PurgeResult>("POST", "/api/deletions/client/purge", { ids: [juniper.id] });
    expect(result.skipped).toEqual([expect.objectContaining({ id: juniper.id, reason: expect.stringContaining("isn't deleted") })]);
    expect(await db.select().from(clients).where(eq(clients.id, juniper.id))).toHaveLength(1);
  });
});

describe("Clear history", () => {
  it("counts every record it would delete, also those the list leaves out", async () => {
    const count = () => admin<DeletedCount>("GET", "/api/deletions/count");
    expect(await count()).toEqual({ count: 0 });
    // Beside the 501 deleted ones, one was restored and one is gone for good.
    await db.execute(sql`insert into deletions (entity_type, entity_id, name, restored_at, purged_at)
      select 'client', gen_random_uuid(), 'Client ' || n, case when n = 502 then now() end, case when n = 503 then now() end from generate_series(1, 503) n`);
    expect(await count()).toEqual({ count: 501 });
    expect(await admin<DeletedRecord[]>("GET", "/api/deletions")).toHaveLength(500);
    await sam("GET", "/api/deletions/count", undefined, 403);
  });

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

  it("keeps going when the store refuses to delete a record's files, and logs their keys", async () => {
    const made = [await newVenue("The Glasshouse"), await newVenue("The Boathouse")];
    await db.insert(attachments).values(made.map((venue) => ({
      recordType: "venue", recordId: venue.id, fileName: "plan.pdf", status: "ready" as const,
      variants: [{ name: "original" as const, key: `venue/${venue.id}/plan.pdf`, contentType: "application/pdf", size: 10 }],
    })));
    await admin("POST", "/api/deletions/venue", { ids: made.map((venue) => venue.id) });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    env.FILES.delete.mockClear();
    env.FILES.delete.mockRejectedValueOnce(new Error("Storage is down"));
    try {
      const result = await admin<ClearResult>("POST", "/api/deletions/clear", {});
      expect(result.skipped).toEqual([]);
      expect(result.purged.map((row) => row.id).sort()).toEqual(made.map((venue) => venue.id).sort());
      const asked = env.FILES.delete.mock.calls.map(([keys]) => keys);
      expect(asked.flat().sort()).toEqual(made.map((venue) => `venue/${venue.id}/plan.pdf`).sort());
      expect(asked).toHaveLength(2);
      expect(logged.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([
        { event: "purge_files_failed", keys: asked[0], message: "Storage is down" },
      ]);
      expect(await db.select().from(venues)).toEqual([]);
      expect(await db.select().from(attachments).where(eq(attachments.recordType, "venue"))).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });
});
