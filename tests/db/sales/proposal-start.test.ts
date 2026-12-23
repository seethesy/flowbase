import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import { rich, type ProposalTemplateChoice } from "../../../shared/document-template";
import type { EventDrinks } from "../../../shared/drinks";
import type { EventCardState } from "../../../shared/event-cards";
import type { Lead } from "../../../shared/leads";
import type { LinkedInventory } from "../../../shared/linked-inventory";
import { DOCX_TYPE, PDF_TYPE, type CreatedProposal, type Proposal, type ProposalCopyChoices, type ProposalDetail, type ProposalImportTicket, type ProposalUploadTicket } from "../../../shared/proposals";
import type { StructuredContext } from "../../../shared/structured-document";
import { insertItems } from "../../fixtures/inventory-tables";

// The four ways a new proposal starts (POST /api/proposals with `start`): empty,
// from a template, as a copy of another proposal, from an uploaded file; and
// which proposals a person can find to copy. Invented people and prices.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const stored = new Map<string, number>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: {
    head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null),
    put: async (key: string, value: ArrayBuffer) => { stored.set(key, value.byteLength); },
    delete: async (keys: string | string[]) => { for (const key of [keys].flat()) stored.delete(key); },
  },
};
const people = {
  admin: "f5210000-0000-4000-8000-000000000001",
  sam: "f5210000-0000-4000-8000-000000000002",
  sue: "f5210000-0000-4000-8000-000000000003",
};
const signedInAs = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs(people.admin, "admin");
const sam = signedInAs(people.sam, "salesperson");
const sue = signedInAs(people.sue, "salesperson");

