import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { UploadTicket } from "../../../shared/attachments";
import type { BeoOwnText, BeoView, RentalDivisionRow, RentalLine, RunOfShowRow } from "../../../shared/beo";
import { beoOptional, withBeoOptional, withOwnText, type BeoOptional } from "../../../shared/beo-document";
import type { OfflineBeos } from "../../../shared/offline-beos";
import type { BeoImportResult } from "../../../shared/beo-import";
import type { BeoListRow } from "../../../shared/beo-list";
import type { DeletedRecord, DeleteResult } from "../../../shared/deletions";
import { buildProposalModel } from "../../../shared/proposal-model";
import type { StructuredBeo } from "../../../shared/structured-beo";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { EventRoster } from "../../../shared/event-staff";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs } from "../../../worker/jobs/queue";
import { supabaseFiles } from "../../../worker/attachments/s3";
import { fakeS3, mapStore } from "../../worker/fake-s3";
import { leadOfEvent } from "../lead-of-event";
import { findBeo } from "../../../worker/records/beo/beo";
import { generateBeoFromProposal } from "../../../worker/records/beo/beo-from-proposal";
import { importBeo } from "../../../worker/records/beo/beo-import";
import { savedBeoInput } from "../../../worker/records/beo/beo-render";
import type { ProposalLibraryFile } from "../../../shared/proposals";
import type { Lead } from "../../../shared/leads";

// The BEO core (144, 148) through the real API, jobs and database.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
// Stands in for the file store: the objects in the bucket.
const bucket = new Map<string, { body: ArrayBuffer; contentType: string }>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: {
    head: async (key: string) => (bucket.has(key) ? { size: bucket.get(key)!.body.byteLength } : null),
    delete: async (keys: string | string[]) => {
      for (const key of [keys].flat()) bucket.delete(key);
    },
    get: async (key: string) => {
      const object = bucket.get(key);
      return object ? { arrayBuffer: async () => object.body, httpMetadata: { contentType: object.contentType } } : null;
    },
    put: async (key: string, body: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }) => {
      bucket.set(key, { body, contentType: options?.httpMetadata?.contentType ?? "" });
    },
  },
};

const people = {
  admin: "c1500000-0000-4000-8000-000000000001",
  manager: "c1500000-0000-4000-8000-000000000002",
  sam: "c1500000-0000-4000-8000-000000000003",
  jamie: "c1500000-0000-4000-8000-000000000004",
  casey: "c1500000-0000-4000-8000-000000000005",
  kit: "c1500000-0000-4000-8000-000000000006",
  nora: "c1500000-0000-4000-8000-000000000007",
  engineer: "c1500000-0000-4000-8000-000000000008",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["manager", "sales_manager", "full_time"],
  ["sam", "salesperson", "full_time"],
  ["jamie", "staff", "part_time"],
  ["casey", "staff", "full_time"],
  ["kit", "kitchen_staff", "part_time"],
  ["nora", "staff", "part_time"],
  ["engineer", "software_engineer", "full_time"],
];
const signedInAs = (who: keyof typeof people, run: RunWithDb = withDb) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({
    withDb: run,
    resolveActor: async () => ({ userId: people[who], role: employmentType === "part_time" ? "part_time_staff" : role, employmentType }),
  });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
      env,
    );
  const send = async <T>(method: string, path: string, body?: unknown, status = method === "POST" ? 201 : 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const manager = signedInAs("manager");
const sam = signedInAs("sam");
const jamie = signedInAs("jamie");
const casey = signedInAs("casey");
const kit = signedInAs("kit");
const nora = signedInAs("nora");
const engineer = signedInAs("engineer");

const tables = sql`truncate table marketing_orders, deletions, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, sms_outbox, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, notifications, notification_preferences, approval_requests, settings, event_staff_slots, event_shifts, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, ingest_receipts, jobs, users cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    directory.map(([name, role, employmentType], i) => ({
      id: people[name],
      email: `${name}@beo.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role: employmentType === "part_time" ? "part_time_staff" : role,
      mobile: `20255591${i}`,
      status: "active" as const,
    })),
  );
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const drain = async () => {
  const registry = createJobRegistry({ emailProvider: () => undefined });
  for (let i = 0; i < 20; i += 1)
    if (!(await runDueJobs(db, registry, { maxAttempts: 1, env })).claimed) return;
};
// A saved PDF waits for the edits to settle; here it is made at once.
const renderPdfs = async () => {
  await db.update(schema.jobs).set({ runAt: new Date() }).where(and(eq(schema.jobs.type, "beo.render"), eq(schema.jobs.status, "pending")));
  await drain();
};
const beoFiles = (eventId: string) =>
  db.select().from(schema.attachments).where(and(eq(schema.attachments.documentId, eventId), eq(schema.attachments.docType, "beo")));

// Tomorrow evening, and a date a month away.
const soon = new Date(Date.now() + 20 * 3_600_000).toISOString().slice(0, 10);
const later = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

// An event with a client contact, a venue contact, a shift with a server (Jamie),
// a server who is a full-timer (Casey), a kitchen worker (Kit) and one open slot.
async function seed(date = later) {
  const owner = await sam.send<Client>("POST", "/api/clients", {
    name: "Juniper & Co.",
    kind: "organization",
    contacts: [{ name: "Pat Poc", role: "primary_poc", email: "pat@juniper.example", phone: "2025550100" }],
  });
  const event = await sam.send<FlowEvent>("POST", "/api/events", {
    title: "Fall gala",
    date,
    startTime: "18:00",
    endTime: "23:00",
    clientId: owner.id,
    pocContactId: owner.contacts[0].id,
    guestCount: 80,
    dressCode: "Black tie",
    assignedSalespersonId: people.sam,
  });
  const [venue] = await db.insert(schema.venues).values({ name: "The Atrium", address: "1 Main St" }).returning();
  await db.insert(schema.venueContacts).values({
    venueId: venue.id,
    name: "Vic Venue",
    role: "manager",
    email: "vic@atrium.example",
    phone: "2025550111",
  });
  await db.update(schema.events).set({ venueId: venue.id, address: "1 Main St" }).where(eq(schema.events.id, event.id));
  let roster = await sam.send<EventRoster>("POST", `/api/events/${event.id}/shifts`, {
    kind: "event_day",
    date,
    startTime: "16:00",
    endTime: "23:30",
  });
  roster = await sam.send<EventRoster>("POST", `/api/events/${event.id}/slots`, {
    shiftId: roster.shifts[0].id,
    position: "Server",
    department: "service",
    count: 4,
  });
  const slots = roster.shifts[0].slots;
  for (const [slot, who] of [
    [slots[0], "jamie"],
    [slots[1], "casey"],
    [slots[2], "kit"],
  ] as const)
    await sam.send<EventRoster>("PATCH", `/api/events/${event.id}/slots/${slot.id}`, { assigneeId: people[who] });
  return event;
}
const getBeo = (who: ReturnType<typeof signedInAs>, event: FlowEvent) =>
  who.send<BeoView>("GET", `/api/events/${event.id}/beo`);
const edit = async (event: FlowEvent, patch: Record<string, unknown>) => {
  const current = await sam.send<FlowEvent>("GET", `/api/events/${event.id}`);
  await sam.send<FlowEvent>("PUT", `/api/events/${event.id}`, {
    title: current.title,
    date: current.date,
    startTime: current.startTime,
    endTime: current.endTime,
    clientId: current.client!.id,
    pocContactId: current.pocContactId,
    venueId: current.venue?.id ?? null,
    address: current.address,
    guestCount: current.guestCount,
    dressCode: current.dressCode,
    ...patch,
    updatedAt: current.updatedAt,
  });
};
// The BEO's own text, as its editor saves it.
const write = async (event: FlowEvent, text: Partial<BeoOwnText>) => {
  const { revision, context } = await sam.send<StructuredBeo>("GET", `/api/events/${event.id}/beo/structured`);
  await sam.send("POST", `/api/events/${event.id}/beo/structured/save`, { revision, document: withOwnText(context.document, text) }, 200);
};
const created = (event: FlowEvent) => sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
const liveBeos = (eventId: string, from: typeof db = db) =>
  from.select({ id: schema.beos.id }).from(schema.beos).where(and(eq(schema.beos.eventId, eventId), isNull(schema.beos.archivedAt)));
