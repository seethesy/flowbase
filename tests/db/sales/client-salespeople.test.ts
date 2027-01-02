import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { clientSalespeople, clients } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client } from "../../../shared/core-records";

// A client has a list of salespeople (client_salespeople); the first
// is the lead salesperson, mirrored by clients.assigned_salesperson_id.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "81100000-0000-4000-8000-000000000001",
  jamie: "81100000-0000-4000-8000-000000000002",
  jenna: "81100000-0000-4000-8000-000000000003",
  ashley: "81100000-0000-4000-8000-000000000004",
  kim: "81100000-0000-4000-8000-000000000005",
};
const roleOf: Record<keyof typeof people, Role> = {
  admin: "admin", jamie: "salesperson", jenna: "salesperson", ashley: "salesperson", kim: "kitchen_staff",
};

const signedInAs = (who: keyof typeof people) => {
  const actor: Actor = { userId: people[who], role: roleOf[who], employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, `${method} ${path}: ${await response.clone().text()}`).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send, get: <T>(path: string) => send<T>("GET", path) };
};
const admin = signedInAs("admin");
const jamie = signedInAs("jamie");
const jenna = signedInAs("jenna");
const ashley = signedInAs("ashley");

const ids = (refs: { id: string }[] | undefined) => (refs ?? []).map((ref) => ref.id);
const listOf = async (clientId: string) =>
  (await db.select({ userId: clientSalespeople.userId }).from(clientSalespeople)
    .where(eq(clientSalespeople.clientId, clientId)).orderBy(clientSalespeople.position)).map((row) => row.userId);
const columnOf = async (clientId: string) =>
  (await db.select({ owner: clients.assignedSalespersonId }).from(clients).where(eq(clients.id, clientId)))[0].owner;

const newClient = (body: Record<string, unknown> = {}) =>
  admin.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", ...body }, 201);
const saveClient = async (saved: Client, changes: Record<string, unknown>, status = 200) => {
  const current = await admin.get<Client>(`/api/clients/${saved.id}`);
  return admin.send<Client>("PUT", `/api/clients/${saved.id}`, {
    name: current.name, kind: current.kind, notes: current.notes, tags: current.tags,
    updatedAt: current.updatedAt, ...changes,
  }, status);
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_warning_dismissals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await db.insert(schema.users).values((Object.keys(people) as (keyof typeof people)[]).map((who, index) => ({
    id: people[who], email: `${who}@flow811.example`, name: who, role: roleOf[who],
    mobile: `20255581${String(index).padStart(2, "0")}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await client.end();
});

describe("a client's salespeople", () => {
  it("saves two salespeople in order, the first mirrored in the old column", async () => {
    const created = await newClient({ salespeopleIds: [people.jamie, people.jenna] });
    expect(ids(created.salespeople)).toEqual([people.jamie, people.jenna]);
    expect(await listOf(created.id)).toEqual([people.jamie, people.jenna]);
    expect(await columnOf(created.id)).toBe(people.jamie);

    // Reordered: Jenna leads.
    const reordered = await saveClient(created, { salespeopleIds: [people.jenna, people.jamie] });
    expect(ids(reordered.salespeople)).toEqual([people.jenna, people.jamie]);
    expect(await columnOf(created.id)).toBe(people.jenna);

    // An edit that leaves the list out keeps it.
    const renamed = await saveClient(created, { name: "Juniper Events" });
    expect(ids(renamed.salespeople)).toEqual([people.jenna, people.jamie]);

    // An older caller's unchanged assignedSalespersonId keeps the list too.
    const same = await saveClient(created, { assignedSalespersonId: people.jenna });
    expect(ids(same.salespeople)).toEqual([people.jenna, people.jamie]);

    // Emptied.
    const none = await saveClient(created, { salespeopleIds: [] });
    expect(none.salespeople).toEqual([]);
    expect(await columnOf(created.id)).toBeNull();
  });

  it("refuses Kitchen Staff and keeps the saved list", async () => {
    const created = await newClient({ salespeopleIds: [people.jamie] });
    const current = await admin.get<Client>(`/api/clients/${created.id}`);
    const refused = await admin.call("PUT", `/api/clients/${created.id}`, {
      name: current.name, kind: current.kind, updatedAt: current.updatedAt, salespeopleIds: [people.jamie, people.kim],
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: "INVALID_OWNER" } });
    expect(await listOf(created.id)).toEqual([people.jamie]);
    expect((await admin.call("POST", "/api/clients", { name: "Kitchen pick", kind: "organization", salespeopleIds: [people.kim] })).status).toBe(400);
  });
});

describe("own-scope salespeople see the clients they are listed on", () => {
  it("opens for both listed salespeople and not for a third", async () => {
    const shared = await newClient({ salespeopleIds: [people.jamie, people.jenna] });
    for (const person of [jamie, jenna]) {
      expect((await person.get<Client>(`/api/clients/${shared.id}`)).id).toBe(shared.id);
      expect(ids(await person.get<Client[]>("/api/clients"))).toContain(shared.id);
    }
    expect((await ashley.call("GET", `/api/clients/${shared.id}`)).status).toBe(404);
    expect(ids(await ashley.get<Client[]>("/api/clients"))).not.toContain(shared.id);
  });

  it("a salesperson's own edit leaves the list as it is", async () => {
    const shared = await newClient({ salespeopleIds: [people.jamie, people.jenna] });
    const current = await jenna.get<Client>(`/api/clients/${shared.id}`);
    const saved = await jenna.send<Client>("PUT", `/api/clients/${shared.id}`, {
      name: "Juniper Events", kind: current.kind, updatedAt: current.updatedAt, salespeopleIds: [people.jenna],
    });
    expect(ids(saved.salespeople)).toEqual([people.jamie, people.jenna]);
  });
});

describe("the migration and the column trigger", () => {
  it("copies each client's existing salesperson in as the first entry", async () => {
    await db.execute(sql`alter table clients disable trigger clients_sync_salespeople`);
    try {
      const [owned] = await db.insert(clients).values({ name: "Owned", kind: "organization", assignedSalespersonId: people.jamie })
        .returning({ id: clients.id });
      const [unowned] = await db.insert(clients).values({ name: "Unowned", kind: "organization" }).returning({ id: clients.id });
      expect(await listOf(owned.id)).toEqual([]);
      // The migration's first statement: the copy.
      const migration = await readFile("drizzle/0192_flow_811_client_salespeople_sync.sql", "utf8");
      await client.unsafe(migration.split("--> statement-breakpoint")[0]);
      expect(await listOf(owned.id)).toEqual([people.jamie]);
      expect(await listOf(unowned.id)).toEqual([]);
    } finally {
      await db.execute(sql`alter table clients enable trigger clients_sync_salespeople`);
    }
  });

  it("a write through the column alone makes the list that one person", async () => {
    const [row] = await db.insert(clients).values({ name: "Fixture", kind: "organization", assignedSalespersonId: people.jamie })
      .returning({ id: clients.id });
    expect(await listOf(row.id)).toEqual([people.jamie]);
    await db.update(clients).set({ assignedSalespersonId: people.jenna }).where(eq(clients.id, row.id));
    expect(await listOf(row.id)).toEqual([people.jenna]);
    await db.update(clients).set({ assignedSalespersonId: null }).where(eq(clients.id, row.id));
    expect(await listOf(row.id)).toEqual([]);
  });
});