const tables = sql`truncate table marketing_orders, event_drinks, drink_packages, event_inventory_links, associated_items, recipes, inventory_rental_details, master_inventory_items, bar_inventory_items, proposal_edit_locks, contracts, proposal_versions, proposal_stage_history, proposals, document_template_versions, document_templates, notes_docs, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, attachments, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
  await db.insert(schema.users).values([
    { id: people.admin, email: "admin@start.example", name: "Ada Admin", role: "admin", status: "active", mobile: "555-0100" },
    { id: people.sam, email: "sam@start.example", name: "Sam Sample", role: "salesperson", status: "active", mobile: "555-0101" },
    { id: people.sue, email: "sue@start.example", name: "Sue Sample", role: "salesperson", status: "active", mobile: "555-0102" },
  ]).onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people)));
  await client.end();
});

type Person = ReturnType<typeof signedInAs>;
async function newLead(as: Person, input: { eventName: string; client: string; guestCount: number; eventDate: string; salesperson: string }) {
  const made = await as.send<Client>("POST", "/api/clients", { name: input.client, kind: "organization", contacts: [] }, 201);
  const [lead] = await db.insert(schema.leads).values({
    channel: "app", status: "pitching", name: `${input.client} contact`, eventName: input.eventName, eventDate: input.eventDate, guestCount: input.guestCount,
    clientId: made.id, assignedSalespersonId: input.salesperson, receivedAt: new Date("2026-10-01T12:00:00Z"),
  }).returning();
  return lead;
}
const start = (as: Person, leadId: string, title: string, from: object, status = 201) =>
  as.send<ProposalDetail>("POST", "/api/proposals", { leadId, title, start: from }, status);
const structured = (as: Person, id: string) => as.send<StructuredContext>("GET", `/api/proposals/${id}/structured`);
const choices = (as: Person, leadId: string, q = "") =>
  as.send<ProposalCopyChoices>("GET", `/api/proposals/copy-choices?leadId=${leadId}&q=${encodeURIComponent(q)}`);
const files = { docx: { fileName: "Proposal.docx", contentType: DOCX_TYPE, size: 2048 }, pdf: { fileName: "Proposal.pdf", contentType: PDF_TYPE, size: 4096 } };
const keyOf = (uploadUrl: string) => decodeURIComponent(new URL(uploadUrl).pathname.replace("/storage/v1/s3/files/", ""));
async function saveVersion(as: Person, proposalId: string, document: StructuredContext["document"]) {
  const ticket = await as.send<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`, { ...files, document }, 201);
  for (const upload of ticket.uploads) stored.set(keyOf(upload.url), files[upload.name].size);
  return as.send<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`);
}

// Sam's proposal for 100 guests: $45 a guest, a drink package at $12 a guest, a
// chafing dish per 20 guests that the menu item brings, lamps picked by hand, a
// custom section, and a second menu item's words.
async function sourceProposal() {
  const [chafing] = await insertItems(db, { kind: "rental", subtype: "equipment", name: "Synthetic chafing dish", item: "Synthetic chafing dish", category: "Synthetic" });
  const [lamps] = await insertItems(db, { kind: "rental", subtype: "equipment", name: "Synthetic heat lamp", item: "Synthetic heat lamp", category: "Synthetic" });
  await db.insert(schema.inventoryRentalDetails).values([{ itemId: chafing.id, priceCents: 2_000 }, { itemId: lamps.id, priceCents: 3_500 }]);
  const [dish] = await db.insert(schema.recipes).values({ name: "Synthetic cocoa cake", category: "Desserts" }).returning();
  await db.insert(schema.associatedItems).values({ sourceType: "recipe", sourceId: dish.id, items: [
    { item: "Synthetic chafing dish", subitem: null, quantity: 1, basis: "guests", perGuests: 20, countOnce: false, buffer: { mode: "none" } },
  ] });
  const lead = await newLead(sam, { eventName: "Harbor supper", client: "Juniper Example", guestCount: 100, eventDate: "2027-02-06", salesperson: people.sam });
  const made = await start(sam, lead.id, "Stations menu", { from: "scratch" });
  const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${made.id}/structured/new`, {});
  const document: StructuredContext["document"] = {
    ...fresh.document,
    values: fresh.values,
    adjustments: [{ id: "tax", label: "Sales tax", type: "tax", mode: "percent", amount: 10, appliesTo: "all" }],
    catering: { perGuestCents: 4_500, menuItems: [{ id: "m1", recipeId: dish.id, name: dish.name, group: "Dessert" }], customItems: [] },
    drinks: [{
      id: "drinks-bar", name: "Synthetic bar", alcoholic: true, lines: ["Synthetic punch"], lineRefs: ["custom:0"], priceCents: 120_000,
      packageId: null, custom: false, pricing: { mode: "per_guest", priceCents: 1_200 }, barHours: 4,
    }],
    rentals: [
      { id: "r1", itemId: chafing.id, item: chafing.name, details: "", category: "Synthetic", unitPriceCents: 2_000, quantity: 5, source: "associated", generatedQuantity: 5, associatedFrom: [] },
      { id: "r2", itemId: lamps.id, item: lamps.name, details: "", category: "Synthetic", unitPriceCents: 3_500, quantity: 2, source: "manual", generatedQuantity: null, associatedFrom: [] },
    ],
    customSections: [{ id: "c1", title: "Terms", content: rich.doc(rich.p("A deposit holds the date.")), lines: [] }],
  };
  const saved = await saveVersion(sam, made.id, document);
  return { lead, proposal: saved, chafing, lamps };
}
// A Closing lead of 40 guests with its event, and what is linked to that event.
async function leadWithEvent({ salesperson = people.sam, startTime = "18:00", endTime = "22:00" } = {}) {
  const rowan = await sam.send<Client>("POST", "/api/clients", { name: "Rowan Example", kind: "organization", contacts: [] }, 201);
  const event = await sam.send<FlowEvent>("POST", "/api/events", { title: "Spring supper", date: "2027-04-10", startTime, endTime, guestCount: 40, clientId: rowan.id }, 201);
  const [lead] = await db.insert(schema.leads).values({
    channel: "app", status: "closing", name: "Rowan contact", eventName: "Spring supper", eventDate: "2027-04-10", guestCount: 40, clientId: rowan.id,
    assignedSalespersonId: salesperson, receivedAt: new Date("2026-10-01T12:00:00Z"), eventId: event.id,
  }).returning();
  await db.update(schema.events).set({ leadId: lead.id }).where(eq(schema.events.id, event.id));
  const linked = async () => (await admin.send<LinkedInventory>("GET", `/api/events/${event.id}/linked-inventory`)).lines.map((line) => [line.name, line.quantity]);
  return { lead, event, linked };
}
const secondLead = () => newLead(sam, { eventName: "Garden lunch", client: "Willow Example", guestCount: 120, eventDate: "2027-05-22", salesperson: people.sam });

