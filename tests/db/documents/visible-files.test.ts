import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { listAttachments, pictureUrls } from "../../../worker/attachments/records";
import { fileParents } from "../../../worker/attachments/visible-files";
import { getDocument, listDocuments } from "../../../worker/records/documents/documents";
import { listEventContent } from "../../../worker/records/documents/event-content";
import { roles, type Actor, type Role } from "../../../shared/access";
import { recordTypeSchema, type AttachmentRecordType } from "../../../shared/attachments";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { insertItems } from "../../fixtures/inventory-tables";
import { countingDb } from "../counting-db";

// Who may see a file is one rule, asked about a whole list and about one file:
// for every role and every kind of record, a list holds exactly the files that
// open one by one. Invented people and records.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const env = {
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
};
const me = "f1420000-0000-4000-8000-000000000001";
const other = "f1420000-0000-4000-8000-000000000002";
const archivedAt = new Date("2026-10-01T12:00:00Z");

const tables = sql`truncate table influencer_posts, event_influencers, marketing_orders, beo_changes, beo_areas, beos, event_staff_slots, event_shifts, task_assignees, task_managers, tasks, sops, recipes, lead_salespeople, leads, event_salespeople, events, client_salespeople, clients, venues, vendors, attachments, jobs, audit_log, master_inventory_items cascade`;
// The guides the database starts with stay.
const clear = async () => {
  await db.execute(tables);
  await db.delete(schema.helpGuides).where(eq(schema.helpGuides.createdBy, me));
};
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await clear();
  await db.insert(schema.users).values([
    { id: me, email: "me@files.example", name: "Mia Example", role: "admin", status: "active", mobile: "555-0100" },
    { id: other, email: "other@files.example", name: "Oli Example", role: "admin", status: "active", mobile: "555-0101" },
  ]).onConflictDoNothing({ target: schema.users.id });
});
afterAll(async () => {
  await clear();
  await db.delete(schema.users).where(inArray(schema.users.id, [me, other]));
  await client.end();
});

type FileOf = { recordType: AttachmentRecordType; recordId: string; group?: string };
// One ready picture per place, each a document of its own; its id is the document's.
const addFiles = async (places: FileOf[]) => {
  await db.insert(schema.attachments).values(places.map(({ recordType, recordId, group = "" }, index) => {
    const id = crypto.randomUUID();
    return { id, documentId: id, recordType, recordId, group, fileName: `file-${index}.jpg`, displayName: `File ${index}`, docType: group === "invoice" ? "invoice" : "photo", status: "ready" as const,
      variants: [{ name: "display" as const, key: `test/${id}.jpg`, contentType: "image/jpeg", size: 10 }] };
  }));
};