// The BEOs in Company settings › History › Deleted records.
const deletedBeos = async () => (await admin.send<DeletedRecord[]>("GET", "/api/deletions")).filter((row) => row.entityType === "beo").map((row) => row.entityId);

describe("generating the BEO", () => {
  it("starts with the ten sections' data and open or TBD items marked", async () => {
    const event = await seed();
    const [dish] = await db.insert(schema.recipes).values({ name: "Short rib", category: "Mains" }).returning();
    await sam.send("POST", `/api/events/${event.id}/kitchen-menu/lines`, { recipeId: dish.id, course: "Mains" });
    const preview = await getBeo(sam, event);
    expect(preview).toMatchObject({ exists: false, id: null, changes: [] });
    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(beo).toMatchObject({ exists: true, changes: [] });
    expect(Object.keys(beo.content)).toEqual([
      "header",
      "event",
      "summary",
      "foodSetup",
      "staff",
      "timeline",
      "equipment",
      "runOfShow",
      "rentalDivision",
      "layout",
      "setupCleanup",
      "notes",
      "guestRestrictions",
      // The pull list by storage location.
      "pullLists",
      // The same lines by list and section.
      "pullTables",
      // The Drinks tab's packages and items (null while not in use).
      "drinks",
    ]);
    expect(beo.content.drinks).toBeNull();
    expect(beo.content.event).toMatchObject({ title: "Fall gala", client: "Juniper & Co.", venue: "The Atrium" });
    expect(beo.content.summary).toMatchObject({ guestCount: 80, dressCode: "Black tie" });
    // One server slot is still open; the dish defaults to the guest count.
    expect(beo.content.staff.openSlots).toBe(1);
    expect(beo.content.staff.shifts[0].slots.filter((slot) => slot.open)).toHaveLength(1);
    expect(beo.content.foodSetup.courses[0].lines[0]).toMatchObject({ name: "Short rib", quantity: 80, tbd: false });
    expect(beo.content.foodSetup.tbdCount).toBe(0);
  });

  it("answers the same BEO when generated twice, and only for people who may edit the event", async () => {
    const event = await seed();
    const first = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    const second = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(second.id).toBe(first.id);
    expect((await casey.call("POST", `/api/events/${event.id}/beo`, {})).status).toBe(403);
  });

  it("carries no price, cost or payment for any reader", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    for (const who of [admin, manager, sam, casey, jamie, kit])
      expect(JSON.stringify((await getBeo(who, event)).content)).not.toMatch(/price|cost|payment|amount/i);
  });
});

describe("one BEO, always current", () => {
  it("saves every edit to the same BEO, with one log entry per change and nothing to approve", async () => {
    const event = await seed();
    const beo = await created(event);
    await edit(event, { dressCode: "Cocktail" });
    await write(event, { additionalNotes: "Loading dock closes at 5." });
    await sam.send("PUT", `/api/events/${event.id}/beo/cleanup`, {
      sections: [{ section: "Load-out", items: ["Strip linens", "Sweep floor"] }],
    });
    const after = await getBeo(sam, event);
    expect(after.id).toBe(beo.id);
    expect(after.changes.map((change) => change.fieldKey)).toEqual(["cleanup_checklist", "additional_notes", "dress_code"]);
    expect(after.changes[2]).toMatchObject({ from: "Black tie", to: "Cocktail", changedBy: { id: people.sam } });
    expect(after.changes[2].changedAt).toBeTruthy();
    // Saving the same text again changes nothing.
    await write(event, { additionalNotes: "Loading dock closes at 5." });
    expect((await getBeo(sam, event)).changes).toHaveLength(3);
    await drain();
    expect(await db.select().from(schema.beos)).toHaveLength(1);
    expect(await db.select().from(schema.approvalRequests)).toHaveLength(0);
    expect(await db.select().from(schema.notifications).where(eq(schema.notifications.type, "beo_changed"))).toHaveLength(0);
  });

  it("answers no status, approval or version, and has no address to ask for or give approval", async () => {
    const event = await seed();
    await created(event);
    const views = [
      await getBeo(admin, event),
      await admin.send<Record<string, unknown>>("GET", `/api/events/${event.id}/beo/structured`),
      (await admin.send<Record<string, unknown>[]>("GET", "/api/beos?when=all"))[0],
    ];
    for (const view of views)
      for (const key of ["status", "version", "approvedAt", "approvedBy", "changedFields", "changedSinceApproval", "keyFields", "canApprove", "canRequestApproval"])
        expect(view).not.toHaveProperty(key);
    for (const path of ["request-approval", "approve"])
      for (const who of [admin, manager, sam])
        expect((await who.call("POST", `/api/events/${event.id}/beo/${path}`, {})).status).toBe(404);
  });

  it("keeps one PDF in Documents that follows the BEO, without a phone or email", async () => {
    const event = await seed();
    const beo = await created(event);
    await renderPdfs();
    const [first] = await beoFiles(event.id);
    expect(first).toMatchObject({ protected: true, status: "ready", recordType: "event", recordId: event.id });
    const firstKey = first.variants[0].key;
    expect(new TextDecoder().decode(bucket.get(firstKey)?.body.slice(0, 5))).toBe("%PDF-");

    // Several edits in a row are one new PDF, once they have settled.
    await edit(event, { dressCode: "Cocktail" });
    await edit(event, { guestCount: 120 });
    await drain();
    expect((await beoFiles(event.id))[0].variants[0].key).toBe(firstKey);
    expect(await db.select().from(schema.jobs).where(and(eq(schema.jobs.type, "beo.render"), eq(schema.jobs.status, "pending")))).toHaveLength(1);
    await renderPdfs();
    const files = await beoFiles(event.id);
    expect(files).toHaveLength(1);
    expect(files[0].variants[0].key).not.toBe(firstKey);
    expect(bucket.has(files[0].variants[0].key)).toBe(true);
    expect(bucket.has(firstKey)).toBe(false);

    // What it is drawn from: the BEO as it is now, for everyone who may open the event.
    const row = (await findBeo(db, event.id))!;
    expect(row.id).toBe(beo.id);
    const text = JSON.stringify(buildProposalModel((await savedBeoInput(db, env as never, row))!));
    expect(text).toContain("Cocktail");
    expect(text).toContain("120");
    expect(text).toContain("Vic Venue");
    // Sections with nothing in them are left out of it too.
    for (const heading of ["EVENT SUMMARY", "STAFF", "MORE EVENT DETAILS"]) expect(text).toContain(`"${heading}"`);
    for (const heading of ["SETUP AND DECOR LIST", "ADDITIONAL NOTES"]) expect(text).not.toContain(heading);
    for (const contact of ["2025550100", "2025550111", "pat@juniper.example", "vic@atrium.example"]) expect(text).not.toContain(contact);
  });
});