describe("a proposal started as a copy", () => {
  it("shows its own lead's details, with what depends on the guests worked out for them", async () => {
    const { lead: from, proposal: source } = await sourceProposal();
    // $4,500 food, $1,200 drinks, $170 rentals, 10% tax.
    expect(source.totalCents).toBe(Math.round((450_000 + 120_000 + 17_000) * 1.1));
    await db.update(schema.proposals).set({ sentAt: new Date(), sentMethod: "email" }).where(eq(schema.proposals.id, source.id));
    const lead = await secondLead();
    const copy = await start(sam, lead.id, "Garden lunch", { from: "copy", proposalId: source.id });
    expect(copy).toMatchObject({
      title: "Garden lunch", leadId: lead.id, clientId: lead.clientId, active: true, assignedSalesperson: { id: people.sam },
      sentAt: null, currentVersion: 1, changeLog: [], history: [],
    });
    expect(copy.versions).toHaveLength(1);
    expect(copy.versions[0]).toMatchObject({ structured: true, sentAt: null, docx: null });
    const { document, values, guestCount } = await structured(sam, copy.id);
    expect(guestCount).toBe(120);
    expect(document.values).toMatchObject({ clientName: "Willow Example", eventTitle: "Garden lunch", guestCount: "120", date: values.date });
    expect(document.values.date).toContain("May 22, 2027");
    expect(JSON.stringify(document.values)).not.toContain("Juniper");
    expect(document.customSections).toMatchObject([{ title: "Terms" }]);
    expect(document.adjustments).toMatchObject([{ label: "Sales tax", amount: 10 }]);
    expect(document.catering).toMatchObject({ perGuestCents: 4_500, menuItems: [{ name: "Synthetic cocoa cake" }] });
    expect(document.drinks).toMatchObject([{ name: "Synthetic bar", priceCents: 144_000 }]);
    // 120 ÷ 20; the lamps picked by hand stay.
    expect(document.rentals.map((line) => [line.item, line.quantity])).toEqual([["Synthetic chafing dish", 6], ["Synthetic heat lamp", 2]]);
    expect(copy.totalCents).toBe(Math.round((540_000 + 144_000 + 19_000) * 1.1));
    expect(copy.pricing?.lines.find((line) => line.name === "Price per guest")).toMatchObject({ quantity: 120, unitPriceCents: 4_500 });
    // Its file is its own, in the store at the size it names, and on the lead's Documents.
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, copy.id));
    expect(version.pdf!.key).toBe(`proposal/${copy.id}/${version.id}/proposal.pdf`);
    expect(stored.get(version.pdf!.key)).toBe(version.pdf!.size);
    const documents = await db.select().from(schema.attachments).where(eq(schema.attachments.documentId, copy.id));
    expect(documents).toMatchObject([{ recordType: "lead", recordId: lead.id, docType: "proposal", status: "ready", displayName: "Garden lunch" }]);
    expect((await sam.send<Lead>("GET", `/api/leads/${from.id}`)).activeProposal).toMatchObject({ id: source.id });
  });

  it("is separate from its source", async () => {
    const { proposal: source } = await sourceProposal();
    const lead = await secondLead();
    const before = await structured(sam, source.id);
    const copy = await start(sam, lead.id, "Garden lunch", { from: "copy", proposalId: source.id });
    const { document } = await structured(sam, copy.id);
    await saveVersion(sam, copy.id, { ...document, catering: { ...document.catering, perGuestCents: 9_900 }, customSections: [] });
    const after = await structured(sam, source.id);
    expect(after.versionId).toBe(before.versionId);
    expect(after.document).toEqual(before.document);
    expect(await sam.send<ProposalDetail>("GET", `/api/proposals/${source.id}`)).toMatchObject({ title: "Stations menu", totalCents: source.totalCents, currentVersion: 1 });
    // And the other way round.
    await saveVersion(sam, source.id, { ...before.document, catering: { ...before.document.catering, perGuestCents: 100 } });
    expect((await structured(sam, copy.id)).document.catering.perGuestCents).toBe(9_900);
  });

  it("refuses a source with no version, one that is an uploaded file, and one the person can't open", async () => {
    const { proposal: source } = await sourceProposal();
    const hers = await newLead(sue, { eventName: "Sue's supper", client: "Aspen Example", guestCount: 10, eventDate: "2027-03-01", salesperson: people.sue });
    const empty = await start(sue, hers.id, "Empty", { from: "scratch" });
    expect((await sue.call("POST", "/api/proposals", { leadId: hers.id, title: "Copy", start: { from: "copy", proposalId: empty.id } })).status).toBe(409);
    expect((await sue.call("POST", "/api/proposals", { leadId: hers.id, title: "Copy", start: { from: "copy", proposalId: source.id } })).status).toBe(404);
    // Nothing was made by either, and no file was left behind.
    expect((await sue.send<Proposal[]>("GET", `/api/proposals?leadId=${hers.id}`)).map((row) => row.title)).toEqual(["Empty"]);
    expect([...stored.keys()].every((key) => key.startsWith(`proposal/${source.id}/`))).toBe(true);
  });

  it("fills the event's rentals only when it is the lead's Active proposal", async () => {
    const { proposal: source, chafing, lamps } = await sourceProposal();
    const { lead, event, linked } = await leadWithEvent();
    expect((await start(sam, lead.id, "First", { from: "copy", proposalId: source.id })).active).toBe(true);
    expect(await linked()).toEqual([[chafing.name, 2], [lamps.name, 2]]);
    await sam.send("PUT", `/api/events/${event.id}/linked-inventory`, { lines: [{ itemId: lamps.id, quantity: 7, note: "" }] });
    expect((await start(sam, lead.id, "Another option", { from: "copy", proposalId: source.id })).active).toBe(false);
    expect(await linked()).toEqual([[lamps.name, 7]]);
  });
});

