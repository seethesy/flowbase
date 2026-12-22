import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { ApprovalRequest } from "../../../shared/approvals";
import type { UploadTicket } from "../../../shared/attachments";
import type { BeoView, OfflineBeos } from "../../../shared/beo";
import type { BeoListRow } from "../../../shared/beo-list";
import type { DeleteResult } from "../../../shared/deletions";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { EventRoster } from "../../../shared/event-staff";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs } from "../../../worker/jobs/queue";
import { supabaseFiles } from "../../../worker/attachments/s3";
import { fakeS3, mapStore } from "../../worker/fake-s3";
import { leadOfEvent } from "../lead-of-event";
import { countingDb } from "../counting-db";
import { offlineBeos } from "../../../worker/records/beo/beo";
import { generateBeoFromProposal } from "../../../worker/records/beo/beo-from-proposal";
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
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["manager", "sales_manager", "full_time"],
  ["sam", "salesperson", "full_time"],
  ["jamie", "staff", "part_time"],
  ["casey", "staff", "full_time"],
  ["kit", "kitchen_staff", "part_time"],
  ["nora", "staff", "part_time"],
];
const signedInAs = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({
    withDb,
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

const tables = sql`truncate table marketing_orders, deletions, pull_list_lines, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, sms_outbox, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, notifications, notification_preferences, approval_requests, settings, event_staff_slots, event_shifts, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, ingest_receipts, jobs, users cascade`;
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
      smsConsentAt: name === "jamie" ? new Date() : null,
    })),
  );
  // SMS is opt-in per type; consent still decides who can be texted.
  await db.insert(schema.notificationPreferences).values(
    directory.map(([name]) => ({
      userId: people[name],
      type: "beo_changed" as const,
      email: false,
      sms: true,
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
const notificationsOf = (who: keyof typeof people) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, people[who]), eq(schema.notifications.type, "beo_changed")));

// Tomorrow evening, always inside the next 48 hours; and a date well past them.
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
const approved = async (event: FlowEvent) => {
  await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
  return manager.send<BeoView>("POST", `/api/events/${event.id}/beo/approve`, {}, 200);
};

describe("generating the BEO", () => {
  it("starts as working on, with the ten sections' data and open or TBD items marked", async () => {
    const event = await seed();
    const [dish] = await db.insert(schema.recipes).values({ name: "Short rib", category: "Mains" }).returning();
    await sam.send("POST", `/api/events/${event.id}/kitchen-menu/lines`, { recipeId: dish.id, course: "Mains" });
    const preview = await getBeo(sam, event);
    expect(preview).toMatchObject({ exists: false, status: null });
    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(beo).toMatchObject({ exists: true, status: "working_on" });
    expect(Object.keys(beo.content)).toEqual([
      "header",
      "event",
      "summary",
      "foodSetup",
      "staff",
      "timeline",
      "equipment",
      "runOfShow",
      "layout",
      "setupCleanup",
      "notes",
      // The pull list by storage location.
      "pullLists",
      // The Drinks card's packages and items (null while not in use).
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

describe("approval and changes after approval", () => {
  it("is approved by the Sales Manager through the approvals queue and emits beo.approved", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    const asked = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/request-approval`, {}, 200);
    expect(asked.status).toBe("pending_approval");
    const queue = await manager.send<ApprovalRequest[]>("GET", "/api/approvals?queue=true");
    const request = queue.find((row) => row.subjectType === "beo")!;
    expect(request.canDecide).toBe(true);
    // The salesperson cannot approve their own BEO.
    expect((await sam.call("POST", `/api/events/${event.id}/beo/approve`, {})).status).toBe(403);
    await manager.send("POST", `/api/approvals/${request.id}/approve`, {}, 200);
    const beo = await getBeo(sam, event);
    expect(beo).toMatchObject({ status: "approved" });
    expect(beo.approvedBy?.name).toBe("Manager");
    const emitted = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:beo.approved"));
    expect(emitted).toHaveLength(1);
  });

  it("lets the Sales Manager approve directly without asking anyone", async () => {
    const event = await seed();
    const beo = await approved(event);
    expect(beo.status).toBe("approved");
    expect(await db.select().from(schema.approvalRequests)).toHaveLength(1);
    await drain();
    // No approver was told about a request that was decided in the same breath.
    expect(
      await db.select().from(schema.notifications).where(eq(schema.notifications.type, "approval_requested")),
    ).toHaveLength(0);
  });

  it("a dress code change keeps it approved, marks the field and notifies assigned staff", async () => {
    const event = await seed();
    await approved(event);
    await edit(event, { dressCode: "Cocktail" });
    const beo = await getBeo(sam, event);
    expect(beo.status).toBe("approved");
    expect(beo.changedFields.map((field) => field.key)).toEqual(["dress_code"]);
    expect(beo.changes[0]).toMatchObject({
      fieldKey: "dress_code",
      from: "Black tie",
      to: "Cocktail",
      changedBy: { id: people.sam },
      marked: true,
    });
    expect(beo.changes[0].changedAt).toBeTruthy();
    await drain();
    expect(await notificationsOf("jamie")).toHaveLength(1);
    expect(await notificationsOf("casey")).toHaveLength(1);
    expect(await notificationsOf("kit")).toHaveLength(1);
    expect(await notificationsOf("nora")).toHaveLength(0);
    expect(await notificationsOf("sam")).toHaveLength(0);
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:beo.changed_after_approval"))).toHaveLength(1);
  });

  it("a guest count change sends it back to working on until the next approval", async () => {
    const event = await seed();
    await approved(event);
    await edit(event, { guestCount: 120 });
    let beo = await getBeo(sam, event);
    expect(beo.status).toBe("working_on");
    expect(beo.changedFields.map((field) => field.key)).toContain("guest_count");
    await drain();
    expect(await notificationsOf("jamie")).toHaveLength(1);
    // Approving again clears the marks and keeps the log.
    beo = await manager.send<BeoView>("POST", `/api/events/${event.id}/beo/approve`, {}, 200);
    expect(beo.status).toBe("approved");
    expect(beo.changedFields).toEqual([]);
    expect(beo.changes.map((change) => change.fieldKey)).toContain("guest_count");
    await drain();
    const versions = await db.select().from(schema.attachments)
      .where(and(eq(schema.attachments.documentId, event.id), eq(schema.attachments.docType, "beo")));
    expect(versions.map((row) => row.versionNumber).sort()).toEqual([1, 2]);
    expect(versions.every((row) => row.protected && row.status === "ready")).toBe(true);
    for (const version of versions) {
      const object = bucket.get(version.variants[0].key);
      expect(object?.contentType).toBe("application/pdf");
      expect(new TextDecoder().decode(object?.body.slice(0, 5))).toBe("%PDF-");
    }
  });

  it("does not log edits made before the first approval", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    await edit(event, { dressCode: "Cocktail" });
    const beo = await getBeo(sam, event);
    expect(beo.changes).toEqual([]);
    await drain();
    expect(await notificationsOf("jamie")).toHaveLength(0);
  });

  it("logs edits to the BEO's own notes and tells staff", async () => {
    const event = await seed();
    await approved(event);
    await sam.send("PUT", `/api/events/${event.id}/beo/cleanup`, {
      sections: [{ section: "Load-out", items: ["Strip linens", "Sweep floor"] }],
    });
    const beo = await sam.send<BeoView>(
      "PATCH",
      `/api/events/${event.id}/beo`,
      { additionalNotes: "Loading dock closes at 5." },
      200,
    );
    expect(beo.status).toBe("approved");
    expect(beo.changes.map((change) => change.fieldKey).sort()).toEqual(["additional_notes", "cleanup_checklist"]);
  });

  it("queues an SMS for opted-in staff when the change is within 48 hours", async () => {
    const event = await seed(soon);
    await approved(event);
    await edit(event, { dressCode: "Cocktail" });
    await drain();
    const texts = await db.select().from(schema.smsOutbox);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ userId: people.jamie, status: "recorded", provider: "stub" });
    expect(texts[0].body).toContain("BEO changed");
  });

  it("texts each opted-in recipient once, Admins included, and never twice for one change", async () => {
    await db.update(schema.users).set({ smsConsentAt: new Date() }).where(eq(schema.users.id, people.admin));
    const event = await seed(soon);
    await approved(event);
    await edit(event, { dressCode: "Cocktail" });
    await drain();
    await drain();
    const texts = await db.select().from(schema.smsOutbox);
    expect(texts.map((text) => text.userId).sort()).toEqual([people.admin, people.jamie].sort());
    expect(await notificationsOf("admin")).toHaveLength(1);
  });

  it("a person without consent gets no SMS row, only the in-app notice", async () => {
    await db.update(schema.users).set({ smsConsentAt: null }).where(eq(schema.users.id, people.jamie));
    const event = await seed(soon);
    await approved(event);
    await edit(event, { dressCode: "Cocktail" });
    await drain();
    expect(await db.select().from(schema.smsOutbox)).toHaveLength(0);
    expect(await notificationsOf("jamie")).toHaveLength(1);
  });

  it("the monthly cap falls back to email instead of a second SMS", async () => {
    await db.insert(schema.settings).values({ key: "defaults", value: { monthlySmsCap: 1 } });
    await db.update(schema.users).set({ smsConsentAt: new Date() }).where(eq(schema.users.id, people.admin));
    const event = await seed(soon);
    await approved(event);
    await edit(event, { dressCode: "Cocktail" });
    await drain();
    expect(await db.select().from(schema.smsOutbox)).toHaveLength(1);
    const alerts = (await db.select().from(schema.notifications)).filter(
      (row) => row.title === "Monthly SMS cap reached",
    );
    expect(alerts).toHaveLength(1);
  });

  it("sends no SMS when the event is further away", async () => {
    const event = await seed(later);
    await approved(event);
    await edit(event, { dressCode: "Cocktail" });
    await drain();
    expect(await db.select().from(schema.smsOutbox)).toHaveLength(0);
    expect(await notificationsOf("jamie")).toHaveLength(1);
  });

  it("is rejected back to working on with a reason", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    await sam.send("POST", `/api/events/${event.id}/beo/request-approval`, {}, 200);
    const [request] = await manager.send<ApprovalRequest[]>("GET", "/api/approvals?queue=true");
    await manager.send("POST", `/api/approvals/${request.id}/reject`, { comment: "Menu is incomplete" }, 200);
    expect((await getBeo(sam, event)).status).toBe("working_on");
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

describe("the run of show", () => {
  const base = `/beo/run-of-show`;
  it("follows the guest threshold when automatic and the manual setting otherwise", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    // 80 guests against the default threshold of 150.
    expect((await getBeo(sam, event)).content.runOfShow).toMatchObject({ mode: "auto", enabled: false, threshold: 150 });
    await edit(event, { guestCount: 200 });
    expect((await getBeo(sam, event)).content.runOfShow.enabled).toBe(true);
    const off = await sam.send<BeoView>("PUT", `/api/events/${event.id}${base}`, { mode: "off", rows: [] });
    expect(off.content.runOfShow).toMatchObject({ mode: "off", enabled: false });
    const on = await sam.send<BeoView>("PUT", `/api/events/${event.id}${base}`, {
      mode: "on",
      rows: [
        { time: "18:00", cue: "Doors open", owner: "Casey" },
        { time: "18:30", cue: "Salad out" },
      ],
    });
    expect(on.content.runOfShow.enabled).toBe(true);
    expect(on.content.runOfShow.rows.map((row) => row.cue)).toEqual(["Doors open", "Salad out"]);
  });

  it("is read only for part-time staff", async () => {
    const event = await seed();
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    expect((await jamie.call("PUT", `/api/events/${event.id}${base}`, { mode: "on", rows: [] })).status).toBeGreaterThanOrEqual(403);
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

describe("BEOs for offline use", () => {
  it("returns the approved BEOs of the person's upcoming assigned events, projected for their role", async () => {
    const event = await seed(soon);
    await approved(event);
    const mine = await jamie.send<OfflineBeos>("GET", "/api/offline-beos");
    expect(mine.days).toBe(7);
    expect(mine.beos).toHaveLength(1);
    expect(mine.beos[0].event.id).toBe(event.id);
    expect(mine.beos[0].beo.status).toBe("approved");
    // A part-time person's copy carries no contact details.
    expect(mine.beos[0].beo.content.event.contactHidden).toBe(true);
    expect(JSON.stringify(mine)).not.toContain("pat@juniper.example");
    expect(JSON.stringify(mine)).not.toContain("2025550100");
  });

  it("leaves out events the person isn't assigned to, events beyond the window and BEOs not approved", async () => {
    const event = await seed(soon);
    await approved(event);
    // Nora is not on the roster; Admin sees every event but isn't assigned to it.
    expect((await nora.send<OfflineBeos>("GET", "/api/offline-beos")).beos).toHaveLength(0);
    expect((await admin.send<OfflineBeos>("GET", "/api/offline-beos")).beos).toHaveLength(0);
    // Beyond the next 7 days.
    await db
      .update(schema.events)
      .set({ startsAt: new Date(Date.now() + 30 * 86_400_000) })
      .where(eq(schema.events.id, event.id));
    expect((await jamie.send<OfflineBeos>("GET", "/api/offline-beos")).beos).toHaveLength(0);
  });

  // A second event of the same client, on the same venue, with its own roster,
  // dish, timeline, trucks, pull list, drinks and changes since approval.
  async function full(event: FlowEvent, label: string, guestCount: number) {
    await edit(event, { title: `${label} gala`, guestCount });
    const [dish] = await db.insert(schema.recipes).values({ name: `${label} short rib`, category: "Mains", allergens: [label] }).returning();
    await sam.send("POST", `/api/events/${event.id}/kitchen-menu/lines`, { recipeId: dish.id, course: "Mains" });
    await sam.send("POST", `/api/events/${event.id}/timeline`, {
      kind: "event", date: soon, startTime: "19:00", endTime: "20:00", activity: `${label} toast`, who: { type: "staff", userId: people.casey },
    });
    await admin.send("POST", `/api/events/${event.id}/pull-list/lines`, { list: "misc", name: `${label} easel`, quantity: 2 });
    const [wine] = await db.insert(schema.barInventoryItems).values({ name: `${label} red`, kind: "consumable", subtype: "bar", category: "Wine", unit: "bottle" }).returning();
    const [pack] = await db.insert(schema.drinkPackages).values({
      name: `${label} bar`, type: "alcoholic", pricing: { mode: "per_guest", priceCents: 100 },
      lines: [{ itemId: wine.id, backups: [], amount: { type: "fixed", value: guestCount } }],
    }).returning();
    await db.insert(schema.eventDrinks).values({
      eventId: event.id, value: { packages: [{ packageId: pack.id, quantities: {}, removed: [] }], extras: [], custom: [] },
    });
    await approved(event);
    const [beo] = await db.select().from(schema.beos).where(eq(schema.beos.eventId, event.id));
    await db.insert(schema.beoChanges).values({
      beoId: beo.id, eventId: event.id, fieldKey: "dress_code", fieldLabel: "Dress code", section: "event", oldValue: "", newValue: label, changedBy: people.sam,
    });
  }

  it("gives each event the same copy as opening it, in the same number of queries for one event and for several", async () => {
    const first = await seed(soon);
    await full(first, "First", 80);
    const counted = countingDb(client);
    const who = { userId: people.jamie, role: "part_time_staff" as const, employmentType: "part_time" as const };
    const read = () => offlineBeos(counted.db, who, undefined, undefined, env as never);
    const one = await counted.during(read);

    const second = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Second gala", date: soon, startTime: "19:00", endTime: "22:00", clientId: first.client!.id, pocContactId: first.pocContactId,
      guestCount: 40, assignedSalespersonId: people.sam,
    });
    const [{ venueId }] = await db.select({ venueId: schema.events.venueId }).from(schema.events).where(eq(schema.events.id, first.id));
    await db.update(schema.events).set({ venueId }).where(eq(schema.events.id, second.id));
    let roster = await sam.send<EventRoster>("POST", `/api/events/${second.id}/shifts`, { kind: "event_day", date: soon, startTime: "17:00", endTime: "22:30" });
    roster = await sam.send<EventRoster>("POST", `/api/events/${second.id}/slots`, { shiftId: roster.shifts[0].id, position: "Server", department: "service", count: 2 });
    await sam.send("PATCH", `/api/events/${second.id}/slots/${roster.shifts[0].slots[0].id}`, { assigneeId: people.jamie });
    await full(second, "Second", 40);
    const several = await counted.during(read);

    const { beos } = await jamie.send<OfflineBeos>("GET", "/api/offline-beos");
    expect(beos.map(({ event }) => event.title)).toEqual(["First gala", "Second gala"]);
    for (const { event, beo } of beos) {
      // The same event as opening it; the event page also carries its linked inventory, which offline reading never did.
      expect(event).toEqual({ ...(await jamie.send<FlowEvent>("GET", `/api/events/${event.id}`)), linkedInventory: undefined });
      expect(beo).toEqual(await getBeo(jamie, event));
      // Nothing of the other event.
      const own = event.title.split(" ")[0];
      expect(beo.content.foodSetup.courses.flatMap((course) => course.lines.map((line) => line.name))).toEqual([`${own} short rib`]);
      expect(beo.content.timeline.flatMap((day) => day.entries.map((entry) => entry.activity))).toEqual([`${own} toast`]);
      expect(beo.content.equipment.groups.flatMap((group) => group.lines.map((line) => line.name))).toContain(`${own} easel`);
      expect(beo.content.drinks?.packages.map((pack) => pack.name)).toEqual([`${own} bar`]);
      expect(beo.changes.map((change) => change.to)).toEqual([own]);
      expect(beo.content.event.contactHidden).toBe(true);
    }
    expect(beos.map(({ beo }) => beo.content.staff.openSlots)).toEqual([1, 1]);
    expect(JSON.stringify(beos)).not.toContain("pat@juniper.example");
    // What is on order is read once per bar item (its open vendor orders and its
    // purchase units), the one read that follows the items.
    const onOrderRead = (query: string) =>
      query.includes('"vendor_order') || (query.includes('"inventory_consumable_details"') && query.endsWith('where "all_inventory_items"."id" = $1'));
    const fixed = (queries: string[]) => queries.filter((query) => !onOrderRead(query)).length;
    expect(fixed(several)).toBe(fixed(one));
  });

  it("does not return a BEO that is still being worked on", async () => {
    const event = await seed(soon);
    await sam.send("POST", `/api/events/${event.id}/beo`, {});
    expect((await jamie.send<OfflineBeos>("GET", "/api/offline-beos")).beos).toHaveLength(0);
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
  it("lists the BEO of the lead's event with its version and status, on the lead page and in the Leads table", async () => {
    const event = await seed();
    const lead = { id: await leadOfEvent(db, event.id) };
    expect(await admin.send("GET", `/api/leads/${lead.id}/beos`)).toEqual([]);

    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(await admin.send("GET", `/api/leads/${lead.id}/beos`)).toEqual([
      { id: beo.id!, eventId: event.id, version: 1, status: "working_on" },
    ]);
    await manager.send<BeoView>("POST", `/api/events/${event.id}/beo/approve`, {}, 200);
    expect(await admin.send("GET", `/api/leads/${lead.id}/beos`)).toEqual([
      { id: beo.id!, eventId: event.id, version: 1, status: "approved" },
    ]);
    const rows = await admin.send<{ id: string; latestBeo: unknown }[]>("GET", "/api/leads");
    expect(rows.find((row) => row.id === lead.id)?.latestBeo).toEqual({
      id: beo.id!,
      eventId: event.id,
      version: 1,
      status: "approved",
    });
  });
});

describe("the BEOs tab", () => {
  type Row = import("../../../shared/beo-list").BeoListRow;
  const list = (who: ReturnType<typeof signedInAs>, query = "") => who.send<Row[]>("GET", `/api/beos${query}`);

  it("lists each event's BEO with its version, status, owner, last editor and saved PDF", async () => {
    const event = await seed();
    expect(await list(admin)).toEqual([]);
    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(await list(admin)).toEqual([
      expect.objectContaining({
        id: beo.id!,
        eventId: event.id,
        eventTitle: "Fall gala",
        version: 1,
        status: "draft",
        guestCount: 80,
        owner: { id: people.sam, name: "Sam" },
        lastEditedBy: { id: people.sam, name: "Sam" },
        pdf: null,
      }),
    ]);
    await sam.send<BeoView>("POST", `/api/events/${event.id}/beo/request-approval`, {}, 200);
    expect((await list(admin))[0].status).toBe("awaiting_approval");

    await manager.send<BeoView>("POST", `/api/events/${event.id}/beo/approve`, {}, 200);
    await drain();
    const [approvedRow] = await list(admin);
    expect(approvedRow).toMatchObject({ status: "approved", version: 1, pdf: { documentId: event.id, name: "BEO - Fall gala" } });

    // Final is an approved BEO whose event has reached Finished.
    await db.update(schema.events).set({ status: "finished" }).where(eq(schema.events.id, event.id));
    expect((await list(admin))[0].status).toBe("final");
  });

  it("filters by when, status and owner", async () => {
    const event = await seed();
    await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    const ids = async (query: string) => (await list(admin, query)).map((row) => row.eventId);
    expect(await ids("?when=upcoming")).toEqual([event.id]);
    expect(await ids("?when=past")).toEqual([]);
    expect(await ids("?when=all")).toEqual([event.id]);
    expect(await ids("?status=draft")).toEqual([event.id]);
    expect(await ids("?status=approved")).toEqual([]);
    expect(await ids(`?owner=${people.sam}`)).toEqual([event.id]);
    expect(await ids(`?owner=${people.manager}`)).toEqual([]);
    await db.update(schema.events)
      .set({ startsAt: new Date(Date.now() - 3 * 86_400_000), endsAt: null })
      .where(eq(schema.events.id, event.id));
    expect(await ids("?when=upcoming")).toEqual([]);
    expect(await ids("?when=past")).toEqual([event.id]);
    expect((await admin.call("GET", "/api/beos?when=soon")).status).toBe(400);
    expect((await admin.call("GET", "/api/beos?status=done")).status).toBe(400);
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

  it("deletes a draft and an awaiting-approval BEO, and Undo brings them back", async () => {
    const draftEvent = await seed();
    // A second event for the same client (a second seed would duplicate it).
    const pendingEvent = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Winter dinner",
      date: later,
      startTime: "19:00",
      endTime: "22:00",
      clientId: draftEvent.client!.id,
      pocContactId: draftEvent.pocContactId,
      guestCount: 40,
      assignedSalespersonId: people.sam,
    });
    const draft = await sam.send<BeoView>("POST", `/api/events/${draftEvent.id}/beo`, {});
    await sam.send<BeoView>("POST", `/api/events/${pendingEvent.id}/beo`, {});
    const pending = await sam.send<BeoView>("POST", `/api/events/${pendingEvent.id}/beo/request-approval`, {}, 200);
    const ids = [draft.id!, pending.id!];

    const result = await sam.send<DeleteResult>("POST", "/api/deletions/beo", { ids }, 200);
    expect(result).toEqual({ deleted: ids, skipped: [] });
    expect(await listed()).toEqual([]);
    // The open approval request leaves the approvers' queue.
    const [request] = await db.select().from(schema.approvalRequests);
    expect(request.status).toBe("withdrawn");

    expect(await sam.send("POST", "/api/deletions/beo/restore", { ids }, 200)).toEqual({ restored: expect.arrayContaining(ids) });
    expect((await listed()).sort()).toEqual([...ids].sort());
    // Restored as drafts: the withdrawn request is not reopened.
    expect((await getBeo(sam, pendingEvent)).status).toBe("working_on");
  });

  it("skips approved and Final BEOs with the reason", async () => {
    const event = await seed();
    const beo = await approved(event);
    const result = await sam.send<DeleteResult>("POST", "/api/deletions/beo", { ids: [beo.id] }, 200);
    expect(result.deleted).toEqual([]);
    expect(result.skipped).toEqual([{ id: beo.id, name: "BEO: Fall gala", reason: "has an approved BEO" }]);
    expect(await listed()).toEqual([beo.id]);
  });

  it("generates a new BEO after a delete, and the old one can no longer be restored", async () => {
    const event = await seed();
    const first = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    await sam.send<DeleteResult>("POST", "/api/deletions/beo", { ids: [first.id] }, 200);
    expect((await getBeo(sam, event)).exists).toBe(false);

    const again = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect(again).toMatchObject({ exists: true, status: "working_on" });
    expect(again.id).not.toBe(first.id);
    expect(again.content.summary.guestCount).toBe(80);
    expect(await listed()).toEqual([again.id]);

    const undo = await sam.call("POST", "/api/deletions/beo/restore", { ids: [first.id] });
    expect(undo.status).toBe(409);
    expect(await listed()).toEqual([again.id]);
  });

  it("is refused to people who can't edit events", async () => {
    const event = await seed();
    const beo = await sam.send<BeoView>("POST", `/api/events/${event.id}/beo`, {});
    expect((await jamie.call("POST", "/api/deletions/beo", { ids: [beo.id] })).status).toBe(403);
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
  async function proposalFor(event: FlowEvent, stage: "negotiation" | "p_sent" | "closing" | "closed" = "closing", reviewed = true) {
    const [proposal] = await db.insert(schema.proposals)
      .values({ leadId: await leadOfEvent(db, event.id), clientId: event.client!.id, title: "Gala proposal", stage, assignedSalespersonId: people.sam }).returning();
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
    const proposal = await proposalFor(event, "closing", false);
    const response = await sam.call("POST", `/api/proposals/${proposal.id}/beo`, {});
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("MAPPING_REQUIRED");
    expect(await db.select().from(schema.beos)).toHaveLength(0);
  });

  it("creates the BEO from the mapping, shows the source, and refuses to make it again", async () => {
    const event = await seed();
    const proposal = await proposalFor(event, "closed");
    const beo = await generate(proposal.id);
    expect(beo).toMatchObject({ exists: true, status: "working_on", source: { proposalId: proposal.id, title: "Gala proposal", version: 2 } });
    expect(beo.content.summary.guestCount).toBe(120);
    expect(beo.content.event.address).toBe("9 Harbor Rd");
    expect(beo.content.foodSetup.courses.flatMap((course) => course.lines.map((line) => line.name))).toEqual([expect.stringContaining("Braised short rib")]);
    expect(beo.content.staff.shifts.flatMap((shift) => shift.slots).filter((slot) => slot.label.includes("Bartender"))).toHaveLength(2);
    const entries = () => db.select().from(schema.eventTimelineEntries).where(eq(schema.eventTimelineEntries.eventId, event.id));
    expect((await entries()).map((row) => row.activity).sort()).toEqual(["Dinner served", "Guests arrive"]);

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
// BEO-only), creating the BEO, or the event, when missing; an approved BEO
// takes the import and logs it.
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
  type Result = { eventId: string; beoId: string; created: boolean };

  it("creates the event's BEO with the schedule as run of show and the rest as notes", async () => {
    const event = await seed();
    const result = await sam.send<Result>("POST", "/api/beos/import", { eventId: event.id, ...values });
    expect(result).toMatchObject({ eventId: event.id, created: true });
    const beo = await getBeo(sam, event);
    expect(beo.id).toBe(result.beoId);
    expect(beo.content.runOfShow.rows.map((row) => [row.time, row.cue])).toEqual([["17:00", "Guests arrive"], ["18:30", "Toasts"]]);
    expect(beo.content.setupCleanup.setupDetails).toBe(values.setupDetails);
    expect(beo.content.notes.additionalNotes).toContain("Not recognized\nPost event: team unloads the truck");
    // The event's own records stay as they were.
    expect(await db.select().from(schema.eventTimelineEntries).where(eq(schema.eventTimelineEntries.eventId, event.id))).toHaveLength(0);
    const [audit] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "beo"), eq(schema.auditLog.entityId, result.beoId)));
    expect(audit.changes).toMatchObject({ importedFrom: { after: "synthetic-beo.docx" }, runOfShowRows: { after: 2 } });
  });

  it("imports into an approved BEO and logs the changes", async () => {
    const event = await seed();
    const before = await approved(event);
    const result = await sam.send<Result>("POST", "/api/beos/import", { eventId: event.id, ...values });
    expect(result).toMatchObject({ beoId: before.id, created: false });
    const beo = await getBeo(sam, event);
    expect(beo.changes.map((change) => change.fieldKey)).toEqual(expect.arrayContaining(["additional_notes", "setup_details"]));
    expect(await db.select().from(schema.beos)).toHaveLength(1);
  });

  it("creates the event from the file when asked, and refuses people who can't edit events", async () => {
    const result = await sam.send<Result>("POST", "/api/beos/import", {
      newEvent: { title: "Sample Harbor Reunion", date: later, startTime: "17:00", guestCount: 64, address: "12 Example Lane" },
      ...values,
    });
    expect(result.created).toBe(true);
    const event = await sam.send<FlowEvent>("GET", `/api/events/${result.eventId}`);
    expect(event).toMatchObject({ title: "Sample Harbor Reunion", date: later, startTime: "17:00", guestCount: 64, address: "12 Example Lane", status: "preparation" });
    expect((await getBeo(sam, event)).content.runOfShow.rows).toHaveLength(2);
    expect((await casey.call("POST", "/api/beos/import", { newEvent: { title: "X", date: later, startTime: "17:00" }, ...values })).status).toBe(403);
    expect((await sam.call("POST", "/api/beos/import", { fileName: "beo.docx" })).status).toBe(400);
  });
});

// The bulk file import creates the record a file is for: a BEO's at
// Preparation, a proposal's new lead at its stage, each with the client read
// from the file linked when one contact matches its email or phone, else made.
describe("creating the record a file is for", () => {
  const values = { runOfShow: [], setupDetails: "", additionalNotes: "Menu\nInvented roast", fileName: "synthetic-beo.pdf" };
  type Result = { eventId: string; beoId: string; created: boolean };
  type Imported = { leadId: string; clientId: string | null; linked: boolean };
  const client = async (name: string, email: string, phone = "") => {
    const [row] = await db.insert(schema.clients).values({ name, kind: "person" }).returning();
    await db.insert(schema.clientContacts).values({ clientId: row.id, name, role: "primary_poc", email, phone, phoneDigits: phone.replace(/\D/g, "") });
    return row;
  };

  it("creates a BEO's event in Preparation with a new client from the file", async () => {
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
    const result = await admin.send<Imported>("POST", "/api/imports/leads", {
      title: "Sample Winter Holiday Party", date: later, startTime: "19:00", endTime: "23:00", guestCount: 45,
      address: "250 Sample Boulevard", eventType: "Holiday Party", status: "closed",
      client: { name: "Morgan Testwell", phone: "555-010-0147", email: "MORGAN@example.test" },
    }, 201);
    expect(result).toMatchObject({ clientId: existing.id, linked: true });
    const lead = await admin.send<Lead>("GET", `/api/leads/${result.leadId}`);
    expect(lead).toMatchObject({ eventName: "Sample Winter Holiday Party", status: "closed", guestCount: 45, eventType: "Holiday Party", clientId: existing.id });
    // Imported at Closed, the lead has its event, in Preparation, with the same client.
    const event = await admin.send<FlowEvent>("GET", `/api/events/${lead.event!.id}`);
    expect(event).toMatchObject({ title: "Sample Winter Holiday Party", status: "preparation", guestCount: 45, startTime: "19:00" });
    expect(event.client?.id).toBe(existing.id);
    expect(await db.select().from(schema.clients)).toHaveLength(1);
    expect((await admin.call("POST", "/api/imports/leads", { title: "Sample", status: "closed" })).status).toBe(400);
    expect((await sam.call("POST", "/api/imports/leads", { title: "Sample", date: later, status: "closed" })).status).toBe(403);
  });

  it("makes the client when nothing matches, and no event for a lead imported before Closing", async () => {
    const result = await admin.send<Imported>("POST", "/api/imports/leads", {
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
// approved BEO's PDF and a copied layout's images go through it unchanged.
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

  it("stores the approved BEO's PDF", async () => {
    const event = await seed();
    await approved(event);
    await drain();
    const [pdf] = await db.select().from(schema.attachments)
      .where(and(eq(schema.attachments.recordId, event.id), eq(schema.attachments.docType, "beo")));
    expect(pdf.variants[0].key).toMatch(new RegExp(`^beo/${event.id}/[0-9a-f-]+/beo\\.pdf$`));
    const stored = bucket.get(pdf.variants[0].key)!;
    expect(stored.contentType).toBe("application/pdf");
    expect(new TextDecoder().decode(stored.body.slice(0, 5))).toBe("%PDF-");
  });

  it("copies a past event's layout images", copiesLayoutImages);
});
