import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { auditLog, clients, deletions } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { DeletedRecord, DeleteResult } from "../../../shared/deletions";

// Bulk delete with Undo: delete archives the record and opens a
// deletions row; blocked records are skipped with their reason; Undo and the
// Admin's Company settings › Archived restore it.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people: Record<"admin" | "sam" | "pat", Actor> = {
  admin: { userId: "d2600000-0000-4000-8000-000000000001", role: "admin" },
  sam: { userId: "d2600000-0000-4000-8000-000000000002", role: "salesperson" },
  pat: { userId: "d2600000-0000-4000-8000-000000000003", role: "staff" as Role },
};
const as = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => people[who] });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(
      path,
      {
        method,
        ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
      },
      env,
    );
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
const admin = as("admin");
const sam = as("sam");
const pat = as("pat");
const newClient = (name: string) => admin<Client>("POST", "/api/clients", { name, kind: "organization", contacts: [] }, 201);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, deletions, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
});
afterAll(async () => {
  await client.end();
});

describe("bulk delete", () => {
  it("deletes 3 clients in one request and Undo restores them", async () => {
    const made = await Promise.all(["Alder", "Birch", "Cedar"].map(newClient));
    const ids = made.map((row) => row.id);
    const result = await admin<DeleteResult>("POST", "/api/deletions/client", { ids });
    expect(result).toEqual({ deleted: ids, skipped: [] });
    // Gone from the list and from Show archived; marked who and when.
    expect((await admin<Client[]>("GET", "/api/clients")).map((row) => row.id)).toEqual([]);
    expect((await admin<Client[]>("GET", "/api/clients?archived=true")).map((row) => row.id)).toEqual([]);
    const rows = await db.select().from(deletions);
    expect(rows.map((row) => [row.entityType, row.deletedBy, row.restoredAt])).toEqual(
      ids.map(() => ["client", people.admin.userId, null]),
    );
    // Audit-logged as an archive, through the client's own archive.
    expect((await db.select().from(auditLog).where(eq(auditLog.entityId, ids[0]))).map((row) => row.action)).toContain("archive");

    expect(await admin("POST", "/api/deletions/client/restore", { ids })).toEqual({ restored: expect.arrayContaining(ids) });
    expect((await admin<Client[]>("GET", "/api/clients")).map((row) => row.name).sort()).toEqual(["Alder", "Birch", "Cedar"]);
    expect((await db.select().from(deletions)).every((row) => row.restoredAt !== null)).toBe(true);
  });

  it("leaves the record as it was when its deletions row can't be written", async () => {
    const [alder, birch] = await Promise.all(["Alder", "Birch"].map(newClient));
    const archivedAt = async (id: string) => (await db.select().from(clients).where(eq(clients.id, id)))[0].archivedAt;
    const failing = async (run: () => Promise<unknown>) => {
      await db.execute(sql`
        create or replace function deletions_fail() returns trigger language plpgsql as $$
        begin raise exception 'forced failure'; end $$`);
      await db.execute(sql`create trigger deletions_fail before insert or update on deletions for each row execute function deletions_fail()`);
      try {
        await run();
      } finally {
        await db.execute(sql`drop trigger if exists deletions_fail on deletions`);
        await db.execute(sql`drop function if exists deletions_fail()`);
      }
    };
    // A bulk delete lists the record it couldn't delete as skipped.
    await failing(async () => {
      const result = await admin<DeleteResult>("POST", "/api/deletions/client", { ids: [alder.id] });
      expect(result).toEqual({ deleted: [], skipped: [expect.objectContaining({ id: alder.id, name: "Alder" })] });
    });
    expect(await archivedAt(alder.id)).toBeNull();
    expect(await db.select().from(deletions)).toEqual([]);

    // Undo: the client stays deleted, still listed as deleted, and can be tried again.
    await admin("POST", "/api/deletions/client", { ids: [birch.id] });
    await failing(() => admin("POST", "/api/deletions/client/restore", { ids: [birch.id] }, 500));
    expect(await archivedAt(birch.id)).not.toBeNull();
    expect((await admin<DeletedRecord[]>("GET", "/api/deletions")).map((row) => row.entityId)).toEqual([birch.id]);
    expect(await admin("POST", "/api/deletions/client/restore", { ids: [birch.id] })).toEqual({ restored: [birch.id] });
    expect(await archivedAt(birch.id)).toBeNull();
  });

  it("skips a client with events, with its reason, and deletes the rest", async () => {
    const busy = await newClient("Ward & Co.");
    const idle = await newClient("Quiet Co.");
    await admin<FlowEvent>("POST", "/api/events", { title: "Holiday party", date: "2026-12-14", startTime: "18:00", clientId: busy.id }, 201);
    const result = await admin<DeleteResult>("POST", "/api/deletions/client", { ids: [busy.id, idle.id] });
    expect(result).toEqual({ deleted: [idle.id], skipped: [{ id: busy.id, name: "Ward & Co.", reason: "has events" }] });
    const [kept] = await db.select().from(clients).where(eq(clients.id, busy.id));
    expect(kept.archivedAt).toBeNull();
  });

  it("refuses Delete without edit rights and more than 100 rows", async () => {
    const one = await newClient("Alder");
    expect(await pat("POST", "/api/deletions/client", { ids: [one.id] }, 403)).toMatchObject({ error: { code: "FORBIDDEN" } });
    const many = Array.from({ length: 101 }, (_, i) => `d2600000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await admin("POST", "/api/deletions/client", { ids: many }, 400);
  });

  it("lets only the person who deleted it, or an Admin, restore; the Admin sees it in Archived", async () => {
    const one = await newClient("Alder");
    await admin("POST", "/api/deletions/client", { ids: [one.id] });
    await sam("POST", "/api/deletions/client/restore", { ids: [one.id] }, 403);
    await sam("GET", "/api/deletions", undefined, 403);
    const archived = await admin<DeletedRecord[]>("GET", "/api/deletions");
    expect(archived).toEqual([
      expect.objectContaining({ entityType: "client", entityId: one.id, name: "Alder" }),
    ]);
    await admin("POST", "/api/deletions/client/restore", { ids: [one.id] });
    expect(await admin<DeletedRecord[]>("GET", "/api/deletions")).toEqual([]);
  });

  it("lists the 500 records deleted last and says when it left some out", async () => {
    const app = createApp({ withDb, resolveActor: async () => people.admin });
    const listed = async () => {
      const response = await app.request("/api/deletions", {}, env);
      return { names: ((await response.json()) as DeletedRecord[]).map((row) => row.name), more: response.headers.get("X-Has-More") };
    };
    // "Client 1" was deleted first.
    await db.execute(sql`insert into deletions (entity_type, entity_id, name, deleted_at)
      select 'client', gen_random_uuid(), 'Client ' || n, timestamptz '2026-12-01 12:00Z' + n * interval '1 minute' from generate_series(1, 500) n`);
    const full = await listed();
    expect([full.names.length, full.more]).toEqual([500, "false"]);
    await db.execute(sql`insert into deletions (entity_type, entity_id, name, deleted_at) values ('client', gen_random_uuid(), 'Client 501', '2026-12-02 12:00Z')`);
    const { names, more } = await listed();
    expect([names.length, names[0], names.at(-1), more]).toEqual([500, "Client 501", "Client 2", "true"]);
  });

  it("skips leads that have a client record, whatever their status", async () => {
    const lead = await admin<{ id: string }>("POST", "/api/leads", { source: "Referral", name: "Closing lead", email: "c@lead.example", phone: "", eventDate: null }, 201);
    // This lead has a client.
    const [linked] = await db.insert(schema.clients).values({ name: "Linked client", kind: "person" }).returning({ id: schema.clients.id });
    await db.update(schema.leads).set({ clientId: linked.id }).where(eq(schema.leads.id, lead.id));
    // At Closing with no client, a lead can be deleted.
    const open = await admin<{ id: string }>("POST", "/api/leads", { source: "Referral", name: "Open lead", email: "o@lead.example", phone: "", eventDate: null }, 201);
    await db.update(schema.leads).set({ status: "closing" }).where(eq(schema.leads.id, open.id));
    const result = await admin<DeleteResult>("POST", "/api/deletions/lead", { ids: [lead.id, open.id] });
    expect(result).toEqual({
      deleted: [open.id],
      skipped: [{ id: lead.id, name: "Closing lead", reason: "already has a client record" }],
    });
    await admin("POST", "/api/deletions/lead/restore", { ids: [open.id] });
    expect((await admin<{ id: string }[]>("GET", "/api/leads")).map((row) => row.id)).toContain(open.id);
  });
});