describe("a copy for an event that has its own", () => {
  const drinksOf = async (eventId: string) => (await sam.send<EventDrinks>("GET", `/api/events/${eventId}/drinks`)).packages.map((pack) => pack.name);
  // The source with a $12 a guest package that is the event's drinks too.
  async function sourceWithDrinks() {
    const source = await sourceProposal();
    const [punch, cider] = await db.insert(schema.drinkPackages).values(["Synthetic punch bar", "Synthetic cider bar"].map((name) => ({
      name, type: "non_alcoholic" as const, pricing: { mode: "per_guest" as const, priceCents: 1_200 }, lines: [], menuItems: [],
    }))).returning();
    const { document } = await structured(sam, source.proposal.id);
    const eventDrinks = { packages: [{ packageId: punch.id, quantities: {}, removed: [] }], extras: [], custom: [] };
    const { drinks } = await sam.send<{ drinks: typeof document.drinks }>("POST", `/api/proposals/${source.proposal.id}/structured/drinks`, { eventDrinks });
    await saveVersion(sam, source.proposal.id, { ...document, eventDrinks, drinks });
    return { ...source, punch, cider };
  }

  it("leaves the event's rentals and drinks, and keeps the source's in its own document through saves that don't change them", async () => {
    const { proposal: source, chafing, lamps, cider } = await sourceWithDrinks();
    const { lead, event, linked } = await leadWithEvent();
    await sam.send("PUT", `/api/events/${event.id}/linked-inventory`, { lines: [{ itemId: lamps.id, quantity: 7, note: "" }] });
    await sam.send("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: cider.id }] });
    const copy = await start(sam, lead.id, "First", { from: "copy", proposalId: source.id });
    expect(copy.active).toBe(true);
    const eventKept = async () => {
      expect(await linked()).toEqual([[lamps.name, 7]]);
      expect(await drinksOf(event.id)).toEqual(["Synthetic cider bar"]);
    };
    await eventKept();
    const opened = await structured(sam, copy.id);
    const its = (document: typeof opened.document) => [document.rentals.map((line) => [line.item, line.quantity]), document.drinks.map((pack) => pack.name)];
    expect(its(opened.document)).toEqual([[[chafing.name, 2], [lamps.name, 2]], ["Synthetic punch bar"]]);

    // Someone changes the price per guest: nothing of the event's.
    await saveVersion(sam, copy.id, { ...opened.document, catering: { ...opened.document.catering, perGuestCents: 5_000 } });
    await eventKept();
    const again = await structured(sam, copy.id);
    expect(its(again.document)).toEqual(its(opened.document));

    // Then the rentals: those become the event's, and its drinks still stay.
    await saveVersion(sam, copy.id, { ...again.document, rentals: again.document.rentals.map((line) => (line.itemId === lamps.id ? { ...line, quantity: 4 } : line)) });
    expect(await linked()).toEqual([[chafing.name, 2], [lamps.name, 4]]);
    expect(await drinksOf(event.id)).toEqual(["Synthetic cider bar"]);
    const last = await structured(sam, copy.id);
    await saveVersion(sam, copy.id, { ...last.document, drinks: [], eventDrinks: { packages: [], extras: [], custom: [] } });
    expect(await drinksOf(event.id)).toEqual([]);
    expect((await structured(sam, copy.id)).document).toMatchObject({ ownParts: [], drinks: [] });
  });

  it("fills only the kind the event has none of", async () => {
    const { proposal: source, chafing, lamps, cider } = await sourceWithDrinks();
    const { lead, event, linked } = await leadWithEvent();
    await sam.send("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: cider.id }] });
    await start(sam, lead.id, "First", { from: "copy", proposalId: source.id });
    expect(await linked()).toEqual([[chafing.name, 2], [lamps.name, 2]]);
    expect(await drinksOf(event.id)).toEqual(["Synthetic cider bar"]);
  });

  it("keeps the rows of a Drinks tab that was removed", async () => {
    const { proposal: source, cider } = await sourceWithDrinks();
    const { lead, event } = await leadWithEvent();
    await sam.send("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: cider.id }] });
    await sam.send("PUT", `/api/events/${event.id}/tabs/drinks`, { on: false });
    await start(sam, lead.id, "First", { from: "copy", proposalId: source.id });
    expect((await sam.send<EventCardState>("GET", `/api/events/${event.id}/cards`)).tabs.find((each) => each.tab === "drinks")).toMatchObject({ on: false, rows: 1 });
    expect(await drinksOf(event.id)).toEqual(["Synthetic cider bar"]);
  });
});

describe("what a copy never brings", () => {
  it("has this lead's own Team, no times of the source's, and its bar hours", async () => {
    const { proposal: source } = await sourceProposal();
    const [bar] = await db.insert(schema.drinkPackages).values({
      name: "Synthetic hourly bar", type: "alcoholic", pricing: { mode: "per_serving_hourly", priceCents: 800, servingsPerGuestPerHour: 1.5 }, lines: [], menuItems: [],
    }).returning();
    const { document } = await structured(sam, source.id);
    const eventDrinks = { packages: [{ packageId: bar.id, quantities: {}, removed: [], barHours: 6 }], extras: [], custom: [] };
    const { drinks } = await sam.send<{ drinks: typeof document.drinks }>("POST", `/api/proposals/${source.id}/structured/drinks`, { eventDrinks });
    expect(drinks).toMatchObject([{ barHours: 6 }]);
    await saveVersion(sam, source.id, { ...document, eventDrinks, drinks,
      team: [{ id: "team-1", userId: people.sam, name: "Sam Sample", title: "", bio: "" }],
      schedule: [{ id: "row1", time: "7pm", description: "Juniper toast" }],
    });
    const { lead } = await leadWithEvent({ salesperson: people.sue, startTime: "18:00", endTime: "21:00" });
    const copy = await start(admin, lead.id, "First", { from: "copy", proposalId: source.id });
    const stored = await structured(admin, copy.id);
    expect(stored.document.schedule).toEqual([]);
    expect(stored.document.team.map((member) => member.userId)).toEqual([people.sue]);
    // 40 guests × 1.5 an hour × this event's 3 hours × $8.
    expect(stored.document.drinks).toMatchObject([{ name: "Synthetic hourly bar", barHours: 3, priceCents: 144_000 }]);
    expect(copy.pricing?.lines.find((line) => line.name === "Synthetic hourly bar")).toMatchObject({ unitPriceCents: 144_000 });
  });

  it("leaves out what the company has retired and names it, so the copy can be saved again and its lead moved on", async () => {
    const { proposal: source, chafing, lamps } = await sourceProposal();
    const [punch, cider] = await db.insert(schema.drinkPackages).values(["Synthetic punch bar", "Synthetic cider bar"].map((name) => ({
      name, type: "non_alcoholic" as const, pricing: { mode: "per_guest" as const, priceCents: 1_200 }, lines: [], menuItems: [],
    }))).returning();
    const [syrup] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Synthetic syrup", unit: "bottle" });
    const { document } = await structured(sam, source.id);
    const eventDrinks = {
      packages: [punch, cider].map((pack) => ({ packageId: pack.id, quantities: {}, removed: [] })), extras: [{ itemId: syrup.id, quantity: 2 }],
      custom: [{ id: "f5210000-0000-4000-8000-0000000000c1", name: "Synthetic house bar", type: "non_alcoholic" as const, pricing: { mode: "single" as const, priceCents: 5_000 },
        lines: [{ kind: "bar" as const, itemId: syrup.id, amount: { type: "fixed" as const, value: 1 } }, { kind: "custom" as const, name: "Synthetic soda" }] }],
    };
    const { drinks } = await sam.send<{ drinks: typeof document.drinks }>("POST", `/api/proposals/${source.id}/structured/drinks`, { eventDrinks });
    await saveVersion(sam, source.id, { ...document, eventDrinks, drinks });
    const archivedAt = new Date();
    await db.update(schema.masterInventoryItems).set({ archivedAt }).where(eq(schema.masterInventoryItems.id, lamps.id));
    await db.update(schema.drinkPackages).set({ archivedAt }).where(eq(schema.drinkPackages.id, punch.id));
    await db.update(schema.barInventoryItems).set({ archivedAt }).where(eq(schema.barInventoryItems.id, syrup.id));
    await db.update(schema.recipes).set({ archivedAt }).where(eq(schema.recipes.name, "Synthetic cocoa cake"));

    const { lead, event, linked } = await leadWithEvent();
    const copy = await sam.send<CreatedProposal>("POST", "/api/proposals", { leadId: lead.id, title: "First", start: { from: "copy", proposalId: source.id } }, 201);
    expect([...copy.retired].sort()).toEqual(["Synthetic cocoa cake", "Synthetic heat lamp", "Synthetic punch bar", "Synthetic syrup"]);
    const opened = await structured(sam, copy.id);
    expect(opened.document.catering.menuItems).toEqual([]);
    // The chafing dish came with the retired cake.
    expect(opened.document.rentals).toEqual([]);
    expect(opened.document.drinks.map((pack) => [pack.name, pack.lines])).toEqual([["Synthetic cider bar", []], ["Synthetic house bar", ["Synthetic soda"]]]);
    expect(await linked()).toEqual([]);
    expect(chafing.archivedAt).toBeNull();
    await saveVersion(sam, copy.id, opened.document);
    expect((await sam.send<EventDrinks>("GET", `/api/events/${event.id}/drinks`)).packages.map((pack) => pack.name)).toEqual(["Synthetic cider bar", "Synthetic house bar"]);
    // Nothing is named when nothing is retired.
    expect((await start(sam, lead.id, "Again", { from: "copy", proposalId: copy.id }) as CreatedProposal).retired).toEqual([]);
  });
});

describe("the proposals a person can copy", () => {
  it("lists the lead's own with their totals, and finds others by title, client or event", async () => {
    const { proposal: source } = await sourceProposal();
    const lead = await secondLead();
    const mine = await start(sam, lead.id, "Lunch menu", { from: "scratch" });
    const own = await choices(sam, lead.id);
    expect(own).toMatchObject({ lead: [{ id: mine.id, title: "Lunch menu", totalCents: null, refusal: "empty" }], found: [], any: true });
    for (const q of ["stations", "junip", "HARBOR"])
      expect((await choices(sam, lead.id, q)).found, q).toMatchObject([{ id: source.id, client: "Juniper Example", lead: { name: "Harbor supper" }, totalCents: source.totalCents, refusal: null }]);
    // The lead's own are listed already, and wildcards are plain characters.
    expect((await choices(sam, lead.id, "lunch")).found).toEqual([]);
    expect((await choices(sam, lead.id, "%")).found).toEqual([]);
  });

  it("never finds a proposal the person can't open", async () => {
    await sourceProposal();
    const hers = await newLead(sue, { eventName: "Sue's supper", client: "Aspen Example", guestCount: 10, eventDate: "2027-03-01", salesperson: people.sue });
    for (const q of ["stations", "juniper", "harbor", "e"]) expect((await choices(sue, hers.id, q)).found, q).toEqual([]);
    expect((await choices(sue, hers.id)).any).toBe(false);
    expect((await choices(admin, hers.id, "juniper")).found).toHaveLength(1);
    // Nor asks for a lead that isn't theirs.
    const theirs = (await db.select().from(schema.leads).where(eq(schema.leads.eventName, "Harbor supper")))[0];
    expect((await sue.call("GET", `/api/proposals/copy-choices?leadId=${theirs.id}`)).status).toBe(404);
  });
});

describe("a proposal started from a template, a file or nothing", () => {
  it("takes the template's sections, and is Active only as the lead's first", async () => {
    const lead = await secondLead();
    const [template] = await sam.send<ProposalTemplateChoice[]>("GET", "/api/proposals/templates");
    expect(template.group).toBe("default");
    const first = await start(sam, lead.id, "Garden lunch", { from: "template", templateId: template.id });
    expect(first).toMatchObject({ active: true, currentVersion: 1, versions: [{ structured: true }] });
    const context = await structured(sam, first.id);
    expect(context.template.templateId).toBe(template.id);
    expect(context.document.values.clientName).toBe("Willow Example");
    const second = await start(sam, lead.id, "Second option", { from: "scratch" });
    expect(second).toMatchObject({ active: false, currentVersion: null });
    expect((await sam.send<Proposal[]>("GET", `/api/proposals?leadId=${lead.id}`)).map((row) => [row.title, row.active]))
      .toEqual([["Garden lunch", true], ["Second option", false]]);
  });

  it("makes one proposal of an uploaded file, however often it is asked for", async () => {
    const lead = await secondLead();
    const ticket = await sam.send<ProposalImportTicket>("POST", "/api/proposals/imports", { leadId: lead.id, file: { fileName: "Outside menu.pdf", contentType: PDF_TYPE, size: 900 } }, 201);
    const from = { from: "import", importId: ticket.importId };
    const list = () => sam.send<Proposal[]>("GET", `/api/proposals?leadId=${lead.id}`);
    // The file never arrived: nothing is made.
    expect((await sam.call("POST", "/api/proposals", { leadId: lead.id, title: "Outside menu", start: from })).status).toBe(404);
    expect(await list()).toEqual([]);
    stored.set(keyOf(ticket.upload.url), 900);
    const made = await start(sam, lead.id, "Outside menu", from);
    expect(made).toMatchObject({ title: "Outside menu", active: true, currentVersion: 1, versions: [{ structured: false, docx: null, pdf: { fileName: "Outside menu.pdf", size: 900 } }] });
    expect((await start(sam, lead.id, "Outside menu", from)).id).toBe(made.id);
    expect(await list()).toHaveLength(1);
    expect(await db.select().from(schema.attachments).where(eq(schema.attachments.documentId, made.id))).toMatchObject([{ status: "ready", displayName: "Outside menu" }]);
    // Another person's upload isn't theirs to use.
    expect((await admin.call("POST", "/api/proposals", { leadId: lead.id, title: "Mine", start: from })).status).toBe(404);
    // An uploaded file can't be copied.
    expect((await choices(sam, lead.id)).lead).toMatchObject([{ id: made.id, refusal: "file" }]);
  });

  it("refuses a file that is neither a PDF nor a Word file, and a Lost lead", async () => {
    const lead = await secondLead();
    expect((await sam.call("POST", "/api/proposals/imports", { leadId: lead.id, file: { fileName: "menu.txt", contentType: "text/plain", size: 9 } })).status).toBe(400);
    await db.update(schema.leads).set({ status: "lost" }).where(eq(schema.leads.id, lead.id));
    const [template] = await sam.send<ProposalTemplateChoice[]>("GET", "/api/proposals/templates");
    expect((await sam.call("POST", "/api/proposals", { leadId: lead.id, title: "Late", start: { from: "template", templateId: template.id } })).status).toBe(409);
    expect(await sam.send<Proposal[]>("GET", `/api/proposals?leadId=${lead.id}`)).toEqual([]);
  });
});
