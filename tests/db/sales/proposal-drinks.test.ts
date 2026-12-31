import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { BeoView } from "../../../shared/beo";
import type { FlowEvent } from "../../../shared/core-records";
import type { ProposalMapping } from "../../../shared/proposal-mapping";
import { DOCX_TYPE, type ProposalDetail } from "../../../shared/proposals";
import type { PullList } from "../../../shared/pull-list";
import { insertItems } from "../../fixtures/inventory-tables";

// Saving the Drinks tab leaves the proposal as it is; the BEO's Drinks section
// lists the items; the pull list takes no lines from proposal Drinks lines.
// Against Postgres, synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
};
const adminId = "c4910000-0000-4000-8000-000000000001";
const app = createApp({ withDb, resolveActor: async () => ({ userId: adminId, role: "admin", employmentType: "full_time" }) });
const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const response = await app.request(path, {
    method,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
  }, env);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
};
// The stock ledger goes with the stock cache; a ledger left behind
// stops `seedDatabase` from re-creating opening stock in a later file.
const tables = sql`truncate table marketing_orders, pull_list_pullers, pull_list_lines, pull_list_groups, pull_lists, event_card_choices, event_drinks, drink_packages, beo_changes, beos, approval_requests, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, attachments, audit_log, jobs, consumable_allocations, event_requirements, event_bar_tiers, event_salespeople, events, client_contacts, clients, inventory_stock, stock_movements, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
let clientId = "";
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values({ id: adminId, email: "admin@proposal-drinks.example", name: "Admin", role: "admin",
    status: "active", mobile: "555-0100" }).onConflictDoNothing({ target: schema.users.id });
  [{ id: clientId }] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  await db.delete(schema.users).where(inArray(schema.users.id, [adminId]));
  await client.end();
});

const sectionName = "synthetic bar shelf";
async function shelf() {
  const [found] = await db.select().from(schema.inventoryLocations).where(eq(schema.inventoryLocations.name, sectionName));
  return found ?? (await db.insert(schema.inventoryLocations).values({ name: sectionName, kind: "location" }).returning())[0];
}
async function world() {
  const event = await send<FlowEvent>("POST", "/api/events", {
    title: "Synthetic gala", clientId, date: "2026-12-12", startTime: "17:00", endTime: "22:00", guestCount: 120,
  }, 201);
  await leadOfEvent(db, event.id);
  const proposal = await send<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Gala proposal" }, 201);
  const [red] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Synthetic house red", unit: "each" });
  await db.insert(schema.inventoryStock).values({ itemId: red.id, sectionId: (await shelf()).id, quantity: 40 });
  const [premium, soft] = await db.insert(schema.drinkPackages).values([
    { name: "Premium Open Bar", clientDescription: "Wine, beer and cocktails", type: "alcoholic", pricing: { mode: "per_guest", priceCents: 4500 },
      lines: [{ itemId: red.id, backups: [], amount: { type: "fixed", value: 18 } }] },
    { name: "Soft Drinks", pricing: { mode: "per_guest", priceCents: null }, lines: [] },
  ]).returning();
  return { event, proposal, red, premium, soft };
}
const setDrinks = (eventId: string, packageIds: string[]) =>
  send("PUT", `/api/events/${eventId}/drinks`, { packages: packageIds.map((packageId) => ({ packageId })), extras: [] });
const setGuests = async (eventId: string, guestCount: number) => {
  const current = await send<FlowEvent>("GET", `/api/events/${eventId}`);
  await send("PUT", `/api/events/${eventId}`, {
    title: current.title, date: current.date, startTime: current.startTime, endTime: current.endTime,
    clientId: current.client!.id, guestCount, updatedAt: current.updatedAt,
  });
};
const detail = (id: string) => send<ProposalDetail>("GET", `/api/proposals/${id}`);
// A version made by hand, as an upload stores it.
async function version(proposalId: string) {
  const [made] = await db.insert(schema.proposalVersions).values({ proposalId, number: 1, status: "ready", completedAt: new Date("2026-10-01T12:00:00Z"),
    docx: { key: `proposal/${proposalId}/synthetic.docx`, fileName: "synthetic.docx", contentType: DOCX_TYPE, size: 10 } }).returning();
  await db.update(schema.proposals).set({ currentVersionId: made.id }).where(eq(schema.proposals.id, proposalId));
  return made;
}

describe("drinks on the proposal", () => {
  it("saving the Drinks tab or the guest count makes no version, and a sent proposal keeps its sent date", async () => {
    const { event, proposal, premium, soft } = await world();
    await setDrinks(event.id, [premium.id]);
    await setGuests(event.id, 150);
    expect(await detail(proposal.id)).toMatchObject({ currentVersion: null, versions: [] });
    const made = await version(proposal.id);
    const sentAt = new Date("2026-10-02T12:00:00Z");
    await db.update(schema.proposals).set({ sentAt, sentMethod: "email" }).where(eq(schema.proposals.id, proposal.id));
    await db.update(schema.proposalVersions).set({ sentAt, sentMethod: "email" }).where(eq(schema.proposalVersions.id, made.id));
    await setDrinks(event.id, [premium.id, soft.id]);
    await setGuests(event.id, 140);
    expect(await detail(proposal.id)).toMatchObject({ currentVersion: 1, versions: [{ id: made.id }], sentAt: sentAt.toISOString() });
  });

  it("puts each package and its items on the BEO, and leaves Drinks out while its tab is removed", async () => {
    const { event, premium, red } = await world();
    await setDrinks(event.id, [premium.id]);
    // Drinks is on by itself when the proposal has a bar package; removed, it leaves the BEO.
    await send("PUT", `/api/events/${event.id}/tabs/drinks`, { on: false });
    expect((await send<BeoView>("GET", `/api/events/${event.id}/beo`)).content.drinks).toBeNull();
    await send("PUT", `/api/events/${event.id}/tabs/drinks`, { on: true });
    const beo = await send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(beo.content.drinks).toEqual({ shown: true, others: [],
      packages: [{ id: premium.id, name: "Premium Open Bar", servings: null,
        items: [{ ref: `bar:${red.id}`, note: "", name: "Synthetic house red", quantity: 18, unit: "each", backupFor: null }] }] });
  });

  it("takes no pull list lines from the proposal's Drinks lines", async () => {
    const { event, proposal, red } = await world();
    const versionId = (await version(proposal.id)).id;
    const data: ProposalMapping = {
      versionId, totalCents: 540000, fields: {}, staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
      lines: [{ id: "drink:x", kind: "drink", section: "Drinks", name: "Premium Open Bar", notes: "", quantity: 120,
        sourceBlockId: null, catalogId: red.id, notTracked: false }],
    };
    await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId, data });
    const list = await send<PullList>("POST", `/api/events/${event.id}/pull-list/regenerate`, { discardEdits: false });
    expect(list.lists.flatMap((each) => each.lines)).toEqual([]);
  });
});