// Every kind of record: one of the person's, one of someone else's and an archived one of theirs.
async function everyRecord() {
  const startsAt = new Date("2026-11-14T23:00:00Z");
  const three = <T extends object>(mine: T, theirs: T) => [mine, theirs, { ...mine, archivedAt }];
  const events = await db.insert(schema.events).values(three(
    { title: "Mine", startsAt, assignedSalespersonId: me }, { title: "Theirs", startsAt, assignedSalespersonId: other })).returning();
  // An event the person works on, seen by staff.
  const [worked] = await db.insert(schema.events).values({ title: "Worked", startsAt, assignedSalespersonId: other }).returning();
  const [shift] = await db.insert(schema.eventShifts).values({ eventId: worked.id, kind: "event_day", startsAt, endsAt: new Date("2026-11-15T03:00:00Z") }).returning();
  await db.insert(schema.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: me });
  const allEvents = [...events, worked];
  const beos = await db.insert(schema.beos).values(allEvents.map((event) => ({ eventId: event.id }))).returning();
  const areas = await db.insert(schema.beoAreas).values([
    ...beos.map((beo) => ({ beoId: beo.id, eventId: beo.eventId, kind: "setup" as const, name: "Bar" })),
    { beoId: beos[0].id, eventId: beos[0].eventId, kind: "setup" as const, name: "Gone", archivedAt },
  ]).returning();
  const clients = await db.insert(schema.clients).values(three(
    { name: "Mine", kind: "organization" as const, assignedSalespersonId: me }, { name: "Theirs", kind: "organization" as const, assignedSalespersonId: other })).returning();
  const leads = await db.insert(schema.leads).values(three({ name: "Mine", assignedSalespersonId: me }, { name: "Theirs", assignedSalespersonId: other })).returning();
  const vendors = await db.insert(schema.vendors).values([{ name: "Vendor", type: "rental_vendor" as const }, { name: "Old vendor", type: "rental_vendor" as const, archivedAt }]).returning();
  const venues = await db.insert(schema.venues).values([{ name: "Venue" }, { name: "Old venue", archivedAt }]).returning();
  const items = await insertItems(db, [{ kind: "consumable", subtype: "bar", name: "Syrup" }, { kind: "consumable", subtype: "ingredient", name: "Flour" }, { kind: "rental", subtype: "equipment", name: "Lamp", archivedAt }]);
  const recipes = await db.insert(schema.recipes).values([{ name: "Cake", category: "Desserts" }, { name: "Old cake", category: "Desserts", archivedAt }]).returning();
  const tasks = await db.insert(schema.tasks).values([
    ...three({ title: "Mine", createdBy: me }, { title: "Theirs", createdBy: other }),
    { title: "Done by nobody", createdBy: other, status: "done" as const },
  ]).returning();
  await db.insert(schema.taskAssignees).values({ taskId: tasks[1].id, userId: other });
  const sops = await db.insert(schema.sops).values([{ title: "SOP", category: "Kitchen", content: { type: "doc", content: [] } }, { title: "Old SOP", category: "Kitchen", content: { type: "doc", content: [] }, archivedAt }]).returning();
  const guides = await db.insert(schema.helpGuides).values([
    { title: "For everyone", area: "Start", path: "/", published: true },
    { title: "Draft", area: "Start", path: "/" },
    { title: "Leads", area: "Sales", path: "/leads/all", published: true },
    { title: "BEOs", area: "Events", path: "/events/beos/list", published: true },
    { title: "Kitchen's", area: "Kitchen", path: "/kitchen", published: true, roles: ["kitchen_staff"] },
    { title: "Gone", area: "Start", path: "/", published: true, archivedAt },
  ].map((guide) => ({ ...guide, createdBy: me }))).returning();
  const of = (recordType: AttachmentRecordType, rows: { id: string }[], group = ""): FileOf[] => rows.map((row) => ({ recordType, recordId: row.id, group }));
  return [
    ...of("event", allEvents), ...of("event", allEvents, "invoice"), ...of("beo_area", areas), ...of("beo_area", areas, "actual"),
    ...of("client", clients), ...of("lead", leads), ...of("vendor", vendors), ...of("venue", venues), ...of("inventory_item", items),
    ...of("recipe", recipes), ...of("task", tasks), ...of("sop", sops), ...of("help_guide", guides),
    ...["", "kitchen", "inventory", "bar", "marketing"].map((group): FileOf => ({ recordType: "document", recordId: crypto.randomUUID(), group })),
    // A record that isn't there.
    { recordType: "event" as const, recordId: crypto.randomUUID() },
  ];
}
const stored = () => db.select().from(schema.attachments);
type StoredFile = Awaited<ReturnType<typeof stored>>[number];
const nullIf404 = (error: { status?: number }) => { if (error.status === 404) return null; throw error; };
const opens = async (actor: Actor, file: StoredFile) => (await getDocument(db, actor, env, file.documentId!).catch(nullIf404)) !== null;

