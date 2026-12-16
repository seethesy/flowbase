import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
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

// The event's Active proposal lists each drink package by name only
// and follows the Drinks card (a sent version is kept, a new version takes the
// change); the BEO's Drinks section lists the items; the pull list takes no
// lines from proposal Drinks lines. Against Postgres, synthetic names only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const objects = new Map<string, Uint8Array>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: {
    head: async (key: string) => (objects.has(key) ? { size: objects.get(key)!.length } : null),
    get: async (key: string) => (objects.has(key) ? { arrayBuffer: async () => objects.get(key)!.slice().buffer } : null),
    put: async (key: string, value: ArrayBuffer) => { objects.set(key, new Uint8Array(value)); },
  },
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
const tables = sql`truncate table marketing_orders, pull_list_pullers, pull_list_lines, pull_lists, event_card_choices, event_drinks, drink_packages, beo_changes, beos, approval_requests, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, attachments, audit_log, jobs, consumable_allocations, event_requirements, event_bar_tiers, event_salespeople, events, client_contacts, clients, inventory_stock, stock_movements, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;

const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const templateKey = "documents/template/drinks-original.docx";
async function uploadTemplate() {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`
    + `<w:p>${run("Proposal for [Event Title]")}</w:p><w:p>${run("[Pricing]")}</w:p></w:body></w:document>`;
  const bytes = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(xml) });
  objects.set(templateKey, bytes);
  const documentId = crypto.randomUUID();
  await db.insert(schema.attachments).values({ recordType: "document", recordId: documentId, documentId,
    fileName: "Proposal template.docx", displayName: "Proposal template", docType: "template", status: "ready",
    variants: [{ name: "original", key: templateKey, contentType: DOCX_TYPE, size: bytes.length }] });
}
const documentText = (key: string) => strFromU8(unzipSync(objects.get(key)!)["word/document.xml"]);

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
let clientId = "";
beforeEach(async () => {
  objects.clear();
  await db.execute(tables);
  await db.insert(schema.users).values({ id: adminId, email: "admin@proposal-drinks.example", name: "Admin", role: "admin",
    status: "active", mobile: "555-0100" }).onConflictDoNothing({ target: schema.users.id });
  [{ id: clientId }] = await db.insert(schema.clients).values({ name: "Synthetic client", kind: "organization" }).returning();
  await uploadTemplate();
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
const drinkLines = (proposal: ProposalDetail) =>
  (proposal.pricing?.lines ?? []).filter((line) => line.kind === "drink").map((line) => [line.section, line.name, line.notes, line.quantity, line.unitPriceCents]);

describe("drinks on the proposal", () => {
  it("adds a Drinks line per package, follows the guest count and removal, and shows no items", async () => {
    const { event, proposal, premium } = await world();
    await setDrinks(event.id, [premium.id]);
    let current = await detail(proposal.id);
    expect(drinkLines(current)).toEqual([["Drinks", "Premium Open Bar", "Wine, beer and cocktails", 120, 4500]]);
    expect(current.pricing?.totalCents).toBe(540000);
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.id, current.versions[0].id));
    const text = documentText(version.docx!.key);
    expect(text).toContain("Premium Open Bar");
    expect(text).not.toContain("Synthetic house red");

    await setGuests(event.id, 150);
    current = await detail(proposal.id);
    expect(drinkLines(current)).toEqual([["Drinks", "Premium Open Bar", "Wine, beer and cocktails", 150, 4500]]);
    await setDrinks(event.id, []);
    current = await detail(proposal.id);
    expect(drinkLines(current)).toEqual([]);
  });

  it("keeps a sent version and puts the change on a new current version", async () => {
    const { event, proposal, premium, soft } = await world();
    await setDrinks(event.id, [premium.id]);
    const sent = await detail(proposal.id);
    const sentVersionId = sent.versions[0].id;
    await db.update(schema.proposals).set({ sentAt: new Date(), sentMethod: "email" }).where(eq(schema.proposals.id, proposal.id));
    await db.update(schema.proposalVersions).set({ sentAt: new Date(), sentMethod: "email" }).where(eq(schema.proposalVersions.id, sentVersionId));
    await setDrinks(event.id, [premium.id, soft.id]);
    const after = await detail(proposal.id);
    expect(after.currentVersion).toBe((sent.currentVersion ?? 0) + 1);
    expect(drinkLines(after).map((line) => line[1])).toEqual(["Premium Open Bar", "Soft Drinks"]);
    const [kept] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.id, sentVersionId));
    expect(kept.sentAt).not.toBeNull();
    expect(kept.pricing?.lines.map((line) => line.name)).toEqual(["Premium Open Bar"]);
  });

  it("keeps a hand-typed price on a Drinks line through a guest-count sync", async () => {
    const { event, proposal, soft } = await world();
    await setDrinks(event.id, [soft.id]);
    const before = await detail(proposal.id);
    const lines = before.pricing!.lines.map((line) => line.kind === "drink" ? { ...line, unitPriceCents: 800 } : line);
    await send("POST", `/api/proposals/${proposal.id}/generate`, { lines, confirmReplace: true });
    await setGuests(event.id, 140);
    expect(drinkLines(await detail(proposal.id))).toEqual([["Drinks", "Soft Drinks", "", 140, 800]]);
  });

  it("puts each package and its items on the BEO, and leaves Drinks out when it is hidden", async () => {
    const { event, premium } = await world();
    await setDrinks(event.id, [premium.id]);
    // Drinks shows by itself when the proposal has a bar package; hidden, it leaves the BEO.
    await send("PUT", `/api/events/${event.id}/cards`, { cards: { drinks: false } });
    expect((await send<BeoView>("GET", `/api/events/${event.id}/beo`)).content.drinks).toMatchObject({ shown: false });
    await send("PUT", `/api/events/${event.id}/cards`, { cards: { drinks: true } });
    const beo = await send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(beo.content.drinks).toEqual({ shown: true, others: [],
      packages: [{ name: "Premium Open Bar", items: [{ name: "Synthetic house red", quantity: 18, unit: "each", backupFor: null }] }] });
  });

  it("takes no pull list lines from the proposal's Drinks lines", async () => {
    const { event, proposal, red } = await world();
    // Saving the (empty) card drafts the proposal's first version.
    await setDrinks(event.id, []);
    const versionId = (await detail(proposal.id)).versions[0].id;
    const data: ProposalMapping = {
      versionId, totalCents: 540000, fields: {}, staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
      lines: [{ id: "drink:x", kind: "drink", section: "Drinks", name: "Premium Open Bar", notes: "", quantity: 120,
        sourceBlockId: null, catalogId: red.id, notTracked: false }],
    };
    await db.update(schema.proposals).set({ currentVersionId: versionId }).where(eq(schema.proposals.id, proposal.id));
    await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId, data });
    const list = await send<PullList>("POST", `/api/events/${event.id}/pull-list/regenerate`, { discardEdits: false });
    expect(list.lists.flatMap((each) => each.lines)).toEqual([]);
  });
});