describe("who sees the BEO and what", () => {
  it("shows a part-time server names and roles only", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const beo = await getBeo(jamie, event);
    expect(beo.content.event.contactHidden).toBe(true);
    for (const contact of [
      beo.content.event.pointOfContact!,
      ...beo.content.event.clientContacts,
      ...beo.content.event.venueContacts,
    ]) {
      expect(contact.name).not.toBe("");
      expect(contact.phone).toBe("");
      expect(contact.email).toBe("");
    }
    expect(JSON.stringify(beo)).not.toContain("2025550100");
    expect(JSON.stringify(beo)).not.toContain("juniper.example");
    expect(JSON.stringify(beo)).not.toContain("atrium.example");
  });

  it("shows full-time staff and managers the client and venue phones and emails", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    for (const who of [casey, sam, manager, admin]) {
      const beo = await getBeo(who, event);
      expect(beo.content.event.pointOfContact).toMatchObject({ phone: "2025550100", email: "pat@juniper.example" });
      expect(beo.content.event.venueContacts[0]).toMatchObject({ phone: "2025550111", email: "vic@atrium.example" });
    }
  });

  it("opens for everyone assigned, kitchen staff included, and is 404 for unassigned staff", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    for (const who of [admin, manager, sam, jamie, casey, kit])
      expect((await who.call("GET", `/api/events/${event.id}/beo`)).status).toBe(200);
    expect((await nora.call("GET", `/api/events/${event.id}/beo`)).status).toBe(404);
  });

  it("serves the same content the policy projection gives each role", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const full = await getBeo(admin, event);
    const limited = await getBeo(jamie, event);
    expect({ ...limited.content.event, contactHidden: false, pointOfContact: null, clientContacts: [], venueContacts: [] }).toEqual({
      ...full.content.event,
      pointOfContact: null,
      clientContacts: [],
      venueContacts: [],
    });
    expect(limited.content.summary).toEqual(full.content.summary);
  });
});

describe("the Run of the Show and the Rental Division List", () => {
  const cue = (time: string | null, words: string, owner = ""): RunOfShowRow => ({ id: crypto.randomUUID(), time, cue: words, owner, notes: "" });
  const line = (item: string, change: Partial<RentalLine> = {}): RentalLine =>
    ({ id: crypto.randomUUID(), kind: "line", item, quantity: "12", company: true, client: false, venue: false, notes: "", pullLineId: null, ...change });
  const open = (event: FlowEvent) => sam.send<StructuredBeo>("GET", `/api/events/${event.id}/beo/structured`);
  const save = (event: FlowEvent, opened: StructuredBeo, change: Partial<BeoOptional>) =>
    sam.call("POST", `/api/events/${event.id}/beo/structured/save`, { revision: opened.revision, document: withBeoOptional(opened.context.document, change) });

  it("are on no new BEO, at 40 guests or at 400, and more guests don't add them", async () => {
    const event = await seed();
    for (const guestCount of [40, 400]) {
      const one = await sam.send<FlowEvent>("POST", "/api/events", {
        title: `Dinner for ${guestCount}`, date: later, startTime: "18:00", endTime: "22:00", clientId: event.client!.id, guestCount, assignedSalespersonId: people.sam,
      });
      expect((await created(one)).content, `${guestCount} guests`).toMatchObject({ runOfShow: { enabled: false, rows: [] }, rentalDivision: { enabled: false, rows: [] } });
    }
    await created(event);
    await edit(event, { guestCount: 400 });
    expect((await getBeo(sam, event)).content.runOfShow.enabled).toBe(false);
  });

  it("are saved with the BEO, in the order and with the marks they were given, and change nothing on the pull list", async () => {
    const event = await seed();
    await created(event);
    const pulls = async () => [await db.select().from(schema.pullLists), await db.select().from(schema.pullListLines)];
    const before = await pulls();
    const rows = [cue("18:30", "Doors open", "Casey"), cue(null, "Toasts"), cue("18:00", "Sound check")];
    const rentals: RentalDivisionRow[] = [{ id: crypto.randomUUID(), kind: "heading", item: "Tables" }, line("Round table", { venue: true }), line("Arch", { company: false, pullLineId: crypto.randomUUID() })];
    const opened = await open(event);
    expect((await save(event, opened, { runOfShow: { enabled: true, rows }, rentalDivision: { enabled: true, rows: rentals } })).status).toBe(200);
    expect(beoOptional((await open(event)).context.document)).toMatchObject({ runOfShow: { enabled: true, rows }, rentalDivision: { enabled: true, rows: rentals } });
    expect((await getBeo(jamie, event)).content.runOfShow.rows).toEqual(rows);
    expect(await pulls()).toEqual(before);
    // Someone who had it open before that save can't write over it.
    expect((await save(event, opened, { runOfShow: { enabled: false, rows: [] } })).status).toBe(409);

    // Taken off, their lines go with them.
    expect((await save(event, await open(event), { runOfShow: { enabled: false, rows }, rentalDivision: { enabled: false, rows: rentals } })).status).toBe(200);
    expect(beoOptional((await open(event)).context.document)).toMatchObject({ runOfShow: { enabled: false, rows: [] }, rentalDivision: { enabled: false, rows: [] } });
    expect(await db.select().from(schema.beoRunOfShow)).toEqual([]);
  });

  it("can't be changed by someone who can't edit the event", async () => {
    const event = await seed();
    await created(event);
    const { revision, context } = await open(event);
    for (const who of [jamie, casey])
      expect((await who.call("POST", `/api/events/${event.id}/beo/structured/save`, { revision, document: withBeoOptional(context.document, { runOfShow: { enabled: true, rows: [cue(null, "Toasts")] } }) })).status).toBe(403);
    expect(await db.select().from(schema.beoRunOfShow)).toEqual([]);
  });
});

describe("setup areas and the cleanup checklist", () => {
  it("starts a BEO with the settings template and never changes the template", async () => {
    const event = await seed();
    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(beo.content.setupCleanup.cleanup.map((section) => section.section)).toContain("Kitchen");
    await sam.send("PUT", `/api/events/${event.id}/beo/cleanup`, {
      sections: [{ section: "Kitchen", items: ["Only this"] }],
    });
    const other = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Spring lunch",
      date: later,
      startTime: "12:00",
      endTime: "15:00",
      clientId: event.client!.id,
      guestCount: 40,
      assignedSalespersonId: people.sam,
    });
    const second = await sam.send<BeoView>("POST", `/api/events/${other.id}/beo`, {});
    expect(second.content.setupCleanup.cleanup.find((section) => section.section === "Kitchen")!.items.length).toBeGreaterThan(1);
  });

  it("records who checked an item and when, for anyone who can open the event", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const set = await sam.send<BeoView>("PUT", `/api/events/${event.id}/beo/cleanup`, {
      sections: [{ section: "Load-out", items: ["Strip linens"] }],
    });
    const item = set.content.setupCleanup.cleanup[0].items[0];
    const checked = await jamie.send<BeoView>("PATCH", `/api/events/${event.id}/beo/cleanup/${item.id}`, { checked: true });
    const done = checked.content.setupCleanup.cleanup[0].items[0];
    expect(done.checkedAt).not.toBeNull();
    expect(done.checkedBy).toBeTruthy();
    // Replacing the list keeps the check-off of an unchanged item.
    const again = await sam.send<BeoView>("PUT", `/api/events/${event.id}/beo/cleanup`, {
      sections: [{ section: "Load-out", items: ["Strip linens", "Sweep floor"] }],
    });
    expect(again.content.setupCleanup.cleanup[0].items[0].checkedAt).not.toBeNull();
    expect(again.content.setupCleanup.cleanup[0].items[1].checkedAt).toBeNull();
  });

  it("adds, renames and removes setup areas", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const added = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/areas`, { kind: "setup", name: "Cocktail hour" });
    const area = added.content.setupCleanup.areas.find((a) => a.name === "Cocktail hour")!;
    const renamed = await sam.send<BeoView>("PATCH", `/api/events/${event.id}/beo/areas/${area.id}`, { notes: "Bar left" });
    expect(renamed.content.setupCleanup.areas.find((a) => a.id === area.id)!.notes).toBe("Bar left");
    const removed = await sam.send<BeoView>("DELETE", `/api/events/${event.id}/beo/areas/${area.id}`);
    expect(removed.content.setupCleanup.areas.find((a) => a.id === area.id)).toBeUndefined();
  });
});

describe("layouts and annotations", () => {
  it("stores and returns an annotation scene for a layout area", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const added = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/areas`, { kind: "layout", name: "Ballroom" });
    const area = added.content.layout.areas.find((a) => a.name === "Ballroom")!;
    expect(area.hasScene).toBe(false);
    const saved = await sam.send<BeoView>("PUT", `/api/events/${event.id}/beo/areas/${area.id}/scene`, {
      scene: { elements: [{ id: "a", type: "rectangle" }] },
    });
    expect(saved.content.layout.areas.find((a) => a.id === area.id)!.hasScene).toBe(true);
    const scene = await sam.send<{ scene: { elements: unknown[] } }>("GET", `/api/events/${event.id}/beo/areas/${area.id}/scene`);
    expect(scene.scene.elements).toHaveLength(1);
  });

  it("copies the venue's areas as layout areas without duplicating names", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const first = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/layout/copy`, { from: "venue" }, 200);
    const second = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/layout/copy`, { from: "venue" }, 200);
    expect(second.content.layout.areas.map((a) => a.name).sort()).toEqual(first.content.layout.areas.map((a) => a.name).sort());
  });

  it("copies a past event's layout image to new storage keys, so archiving the source can't remove it", copiesLayoutImages);
});