describe("the files each role sees", () => {
  it("has a record of every kind", async () => {
    expect(new Set((await everyRecord()).map((place) => place.recordType))).toEqual(new Set(recordTypeSchema.options));
  });

  it.each([...roles])("%s: every list holds exactly what opens one by one", async (role) => {
    await addFiles(await everyRecord());
    const actor: Actor = { userId: me, role };
    const files = await stored();
    const open = new Set<string>();
    for (const file of files) if (await opens(actor, file)) open.add(file.id);
    const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
    // Documents lists all of them but the guides' screenshots.
    expect(ids((await listDocuments(db, actor, env, {}, { limit: 500 })).rows)).toEqual(ids(files.filter((file) => open.has(file.id) && file.recordType !== "help_guide")));
    // Pictures by id.
    expect(Object.keys(await pictureUrls(db, actor, env, files.map((file) => file.id))).sort()).toEqual([...open].sort());
    // Each record's own files.
    for (const { recordType, recordId } of files) {
      const listed = await listAttachments(db, actor, env, recordType as AttachmentRecordType, recordId).catch(nullIf404);
      expect(ids(listed ?? []), `${recordType} ${recordId}`).toEqual(ids(files.filter((file) => file.recordId === recordId && open.has(file.id))));
    }
    // An event's photos, its setup areas' among them.
    for (const event of await db.select().from(schema.events)) {
      const content = await listEventContent(db, actor, env, event.id).catch(nullIf404);
      for (const item of content?.items ?? []) expect(open, `${role} ${item.name}`).toContain(item.id);
    }
  });

  it("answers what each role is meant to see", async () => {
    await addFiles(await everyRecord());
    const files = await stored();
    const count = async (role: Role, type: AttachmentRecordType, group = "") => {
      let seen = 0;
      for (const file of files) if (file.recordType === type && file.group === group && await opens({ userId: me, role }, file)) seen++;
      return seen;
    };
    // Two live events, one archived and one the person works on.
    expect(await count("admin", "event")).toBe(4);
    expect(await count("admin", "event", "invoice")).toBe(4);
    expect(await count("salesperson", "event")).toBe(2);
    expect(await count("staff", "event")).toBe(1);
    expect(await count("staff", "event", "invoice")).toBe(0);
    expect(await count("marketing", "event", "invoice")).toBe(0);
    // An archived client's files stay with it; an archived lead's, task's and SOP's go.
    expect([await count("admin", "client"), await count("salesperson", "client"), await count("staff", "client")]).toEqual([3, 2, 0]);
    expect([await count("admin", "lead"), await count("salesperson", "lead"), await count("staff", "lead")]).toEqual([2, 1, 0]);
    expect([await count("admin", "task"), await count("part_time_staff", "task")]).toEqual([3, 1]);
    expect(await count("admin", "sop")).toBe(1);
    expect(await count("admin", "beo_area")).toBe(4);
    // Published guides about pages the role opens; Admins read the draft too.
    expect([await count("admin", "help_guide"), await count("kitchen_staff", "help_guide"), await count("staff", "help_guide")])
      .toEqual([5, 3, 2]);
  });

  // Who a page is shown to (Company settings › Navigation) closes Bar Inventory's
  // photos with it, in every list and one by one. Inventory's stay with the area.
  it.each<[string, string[], string | null]>([
    ["its tab", ["inventory.bar"], null],
    ["its heading", ["inventory"], null],
    ["the heading it was moved to", ["sales"], "sales"],
  ])("closes Bar Inventory's photos to a role that doesn't see %s", async (_, hidden, movedTo) => {
    const document = (group: string): FileOf => ({ recordType: "document", recordId: crypto.randomUUID(), group });
    await addFiles([document("inventory"), document("bar")]);
    const files = await stored();
    const seen = async (actor: Actor) => {
      const ids = new Map(files.map((file) => [file.id, file.group]));
      const groups = (list: string[]) => list.map((id) => ids.get(id)).sort();
      const one: string[] = [];
      for (const file of files) if (await opens(actor, file)) one.push(file.id);
      const parentOf = await fileParents(db, actor, files);
      const listed = [
        groups((await listDocuments(db, actor, env)).rows.map((row) => row.id)),
        groups(Object.keys(await pictureUrls(db, actor, env, files.map((file) => file.id)))),
        groups(files.filter((file) => parentOf(file) === "open").map((file) => file.id)),
      ];
      for (const list of listed) expect(list).toEqual(groups(one));
      return groups(one);
    };
    const roleOf = (role: Role): Actor => ({ userId: me, role });
    expect(await seen(roleOf("staff"))).toEqual(["bar", "inventory"]);
    const saved = await db.select({ role: schema.roleNavHidden.role, hidden: schema.roleNavHidden.hidden }).from(schema.roleNavHidden);
    const hide = (role: Role, keys: string[]) => db.insert(schema.roleNavHidden).values({ role, hidden: keys })
      .onConflictDoUpdate({ target: schema.roleNavHidden.role, set: { hidden: keys } });
    const layout = { version: 1, groups: [
      { id: "inventory", tabs: [{ id: "inventory" }, ...(movedTo ? [] : [{ id: "bar" }])] },
      ...(movedTo ? [{ id: movedTo, tabs: [{ id: "bar", from: "inventory" }] }] : []),
    ] } as unknown as typeof schema.uiLayout.$inferInsert.layout;
    try {
      await hide("staff", hidden);
      await hide("admin", hidden);
      await db.insert(schema.uiLayout).values({ pageKey: "app.navigation", layout }).onConflictDoUpdate({ target: schema.uiLayout.pageKey, set: { layout } });
      expect(await seen(roleOf("staff"))).toEqual(["inventory"]);
      // An Admin's own list only tidies their sidebar.
      expect(await seen(roleOf("admin"))).toEqual(["bar", "inventory"]);
      expect(await seen(roleOf("salesperson"))).toEqual(["bar", "inventory"]);
    } finally {
      await db.delete(schema.uiLayout).where(eq(schema.uiLayout.pageKey, "app.navigation"));
      for (const role of ["staff", "admin"] as const) await hide(role, saved.find((row) => row.role === role)?.hidden ?? []);
    }
  });

  it("takes the same statements for one file and for many", async () => {
    const actor: Actor = { userId: me, role: "salesperson" };
    const counted = countingDb(client);
    const [event] = await db.insert(schema.events).values({ title: "Mine", startsAt: new Date("2026-11-14T23:00:00Z"), assignedSalespersonId: me }).returning();
    await addFiles([{ recordType: "event", recordId: event.id }, { recordType: "event", recordId: event.id, group: "invoice" }]);
    const read = () => counted.during(async () => { await listDocuments(counted.db, actor, env); await listAttachments(counted.db, actor, env, "event", event.id); });
    const few = (await read()).length;
    await addFiles(await everyRecord());
    expect((await read()).length).toBe(few);
  });

  it("asks who may see a document about its newest version", async () => {
    const id = crypto.randomUUID();
    const version = (versionNumber: number, group: string) => ({ documentId: id, versionNumber, recordType: "document", recordId: id, group, fileName: "photo.jpg", docType: "photo", status: "ready" as const,
      variants: [{ name: "original" as const, key: `test/${versionNumber}.jpg`, contentType: "image/jpeg", size: 10 }] });
    await db.insert(schema.attachments).values([version(1, ""), version(2, "kitchen")]);
    const actor: Actor = { userId: me, role: "marketing" };
    setPolicyMatrix({ ...defaultMatrix, marketing: { ...defaultMatrix.marketing, recipes_menus: "none" } });
    try {
      expect((await listDocuments(db, actor, env)).rows).toEqual([]);
      await expect(getDocument(db, actor, env, id)).rejects.toMatchObject({ status: 404 });
    } finally { setPolicyMatrix(null); }
    await db.update(schema.attachments).set({ group: "" }).where(eq(schema.attachments.documentId, id));
    expect((await listDocuments(db, actor, env)).rows).toMatchObject([{ id, file: { number: 2 } }]);
    expect(await getDocument(db, actor, env, id)).toMatchObject({ id, versions: [{ number: 2 }, { number: 1 }] });
  });
});
