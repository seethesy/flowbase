import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import type { BeoView } from "../../../shared/beo";
import { beoPrintedSections } from "../../../shared/beo-document";
import { beoServingLines, packageKey, recordsOf, servingsOf } from "../../../shared/beo-servings";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { DrinkPackage, EventDrinks } from "../../../shared/drinks";
import type { KitchenMenu } from "../../../shared/kitchen-menu";
import { DOCX_TYPE, PDF_TYPE, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import type { StructuredBeo } from "../../../shared/structured-beo";
import type { RentalLine, StructuredContext, StructuredDocument } from "../../../shared/structured-document";
import { insertItems } from "../../fixtures/inventory-tables";
import type { EventTimeline } from "../../../shared/event-timeline";
import type { ProposalEditLock } from "../../../shared/proposals";
import { releaseBeoEditLock, takeBeoEditLock } from "../../../worker/records/beo/beo-edit-locks";
import { takeProposalEditLock } from "../../../worker/records/sales/proposal-edit-locks";

// A BEO built from a structured proposal version, through the real
// API and Postgres: Generate BEO builds it, Save stores the document and logs
// what changed, and Review changes applies a newer version keeping overrides and
// the timeline. Then the same document for a BEO that was imported or made from
// its event. Invented names only.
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
  FILES: { head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null) },
};
const adminId = "f5210000-0000-4000-8000-000000000001";
const actor: Actor = { userId: adminId, role: "admin", employmentType: "full_time" };
const app = createApp({ withDb, resolveActor: async () => actor });
const call = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
  const response = await call(method, path, body);
  expect(response.status, await response.clone().text()).toBe(status);
  return (await response.json()) as T;
};
const keyOf = (uploadUrl: string) => decodeURIComponent(new URL(uploadUrl).pathname.replace("/storage/v1/s3/files/", ""));