describe("the captain on the BEO", () => {
  it("has a phone number for whoever may see contact details", async () => {
    const event = await seed();
    await created(event);
    await db.update(schema.events).set({ productionLeadId: people.manager }).where(eq(schema.events.id, event.id));
    const [{ mobile }] = await db.select({ mobile: schema.users.mobile }).from(schema.users).where(eq(schema.users.id, people.manager));
    expect(mobile).not.toBe("");
    expect((await getBeo(sam, event)).content.staff).toMatchObject({ productionLead: "Manager", productionLeadPhone: mobile });
    expect((await getBeo(jamie, event)).content.staff).toMatchObject({ productionLead: "Manager", productionLeadPhone: "" });
  });
});

describe("the BEOs kept on a device", () => {
  const kept = (who: ReturnType<typeof signedInAs>, ...beoIds: string[]) => who.send<OfflineBeos>("POST", "/api/offline-beos", { beoIds }, 200);

  it("carries the latest 100 changes, where the BEO's own page has them all", async () => {
    const event = await seed(soon);
    const beo = await created(event);
    await db.insert(schema.beoChanges).values(Array.from({ length: 103 }, (_, index) => ({
      beoId: beo.id!, eventId: event.id, fieldKey: "guest_count", fieldLabel: "Guests", section: "Event",
      oldValue: String(index), newValue: String(index + 1), createdAt: new Date(Date.UTC(2026, 9, 1, 0, index)),
    })));
    const { changes } = await getBeo(sam, event);
    expect(changes).toHaveLength(103);
    expect(changes.map((change) => change.to)).toEqual(Array.from({ length: 103 }, (_, index) => String(103 - index)));
    const [copy] = (await kept(sam, beo.id!)).beos;
    expect(copy.beo.changes.map((change) => change.to)).toEqual(changes.slice(0, 100).map((change) => change.to));
  });

  it("answers only the BEOs that were asked for, each as opening it shows it", async () => {
    const event = await seed(soon);
    const beo = await created(event);
    const other = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Winter dinner", date: later, startTime: "19:00", endTime: "22:00", clientId: event.client!.id, guestCount: 40, assignedSalespersonId: people.sam,
    });
    const second = await created(other);
    const mine = await kept(sam, second.id!, beo.id!);
    expect(mine.beos.map((one) => one.event.title)).toEqual(["Fall gala", "Winter dinner"]);
    expect((await kept(sam, second.id!)).beos.map((one) => one.beo.id)).toEqual([second.id]);

    // A part-time person's copy carries no contact details, in any part of it.
    const { beos: [copy] } = await kept(jamie, beo.id!);
    expect(copy.beo).toEqual(await getBeo(jamie, event));
    expect(copy.document).toEqual(await jamie.send("GET", `/api/events/${event.id}/beo/structured`));
    expect(copy.document.context.document.beo?.content?.event.contactHidden).toBe(true);
    for (const contact of ["2025550100", "2025550111", "pat@juniper.example", "vic@atrium.example"]) expect(JSON.stringify(copy)).not.toContain(contact);
  });

  it("names the pull lists the person may check lines off", async () => {
    const event = await seed(soon);
    const beo = await created(event);
    const [pull] = await db.insert(schema.pullLists).values({ eventId: event.id }).returning();
    await db.insert(schema.pullListLines).values([
      { pullListId: pull.id, list: "rental", name: "Synthetic Chair", quantity: 80 },
      { pullListId: pull.id, list: "bar", name: "Synthetic Coupe", quantity: 80 },
    ]);
    await db.insert(schema.pullListPullers).values({ pullListId: pull.id, list: "bar", userId: people.casey });
    const checks = async (who: ReturnType<typeof signedInAs>) => (await kept(who, beo.id!)).beos.map((copy) => copy.checks);
    expect(await checks(sam)).toEqual([["rental", "bar", "misc"]]);
    expect(await checks(casey)).toEqual([["bar"]]);
    // Someone who pulls none of them reads them only.
    const { beos: [copy] } = await kept(jamie, beo.id!);
    expect(copy.checks).toEqual([]);
    expect(copy.beo.content.pullTables.map((table) => table.list)).toEqual(["rental", "bar"]);
  });

  it("leaves out a BEO the person may not open, and one that was deleted", async () => {
    const event = await seed(soon);
    const beo = await created(event);
    expect((await kept(nora, beo.id!)).beos).toEqual([]);
    expect((await kept(jamie, beo.id!)).beos).toHaveLength(1);
    await sam.send<DeleteResult>("POST", "/api/deletions/beo", { ids: [beo.id!] }, 200);
    expect((await kept(jamie, beo.id!)).beos).toEqual([]);
    expect((await kept(jamie, crypto.randomUUID())).beos).toEqual([]);
  });

  it("answers the BEO that took the place of one that was replaced", async () => {
    const event = await seed(soon);
    const beo = await created(event);
    const { beoId } = await sam.send<BeoImportResult>("POST", "/api/beos/import", {
      eventId: event.id, replace: true, runOfShow: [], setupDetails: "Eight tables", additionalNotes: "", fileName: "synthetic-beo.docx",
    });
    const { beos: [copy] } = await kept(jamie, beo.id!);
    expect(copy.beo.id).toBe(beoId);
    expect(copy.document.context.document.beo?.content?.setupCleanup.setupDetails).toBe("Eight tables");
  });

  it("is asked for by id, a few at a time", async () => {
    expect((await sam.call("GET", "/api/offline-beos")).status).toBe(404);
    expect((await sam.call("POST", "/api/offline-beos", { beoIds: [] })).status).toBe(400);
    expect((await sam.call("POST", "/api/offline-beos", { beoIds: Array.from({ length: 11 }, () => crypto.randomUUID()) })).status).toBe(400);
  });
});

