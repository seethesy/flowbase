import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client } from "../../../shared/core-records";
import type { Influencer } from "../../../shared/influencers";
import type { InventoryItem } from "../../../shared/inventory";
import { emptyLayout } from "../../../shared/layout";
import { defaultMatrix, type Level } from "../../../shared/role-permissions";
import { noteFromText, type NoteDoc, type NotePlace, type NoteSpace, type PlaceNotes, type TabNoteCount } from "../../../shared/notes";
import type { Task } from "../../../shared/tasks";
import type { VendorDetail } from "../../../shared/vendors";
import { contains } from "../../../worker/records/core/text-search";
import { recordNotesSql, recordNotesText } from "../../../worker/records/notes/record-notes";

// The Company and personal notes of tasks, influencers, clients, vendors,
// inventory items and the Marketing tabs, through the real API and database:
// the notes typed with a new record are its first Company note, whoever may
// change the record writes its Company notes (a task's assignees too), a
// personal note reaches its author alone, and lists, search and the records'
// own answers carry only Company text. Synthetic people and text only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch }, FILES: { head: async () => null, delete: async () => undefined } };

const people = {
  admin: { id: "c1073000-0000-4000-8000-000000000001", role: "admin", name: "Avery Admin" },
  manager: { id: "c1073000-0000-4000-8000-000000000002", role: "sales_manager", name: "Morgan Manager" },
  // Marketing changes influencers and partner vendors, reads distributors and items, and opens no client.
  marketer: { id: "c1073000-0000-4000-8000-000000000003", role: "marketing", name: "Riley Marketer" },
  seller: { id: "c1073000-0000-4000-8000-000000000004", role: "salesperson", name: "Sam Seller" },
  // Staff reads tasks, Marketing, vendors and items, and changes none of the last three.
  staffer: { id: "c1073000-0000-4000-8000-000000000005", role: "staff", name: "Sky Staffer" },
  // Part Time Staff opens the tasks it holds and the open ones nobody holds, and manages none.
  parttimer: { id: "c1073000-0000-4000-8000-000000000006", role: "part_time_staff", name: "Pat Parttimer" },
} as const;
const publish = vi.fn(async () => {});
// loadPolicy: the stored role permissions apply, as in the deployed Worker.
const as = (who: keyof typeof people, options: { loadPolicy?: boolean; isolateCaches?: boolean } = {}) => {
  const actor: Actor = { userId: people[who].id, role: people[who].role as Role, employmentType: "full_time" };
  const app = createApp({ withDb, publishChanged: publish, resolveActor: async () => actor, ...options });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { id: people[who].id, call, send };
};
type Person = ReturnType<typeof as>;
const [admin, manager, marketer, seller, staffer, parttimer] = (["admin", "manager", "marketer", "seller", "staffer", "parttimer"] as const).map((who) => as(who));

const body = (value: string) => noteFromText(value);
// A note of plain paragraphs, one per given line (an empty line is an empty paragraph).
const paragraphsOf = (...lines: string[]) =>
  ({ type: "doc", content: lines.map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })) });
const add = (who: Person, place: NotePlace, space: NoteSpace, title: string) =>
  who.send<NoteDoc>("POST", "/api/notes", { title, space, place }, 201);
const list = (who: Person, place: NotePlace) => who.send<PlaceNotes>("GET", `/api/notes/places/${place.kind}/${place.key}`);
const save = (who: Person, note: NoteDoc, value: string) =>
  who.send<NoteDoc>("PUT", `/api/notes/${note.id}`, { content: body(value), updatedAt: note.updatedAt });
