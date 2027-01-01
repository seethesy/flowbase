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
import type { InfluencerActivity } from "../../../shared/influencers";
import type { Lead } from "../../../shared/leads";
import { restoreDefaultSections } from "../reference-data";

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

const tables = sql`truncate table marketing_orders, deletions, audit_log, event_status_history, event_salespeople, events, lead_salespeople, lead_status_history, leads, client_contacts, clients, venues, tasks, jobs, attachments, stock_movements, stock_count_lines, stock_counts, inventory_cost_history, master_inventory_items, bar_inventory_items cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await restoreDefaultSections(client);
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

  const item = "f4750000-0000-4000-8000-0000000000b1";
  const section = async () => (await db.insert(schema.inventoryLocations).values({ kind: "storage", name: `Purge shelf ${crypto.randomUUID()}` }).returning())[0].id;
  const purgeItem = (id: string) => admin<PurgeResult>("POST", "/api/deletions/inventory_item/purge", { ids: [id] });
  const rowsOf = async (table: string, column: string, id: string) =>
    ((await db.execute(sql`select id from ${sql.identifier(table)} where ${sql.identifier(column)} = ${id}`)) as unknown as unknown[]).length;

  it("deletes an item with its stock history, counts, costs and files, and nothing else may touch a movement", async () => {
    await db.insert(schema.masterInventoryItems).values({ id: item, kind: "consumable", subtype: "supply", name: "Synthetic napkins" });
    const sectionId = await section();
    const [moved] = await db.insert(schema.stockMovements).values({ itemId: item, sectionId, type: "receive", quantity: 40 }).returning();
    const [fixed] = await db.insert(schema.stockMovements).values({ itemId: item, sectionId, type: "receive", quantity: -4, correctsId: moved.id }).returning();
    const [count] = await db.insert(schema.stockCounts).values({ sectionId }).returning();
    await db.insert(schema.stockCountLines).values({ countId: count.id, itemId: item, quantity: 36, movementId: fixed.id });
    await db.insert(schema.inventoryCostHistory).values({ itemId: item, unitCostCents: 120, source: "manual" });
    await db.insert(attachments).values({ recordType: "inventory_item", recordId: item, fileName: "napkin.jpg", status: "ready",
      variants: [{ name: "original", key: `inventory_item/${item}/napkin.jpg`, contentType: "image/jpeg", size: 10 }] });
    const refused = async (change: Promise<unknown>) =>
      expect(await change.then(() => "allowed", (error: Error) => String((error.cause as Error | undefined)?.message ?? error.message))).toContain("append-only");
    await refused(db.delete(schema.stockMovements).where(eq(schema.stockMovements.id, fixed.id)));

    await admin("POST", "/api/deletions/inventory_item", { ids: [item] });
    // Deleted, but not for good: its movements still can't be changed.
    await refused(db.delete(schema.stockMovements).where(eq(schema.stockMovements.id, fixed.id)));
    await refused(db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('flowbase.purged_item', ${item}, true)`);
      await tx.update(schema.stockMovements).set({ quantity: 1 }).where(eq(schema.stockMovements.id, fixed.id));
    }));
    env.FILES.delete.mockClear();
    expect(await purgeItem(item)).toEqual({ purged: [item], skipped: [] });
    for (const table of ["stock_movements", "stock_count_lines", "inventory_cost_history"]) expect(await rowsOf(table, "item_id", item), table).toBe(0);
    expect(await rowsOf("master_inventory_items", "id", item)).toBe(0);
    expect(await rowsOf("attachments", "record_id", item)).toBe(0);
    expect(env.FILES.delete.mock.calls.flat(2)).toEqual([`inventory_item/${item}/napkin.jpg`]);
  });

  it("deletes a bar item with its bar details", async () => {
    await db.insert(schema.barInventoryItems).values({ id: item, kind: "consumable", subtype: "bar", name: "Synthetic gin" });
    await db.insert(schema.inventoryBarDetails).values({ itemId: item });
    await admin("POST", "/api/deletions/inventory_item", { ids: [item] });
    expect(await purgeItem(item)).toEqual({ purged: [item], skipped: [] });
    expect(await rowsOf("inventory_bar_details", "item_id", item)).toBe(0);
  });

  it("keeps an item that is part of a kit", async () => {
    await db.insert(schema.masterInventoryItems).values([{ id: item, kind: "rental", name: "Synthetic pole" }]);
    const [kit] = await db.insert(schema.masterInventoryItems).values({ kind: "rental", name: "Synthetic tent" }).returning();
    await db.insert(schema.inventoryRentalDetails).values({ itemId: kit.id, components: [{ itemId: item, quantity: 4 }] });
    await db.update(schema.masterInventoryItems).set({ archivedAt: new Date() }).where(eq(schema.masterInventoryItems.id, item));
    await db.insert(deletions).values({ entityType: "inventory_item", entityId: item, name: "Synthetic pole", deletedBy: people.admin.userId });
    expect(await purgeItem(item)).toEqual({ purged: [], skipped: [{ id: item, name: "Synthetic pole", reason: "is still used by inventory items" }] });
    expect(await rowsOf("master_inventory_items", "id", item)).toBe(1);
  });

  it("deletes an event with its readiness questions", async () => {
    const event = await admin<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-11-14", startTime: "18:00", clientId: (await newClient("Acme")).id }, 201);
    await db.insert(schema.readinessQuestions).values({ eventId: event.id, question: "Is the lift booked?" });
    await admin("POST", "/api/deletions/event", { ids: [event.id] });
    expect(await admin<PurgeResult>("POST", "/api/deletions/event/purge", { ids: [event.id] })).toEqual({ purged: [event.id], skipped: [] });
    expect(await rowsOf("readiness_questions", "event_id", event.id)).toBe(0);
  });

  it("deletes an event an influencer was tagged on, and the influencer's activity stays without it", async () => {
    const event = await admin<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-11-14", startTime: "18:00", clientId: (await newClient("Acme")).id }, 201);
    const [influencer] = await db.insert(schema.influencers).values({ name: "Invented Eats" }).returning();
    await admin("POST", `/api/events/${event.id}/influencers`, { influencerId: influencer.id }, 201);
    const said = async () => (await admin<InfluencerActivity[]>("GET", `/api/influencers/${influencer.id}/activity`)).map((entry) => entry.summary);
    expect(await said()).toEqual(["Tagged on Fall gala"]);
    await admin("POST", "/api/deletions/event", { ids: [event.id] });
    expect(await admin<PurgeResult>("POST", "/api/deletions/event/purge", { ids: [event.id] })).toEqual({ purged: [event.id], skipped: [] });
    expect(await said()).toEqual(["Tagged on an event"]);
    await db.delete(schema.influencerActivity).where(eq(schema.influencerActivity.influencerId, influencer.id));
    await db.delete(schema.influencers).where(eq(schema.influencers.id, influencer.id));
  });

  it("says plainly that a record with files needs the file store", async () => {
    const venue = await newVenue("The Glasshouse");
    await db.insert(attachments).values({ recordType: "venue", recordId: venue.id, fileName: "plan.pdf", status: "ready",
      variants: [{ name: "original", key: `venue/${venue.id}/plan.pdf`, contentType: "application/pdf", size: 10 }] });
    await admin("POST", "/api/deletions/venue", { ids: [venue.id] });
    const app = createApp({ withDb, resolveActor: async () => people.admin });
    const response = await app.request("/api/deletions/venue/purge", { method: "POST", body: JSON.stringify({ ids: [venue.id] }),
      headers: { "Content-Type": "application/json" } }, { ASSETS: { fetch } });
    expect(response.status).toBe(200);
    expect((await response.json() as PurgeResult).skipped).toEqual([
      { id: venue.id, name: "The Glasshouse", reason: "has files, and file storage isn't available to delete them" }]);
    expect(await rowsOf("venues", "id", venue.id)).toBe(1);
  });

  describe("a person", () => {
    const mara = "f4750000-0000-4000-8000-0000000000c1";
    const other = "f4750000-0000-4000-8000-0000000000c2";
    const purgeMara = () => admin<PurgeResult>("POST", "/api/deletions/staff_member/purge", { ids: [mara] });
    const talk = async (kind: "direct" | "group") => {
      const [conversation] = await db.insert(schema.conversations).values({ kind, name: "Synthetic crew" }).returning();
      await db.insert(schema.conversationMembers).values({ conversationId: conversation.id, userId: mara, lastReadAt: new Date() });
      return conversation.id;
    };
    const cleared = async () => {
      await db.delete(schema.chatMessages).where(eq(schema.chatMessages.senderId, mara));
      const theirs = await db.delete(schema.conversationMembers).where(eq(schema.conversationMembers.userId, mara)).returning();
      for (const each of theirs) await db.delete(schema.conversations).where(eq(schema.conversations.id, each.conversationId));
      await db.delete(schema.conversations).where(eq(schema.conversations.name, "Synthetic crew"));
      await db.delete(users).where(sql`${users.id} in (${mara}, ${other})`);
    };
    beforeEach(async () => {
      await cleared();
      await db.insert(users).values({ id: mara, email: "mara@purge.example", role: "staff", name: "Mara Synthetic", mobile: "555-0110" });
    });
    afterAll(cleared);

    it("goes with their week, time off, groups, skills, pay and own email templates; what names them for others stays", async () => {
      const groupId = await talk("group");
      const [category] = await db.insert(schema.skillCategories).values({ name: "Synthetic skills" }).returning();
      const [skill] = await db.insert(schema.skills).values({ categoryId: category.id, name: "Synthetic juggling" }).returning();
      await db.insert(schema.staffSkills).values({ userId: mara, skillId: skill.id });
      await db.insert(schema.staffUsualWeeks).values({ userId: mara, days: [] });
      await db.insert(schema.staffTimeOff).values({ userId: mara, kind: "unavailable", fromDate: "2026-11-01", toDate: "2026-11-02", status: "approved" });
      await db.insert(schema.staffPay).values({ staffFullName: "Mara Synthetic" });
      await db.insert(schema.staffPayExceptions).values({ staffFullName: "Mara Synthetic", project: "Synthetic buildout", amountCents: 100 });
      const mail = { audience: "clients" as const, body: { type: "doc" } as never, ownerId: mara };
      const [own] = await db.insert(schema.emailTemplates).values({ ...mail, name: "Synthetic own", shared: false }).returning();
      const [company] = await db.insert(schema.emailTemplates).values({ ...mail, name: "Synthetic company", shared: true }).returning();
      const [template] = await db.insert(schema.taskTemplates).values({ name: "Synthetic tasks" }).returning();
      const [task] = await db.insert(schema.taskTemplateItems).values({ templateId: template.id, title: "Call", offsetDays: 0, assignTo: "person", assigneeId: mara }).returning();

      await admin("POST", "/api/deletions/staff_member", { ids: [mara] });
      expect(await purgeMara()).toEqual({ purged: [mara], skipped: [] });
      expect(await rowsOf("users", "id", mara)).toBe(0);
      for (const table of ["staff_usual_weeks", "staff_time_off", "staff_skills", "conversation_members"]) expect(await rowsOf(table, "user_id", mara), table).toBe(0);
      expect(await rowsOf("conversations", "id", groupId)).toBe(1);
      for (const table of ["staff_pay", "staff_pay_exceptions"]) expect(await rowsOf(table, "staff_full_name", "Mara Synthetic"), table).toBe(0);
      expect(await rowsOf("email_templates", "id", own.id)).toBe(0);
      expect(await db.select({ ownerId: schema.emailTemplates.ownerId }).from(schema.emailTemplates).where(eq(schema.emailTemplates.id, company.id))).toEqual([{ ownerId: null }]);
      expect(await db.select({ assignTo: schema.taskTemplateItems.assignTo, assigneeId: schema.taskTemplateItems.assigneeId })
        .from(schema.taskTemplateItems).where(eq(schema.taskTemplateItems.id, task.id))).toEqual([{ assignTo: "nobody", assigneeId: null }]);

      await db.delete(schema.emailTemplates).where(eq(schema.emailTemplates.id, company.id));
      await db.delete(schema.taskTemplateItems).where(eq(schema.taskTemplateItems.id, task.id));
      await db.delete(schema.taskTemplates).where(eq(schema.taskTemplates.id, template.id));
      await db.delete(schema.skills).where(eq(schema.skills.id, skill.id));
      await db.delete(schema.skillCategories).where(eq(schema.skillCategories.id, category.id));
    });

    it("leaves the pay of someone else with the same name", async () => {
      await db.insert(users).values({ id: other, email: "mara.other@purge.example", role: "staff", name: "mara synthetic ", mobile: "555-0111" });
      await db.insert(schema.staffPay).values({ staffFullName: "Mara Synthetic" });
      await admin("POST", "/api/deletions/staff_member", { ids: [mara] });
      expect((await purgeMara()).purged).toEqual([mara]);
      expect(await rowsOf("staff_pay", "staff_full_name", "Mara Synthetic")).toBe(1);
      await db.delete(schema.staffPay).where(eq(schema.staffPay.staffFullName, "Mara Synthetic"));
    });

    it("stays when they sent a message or are in a direct chat", async () => {
      const kept = { purged: [], skipped: [{ id: mara, name: "Mara Synthetic", reason: "is still used by messages" }] };
      const groupId = await talk("group");
      await db.insert(schema.chatMessages).values({ conversationId: groupId, senderId: mara, body: "On my way" });
      await admin("POST", "/api/deletions/staff_member", { ids: [mara] });
      expect(await purgeMara()).toEqual(kept);
      await db.delete(schema.chatMessages).where(eq(schema.chatMessages.senderId, mara));
      await talk("direct");
      expect(await purgeMara()).toEqual(kept);
      expect(await rowsOf("conversation_members", "user_id", mara)).toBe(2);
    });

    it("stays while they are an event's Assistant Lead", async () => {
      const event = await admin<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-11-14", startTime: "18:00", clientId: (await newClient("Acme")).id }, 201);
      await admin("POST", "/api/deletions/staff_member", { ids: [mara] });
      await db.update(events).set({ assistantLeadIds: [mara, people.sam.userId] }).where(eq(events.id, event.id));
      expect((await purgeMara()).skipped).toEqual([{ id: mara, name: "Mara Synthetic", reason: "is still used by events" }]);
      // A deleted event only loses the name.
      await db.update(events).set({ archivedAt: new Date() }).where(eq(events.id, event.id));
      expect((await purgeMara()).purged).toEqual([mara]);
      expect(await db.select({ leads: events.assistantLeadIds }).from(events).where(eq(events.id, event.id))).toEqual([{ leads: [people.sam.userId] }]);
    });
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

  it("finishes the rest when one deletion fails, keeps that record with a plain reason, and logs it once", async () => {
    const [stuck, ...others] = [await newVenue("The Glasshouse"), await newVenue("The Boathouse"), await newVenue("The Orangery")];
    await admin("POST", "/api/deletions/venue", { ids: [stuck.id, ...others.map((venue) => venue.id)] });
    await db.execute(sql.raw(`create function purge_test_fails() returns trigger language plpgsql as $$
      begin if old.id = '${stuck.id}' then raise exception 'synthetic failure'; end if; return old; end; $$`));
    await db.execute(sql`create trigger purge_test_fails before delete on venues for each row execute function purge_test_fails()`);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await admin<ClearResult>("POST", "/api/deletions/clear", {});
      expect(result.purged.map((row) => row.id).sort()).toEqual(others.map((venue) => venue.id).sort());
      expect(result.skipped).toEqual([{ id: stuck.id, entityType: "venue", name: "The Glasshouse",
        reason: "couldn't be deleted because something went wrong. Try again later" }]);
      expect(await db.select({ id: venues.id }).from(venues)).toEqual([{ id: stuck.id }]);
      expect(logged.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([
        { event: "purge_failed", entityType: "venue", id: stuck.id, source: "database", error: "Database error P0001", dbCode: "P0001" }]);
    } finally {
      logged.mockRestore();
      await db.execute(sql`drop trigger purge_test_fails on venues`);
      await db.execute(sql`drop function purge_test_fails()`);
    }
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
        expect.objectContaining({ event: "purge_files_failed", keys: asked[0], error: "Storage is down" }),
      ]);
      expect(await db.select().from(venues)).toEqual([]);
      expect(await db.select().from(attachments).where(eq(attachments.recordType, "venue"))).toEqual([]);
    } finally {
      logged.mockRestore();
    }
  });
});