describe("setup photos on the day", () => {
  const photo = (recordId: string, group: string) => ({
    recordType: "beo_area",
    recordId,
    group,
    fileName: "setup.jpg",
    variants: [
      { name: "thumb", contentType: "image/jpeg", size: 10_000 },
      { name: "display", contentType: "image/jpeg", size: 100_000 },
    ],
  });
  it("lets part-time staff on the event add actual photos but not reference photos", async () => {
    const event = await seed(soon);
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const view = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/areas`, { kind: "setup", name: "Bar" });
    const area = view.content.setupCleanup.areas.find((a) => a.name === "Bar")!;
    await jamie.send("POST", "/api/attachments", photo(area.id, "actual"), 201);
    await jamie.send("POST", "/api/attachments", photo(area.id, "reference"), 403);
    // Someone who can't open the event gets nothing.
    await nora.send("POST", "/api/attachments", photo(area.id, "actual"), 404);
  });

  it("lets an actual photo's uploader change and remove it; anyone else needs Events write", async () => {
    const event = await seed(soon);
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const view = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/areas`, { kind: "setup", name: "Bar" });
    const area = view.content.setupCleanup.areas.find((a) => a.name === "Bar")!;
    const added = async (who: ReturnType<typeof signedInAs>) => {
      const ticket = await who.send<UploadTicket>("POST", "/api/attachments", photo(area.id, "actual"), 201);
      for (const upload of ticket.uploads)
        bucket.set(decodeURIComponent(new URL(upload.url).pathname.replace("/storage/v1/s3/files/", "")), {
          body: new ArrayBuffer(upload.name === "thumb" ? 10_000 : 100_000),
          contentType: "image/jpeg",
        });
      await who.send("POST", `/api/attachments/${ticket.attachment.id}/complete`, undefined, 200);
      return ticket.attachment.id;
    };
    const jamies = await added(jamie);
    const caseys = await added(casey);
    // The uploader renames, reorders and removes their own.
    await jamie.send("PATCH", `/api/attachments/${jamies}`, { caption: "Bar at five" }, 200);
    await jamie.send("PATCH", `/api/attachments/${jamies}`, { sortOrder: 2 }, 200);
    // Staff without Events write can't touch someone else's.
    await jamie.send("PATCH", `/api/attachments/${caseys}`, { caption: "Not mine" }, 403);
    await jamie.send("POST", `/api/attachments/${caseys}/archive`, undefined, 403);
    // Events write manages anyone's.
    await sam.send("PATCH", `/api/attachments/${caseys}`, { caption: "Bar set" }, 200);
    await sam.send("POST", `/api/attachments/${jamies}/archive`, undefined, 200);
    await casey.send("POST", `/api/attachments/${caseys}/archive`, undefined, 200);
  });
});

describe("a lead's BEO link", () => {
  it("lists the BEO of the lead's event, on the lead page and in the Leads table", async () => {
    const event = await seed();
    const lead = { id: await leadOfEvent(db, event.id) };
    expect(await admin.send("GET", `/api/leads/${lead.id}/beos`)).toEqual([]);

    const beo = await created(event);
    expect(await admin.send("GET", `/api/leads/${lead.id}/beos`)).toEqual([{ id: beo.id!, eventId: event.id }]);
    const rows = await admin.send<{ id: string; latestBeo: unknown }[]>("GET", "/api/leads");
    expect(rows.find((row) => row.id === lead.id)?.latestBeo).toEqual({ id: beo.id!, eventId: event.id });
  });
});

describe("the BEOs tab", () => {
  type Row = import("../../../shared/beo-list").BeoListRow;
  const list = (who: ReturnType<typeof signedInAs>, query = "") => who.send<Row[]>("GET", `/api/beos${query}`);

  it("lists each event's BEO with its owner, last editor and saved PDF", async () => {
    const event = await seed();
    expect(await list(admin)).toEqual([]);
    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(await list(admin)).toEqual([
      expect.objectContaining({
        id: beo.id!,
        eventId: event.id,
        eventTitle: "Fall gala",
        guestCount: 80,
        owner: { id: people.sam, name: "Sam" },
        lastEditedBy: { id: people.sam, name: "Sam" },
        pdf: null,
      }),
    ]);
    await renderPdfs();
    expect((await list(admin))[0].pdf).toMatchObject({ documentId: event.id, name: "BEO - Fall gala" });
  });

  it("filters by when and owner", async () => {
    const event = await seed();
    await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    const ids = async (query: string) => (await list(admin, query)).map((row) => row.eventId);
    expect(await ids("?when=upcoming")).toEqual([event.id]);
    expect(await ids("?when=past")).toEqual([]);
    expect(await ids("?when=all")).toEqual([event.id]);
    expect(await ids(`?owner=${people.sam}`)).toEqual([event.id]);
    expect(await ids(`?owner=${people.manager}`)).toEqual([]);
    await db.update(schema.events)
      .set({ startsAt: new Date(Date.now() - 3 * 86_400_000), endsAt: null })
      .where(eq(schema.events.id, event.id));
    expect(await ids("?when=upcoming")).toEqual([]);
    expect(await ids("?when=past")).toEqual([event.id]);
    expect((await admin.call("GET", "/api/beos?when=soon")).status).toBe(400);
  });

  it("lists 500 at most and says when it left some out: of all of them the oldest", async () => {
    // "Party 1" is the oldest.
    await db.execute(sql`with made as (
        insert into events (title, starts_at) select 'Party ' || n, now() + (n - 251) * interval '1 day' from generate_series(1, 501) n returning id)
      insert into beos (event_id) select id from made`);
    const listed = async (when: string) => {
      const response = await admin.call("GET", `/api/beos?when=${when}`);
      const rows = (await response.json()) as BeoListRow[];
      return [rows.length, rows[0].eventTitle, rows.at(-1)!.eventTitle, response.headers.get("X-Has-More")];
    };
    expect(await listed("all")).toEqual([500, "Party 2", "Party 501", "true"]);
    await db.execute(sql`update beos set archived_at = now() where event_id = (select id from events where title = 'Party 1')`);
    expect(await listed("all")).toEqual([500, "Party 2", "Party 501", "false"]);
  });

  it("shows only the BEOs of events the person may open", async () => {
    const event = await seed();
    await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect((await list(jamie)).map((row) => row.eventId)).toEqual([event.id]);
    expect(await list(nora)).toEqual([]);
  });
});

describe("deleting BEOs from the BEOs tab", () => {
  const listed = async () => (await sam.send<BeoListRow[]>("GET", "/api/beos?when=all")).map((row) => row.id);

  it("deletes a BEO with its PDF, and Undo brings both back with its log", async () => {
    const event = await seed();
    const beo = await created(event);
    await edit(event, { dressCode: "Cocktail" });
    await renderPdfs();
    const ids = [beo.id!];

    const result = await sam.send<DeleteResult>("POST", "/api/deletions/beo", { ids }, 200);
    expect(result).toEqual({ deleted: ids, skipped: [] });
    expect(await listed()).toEqual([]);
    expect((await getBeo(sam, event))).toMatchObject({ exists: false });
    expect((await beoFiles(event.id))[0].archivedAt).not.toBeNull();

    // What changes on the event meanwhile is on its log once it is back.
    await edit(event, { guestCount: 95 });
    expect(await sam.send("POST", "/api/deletions/beo/restore", { ids }, 200)).toEqual({ restored: ids });
    expect(await listed()).toEqual(ids);
    const back = await getBeo(sam, event);
    expect(back.changes.map((change) => change.fieldKey)).toEqual(expect.arrayContaining(["dress_code", "guest_count"]));
    expect((await beoFiles(event.id))[0].archivedAt).toBeNull();
  });

  it("refuses to restore a BEO while the event has another, unless the two are swapped", async () => {
    const event = await seed();
    const first = await created(event);
    await write(event, { additionalNotes: "The first one" });
    await sam.send<DeleteResult>("POST", "/api/deletions/beo", { ids: [first.id] }, 200);
    const second = await created(event);
    expect(second.id).not.toBe(first.id);
    expect(second.content.notes.additionalNotes).toBe("");

    const refused = await sam.call("POST", "/api/deletions/beo/restore", { ids: [first.id] });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "BEO_EXISTS", message: expect.stringContaining("already has a BEO") } });
    expect(await liveBeos(event.id)).toEqual([{ id: second.id }]);

    expect(await sam.send("POST", "/api/deletions/beo/restore", { ids: [first.id], swap: true }, 200)).toEqual({ restored: [first.id] });
    expect(await liveBeos(event.id)).toEqual([{ id: first.id }]);
    expect((await getBeo(sam, event)).content.notes.additionalNotes).toBe("The first one");
    expect(await deletedBeos()).toEqual([second.id]);
    // And back again.
    await sam.send("POST", "/api/deletions/beo/restore", { ids: [second.id], swap: true }, 200);
    expect(await liveBeos(event.id)).toEqual([{ id: second.id }]);
    expect(await deletedBeos()).toEqual([first.id]);
  });

  it("is refused to people who can't edit events", async () => {
    const event = await seed();
    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect((await jamie.call("POST", "/api/deletions/beo", { ids: [beo.id] })).status).toBe(403);
    await sam.send<DeleteResult>("POST", "/api/deletions/beo", { ids: [beo.id] }, 200);
    for (const who of [jamie, casey, kit])
      expect((await who.call("POST", "/api/deletions/beo/restore", { ids: [beo.id], swap: true })).status).toBe(403);
  });
});