const titles = (notes: PlaceNotes["company"]) => notes.notes.map((note) => note.title);
const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
// A written note of the person's own in the place.
const personal = async (who: Person, place: NotePlace, title: string, text: string) => save(who, await add(who, place, "personal", title), text);
// The Company notes are read and not changed: no new note, no new text, title or delete.
async function expectReadOnly(who: Person, place: NotePlace, note: NoteDoc) {
  const seen = await list(who, place);
  expect([seen.canAdd, seen.company.notes.map((each) => each.canEdit)]).toEqual([false, seen.company.notes.map(() => false)]);
  expect(ids(seen.company.notes)).toContain(note.id);
  expect((await who.call("POST", "/api/notes", { title: "Mine now", space: "company", place })).status).toBe(403);
  expect((await who.call("PUT", `/api/notes/${note.id}`, { content: body("Mine now"), updatedAt: note.updatedAt, force: true })).status).toBe(403);
  expect((await who.call("PATCH", `/api/notes/${note.id}`, { title: "Mine now" })).status).toBe(403);
  expect((await who.call("POST", `/api/notes/${note.id}/archive`)).status).toBe(403);
}
// A personal note is the 404 of a missing note to everyone but its author, and in nobody else's list.
async function expectPrivate(note: NoteDoc, place: NotePlace, others: Person[]) {
  for (const other of others) {
    expect((await other.call("GET", `/api/notes/${note.id}`)).status).toBe(404);
    expect((await other.call("PUT", `/api/notes/${note.id}`, { content: body("Mine now"), updatedAt: note.updatedAt, force: true })).status).toBe(404);
    const seen = await other.call("GET", `/api/notes/places/${place.kind}/${place.key}`);
    if (seen.status === 200) expect(ids(((await seen.json()) as PlaceNotes).personal.notes)).not.toContain(note.id);
  }
}
// A role's stored level for an area, as Settings saves it. Another file may
// have emptied the table: a level nobody stored is added.
const setLevel = (role: Role, area: "clients" | "tasks", level: Level) =>
  db.insert(schema.rolePermissions).values({ role, area, level })
    .onConflictDoUpdate({ target: [schema.rolePermissions.role, schema.rolePermissions.area], set: { level } });
const firstNote = async (column: "taskId" | "influencerId" | "clientId" | "vendorId" | "itemId", id: string) =>
  (await db.select().from(schema.notesDocs).where(eq(schema.notesDocs[column], id)))
    .map((note) => [note.title, note.space, note.source, note.content]);

const newTask = (input: Record<string, unknown>, who = admin) =>
  who.send<Task>("POST", "/api/tasks", { managerIds: [], ...input }, 201);
const newClient = (input: Record<string, unknown> = {}) =>
  admin.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", ...input }, 201);
const newVendor = (input: Record<string, unknown> = {}) =>
  admin.send<VendorDetail>("POST", "/api/vendors", { name: "Synthetic Produce Co", type: "food_distributor", ...input }, 201);