// The stock ledger goes with the stock cache; a ledger left behind
// stops `seedDatabase` from re-creating opening stock in a later file.
const tables = sql`truncate table marketing_orders, beo_edit_locks, event_timeline_entries, beo_changes, beo_run_of_show, beo_areas, beo_checklist_items, beos, approval_requests, event_drinks, drink_packages, event_inventory_links, associated_items, recipes, consumable_allocations, event_requirements, event_bar_tiers, inventory_rental_details, inventory_stock, stock_movements, master_inventory_items, bar_inventory_items, kitchen_ingredients, proposal_mappings, proposal_edit_locks, proposal_versions, proposal_stage_history, proposals, document_template_versions, document_templates, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, attachments, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
  await db.insert(schema.users).values({ id: adminId, email: "admin@structured-beo.example", name: "Synthetic Admin", role: "admin", status: "active", mobile: "555-0521" })
    .onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await db.execute(tables);
  await db.delete(schema.users).where(inArray(schema.users.id, [adminId]));
  await client.end();
});

const files = { docx: { fileName: "Winter gala - Proposal.docx", contentType: DOCX_TYPE, size: 2048 }, pdf: { fileName: "Winter gala - Proposal.pdf", contentType: PDF_TYPE, size: 4096 } };
async function saveVersion(proposalId: string, document: StructuredDocument) {
  const ticket = await send<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`, { ...files, document }, 201);
  for (const upload of ticket.uploads) stored.set(keyOf(upload.url), files[upload.name].size);
  return send<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`);
}
const groups = ["Appetizers", "Appetizers", "Appetizers", "Entrées", "Entrées", "Entrées", "Desserts", "Desserts"];
const customPackage = (index: number) => ({
  id: `f5210000-0000-4000-8000-00000000d00${index}`, name: `Synthetic drink package ${index}`, type: "alcoholic" as const,
  pricing: { mode: "single" as const, priceCents: 10_000 }, lines: [{ kind: "custom" as const, name: `Synthetic cocktail ${index}` }],
});

async function setUp(edit: (document: StructuredDocument) => StructuredDocument = (document) => document) {
  const juniper = await send<Client>("POST", "/api/clients", { name: "Juniper Example", kind: "organization", contacts: [] }, 201);
  const event = await send<FlowEvent>("POST", "/api/events", { title: "Winter gala", date: "2026-12-05", startTime: "19:00", endTime: "23:00", guestCount: 45, clientId: juniper.id }, 201);
  await leadOfEvent(db, event.id);
  const proposal = await send<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Gala dinner" }, 201);
  const items = [];
  for (let index = 1; index <= 5; index += 1) {
    const [item] = await insertItems(db, { kind: "rental", subtype: "equipment", name: `Synthetic rental ${index}`, item: `Synthetic rental ${index}`, category: "Synthetic" });
    await db.insert(schema.inventoryRentalDetails).values({ itemId: item.id, priceCents: 1_000 * index });
    items.push(item);
  }
  const fresh = await send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {});
  const rentals: RentalLine[] = items.map((item, index) => ({
    id: `r-${item.id}`, itemId: item.id, item: item.name, details: "", category: "Synthetic", unitPriceCents: 1_000 * (index + 1), quantity: index + 1,
    source: "manual", generatedQuantity: null, associatedFrom: [],
  }));
  const document: StructuredDocument = edit({
    ...fresh.document,
    values: fresh.values,
    catering: { perGuestCents: 4_500, menuItems: groups.map((group, index) => ({ id: `m${index}`, recipeId: null, name: `Synthetic dish ${index + 1}`, group })), customItems: [] },
    staffing: ["Synthetic server", "Synthetic bartender", "Synthetic chef"].map((position, index) => ({ id: `s${index}`, position, hourlyRateCents: 5_000, hours: 4, count: index + 1 })),
    rentals,
    eventDrinks: { packages: [], extras: [], custom: [1, 2, 3].map(customPackage) },
    schedule: [{ id: "row1", time: "7pm", description: "Doors open" }],
  });
  await saveVersion(proposal.id, document);
  return { event, proposal, document };
}
// An event with no proposal: its BEO shows its own records.
const planned = async () => {
  const juniper = await send<Client>("POST", "/api/clients", { name: "Juniper Example", kind: "organization", contacts: [] }, 201);
  return send<FlowEvent>("POST", "/api/events", { title: "Winter gala", date: "2026-12-05", startTime: "19:00", endTime: "23:00", guestCount: 45, clientId: juniper.id }, 201);
};
const structured = (eventId: string) => send<StructuredBeo>("GET", `/api/events/${eventId}/beo/structured`);
// Saves the document over the BEO as it was opened.
const saveBeo = (eventId: string, opened: StructuredBeo, document: StructuredDocument) =>
  send<StructuredBeo>("POST", `/api/events/${eventId}/beo/structured/save`, { revision: opened.revision, document });

describe("structured BEO", () => {
  it("Generate BEO on a structured proposal fills Menu, Drinks, Staff and Setup, guests from the event", async () => {
    const { event, proposal } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const beo = await structured(event.id);
    const doc = beo.context.document;
    expect(doc.documentType).toBe("beo");
    expect(doc.catering.menuItems).toHaveLength(8);
    expect(doc.drinks.map((pack) => pack.name)).toEqual(["Synthetic drink package 1", "Synthetic drink package 2", "Synthetic drink package 3"]);
    expect(doc.staffing.map((line) => line.position)).toEqual(["Synthetic server", "Synthetic bartender", "Synthetic chef"]);
    expect(doc.rentals.map((line) => [line.item, line.quantity])).toEqual([1, 2, 3, 4, 5].map((n) => [`Synthetic rental ${n}`, n]));
    expect(doc.values.guestCount).toBe("45");
    expect(doc.beo?.builtFrom?.versionNumber).toBe(1);
    expect(beo.context.template.documentType).toBe("beo");
    // No price anywhere on the BEO.
    expect(doc.rentals.every((line) => line.unitPriceCents === 0) && doc.staffing.every((line) => line.hourlyRateCents === 0)).toBe(true);
    expect(beo.proposalChanged).toBeNull();
  });

  it("saves the document to the same BEO and has its PDF made again", async () => {
    const { event, proposal } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const before = await structured(event.id);
    const saved = await saveBeo(event.id, before, { ...before.context.document, beo: { ...before.context.document.beo!, components: "food, drinks" } });
    expect(saved.beoId).toBe(before.beoId);
    expect(saved.context.document.beo?.components).toBe("food, drinks");
    const view = await send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(view.changes.map((change) => [change.fieldLabel, change.to])).toEqual([["Components", "food, drinks"]]);
    const renders = await db.select().from(schema.jobs).where(and(eq(schema.jobs.type, "beo.render"), eq(schema.jobs.status, "pending")));
    expect(renders.map((job) => job.payload)).toEqual([{ beoId: before.beoId }]);
  });

  it("keeps the servings typed over a drink until its line is gone, and logs them; nothing else of the event changes", async () => {
    const event = await planned();
    const pack = await send<DrinkPackage>("POST", "/api/drink-packages", { name: "Synthetic Open Bar", pricing: { mode: "per_guest", priceCents: 2_000 }, servingsPerGuestPerHour: 2, lines: [] }, 201);
    expect(pack.servingsPerGuestPerHour).toBe(2);
    const drinks = await send<EventDrinks>("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: pack.id }] });
    await send<BeoView>("POST", `/api/events/${event.id}/beo`, {}, 201);
    const servings = (beo: StructuredBeo) => { const { document } = beo.context; const line = beoServingLines(document).find((one) => one.name === pack.name)!; return [line.given, servingsOf(document, line)]; };
    const opened = await structured(event.id);
    // 45 guests from 7 PM to 11 PM.
    expect(servings(opened)).toEqual(["360 servings", "360 servings"]);
    const typed = await saveBeo(event.id, opened, { ...opened.context.document, beo: { ...opened.context.document.beo!, servings: { [packageKey(pack)]: "2 kegs", "package:gone": "9" } } });
    expect(typed.context.document.beo?.servings).toEqual({ [packageKey(pack)]: "2 kegs" });
    const view = await send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(view.changes.map((change) => [change.fieldLabel, change.from, change.to])).toEqual([["Servings", "", "Synthetic Open Bar: 2 kegs"]]);
    expect((await send<EventDrinks>("GET", `/api/events/${event.id}/drinks`)).packages).toEqual(drinks.packages);

    // The event's hours for this package change what it comes to, not what was typed.
    await send<EventDrinks>("PUT", `/api/events/${event.id}/drinks`, { packages: [{ packageId: pack.id, barHours: 3 }] });
    expect(servings(await structured(event.id))).toEqual(["270 servings", "2 kegs"]);
    await send<EventDrinks>("PUT", `/api/events/${event.id}/drinks`, { packages: [] });
    const without = await structured(event.id);
    expect((await saveBeo(event.id, without, without.context.document)).context.document.beo?.servings).toEqual({});
  });

  it("shows the time the food leaves the kitchen, whoever set it", async () => {
    const event = await planned();
    await send<BeoView>("POST", `/api/events/${event.id}/beo`, {}, 201);
    const ready = async () => recordsOf((await structured(event.id)).context.document)?.foodSetup.leavesKitchenTime;
    expect(await ready()).toBeNull();
    await send("PUT", `/api/events/${event.id}/kitchen-menu/times`, { leavesKitchenTime: "14:30" });
    expect(await ready()).toBe("14:30");
    expect((await send<KitchenMenu>("GET", `/api/events/${event.id}/kitchen-menu`)).leavesKitchenTime).toBe("14:30");
  });

  it("leaves out a removed Food or Drinks tab whatever it was built from, and shows the same again with the tab", async () => {
    const { event, proposal } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const setTab = (tab: "food" | "drinks", on: boolean) => send("PUT", `/api/events/${event.id}/tabs/${tab}`, { on });
    const sections = async () => {
      const { template, document } = (await structured(event.id)).context;
      return beoPrintedSections(template.content.blocks, document).map((entry) => entry.key).filter((key) => key === "menu" || key === "drinks");
    };
    const renders = () => db.select().from(schema.jobs).where(and(eq(schema.jobs.type, "beo.render"), eq(schema.jobs.status, "pending")));
    const storedDocument = async () => (await db.select({ document: schema.beos.document }).from(schema.beos).where(eq(schema.beos.eventId, event.id)))[0].document!;
    expect(await sections()).toEqual(["menu", "drinks"]);
    await db.delete(schema.jobs);
    await setTab("food", false);
    expect(await sections()).toEqual(["drinks"]);
    // Its PDF is drawn again without them.
    expect(await renders()).toHaveLength(1);
    await setTab("drinks", false);
    expect(await sections()).toEqual([]);

    // Saving it, and bringing it up to the proposal, keep the copy for the tab.
    const opened = await structured(event.id);
    await saveBeo(event.id, opened, opened.context.document);
    const { document: synced } = await send<{ document: StructuredDocument }>("POST", `/api/events/${event.id}/beo/structured/resync`, { document: opened.context.document });
    expect(synced.drinks).toHaveLength(3);
    expect((await storedDocument()).beo).toMatchObject({ leftOut: [] });
    await setTab("food", true);
    await setTab("drinks", true);
    expect(await sections()).toEqual(["menu", "drinks"]);
    expect((await structured(event.id)).context.document.catering.menuItems).toHaveLength(8);

    // Once the event is Finished a removed tab starts empty again, here too.
    await setTab("food", false);
    await send("POST", `/api/events/${event.id}/status`, { status: "finished", reason: "Synthetic reason" });
    await setTab("food", true);
    expect(await sections()).toEqual(["drinks"]);
  });

  it("refuses a save for a BEO that was replaced while it was open", async () => {
    const { event, proposal } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const open = await structured(event.id);
    await send("POST", "/api/beos/import", { eventId: event.id, replace: true, runOfShow: [], setupDetails: "Synthetic setup", additionalNotes: "", fileName: "synthetic-beo.docx" }, 201);
    const refused = await call("POST", `/api/events/${event.id}/beo/structured/save`, { revision: open.revision, document: open.context.document });
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("was changed or replaced while you were editing");
    expect((await structured(event.id)).context.document.beo?.content?.setupCleanup.setupDetails).toBe("Synthetic setup");
  });

  it("refuses a save over one that came after it was opened", async () => {
    const { event, proposal } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const open = await structured(event.id);
    const named = (components: string): StructuredDocument => ({ ...open.context.document, beo: { ...open.context.document.beo!, components } });
    const first = await saveBeo(event.id, open, named("food"));
    const refused = await call("POST", `/api/events/${event.id}/beo/structured/save`, { revision: open.revision, document: named("drinks") });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "BEO_CHANGED" } });
    expect((await structured(event.id)).context.document.beo?.components).toBe("food");
    // What changes on the event meanwhile is no reason to refuse.
    const current = await send<FlowEvent>("GET", `/api/events/${event.id}`);
    await send("PUT", `/api/events/${event.id}`, {
      title: current.title, date: current.date, startTime: current.startTime, endTime: current.endTime, clientId: current.client!.id, guestCount: 61, updatedAt: current.updatedAt,
    });
    expect((await saveBeo(event.id, first, named("food, drinks"))).context.document.beo?.components).toBe("food, drinks");
  });

  it("a newer proposal version shows Proposal changed; Review changes keeps the overridden Drinks edit, the timeline and custom sections", async () => {
    const { event, proposal, document } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const opened = await structured(event.id);
    const built = opened.context.document;
    const edited: StructuredDocument = {
      ...built,
      drinks: built.drinks.map((pack, index) => (index === 0 ? { ...pack, lines: ["Synthetic edited cocktail"] } : pack)),
      customSections: [{ id: "c1", title: "Synthetic parking note", content: { type: "doc", content: [] }, lines: [] }],
      beo: { ...built.beo!, overridden: ["drinks"], timeline: [...built.beo!.timeline, { id: "row2", time: "8pm", what: "Dinner", who: "Synthetic captain" }] },
    };
    await saveBeo(event.id, opened, edited);

    // A new version adding 10 guests (the editor's fields save to the lead and its event) and a menu item.
    await send("PUT", `/api/leads/${proposal.leadId}`, { guestCount: 55 });
    const again = await send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    await saveVersion(proposal.id, { ...again.document, values: again.values,
      catering: { ...document.catering, menuItems: [...document.catering.menuItems, { id: "m9", recipeId: null, name: "Synthetic dish 9", group: "Desserts" }] } });

    const beo = await structured(event.id);
    expect(beo.proposalChanged?.versionNumber).toBe(2);
    expect(beo.proposalChanged?.changes.map((one) => one.key)).toEqual(expect.arrayContaining(["guests", "menu"]));
    // Who saved that version, for the notice.
    expect(beo.proposalChanged?.savedBy).toBe("Synthetic Admin");
    const { document: next } = await send<{ document: StructuredDocument }>("POST", `/api/events/${event.id}/beo/structured/resync`, { document: beo.context.document });
    expect(next.values.guestCount).toBe("55");
    expect(next.catering.menuItems).toHaveLength(9);
    expect(next.drinks[0].lines).toEqual(["Synthetic edited cocktail"]);
    expect(next.beo?.timeline.map((row) => row.what)).toEqual(["Doors open", "Dinner"]);
    expect(next.customSections.map((one) => one.title)).toEqual(["Synthetic parking note"]);
    const after = await saveBeo(event.id, beo, next);
    expect(after.proposalChanged).toBeNull();
    const [row] = await db.select().from(schema.beos).where(eq(schema.beos.eventId, event.id));
    const [v2] = await db.select().from(schema.proposalVersions).where(and(eq(schema.proposalVersions.proposalId, proposal.id), eq(schema.proposalVersions.number, 2)));
    expect(row.sourceVersionId).toBe(v2.id);
  });

  it("the BEO's timeline is the event's timeline, with its notes, when the BEO is read and saved", async () => {
    const { event, proposal } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    // No timeline on the event yet: the rows the BEO was built with.
    expect((await structured(event.id)).context.document.beo?.timeline.map((row) => row.what)).toEqual(["Doors open"]);
    const added = await send<EventTimeline>("POST", `/api/events/${event.id}/timeline`, {
      kind: "event", date: event.date, startTime: "21:15", endTime: "21:45", activity: "Synthetic send-off", notes: "Synthetic floor lead",
    }, 201);
    expect(added.days.flatMap((day) => day.entries).map((entry) => entry.notes)).toEqual(["Synthetic floor lead"]);
    const beo = await structured(event.id);
    expect(beo.context.document.beo?.timeline.map((row) => [row.time, row.what, row.who])).toEqual([["9:15 PM", "Synthetic send-off", "Synthetic floor lead"]]);
    // A stale timeline sent with Save is replaced by the event's.
    const saved = await saveBeo(event.id, beo, { ...beo.context.document, beo: { ...beo.context.document.beo!, timeline: [] } });
    const [row] = await db.select({ document: schema.beos.document }).from(schema.beos).where(eq(schema.beos.eventId, event.id));
    expect(row.document).not.toBeNull();
    expect(saved.context.document.beo?.timeline.map((one) => one.what)).toEqual(["Synthetic send-off"]);
  });

  it("one editor at a time; someone else reads it until they take over", async () => {
    const { event, proposal, document } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const mine = await send<ProposalEditLock>("POST", `/api/events/${event.id}/beo/structured/edit-lock`, { takeOver: false });
    expect(mine).toMatchObject({ mine: true, holder: { id: adminId, name: "Synthetic Admin" } });
    const otherId = "f5210000-0000-4000-8000-000000000002";
    await db.insert(schema.users).values({ id: otherId, email: "other@beo-editor.example", name: "Synthetic Planner", role: "admin", status: "active", mobile: "555-0615" })
      .onConflictDoNothing({ target: schema.users.id });
    const other: Actor = { userId: otherId, role: "admin", employmentType: "full_time" };
    const held = await takeBeoEditLock(db, other, event.id, { takeOver: false });
    expect(held).toMatchObject({ mine: false, holder: { name: "Synthetic Admin" } });
    expect((await takeBeoEditLock(db, other, event.id, { takeOver: true })).mine).toBe(true);
    expect((await send<ProposalEditLock>("POST", `/api/events/${event.id}/beo/structured/edit-lock`, { takeOver: false })).mine).toBe(false);
    // Whoever had it before can't save over the person who took over.
    const opened = await structured(event.id);
    const refused = await call("POST", `/api/events/${event.id}/beo/structured/save`, { revision: opened.revision, document: opened.context.document });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "BEO_IN_USE", message: expect.stringContaining("Synthetic Planner is editing this BEO now") } });
    // Nor its run of show, areas and checklist, which save by themselves.
    for (const [method, part, body] of [
      ["PUT", "run-of-show", { mode: "on", rows: [] }], ["POST", "areas", { kind: "setup", name: "Synthetic dock" }], ["PUT", "cleanup", { sections: [] }],
    ] as const) {
      const part409 = await call(method, `/api/events/${event.id}/beo/${part}`, body);
      expect(part409.status, part).toBe(409);
      expect(await part409.json()).toMatchObject({ error: { code: "BEO_IN_USE" } });
    }
    await releaseBeoEditLock(db, other, event.id);
    expect(await db.select().from(schema.beoEditLocks)).toEqual([]);

    // Both opening it at the same moment: one gets it, the other sees who has it.
    const otherClient = postgres(url, { max: 1 });
    try {
      const otherDb = drizzle(otherClient, { schema });
      for (let round = 0; round < 5; round += 1) {
        const locks = await Promise.all([
          takeBeoEditLock(db, actor, event.id, { takeOver: false }),
          takeBeoEditLock(otherDb, other, event.id, { takeOver: false }),
        ]);
        const [row] = await db.select().from(schema.beoEditLocks);
        expect(locks.map((lock) => lock.mine).sort()).toEqual([false, true]);
        expect(locks.map((lock) => lock.holder?.id)).toEqual([row.userId, row.userId]);
        await db.delete(schema.beoEditLocks);
      }
    } finally {
      await otherClient.end();
    }

    // The proposal's lock only warns: a save from someone who doesn't hold it still works.
    await takeProposalEditLock(db, other, proposal.id, { takeOver: false });
    await saveVersion(proposal.id, document);
    await db.delete(schema.proposalEditLocks);
    await db.delete(schema.users).where(eq(schema.users.id, otherId));
  });

});

// A BEO that was imported, or made from its event before there was a structured
// editor, opens in it as it is: reading writes nothing, and its first save keeps
// its own part. What it takes from the event stays the event's, both ways.
describe("a BEO without a document of its own", () => {
  const imported = async () => {
    const { event } = await setUp();
    await send("POST", "/api/beos/import", {
      eventId: event.id, runOfShow: [{ time: "18:30", cue: "Synthetic toasts", owner: "", notes: "" }],
      setupDetails: "Synthetic setup", additionalNotes: "Synthetic notes\nSecond line", fileName: "synthetic-beo.docx",
    }, 201);
    return event;
  };
  const rows = async (eventId: string) => ({
    beo: await db.select().from(schema.beos).where(eq(schema.beos.eventId, eventId)),
    log: await db.select().from(schema.beoChanges),
    jobs: await db.select().from(schema.jobs).where(eq(schema.jobs.type, "beo.render")),
    audit: (await db.select().from(schema.auditLog)).length,
  });

  it("opens with all it holds, and opening it writes and logs nothing", async () => {
    const event = await imported();
    const before = await rows(event.id);
    expect(before.beo[0].document).toBeNull();
    const beo = await structured(event.id);
    expect(beo.context.document.beo).toMatchObject({ fromEvent: true, builtFrom: null });
    expect(beo.context.document.beo?.content).toMatchObject({
      runOfShow: { enabled: true, rows: [{ cue: "Synthetic toasts" }] },
      setupCleanup: { setupDetails: "Synthetic setup" },
      notes: { additionalNotes: "Synthetic notes\nSecond line" },
    });
    expect(await rows(event.id)).toEqual(before);
    expect(await structured(event.id)).toEqual(beo);
  });

  it("keeps the same content once it is saved, and logs only what was changed", async () => {
    const event = await imported();
    const opened = await structured(event.id);
    const document = opened.context.document;
    const content = document.beo!.content!;
    const saved = await saveBeo(event.id, opened, {
      ...document, beo: { ...document.beo!, content: { ...content, notes: { additionalNotes: "Synthetic notes, edited" } } },
    });
    expect(saved.beoId).toBe(opened.beoId);
    expect(saved.context.document).toEqual({
      ...document, beo: { ...document.beo!, content: { ...content, notes: { additionalNotes: "Synthetic notes, edited" } } },
    });
    const view = await send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(view.changes.map((change) => [change.fieldKey, change.from, change.to]))
      .toEqual([["additional_notes", "Synthetic notes\nSecond line", "Synthetic notes, edited"]]);
    // The event's records are read, never copied onto the BEO.
    const [row] = await db.select().from(schema.beos).where(eq(schema.beos.eventId, event.id));
    expect(row.document?.beo).toMatchObject({ content: null, timeline: [], areaPhotos: [] });
    expect(row.additionalNotes).toBe("Synthetic notes, edited");
  });

  it("shows the event's guest count after either is changed, before and after its first save", async () => {
    const event = await imported();
    const guests = async () => {
      const { context } = await structured(event.id);
      return [context.guestCount, context.document.values.guestCount, context.document.beo?.content?.summary.guestCount];
    };
    const change = async (guestCount: number) => {
      const current = await send<FlowEvent>("GET", `/api/events/${event.id}`);
      await send("PUT", `/api/events/${event.id}`, {
        title: current.title, date: current.date, startTime: current.startTime, endTime: current.endTime, clientId: current.client!.id, guestCount, updatedAt: current.updatedAt,
      });
    };
    expect(await guests()).toEqual([45, "45", 45]);
    await change(60);
    expect(await guests()).toEqual([60, "60", 60]);
    const opened = await structured(event.id);
    await saveBeo(event.id, opened, { ...opened.context.document, customSections: [{ id: "c1", title: "Synthetic parking", content: { type: "doc", content: [] }, lines: [] }] });
    // The editor's guest count is the event's own field: it is written there.
    await change(80);
    expect(await guests()).toEqual([80, "80", 80]);
  });
});

// A BEO's picture links only for files on records the viewer can open.
// A dish or a recipe-book drink starts with its recipe's BEO note
// when it first arrives on the BEO; afterwards the BEO and the recipe are apart.
describe("Line notes start from recipes", () => {
  it("a new BEO's recipe drink and dish start with the recipe's note; the BEO and the recipe change apart; a cleared note stays cleared", async () => {
    const [mule] = await db.insert(schema.recipes).values({ name: "Synthetic mule", category: "Drinks", beoNote: "Shake hard, double strain" }).returning();
    const [rib] = await db.insert(schema.recipes).values({ name: "Synthetic short rib", category: "Mains", beoNote: "Plate the jus last" }).returning();
    const { event, proposal } = await setUp((doc) => ({
      ...doc,
      catering: { ...doc.catering, menuItems: [{ id: "rib", recipeId: rib.id, name: "Synthetic short rib", group: "Entrées" }, ...doc.catering.menuItems] },
      eventDrinks: { ...doc.eventDrinks!, custom: doc.eventDrinks!.custom.map((pack, index) =>
        (index === 0 ? { ...pack, type: "non_alcoholic" as const, lines: [...pack.lines, { kind: "menu" as const, recipeId: mule.id }] } : pack)) },
    }));
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    const beo = await structured(event.id);
    const built = beo.context.document;
    const pack = built.drinks.find((one) => one.lineRefs.includes(`menu:${mule.id}`))!;
    const muleKey = `drink:${pack.id}:menu:${mule.id}`;
    // The drink's line and the dish's line have their recipe's note; the rest none.
    expect(built.beo?.lineNotes).toEqual({ [muleKey]: "Shake hard, double strain", "menu:rib": "Plate the jus last" });
    expect(beo.recipeNotes).toMatchObject({ [mule.id]: "Shake hard, double strain", [rib.id]: "Plate the jus last" });

    // The BEO's note changes; the recipe's doesn't. The dish's note is cleared.
    await saveBeo(event.id, beo, { ...built, beo: { ...built.beo!, lineNotes: { [muleKey]: "Shake hard, no ice" } } });
    expect((await send<{ beoNote: string }>("GET", `/api/recipes/${mule.id}`)).beoNote).toBe("Shake hard, double strain");
    // The recipe's note changes; the saved BEO's doesn't.
    await db.update(schema.recipes).set({ beoNote: "Stir, don't shake" }).where(eq(schema.recipes.id, mule.id));
    await db.update(schema.recipes).set({ beoNote: "Jus on the side" }).where(eq(schema.recipes.id, rib.id));
    expect((await structured(event.id)).context.document.beo?.lineNotes).toEqual({ [muleKey]: "Shake hard, no ice" });

    // A re-sync from a newer version leaves the cleared note cleared and
    // gives a dish new to the BEO its recipe's note.
    const [tart] = await db.insert(schema.recipes).values({ name: "Synthetic tart", category: "Desserts", beoNote: "Dust with sugar" }).returning();
    const again = await send<StructuredContext>("GET", `/api/proposals/${proposal.id}/structured`);
    await saveVersion(proposal.id, { ...again.document, values: again.values,
      catering: { ...again.document.catering, menuItems: [...again.document.catering.menuItems, { id: "tart", recipeId: tart.id, name: "Synthetic tart", group: "Desserts" }] } });
    const current = await structured(event.id);
    const { document: next } = await send<{ document: StructuredDocument }>("POST", `/api/events/${event.id}/beo/structured/resync`, { document: current.context.document });
    expect(next.catering.menuItems.map((item) => item.id)).toEqual(expect.arrayContaining(["rib", "tart"]));
    expect(next.beo?.lineNotes).toEqual({ [muleKey]: "Shake hard, no ice", "menu:tart": "Dust with sugar" });
  });
});

describe("BEO picture links", () => {
  const salesId = "f5210000-0000-4000-8000-000000000643";
  const sales: Actor = { userId: salesId, role: "salesperson", employmentType: "full_time" };
  const asSales = createApp({ withDb, resolveActor: async () => sales });
  const picture = async (recordId: string) => {
    const [row] = await db.insert(schema.attachments).values({
      recordType: "event", recordId, fileName: "synthetic.jpg", status: "ready",
      variants: [{ name: "display", key: `event/${recordId}/${crypto.randomUUID()}-display.jpg`, contentType: "image/jpeg", size: 1000 }],
    }).returning();
    return row.id;
  };

  it("leaves out a picture on an event the viewer can't open; the BEO still loads", async () => {
    const { event, proposal } = await setUp();
    await send<BeoView>("POST", `/api/proposals/${proposal.id}/beo`, {});
    // The salesperson owns this event only.
    await db.update(schema.events).set({ assignedSalespersonId: salesId }).where(eq(schema.events.id, event.id));
    const juniper = await send<Client>("POST", "/api/clients", { name: "Synthetic Other Co.", kind: "organization", contacts: [] }, 201);
    const other = await send<FlowEvent>("POST", "/api/events", { title: "Other party", date: "2026-12-06", startTime: "18:00", endTime: "21:00", guestCount: 20, clientId: juniper.id }, 201);
    const own = await picture(event.id);
    const foreign = await picture(other.id);
    const before = await structured(event.id);
    await saveBeo(event.id, before, { ...before.context.document, photos: [own, foreign].map((attachmentId, index) => ({ id: `p${index}`, attachmentId, caption: "" })) });

    const response = await asSales.request(`/api/events/${event.id}/beo/structured`, {}, env);
    expect(response.status, await response.clone().text()).toBe(200);
    const asSalesperson = (await response.json()) as StructuredBeo;
    expect(asSalesperson.context.document.photos.map((photo) => photo.attachmentId)).toEqual([own, foreign]);
    expect(Object.keys(asSalesperson.context.pictures)).toEqual([own]);
    expect(Object.keys((await structured(event.id)).context.pictures).sort()).toEqual([own, foreign].sort());
  });
});