// The New event, New proposal and New BEO buttons reuse these
// create APIs, which refuse a role without the permission.
describe("creating from the list pages needs the permission", () => {
  it("refuses events, lead events, proposals and BEOs for staff", async () => {
    const event = await seed();
    const someLead = "c1500000-0000-4000-8000-0000000003a6";
    expect((await casey.call("POST", "/api/events", { title: "Walk-in", date: later, startTime: "12:00", clientId: event.client!.id })).status).toBe(403);
    // A lead has no separate events to add.
    expect((await casey.call("POST", `/api/leads/${someLead}/events`, { title: "Walk-in", date: later, startTime: "12:00" })).status).toBe(404);
    expect((await casey.call("POST", "/api/proposals", { eventId: event.id, title: "Proposal" })).status).toBe(403);
    expect((await casey.call("POST", `/api/events/${event.id}/beo`, {})).status).toBe(403);
    expect(await db.select().from(schema.proposals)).toHaveLength(0);
  });
});

// Generate BEO from a proposal whose lead has its event, through the real API:
// the confirmed mapping first, the mapping applied to the event's records, the
// source shown, and one BEO whoever presses: an existing one is never replaced.
describe("generating the BEO from a proposal", () => {
  async function proposalFor(event: FlowEvent, reviewed = true) {
    const [proposal] = await db.insert(schema.proposals)
      .values({ leadId: await leadOfEvent(db, event.id), clientId: event.client!.id, title: "Gala proposal", assignedSalespersonId: people.sam }).returning();
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id, number: 2, status: "ready", completedAt: new Date(),
      docx: { key: `proposal/${proposal.id}/v2.docx`, fileName: "Gala v2.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 },
    }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
    if (!reviewed) return proposal;
    const [dish] = await db.insert(schema.recipes).values({ name: `Braised short rib ${proposal.id.slice(0, 8)}`, category: "Mains" }).returning();
    await sam.send("PUT", `/api/proposals/${proposal.id}/mapping`, {
      versionId: version.id,
      totalCents: 1_250_000,
      fields: { guestCount: { value: "120", sourceBlockId: null }, address: { value: "9 Harbor Rd", sourceBlockId: null } },
      lines: [{ id: "menu-1", kind: "menu", section: "Mains", name: "Short rib", catalogId: dish.id }],
      staffing: [{ position: "Bartender", count: 2, sourceBlockId: null }],
      timeline: [
        { value: "6:00 PM - Guests arrive", sourceBlockId: "t1" },
        { value: "7:30 PM - Dinner served", sourceBlockId: "t2" },
        { value: "Toasts when the couple is ready", sourceBlockId: "t3" },
      ],
    }, 200);
    return proposal;
  }
  const generate = (proposalId: string, status = 200) =>
    sam.send<BeoView>("POST", `/api/proposals/${proposalId}/beo`, {}, status);

  it("refuses while the lead has no event, and for people who can't edit events", async () => {
    const event = await seed();
    const [lead] = await db.insert(schema.leads).values({ name: "Synthetic caller", source: "Phone", channel: "manual", status: "negotiation", assignedSalespersonId: people.sam }).returning();
    const [early] = await db.insert(schema.proposals).values({ leadId: lead.id, title: "Early proposal", assignedSalespersonId: people.sam }).returning();
    const response = await sam.call("POST", `/api/proposals/${early.id}/beo`, {});
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("NO_EVENT");
    const closing = await proposalFor(event);
    expect((await casey.call("POST", `/api/proposals/${closing.id}/beo`, {})).status).toBe(403);
    expect(await db.select().from(schema.beos)).toHaveLength(0);
  });

  it("asks for the reviewed mapping first", async () => {
    const event = await seed();
    const proposal = await proposalFor(event, false);
    const response = await sam.call("POST", `/api/proposals/${proposal.id}/beo`, {});
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("MAPPING_REQUIRED");
    expect(await db.select().from(schema.beos)).toHaveLength(0);
  });

  it("creates the BEO from the mapping, shows the source, and refuses to make it again", async () => {
    const event = await seed();
    const proposal = await proposalFor(event);
    const beo = await generate(proposal.id);
    expect(beo).toMatchObject({ exists: true, source: { proposalId: proposal.id, title: "Gala proposal", version: 2 } });
    expect(beo.content.summary.guestCount).toBe(120);
    expect(beo.content.event.address).toBe("9 Harbor Rd");
    expect(beo.content.foodSetup.courses.flatMap((course) => course.lines.map((line) => line.name))).toEqual([expect.stringContaining("Braised short rib")]);
    expect(beo.content.staff.shifts.flatMap((shift) => shift.slots).filter((slot) => slot.label.includes("Bartender"))).toHaveLength(2);
    const entries = () => db.select().from(schema.eventTimelineEntries).where(eq(schema.eventTimelineEntries.eventId, event.id));
    expect((await entries()).map((row) => row.activity).sort()).toEqual(["Dinner served", "Guests arrive"]);

    // The event's lead has the mapping's guests and address too.
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, proposal.leadId));
    expect(lead).toMatchObject({ guestCount: 120, location: "9 Harbor Rd" });

    const again = await sam.call("POST", `/api/proposals/${proposal.id}/beo`, {});
    expect(again.status).toBe(409);
    expect(await again.text()).toContain("BEO_EXISTS");
    expect(await entries()).toHaveLength(2);
    expect(await db.select().from(schema.kitchenMenuLines)).toHaveLength(1);
    expect(await db.select().from(schema.beos)).toHaveLength(1);
    // A reader without proposals sees no source.
    expect((await getBeo(jamie, event)).source).toBeNull();
  });

  it("makes one BEO when two people press at the same moment", async () => {
    const event = await seed();
    const proposal = await proposalFor(event);
    const pool = postgres(url, { max: 2 });
    try {
      const racing = drizzle(pool, { schema });
      const press = () => generateBeoFromProposal(racing, { userId: people.sam, role: "admin" }, proposal.id);
      const pressed = await Promise.allSettled([press(), press()]);
      expect(pressed.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(pressed.find((one) => one.status === "rejected")).toMatchObject({ reason: { code: "BEO_EXISTS" } });
    } finally {
      await pool.end();
    }
    expect(await db.select().from(schema.beos)).toHaveLength(1);
  });

  it("leaves the BEO an event already has as it was, and the proposals list stops offering one", async () => {
    const event = await seed();
    const proposal = await proposalFor(event);
    const offered = async () => (await sam.send<ProposalLibraryFile[]>("GET", "/api/proposals/files")).find((row) => row.proposalId === proposal.id)?.mayGenerateBeo;
    expect(await offered()).toBe(true);
    const before = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(await offered()).toBe(false);
    expect((await sam.call("POST", `/api/proposals/${proposal.id}/beo`, {})).status).toBe(409);
    const after = await getBeo(sam, event);
    expect(after.id).toBe(before.id);
    expect(after.source).toEqual(before.source);
    expect(after.content.summary.guestCount).toBe(before.content.summary.guestCount);
  });
});