const rental = {
  priceCents: 300, internalCostCents: 100, replacementCostCents: 500, colors: ["Gold"], dimensions: "8 × 100 inches",
  assemblyNotes: "Tie to chair", bufferDaysBefore: 2, bufferDaysAfter: 3,
};
const newItem = (notes?: string) =>
  admin.send<InventoryItem>("POST", "/api/inventory/items", { kind: "rental", subtype: "decor", name: "Synthetic sash", rental: { ...rental, ...(notes !== undefined && { notes }) } }, 201);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table notes_docs, ui_layout, deletions, audit_log, tasks, influencers, clients, vendors, master_inventory_items, jobs cascade`);
  for (const person of Object.values(people))
    await db.insert(schema.users).values({
      id: person.id, email: `${person.role}@record-notes.example`, name: person.name, role: person.role, mobile: "2025551073", status: "active" as const,
    }).onConflictDoUpdate({ target: schema.users.id, set: { role: sql`excluded.role`, name: sql`excluded.name`, status: "active", archivedAt: null } });
  publish.mockClear();
});
afterAll(async () => {
  await db.execute(sql`truncate table notes_docs, ui_layout, audit_log, tasks, influencers, clients, vendors, master_inventory_items cascade`);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people).map((person) => person.id)));
  await client.end();
});

describe("a task's notes", () => {
  it("keeps the notes typed with a new task as its Company note, which everyone who opens the task reads", async () => {
    const task = await newTask({ title: "Confirm the venue", notes: "Call the venue Friday", assigneeIds: [seller.id], managerIds: [manager.id] });
    expect(await firstNote("taskId", task.id)).toEqual([["Task notes", "company", `task:${task.id}`, body("Call the venue Friday")]]);
    const place = { kind: "task", key: task.id } as const;
    for (const reader of [admin, manager, seller, staffer]) {
      const seen = await list(reader, place);
      expect([titles(seen.company), seen.company.notes[0].place]).toEqual([["Task notes"], place]);
      expect((await reader.send<NoteDoc>("GET", `/api/notes/${seen.company.notes[0].id}`)).content).toEqual(body("Call the venue Friday"));
      expect((await reader.send<Task>("GET", `/api/tasks/${task.id}`)).notes).toBe("Call the venue Friday");
    }
    // Someone who can't open the task learns nothing of its notes; nor does anyone of a task that isn't there.
    const [first] = (await list(admin, place)).company.notes;
    expect((await parttimer.call("GET", `/api/notes/places/task/${task.id}`)).status).toBe(404);
    expect((await parttimer.call("GET", `/api/notes/${first.id}`)).status).toBe(404);
    expect((await parttimer.call("POST", "/api/notes", { title: "Mine now", space: "company", place })).status).toBe(404);
    expect((await admin.call("GET", "/api/notes/places/task/c1073000-0000-4000-8000-0000000000ff")).status).toBe(404);
  });

  it("lets whoever manages or holds the task write its Company notes and refuses everyone else", async () => {
    // An open task nobody holds: every employee opens it.
    const task = await newTask({ title: "Wipe the bar", notes: "Use the blue cloths", managerIds: [manager.id] });
    const place = { kind: "task", key: task.id } as const;
    const [first] = (await list(admin, place)).company.notes;
    const note = await admin.send<NoteDoc>("GET", `/api/notes/${first.id}`);
    // Someone who sees the task without managing or holding it.
    await expectReadOnly(parttimer, place, note);
    expect((await add(parttimer, place, "personal", "Reminder")).canEdit).toBe(true);
    // Picked up, its Company notes are theirs to write.
    await parttimer.send("POST", `/api/tasks/${task.id}/claim`, {});
    expect((await list(parttimer, place)).canAdd).toBe(true);
    const mine = await save(parttimer, await add(parttimer, place, "company", "After close"), "Done before close");
    await save(parttimer, await parttimer.send<NoteDoc>("GET", `/api/notes/${note.id}`), "Use the green cloths");
    // Its manager, and whoever may assign tasks, write them too.
    await save(manager, await manager.send<NoteDoc>("GET", `/api/notes/${mine.id}`), "Done before nine");
    expect((await add(staffer, place, "company", "Stock")).canEdit).toBe(true);
    expect(titles((await list(seller, place)).company).sort()).toEqual(["After close", "Stock", "Task notes"]);
    // Dropped, they only read them again.
    await parttimer.send("POST", `/api/tasks/${task.id}/drop`);
    await expectReadOnly(parttimer, place, await parttimer.send<NoteDoc>("GET", `/api/notes/${mine.id}`));
  });

  it("keeps the Company notes read-only for an assignee whose role only reads tasks", async () => {
    const task = await newTask({ title: "Confirm the venue", notes: "Call the venue Friday", assigneeIds: [seller.id] });
    const place = { kind: "task", key: task.id } as const;
    const [first] = (await list(admin, place)).company.notes;
    const note = await admin.send<NoteDoc>("GET", `/api/notes/${first.id}`);
    expect((await list(seller, place)).canAdd).toBe(true);
    await setLevel("salesperson", "tasks", "read");
    try {
      const reader = as("seller", { loadPolicy: true, isolateCaches: false });
      await expectReadOnly(reader, place, note);
      expect((await add(reader, place, "personal", "Reminder")).canEdit).toBe(true);
    } finally {
      await setLevel("salesperson", "tasks", defaultMatrix.salesperson.tasks);
    }
  });

  it("shows a personal note to its author alone, and never in the task's own notes or a search", async () => {
    const task = await newTask({ title: "Confirm the venue", notes: "Call the venue Friday", assigneeIds: [seller.id] });
    const other = await newTask({ title: "Order flowers" });
    const place = { kind: "task", key: task.id } as const;
    const secret = await personal(seller, place, "Price ceiling", "Zucchini budget only");
    expect(titles((await list(seller, place)).personal)).toEqual(["Price ceiling"]);
    await expectPrivate(secret, place, [admin, manager, staffer, parttimer]);
    for (const reader of [admin, seller]) {
      expect((await reader.send<Task>("GET", `/api/tasks/${task.id}`)).notes).toBe("Call the venue Friday");
      // A word of the Company note finds the task; a word of the personal one finds nothing.
      expect(ids(await reader.send<Task[]>("GET", "/api/tasks?search=venue%20friday"))).toEqual([task.id]);
      expect(await reader.send<Task[]>("GET", "/api/tasks?search=zucchini")).toEqual([]);
    }
    // A Company note written later is searched too, and a deleted one no longer.
    const later = await save(admin, await add(admin, place, "company", "Parking"), "Use the quince lot");
    expect(ids(await admin.send<Task[]>("GET", "/api/tasks?search=quince"))).toEqual([task.id]);
    await admin.send("POST", `/api/notes/${later.id}/archive`);
    expect(await admin.send<Task[]>("GET", "/api/tasks?search=quince")).toEqual([]);
    expect(ids(await admin.send<Task[]>("GET", "/api/tasks?search=flowers"))).toEqual([other.id]);
  });
});

describe("an influencer's notes", () => {
  it("keeps a new influencer's notes as its Company note; Marketing writers change it, readers only read it", async () => {
    const influencer = await marketer.send<Influencer>("POST", "/api/influencers", { name: "Synthetic Sunny Eats", notes: "Met at the market" }, 201);
    expect(influencer.notes).toBe("Met at the market");
    expect(await firstNote("influencerId", influencer.id)).toEqual([["Influencer notes", "company", `influencer:${influencer.id}`, body("Met at the market")]]);
    const place = { kind: "influencer", key: influencer.id } as const;
    const [first] = (await list(staffer, place)).company.notes;
    const note = await staffer.send<NoteDoc>("GET", `/api/notes/${first.id}`);
    await expectReadOnly(staffer, place, note);
    await save(marketer, note, "Met at the night market");
    // Notes are no field of the influencer's save.
    expect((await marketer.call("PATCH", `/api/influencers/${influencer.id}`, { notes: "Overwritten" })).status).toBe(400);
    const saved = await marketer.send<Influencer>("PATCH", `/api/influencers/${influencer.id}`, { niche: "Food" });
    expect([saved.niche, saved.notes]).toEqual(["Food", "Met at the night market"]);
    // A personal note is its author's, and no part of the influencer's own answer.
    const secret = await personal(staffer, place, "Shoot list", "Ask about the zucchini stall");
    await expectPrivate(secret, place, [admin, marketer]);
    expect((await admin.send<Influencer[]>("GET", "/api/influencers")).map((row) => row.notes)).toEqual(["Met at the night market"]);
    // One with no notes has no note.
    const quiet = await marketer.send<Influencer>("POST", "/api/influencers", { name: "Synthetic Quiet Creator" }, 201);
    expect([quiet.notes, await firstNote("influencerId", quiet.id)]).toEqual(["", []]);
  });
});

describe("a Marketing tab's notes", () => {
  it("are written by everyone who sees Marketing, counted per tab for each reader", async () => {
    const place = { kind: "tab", key: "marketing.seo" } as const;
    const note = await save(staffer, await add(staffer, place, "company", "Keywords"), "Refresh the wedding page keywords");
    expect((await list(seller, place)).canAdd).toBe(true);
    expect((await save(seller, await seller.send<NoteDoc>("GET", `/api/notes/${note.id}`), "Refresh every page's keywords")).updatedBy).toBe("Sam Seller");
    const secret = await personal(seller, { kind: "tab", key: "marketing.events" }, "Movie night", "Popcorn budget");
    await expectPrivate(secret, { kind: "tab", key: "marketing.events" }, [admin, staffer]);
    expect(await seller.send<TabNoteCount[]>("GET", "/api/notes/tabs")).toEqual([
      { key: "marketing.events", company: 0, personal: 1 },
      { key: "marketing.seo", company: 1, personal: 0 },
    ]);
    expect(await admin.send<TabNoteCount[]>("GET", "/api/notes/tabs")).toEqual([{ key: "marketing.seo", company: 1, personal: 0 }]);
    // A tab's notes are no page's: the Notes tabs' own list leaves them out.
    expect(titles((await list(admin, { kind: "page", key: "marketing" })).company)).toEqual([]);
  });
});

describe("a client's notes", () => {
  it("keeps the notes a new client comes with as its Company note, and a save of the client leaves them alone", async () => {
    const created = await newClient({ notes: "Prefers email\nCall after noon" });
    expect(created.notes).toBe("Prefers email\nCall after noon");
    expect(await firstNote("clientId", created.id)).toEqual([["Client notes", "company", `client:${created.id}`, body("Prefers email\nCall after noon")]]);
    const saved = await admin.send<Client>("PUT", `/api/clients/${created.id}`, {
      name: "Juniper Holdings", kind: created.kind, notes: "Overwritten", tags: created.tags, updatedAt: created.updatedAt,
    });
    expect([saved.name, saved.notes]).toEqual(["Juniper Holdings", "Prefers email\nCall after noon"]);
    // The list (the table and its export) carries the Company text and no personal one.
    const place = { kind: "client", key: created.id } as const;
    const secret = await personal(manager, place, "Price ceiling", "Zucchini budget only");
    await expectPrivate(secret, place, [admin, seller]);
    expect((await admin.send<Client[]>("GET", "/api/clients")).map((row) => row.notes)).toEqual(["Prefers email\nCall after noon"]);
    // A client with no notes has no note.
    const bare = await newClient({ name: "Northwind Events" });
    expect([bare.notes, await firstNote("clientId", bare.id)]).toEqual(["", []]);
    // Several Company notes read as one text, each under its title.
    await save(admin, await add(admin, place, "company", "Billing"), "Invoice the head office");
    expect((await admin.send<Client>("GET", `/api/clients/${created.id}`)).notes).toBe("Client notes\nPrefers email\nCall after noon\nBilling\nInvoice the head office");
  });

  it("refuses a Company note from someone who reads clients without changing them, and from someone who opens no client", async () => {
    const created = await newClient({ notes: "Prefers email" });
    const place = { kind: "client", key: created.id } as const;
    const [first] = (await list(admin, place)).company.notes;
    const note = await admin.send<NoteDoc>("GET", `/api/notes/${first.id}`);
    // Marketing opens no client: the place and its notes aren't there.
    expect((await marketer.call("GET", `/api/notes/places/client/${created.id}`)).status).toBe(404);
    expect((await marketer.call("GET", `/api/notes/${note.id}`)).status).toBe(404);
    expect((await marketer.call("POST", "/api/notes", { title: "Mine now", space: "company", place })).status).toBe(404);
    await setLevel("sales_manager", "clients", "read");
    try {
      const reader = as("manager", { loadPolicy: true, isolateCaches: false });
      await expectReadOnly(reader, place, note);
      expect((await add(reader, place, "personal", "Reminder")).canEdit).toBe(true);
    } finally {
      await setLevel("sales_manager", "clients", defaultMatrix.sales_manager.clients);
    }
  });
});

describe("a vendor's notes", () => {
  it("keeps a new vendor's notes as its Company note, searched by the list; whoever may change the vendor writes them", async () => {
    const vendor = await newVendor({ notes: "Ask for the cold truck" });
    const partner = await newVendor({ name: "Synthetic Lens Studio", type: "photographer", notes: "Shoots weddings" });
    expect(vendor.notes).toBe("Ask for the cold truck");
    expect(await firstNote("vendorId", vendor.id)).toEqual([["Vendor notes", "company", `vendor:${vendor.id}`, body("Ask for the cold truck")]]);
    const place = { kind: "vendor", key: vendor.id } as const;
    const [first] = (await list(marketer, place)).company.notes;
    const note = await marketer.send<NoteDoc>("GET", `/api/notes/${first.id}`);
    // Marketing reads a distributor and changes a partner.
    await expectReadOnly(marketer, place, note);
    await expectReadOnly(staffer, place, note);
    expect((await list(marketer, { kind: "vendor", key: partner.id })).canAdd).toBe(true);
    const rates = await add(marketer, { kind: "vendor", key: partner.id }, "company", "Rates");
    await expectReadOnly(staffer, { kind: "vendor", key: partner.id }, rates);
    await save(manager, note, "Ask for the cold truck on Fridays");
    // A save of the vendor leaves the notes alone.
    const saved = await admin.send<VendorDetail>("PUT", `/api/vendors/${vendor.id}`, { name: vendor.name, type: vendor.type, notes: "Overwritten" });
    expect(saved.notes).toBe("Ask for the cold truck on Fridays");
    // A personal note shows to nobody else, in the vendor's answer or the list's search.
    const secret = await personal(marketer, place, "Shoot list", "Ask about the zucchini crates");
    await expectPrivate(secret, place, [admin, manager, staffer]);
    expect((await admin.send<VendorDetail>("GET", `/api/vendors/${vendor.id}`)).notes).toBe("Ask for the cold truck on Fridays");
    expect(ids(await admin.send<VendorDetail[]>("GET", "/api/vendors?search=fridays"))).toEqual([vendor.id]);
    expect(await marketer.send<VendorDetail[]>("GET", "/api/vendors?search=zucchini")).toEqual([]);
    expect(ids(await admin.send<VendorDetail[]>("GET", "/api/vendors?search=lens"))).toEqual([partner.id]);
  });

  it("saves a vendor whose Company notes are longer than a form's Notes may be, when the save leaves them out", async () => {
    const partner = await newVendor({ name: "Synthetic Lens Studio", type: "photographer", notes: "Shoots weddings" });
    await save(admin, await add(admin, { kind: "vendor", key: partner.id }, "company", "Rates"), "Half day, full day. ".repeat(300));
    const stored = await admin.send<VendorDetail>("GET", `/api/vendors/${partner.id}`);
    expect(stored.notes.length).toBeGreaterThan(5000);
    // What Marketing › Partners sends to change the status: the vendor's own fields, never its notes.
    const saved = await admin.send<VendorDetail>("PUT", `/api/vendors/${partner.id}`, {
      name: stored.name, type: stored.type, portalUrl: stored.portalUrl, orderCutoff: stored.orderCutoff, deliveryDays: stored.deliveryDays,
      minimumOrderCents: stored.minimumOrderCents, leadTimeDays: stored.leadTimeDays, orderingInstructions: stored.orderingInstructions,
      marketingStatus: "worked_with",
    });
    expect([saved.marketingStatus, saved.notes]).toEqual(["worked_with", stored.notes]);
  });
});

describe("an inventory item's notes", () => {
  it("keeps a new rental's notes as its Company note; whoever changes the item directly writes them", async () => {
    const item = await newItem("Stack in tens");
    expect(item.rental?.notes).toBe("Stack in tens");
    expect(await firstNote("itemId", item.id)).toEqual([["Item notes", "company", `item:${item.id}`, body("Stack in tens")]]);
    const place = { kind: "item", key: item.id } as const;
    const [first] = (await list(staffer, place)).company.notes;
    const note = await staffer.send<NoteDoc>("GET", `/api/notes/${first.id}`);
    // Staff and Marketing read the item; the Sales Manager changes it directly.
    await expectReadOnly(staffer, place, note);
    await expectReadOnly(marketer, place, note);
    await save(manager, note, "Stack in fives");
    const secret = await personal(staffer, place, "Count", "Zucchini box is short");
    await expectPrivate(secret, place, [admin, manager]);
    expect((await admin.send<InventoryItem>("GET", `/api/inventory/items/${item.id}`)).rental?.notes).toBe("Stack in fives");
    // One with no notes has no note.
    const bare = await admin.send<InventoryItem>("POST", "/api/inventory/items", { kind: "rental", subtype: "decor", name: "Synthetic runner", rental }, 201);
    expect([bare.rental?.notes, await firstNote("itemId", bare.id)]).toEqual(["", []]);
  });

  it("saves a table cell of an item whose Company notes are longer than a form's Notes may be", async () => {
    const item = await newItem("Stack in tens");
    const place = { kind: "item", key: item.id } as const;
    const long = "Stack in tens. ".repeat(400);
    await save(admin, await add(admin, place, "company", "Storage"), long);
    const stored = await admin.send<InventoryItem>("GET", `/api/inventory/items/${item.id}`);
    expect(stored.rental!.notes.length).toBeGreaterThan(5000);
    const changed = await admin.send<InventoryItem>("PATCH", `/api/inventory/items/${item.id}/inline`, { field: "code", value: "SASH-1", updatedAt: stored.updatedAt });
    expect([changed.code, changed.rental?.notes]).toEqual(["SASH-1", stored.rental!.notes]);
  });
});

describe("a record's notes, a page's Notes and the text a search reads", () => {
  // A record's first note is marked "<kind>:<id>", as a page's Note is marked "<page key>:<item id>".
  const key = (n: number) => `c1073000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
  const owners = [
    ["event", { eventId: key(1) }], ["lead", { leadId: key(2) }], ["proposal", { proposalId: key(3) }], ["task", { taskId: key(4) }],
    ["influencer", { influencerId: key(5) }], ["client", { clientId: key(6) }], ["vendor", { vendorId: key(7) }], ["item", { itemId: key(8) }],
    ["tab", { tab: "marketing.seo" }], ["staff", { staffId: key(9) }],
  ] as const;

  it.each(owners)("never answers a page's Note lookup with the first note of a %s", async (kind, at) => {
    const owner = Object.values(at)[0];
    const [note] = await db.insert(schema.notesDocs)
      .values({ title: "Kept apart", content: body("Only for whoever opens it"), source: `${kind}:${owner}`, createdBy: admin.id, updatedBy: admin.id, ...at })
      .returning();
    // Nobody reads it by its marker: neither someone who could open the record nor someone who couldn't.
    for (const who of [admin, manager, marketer, parttimer])
      expect((await who.call("POST", "/api/notes/source", { pageKey: kind, itemId: owner })).status).toBe(404);
    // A page layout saved or reset under the kind's name leaves the note alone, and makes no Notes of its own there.
    const layout = { ...emptyLayout(), version: 6, blocks: [{ kind: "text", id: "note-1", variant: "note", text: "Post on Fridays", x: 0, y: 0, w: 1, h: 1 }] };
    expect((await admin.call("PUT", `/api/layout/${kind}`, layout)).status).toBe(200);
    expect((await admin.call("POST", "/api/notes/source", { pageKey: kind, itemId: "note-1" })).status).toBe(404);
    await admin.call("DELETE", `/api/layout/${kind}`);
    const rows = await db.select().from(schema.notesDocs);
    expect(rows.map((row) => [row.id, row.archivedAt, row.source])).toEqual([[note.id, null, `${kind}:${owner}`]]);
  });

  it("reads the same text in a search or a filter as the record's own answer gives", async () => {
    const text = (value: string, bold = false) => ({ type: "text", text: value, ...(bold && { marks: [{ type: "bold" }] }) });
    const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
    // Bold in the middle of a word and of a phrase, a line break, a list and an empty last paragraph.
    const styled = {
      type: "doc",
      content: [
        paragraph(text("Pre"), text("fers", true), text(" email after "), text("noon", true), { type: "hardBreak" }, text("never by phone")),
        { type: "bulletList", content: [{ type: "listItem", content: [paragraph(text("Ask for "), text("Jo", true), text("rdan"))] }] },
        { type: "paragraph" },
      ],
    };
    const write = async (place: NotePlace, title: string, content: unknown) => {
      const made = await add(admin, place, "company", title);
      return admin.send<NoteDoc>("PUT", `/api/notes/${made.id}`, { content, updatedAt: made.updatedAt });
    };
    const one = await newClient({ name: "Juniper & Co." });
    const several = await newClient({ name: "Northwind Events", notes: "Prefers email" });
    const blank = await newClient({ name: "Larkspur Group" });
    const none = await newClient({ name: "Alder Partners" });
    await write({ kind: "client", key: one.id }, "Contact", styled);
    await write({ kind: "client", key: several.id }, "Blank", paragraphsOf("   ", ""));
    await write({ kind: "client", key: several.id }, "Billing", styled);
    await write({ kind: "client", key: blank.id }, "Blank", paragraphsOf(" "));
    const answered = await recordNotesText(db, "client", [one.id, several.id, blank.id, none.id]);
    expect(answered.get(one.id)).toBe("Prefers email after noon\nnever by phone\nAsk for Jordan");
    expect(answered.get(several.id)).toBe("Client notes\nPrefers email\nBilling\nPrefers email after noon\nnever by phone\nAsk for Jordan");
    const searched = await db.select({ id: schema.clients.id, text: recordNotesSql("client", schema.clients.id) }).from(schema.clients);
    expect(Object.fromEntries(searched.map((row) => [row.id, row.text])))
      .toEqual(Object.fromEntries([one, several, blank, none].map((each) => [each.id, answered.get(each.id) ?? ""])));
    // A search finds words that bold text runs through, on a vendor and on a task.
    const vendor = await newVendor();
    const task = await newTask({ title: "Confirm the venue" });
    await write({ kind: "vendor", key: vendor.id }, "Contact", styled);
    await write({ kind: "task", key: task.id }, "Contact", styled);
    for (const words of ["prefers email after noon", "jordan"]) {
      expect(ids(await admin.send<VendorDetail[]>("GET", `/api/vendors?search=${encodeURIComponent(words)}`))).toEqual([vendor.id]);
      expect(ids(await admin.send<Task[]>("GET", `/api/tasks?search=${encodeURIComponent(words)}`))).toEqual([task.id]);
    }
  });

  it("prices a list's search of its notes below the cost that starts the JIT compiler", async () => {
    await newTask({ title: "Confirm the venue", notes: "Call the venue Friday" });
    const [{ jit_above_cost: threshold }] = await db.execute<{ jit_above_cost: string }>(sql`show jit_above_cost`);
    for (const [table, kind] of [[schema.tasks, "task"], [schema.vendors, "vendor"], [schema.clients, "client"]] as const) {
      const [row] = await db.execute<{ "QUERY PLAN": { Plan: { "Total Cost": number } }[] }>(
        sql`explain (format json) select ${table.id} from ${table} where ${contains(recordNotesSql(kind, table.id), "venue")}`);
      // A server with the compiler off (-1) is held to the usual threshold.
      expect(row["QUERY PLAN"][0].Plan["Total Cost"], kind).toBeLessThan(Number(threshold) > 0 ? Number(threshold) : 100_000);
    }
  });
});