// Import BEO saves the reviewed values to the event's BEO (
// BEO-only), creating the BEO, or the event, when missing. An event has one BEO:
// importing for one that has a BEO takes the choice to replace it.
describe("importing a BEO from a file", () => {
  const values = {
    runOfShow: [
      { time: "17:00", cue: "Guests arrive", owner: "", notes: "Welcome drinks" },
      { time: "18:30", cue: "Toasts", owner: "", notes: "" },
    ],
    setupDetails: "Centerpieces - 8 tables, 1 per",
    additionalNotes: "Menu\nInvented roast\n\nNot recognized\nPost event: team unloads the truck",
    fileName: "synthetic-beo.docx",
  };
  type Result = BeoImportResult;

  it("creates the event's BEO with the schedule as run of show and the rest as notes", async () => {
    const event = await seed();
    const result = await sam.send<Result>("POST", "/api/beos/import", { eventId: event.id, ...values });
    expect(result).toMatchObject({ eventId: event.id, replaced: null });
    const beo = await getBeo(sam, event);
    expect(beo.id).toBe(result.beoId);
    expect(beo.content.runOfShow.enabled).toBe(true);
    expect(beo.content.runOfShow.rows.map((row) => [row.time, row.cue])).toEqual([["17:00", "Guests arrive"], ["18:30", "Toasts"]]);
    expect(beo.content.setupCleanup.setupDetails).toBe(values.setupDetails);
    expect(beo.content.notes.additionalNotes).toContain("Not recognized\nPost event: team unloads the truck");
    // The event's own records stay as they were.
    expect(await db.select().from(schema.eventTimelineEntries).where(eq(schema.eventTimelineEntries.eventId, event.id))).toHaveLength(0);
    const [audit] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "beo"), eq(schema.auditLog.entityId, result.beoId)));
    expect(audit.changes).toMatchObject({ importedFrom: { after: "synthetic-beo.docx" }, runOfShowRows: { after: 2 } });
    // What was imported is how it starts, not a change to it.
    expect(beo.changes).toEqual([]);
  });

  it("refuses an event that has a BEO unless the import replaces it, naming the one it would replace", async () => {
    const event = await seed();
    const before = await created(event);
    const refused = await sam.call("POST", "/api/beos/import", { eventId: event.id, ...values });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: "BEO_EXISTS", message: expect.stringContaining("BEO: Fall gala") } });
    expect((await getBeo(sam, event))).toMatchObject({ id: before.id, content: { notes: { additionalNotes: "" } } });
    expect(await db.select().from(schema.beos)).toHaveLength(1);

    const result = await sam.send<Result>("POST", "/api/beos/import", { eventId: event.id, replace: true, ...values });
    expect(result.replaced).toEqual({ id: before.id, name: "BEO: Fall gala" });
    expect(await liveBeos(event.id)).toEqual([{ id: result.beoId }]);
    expect(await deletedBeos()).toEqual([before.id]);
    expect((await getBeo(sam, event)).content.setupCleanup.setupDetails).toBe(values.setupDetails);
    // Someone who can't edit events can't replace it either.
    for (const who of [jamie, casey, kit])
      expect((await who.call("POST", "/api/beos/import", { eventId: event.id, replace: true, ...values })).status).toBe(403);
  });

  it("leaves the old BEO live when the new one can't be made", async () => {
    const event = await seed();
    const before = await created(event);
    const [stored] = await db.select().from(schema.beos).where(eq(schema.beos.id, before.id!));
    // Fails once the old one has moved and the new one is there: its notes can't be stored.
    await expect(importBeo(db, { userId: people.sam, role: "salesperson", employmentType: "full_time" }, {
      ...values, eventId: event.id, replace: true, additionalNotes: null as never,
    })).rejects.toThrow();
    expect(await db.select().from(schema.beos)).toEqual([stored]);
    expect(await deletedBeos()).toEqual([]);
  });

  it("never leaves an event with none or two live BEOs when requests arrive together", async () => {
    const pool = postgres(url, { max: 6 });
    try {
      const parallel = drizzle(pool, { schema });
      const together = signedInAs("sam", (_env, run) => run(parallel));
      const importing = (event: FlowEvent, body: Record<string, unknown> = {}) => together.call("POST", "/api/beos/import", { eventId: event.id, ...values, ...body });
      const statuses = async (calls: (Response | Promise<Response>)[]) => (await Promise.all(calls.map(async (call) => call))).map((response) => response.status).sort();

      // Two imports for an event without a BEO: one makes it, the other is refused.
      const event = await seed();
      expect(await statuses([importing(event), importing(event)])).toEqual([201, 409]);
      const [first] = await liveBeos(event.id);
      expect(await liveBeos(event.id)).toHaveLength(1);

      // Two that replace: each takes the place of the one before it.
      expect(await statuses([importing(event, { replace: true }), importing(event, { replace: true })])).toEqual([201, 201]);
      expect(await liveBeos(event.id)).toHaveLength(1);
      expect(await deletedBeos()).toHaveLength(2);

      // A swap back to the first one while another import replaces.
      expect(await statuses([
        importing(event, { replace: true }),
        together.call("POST", "/api/deletions/beo/restore", { ids: [first.id], swap: true }),
      ])).toEqual([200, 201]);
      expect(await liveBeos(event.id)).toHaveLength(1);

      // An import and New BEO for an event without one.
      const other = await sam.send<FlowEvent>("POST", "/api/events", {
        title: "Spring lunch", date: later, startTime: "12:00", endTime: "15:00", clientId: event.client!.id, guestCount: 40, assignedSalespersonId: people.sam,
      });
      const [made, imported] = await Promise.all([together.call("POST", `/api/events/${other.id}/beo`, {}), importing(other)]);
      expect(made.status).toBe(201);
      expect([201, 409]).toContain(imported.status);
      expect(await liveBeos(other.id)).toHaveLength(1);
    } finally {
      await pool.end();
    }
  });

  it("creates the event from the file when asked, and refuses people who can't edit events", async () => {
    const result = await sam.send<Result>("POST", "/api/beos/import", {
      newEvent: { title: "Sample Harbor Reunion", date: later, startTime: "17:00", guestCount: 64, address: "12 Example Lane" },
      ...values,
    });
    expect(result.replaced).toBeNull();
    const event = await sam.send<FlowEvent>("GET", `/api/events/${result.eventId}`);
    expect(event).toMatchObject({ title: "Sample Harbor Reunion", date: later, startTime: "17:00", guestCount: 64, address: "12 Example Lane", status: "preparation" });
    expect((await getBeo(sam, event)).content.runOfShow.rows).toHaveLength(2);
    expect((await casey.call("POST", "/api/beos/import", { newEvent: { title: "X", date: later, startTime: "17:00" }, ...values })).status).toBe(403);
    expect((await sam.call("POST", "/api/beos/import", { fileName: "beo.docx" })).status).toBe(400);
  });
});

// The bulk file import creates the record a file is for: a BEO's at
// Confirmed, a proposal's new lead at its stage, each with the client read
// from the file linked when one contact matches its email or phone, else made.
describe("creating the record a file is for", () => {
  const values = { runOfShow: [], setupDetails: "", additionalNotes: "Menu\nInvented roast", fileName: "synthetic-beo.pdf" };
  type Result = BeoImportResult;
  type Imported = { leadId: string; clientId: string | null; linked: boolean };
  const client = async (name: string, email: string, phone = "") => {
    const [row] = await db.insert(schema.clients).values({ name, kind: "person" }).returning();
    await db.insert(schema.clientContacts).values({ clientId: row.id, name, role: "primary_poc", email, phone, phoneDigits: phone.replace(/\D/g, "") });
    return row;
  };

  it("creates a BEO's event as Confirmed with a new client from the file", async () => {
    const result = await sam.send<Result>("POST", "/api/beos/import", {
      newEvent: { title: "Sample Cedar Anniversary", date: later, startTime: "15:00", endTime: "21:00", guestCount: 65, address: "88 Example Pier",
        status: "preparation", client: { name: "Cedar Sample Family", email: "cedar@example.test" } },
      ...values,
    });
    const event = await sam.send<FlowEvent>("GET", `/api/events/${result.eventId}`);
    expect(event).toMatchObject({ status: "preparation", guestCount: 65, endTime: "21:00" });
    const [made] = await db.select().from(schema.clients).where(eq(schema.clients.id, event.client!.id));
    expect(made.name).toBe("Cedar Sample Family");
    expect(await db.select().from(schema.beos).where(eq(schema.beos.eventId, result.eventId))).toHaveLength(1);
  });

  it("links a new lead to the client whose contact has the file's email, and needs a title and date", async () => {
    const existing = await client("Testwell Household", "morgan@example.test");
    const result = await engineer.send<Imported>("POST", "/api/imports/leads", {
      title: "Sample Winter Holiday Party", date: later, startTime: "19:00", endTime: "23:00", guestCount: 45,
      address: "250 Sample Boulevard", eventType: "Holiday Party", status: "closed",
      client: { name: "Morgan Testwell", phone: "555-010-0147", email: "MORGAN@example.test" },
    }, 201);
    expect(result).toMatchObject({ clientId: existing.id, linked: true });
    const lead = await admin.send<Lead>("GET", `/api/leads/${result.leadId}`);
    expect(lead).toMatchObject({ eventName: "Sample Winter Holiday Party", status: "closed", guestCount: 45, eventType: "Holiday Party", clientId: existing.id });
    // Imported at Closed, the lead has its event, Confirmed, with the same client.
    const event = await admin.send<FlowEvent>("GET", `/api/events/${lead.event!.id}`);
    expect(event).toMatchObject({ title: "Sample Winter Holiday Party", status: "preparation", guestCount: 45, startTime: "19:00" });
    expect(event.client?.id).toBe(existing.id);
    expect(await db.select().from(schema.clients)).toHaveLength(1);
    expect((await engineer.call("POST", "/api/imports/leads", { title: "Sample", status: "closed" })).status).toBe(400);
    for (const other of [admin, manager, sam])
      expect((await other.call("POST", "/api/imports/leads", { title: "Sample", date: later, status: "closed" })).status).toBe(403);
  });

  it("makes the client when nothing matches, and no event for a lead imported before Closing", async () => {
    const result = await engineer.send<Imported>("POST", "/api/imports/leads", {
      title: "Sample Spring Shower", date: later, status: "p_creation", client: { name: "Riley Example", phone: "555-010-0199" },
    }, 201);
    expect(result.linked).toBe(false);
    const lead = await admin.send<Lead>("GET", `/api/leads/${result.leadId}`);
    expect(lead).toMatchObject({ status: "p_creation", event: null, clientId: result.clientId });
    const [made] = await db.select().from(schema.clients).where(eq(schema.clients.id, result.clientId!));
    expect(made.name).toBe("Riley Example");
    expect(await db.select().from(schema.events)).toHaveLength(0);
  });
});

// FILES is the Supabase Storage backend; the
// BEO's PDF and a copied layout's images go through it unchanged.
describe("on Supabase Storage", () => {
  const original = { ...env.FILES };
  beforeAll(() => {
    const s3 = fakeS3(mapStore(bucket), { bucket: "files", basePath: "/storage/v1/s3" });
    Object.assign(env.FILES, supabaseFiles({ endpoint: "https://project.storage.supabase.co/storage/v1/s3",
      region: "us-east-1", bucket: "files", accessKeyId: "id", secretAccessKey: "secret" }, s3.fetch));
  });
  afterAll(() => {
    Object.assign(env.FILES, original);
  });

  it("stores the BEO's PDF", async () => {
    const event = await seed();
    const beo = await created(event);
    await renderPdfs();
    const [pdf] = await beoFiles(event.id);
    expect(pdf.variants[0].key).toMatch(new RegExp(`^beo/${event.id}/${beo.id}/[0-9a-f-]+\\.pdf$`));
    const stored = bucket.get(pdf.variants[0].key)!;
    expect(stored.contentType).toBe("application/pdf");
    expect(new TextDecoder().decode(stored.body.slice(0, 5))).toBe("%PDF-");
  });

  it("copies a past event's layout images", copiesLayoutImages);
});

// Layout images are copied; also run against Supabase Storage.
async function copiesLayoutImages() {
  const past = await seed();
  const [{ venueId }] = await db.select({ venueId: schema.events.venueId }).from(schema.events).where(eq(schema.events.id, past.id));
  await sam.send("POST", `/api/events/${past.id}/beo`, {});
  const pastView = await sam.send<BeoView>("POST", `/api/events/${past.id}/beo/areas`, { kind: "layout", name: "Ballroom" });
  const source = pastView.content.layout.areas.find((a) => a.name === "Ballroom")!;
  const keys = { image: `beo_area/${source.id}/img/original.png`, annotated: `beo_area/${source.id}/ann/display.png` };
  bucket.set(keys.image, { body: new Uint8Array([1, 2, 3]).buffer, contentType: "image/png" });
  bucket.set(keys.annotated, { body: new Uint8Array([4, 5]).buffer, contentType: "image/png" });
  await db.insert(schema.attachments).values([
    { recordType: "beo_area", recordId: source.id, group: "image", fileName: "plan.png", status: "ready",
      variants: [{ name: "original", key: keys.image, contentType: "image/png", size: 3 }] },
    { recordType: "beo_area", recordId: source.id, group: "annotated", fileName: "plan-annotated.png", status: "ready",
      variants: [{ name: "display", key: keys.annotated, contentType: "image/png", size: 2 }] },
    // Not copied: a setup photo and an archived image.
    { recordType: "beo_area", recordId: source.id, group: "reference", fileName: "other.png", status: "ready",
      variants: [{ name: "original", key: "beo_area/other.png", contentType: "image/png", size: 1 }] },
    { recordType: "beo_area", recordId: source.id, group: "image", fileName: "old.png", status: "ready", archivedAt: new Date(),
      variants: [{ name: "original", key: "beo_area/old.png", contentType: "image/png", size: 1 }] },
  ]);
  const next = await sam.send<FlowEvent>("POST", "/api/events", {
    title: "Winter gala",
    date: later,
    startTime: "18:00",
    endTime: "23:00",
    clientId: past.client!.id,
    pocContactId: past.pocContactId,
    guestCount: 40,
    assignedSalespersonId: people.sam,
  });
  await db.update(schema.events).set({ venueId }).where(eq(schema.events.id, next.id));
  await sam.send("POST", `/api/events/${next.id}/beo`, {});
  const copied = await sam.send<BeoView>(
    "POST",
    `/api/events/${next.id}/beo/layout/copy`,
    { from: "event", eventId: past.id },
    200,
  );
  const target = copied.content.layout.areas.find((a) => a.name === "Ballroom")!;
  expect(target.id).not.toBe(source.id);
  const rows = await db.select().from(schema.attachments).where(eq(schema.attachments.recordId, target.id));
  expect(rows.map((row) => row.group).sort()).toEqual(["annotated", "image"]);
  const newKeys = rows.flatMap((row) => row.variants.map((variant) => variant.key));
  expect(newKeys.every((key) => key.startsWith(`beo_area/${target.id}/`))).toBe(true);
  expect(newKeys).not.toContain(keys.image);
  expect(rows.every((row) => row.status === "ready")).toBe(true);
  const image = rows.find((row) => row.group === "image")!;
  expect(new Uint8Array(bucket.get(image.variants[0].key)!.body)).toEqual(new Uint8Array([1, 2, 3]));
  // Removing the source's objects (as archiving does) leaves the copy intact.
  bucket.delete(keys.image);
  expect(bucket.has(image.variants[0].key)).toBe(true);
}
