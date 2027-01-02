import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Attachment, AttachmentCovers, UploadTicket } from "../../../shared/attachments";
import type { Client, Venue } from "../../../shared/core-records";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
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
  // Stands in for the file store: what has "arrived" in the bucket.
  FILES: {
    head: async (key: string) =>
      stored.has(key) ? { size: stored.get(key) ?? 0 } : null,
    delete: async (keys: string | string[]) => {
      for (const key of [keys].flat()) stored.delete(key);
    },
  },
};
const signedIn = (userId: string, role: Role) => {
  const actor: Actor = { userId, role };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body) }) },
      env,
    );
};
const admin = signedIn("a0000000-0000-4000-8000-000000000001", "admin");
const sam = signedIn("a0000000-0000-4000-8000-000000000003", "salesperson");
const sue = signedIn("a0000000-0000-4000-8000-000000000004", "salesperson");
const crew = signedIn("a0000000-0000-4000-8000-000000000005", "staff");

const photo = (recordType: string, recordId: string, group = "") => ({
  recordType,
  recordId,
  group,
  fileName: "IMG_0042.HEIC",
  variants: [
    { name: "thumb", contentType: "image/jpeg", size: 18_000 },
    { name: "display", contentType: "image/jpeg", size: 240_000 },
  ],
});
// Pretends the browser PUT each variant to its signed URL.
const arrive = (ticket: UploadTicket) => {
  for (const upload of ticket.uploads) {
    const key = decodeURIComponent(
      new URL(upload.url).pathname.replace("/storage/v1/s3/files/", ""),
    );
    stored.set(key, upload.name === "thumb" ? 18_000 : 240_000);
  }
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
// Cleared before each test and again when the file ends, so no
// rows it wrote reach the next file on this database.
const clearTables = sql`truncate table kitchen_beo_edits, photo_markups, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, attachments, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`;
beforeEach(async () => {
  stored.clear();
  await db.execute(clearTables);
});
afterAll(async () => {
  await db.execute(clearTables);
  await client.end();
});

const newVenue = async () =>
  (await (
    await admin("POST", "/api/venues", { name: "The Glasshouse" })
  ).json()) as Venue;

it("stores only the resized photo variants and lists them once uploaded", async () => {
  const venue = await newVenue();
  const started = await admin(
    "POST",
    "/api/attachments",
    photo("venue", venue.id, "floor_plan"),
  );
  expect(started.status).toBe(201);
  const ticket = (await started.json()) as UploadTicket;
  expect(ticket.uploads.map((upload) => upload.name).sort()).toEqual([
    "display",
    "thumb",
  ]);
  for (const upload of ticket.uploads) {
    const signed = new URL(upload.url);
    expect(signed.searchParams.get("X-Amz-Expires")).toBe("300");
    // Keys are generated; the user's file name never becomes a storage path.
    expect(signed.pathname).not.toContain("IMG_0042");
  }
  const list = `/api/attachments?recordType=venue&recordId=${venue.id}`;
  expect(await (await admin("GET", list)).json()).toEqual([]);

  // Completing before the files arrive fails.
  expect(
    (await admin("POST", `/api/attachments/${ticket.attachment.id}/complete`))
      .status,
  ).toBe(404);
  arrive(ticket);
  const done = await admin(
    "POST",
    `/api/attachments/${ticket.attachment.id}/complete`,
  );
  expect(done.status).toBe(200);
  // A ready file is never completed again, so its row keeps who completed it.
  expect((await sue("POST", `/api/attachments/${ticket.attachment.id}/complete`)).status).toBe(409);
  const [row] = await db.select().from(schema.attachments).where(eq(schema.attachments.id, ticket.attachment.id));
  expect(row.updatedBy).toBe("a0000000-0000-4000-8000-000000000001");
  const [listed] = (await (await admin("GET", list)).json()) as Attachment[];
  expect(listed).toMatchObject({
    group: "floor_plan",
    kind: "photo",
    fileName: "IMG_0042.HEIC",
  });
  expect(Object.keys(listed.urls).sort()).toEqual(["display", "thumb"]);
  expect(new URL(listed.urls.display ?? "").searchParams.get("X-Amz-Expires")).toBe(
    "300",
  );
  expect(listed.urlsExpireAt).not.toBeNull();
});

it("hides another salesperson's client files", async () => {
  const owned = (await (
    await sue("POST", "/api/clients", { name: "Sue's client", kind: "person" })
  ).json()) as Client;
  expect(
    (await sam("POST", "/api/attachments", photo("client", owned.id))).status,
  ).toBe(404);
  const ticket = (await (
    await sue("POST", "/api/attachments", photo("client", owned.id))
  ).json()) as UploadTicket;
  arrive(ticket);
  await sue("POST", `/api/attachments/${ticket.attachment.id}/complete`);
  expect(
    (
      await sam(
        "GET",
        `/api/attachments?recordType=client&recordId=${owned.id}`,
      )
    ).status,
  ).toBe(404);
  expect(
    (await sam("POST", `/api/attachments/${ticket.attachment.id}/archive`))
      .status,
  ).toBe(404);
});

it("lets a role with Vendors write but no Inventory write upload and archive a vendor's files", async () => {
  const [vendor] = await db.insert(schema.vendors).values({ name: "Synthetic Linens", type: "food_distributor" }).returning();
  setPolicyMatrix({ ...defaultMatrix, staff: { ...defaultMatrix.staff, vendors: "write", inventory_bar: "none", documents: "write" } });
  try {
    const started = await crew("POST", "/api/attachments", photo("vendor", vendor.id));
    expect(started.status).toBe(201);
    const ticket = (await started.json()) as UploadTicket;
    arrive(ticket);
    expect((await crew("POST", `/api/attachments/${ticket.attachment.id}/complete`)).status).toBe(200);
    expect((await crew("POST", `/api/attachments/${ticket.attachment.id}/archive`)).status).toBe(200);
  } finally {
    setPolicyMatrix(null);
    await db.delete(schema.vendors).where(eq(schema.vendors.id, vendor.id));
  }
});

it("updates captions and archives files", async () => {
  const venue = await newVenue();
  const ticket = (await (
    await admin("POST", "/api/attachments", photo("venue", venue.id))
  ).json()) as UploadTicket;
  arrive(ticket);
  await admin("POST", `/api/attachments/${ticket.attachment.id}/complete`);
  const captioned = (await (
    await admin("PATCH", `/api/attachments/${ticket.attachment.id}`, {
      caption: "Tent layout",
    })
  ).json()) as Attachment;
  expect(captioned.caption).toBe("Tent layout");
  await admin("POST", `/api/attachments/${ticket.attachment.id}/archive`);
  expect(
    await (
      await admin("GET", `/api/attachments?recordType=venue&recordId=${venue.id}`)
    ).json(),
  ).toEqual([]);
});

it("gives a list's cards the first photo of each record they may open", async () => {
  const upload = async (as: typeof admin, recordType: string, recordId: string) => {
    const ticket = (await (await as("POST", "/api/attachments", photo(recordType, recordId))).json()) as UploadTicket;
    arrive(ticket);
    expect((await as("POST", `/api/attachments/${ticket.attachment.id}/complete`)).status).toBe(200);
    return ticket.attachment.id;
  };
  const covers = async (as: typeof admin, recordType: string, ids: string[]) =>
    (await (await as("GET", `/api/attachments/covers?recordType=${recordType}&ids=${ids.join(",")}`)).json()) as AttachmentCovers;
  const [pictured, plain] = [await newVenue(), await newVenue()];
  const first = await upload(admin, "venue", pictured.id);
  const second = await upload(admin, "venue", pictured.id);
  const shown = await covers(admin, "venue", [pictured.id, plain.id]);
  expect(Object.keys(shown.urls)).toEqual([pictured.id]);
  expect(new URL(shown.urls[pictured.id]).pathname).toContain(`/${first}/thumb.`);
  expect(shown.urlsExpireAt).not.toBeNull();
  // An archived photo gives way to the next.
  await admin("POST", `/api/attachments/${first}/archive`);
  expect(new URL((await covers(admin, "venue", [pictured.id])).urls[pictured.id]).pathname).toContain(`/${second}/thumb.`);
  // Another salesperson's client shows no photo.
  const owned = (await (await sue("POST", "/api/clients", { name: "Sue's client", kind: "person" })).json()) as Client;
  await upload(sue, "client", owned.id);
  expect(Object.keys((await covers(sue, "client", [owned.id])).urls)).toEqual([owned.id]);
  expect((await covers(sam, "client", [owned.id])).urls).toEqual({});
});

it("lists only visible documents, keeps upload versions and blocks BEO deletion", async () => {
  const owned = (await (await sue("POST", "/api/clients", { name: "Synthetic client", kind: "person" })).json()) as Client;
  const input = { name: "Synthetic contract", docType: "contract", recordType: "client", recordId: owned.id,
    fileName: "contract.pdf", contentType: "application/pdf", size: 500 };
  const started = await sue("POST", "/api/documents", input);
  expect(started.status).toBe(201);
  const ticket = await started.json() as { id: string; url: string };
  stored.set(decodeURIComponent(new URL(ticket.url).pathname.replace("/storage/v1/s3/files/", "")), 500);
  expect((await sue("POST", `/api/documents/${ticket.id}/complete`)).status).toBe(200);
  const documents = await (await sue("GET", "/api/documents")).json() as { id: string; file: { number: number } }[];
  const document = documents.find((row) => row.file.number === 1)!;
  expect(document).toBeDefined();
  expect((await (await sam("GET", "/api/documents")).json()) as unknown[]).toHaveLength(0);
  expect((await sam("GET", `/api/documents/${document.id}`)).status).toBe(404);

  const second = await sue("POST", "/api/documents", { ...input, documentId: document.id, fileName: "contract-v2.pdf" });
  const next = await second.json() as { id: string; url: string };
  stored.set(decodeURIComponent(new URL(next.url).pathname.replace("/storage/v1/s3/files/", "")), 500);
  await sue("POST", `/api/documents/${next.id}/complete`);
  const renamed = await sue("PATCH", `/api/documents/${document.id}`, { name: "Revised contract", docType: "template" });
  expect((await renamed.json() as { name: string; docType: string; versions: unknown[] })).toMatchObject({ name: "Revised contract", docType: "template", versions: [{ number: 2 }, { number: 1 }] });

  const venue = await newVenue();
  const relinked = await admin("PATCH", `/api/documents/${document.id}`, { recordType: "venue", recordId: venue.id });
  expect((await relinked.json() as { recordType: string; recordId: string })).toMatchObject({ recordType: "venue", recordId: venue.id });
  const protectedId = crypto.randomUUID();
  await db.insert(schema.attachments).values({ id: protectedId, documentId: protectedId,
    recordType: "venue", recordId: venue.id, group: "generated", fileName: "beo.pdf", displayName: "BEO",
    docType: "beo", protected: true, status: "ready", variants: [{ name: "original", key: "synthetic/beo.pdf", contentType: "application/pdf", size: 100 }] });
  expect((await admin("POST", `/api/documents/${protectedId}/archive`)).status).toBe(409);
  expect((await sam("PATCH", `/api/documents/${protectedId}`, { docType: "template" })).status).toBe(403);
  expect((await admin("GET", `/api/documents/${protectedId}`)).status).toBe(200);
});

it("a cancelled upload leaves no document or version behind", async () => {
  const input = { name: "Synthetic menu", docType: "other", recordType: "document",
    fileName: "menu.pdf", contentType: "application/pdf", size: 500 };
  const ticket = await (await admin("POST", "/api/documents", input)).json() as { id: string; url: string };
  // Another person can't cancel it.
  expect((await sue("POST", `/api/documents/${ticket.id}/cancel`)).status).toBe(404);
  const cancelled = await admin("POST", `/api/documents/${ticket.id}/cancel`);
  expect(cancelled.status).toBe(200);
  expect(await cancelled.json()).toEqual({ id: ticket.id, cancelled: true });
  expect(await db.select().from(schema.attachments)).toHaveLength(0);
  expect((await (await admin("GET", "/api/documents")).json()) as unknown[]).toHaveLength(0);

  // A failed new version: the document keeps only its uploaded version.
  const first = await (await admin("POST", "/api/documents", input)).json() as { id: string; url: string };
  stored.set(decodeURIComponent(new URL(first.url).pathname.replace("/storage/v1/s3/files/", "")), 500);
  const document = await (await admin("POST", `/api/documents/${first.id}/complete`)).json() as { id: string };
  const retry = await (await admin("POST", "/api/documents", { ...input, documentId: document.id, fileName: "menu-v2.pdf" })).json() as { id: string };
  // Before it is cancelled, the pending version isn't shown.
  expect((await (await admin("GET", `/api/documents/${document.id}`)).json() as { versions: unknown[] }).versions).toHaveLength(1);
  await admin("POST", `/api/documents/${retry.id}/cancel`);
  expect((await (await admin("GET", `/api/documents/${document.id}`)).json() as { versions: { number: number }[] }).versions).toEqual([expect.objectContaining({ number: 1 })]);
  // A completed upload can't be cancelled.
  expect((await admin("POST", `/api/documents/${first.id}/cancel`)).status).toBe(409);
});

// Sales › Contracts opens a contract's file by its document.
it("opens a contract's file by its document, the recorded version among its versions, to who may open the record it is kept on", async () => {
  const pdf = { fileName: "contract.pdf", contentType: "application/pdf", size: 500 };
  const finish = async (ticket: { id: string; url: string }) => {
    stored.set(decodeURIComponent(new URL(ticket.url).pathname.replace("/storage/v1/s3/files/", "")), 500);
    const done = await sue("POST", `/api/documents/${ticket.id}/complete`);
    expect(done.status, await done.clone().text()).toBe(200);
    return { document: ((await done.json()) as { id: string }).id, version: ticket.id };
  };
  const upload = async (recordType: "lead" | "event", recordId: string, documentId?: string) => {
    const started = await sue("POST", "/api/documents", { name: "Signed contract", docType: "contract", recordType, recordId, ...pdf, documentId });
    expect(started.status, await started.clone().text()).toBe(201);
    return finish((await started.json()) as { id: string; url: string });
  };
  const suesId = "a0000000-0000-4000-8000-000000000004";
  const [lead] = await db.insert(schema.leads).values({ eventName: "Garden reception", assignedSalespersonId: suesId }).returning();
  const [event] = await db.insert(schema.events).values({ title: "Garden reception", startsAt: new Date("2026-12-12T18:00:00Z"), assignedSalespersonId: suesId }).returning();
  const recorded = await upload("lead", lead.id);
  await upload("lead", lead.id);
  const newer = await upload("lead", lead.id, recorded.document);
  const opened = async (as: typeof sue, id: string) => {
    const answer = await as("GET", `/api/documents/${id}`);
    return { status: answer.status, versions: answer.status === 200 ? ((await answer.json()) as { versions: { id: string; url: string }[] }).versions : [] };
  };
  // Links for this document's two versions, and for no other file of the lead.
  const { versions } = await opened(sue, recorded.document);
  expect(versions.map((version) => version.id)).toEqual([newer.version, recorded.version]);
  expect(versions.every((version) => version.url.includes("X-Amz-Signature"))).toBe(true);
  // Another salesperson can't open the lead, so there is no such file for them.
  expect((await opened(sam, recorded.document)).status).toBe(404);

  // Kept on the event, it opens for whoever may open the event.
  const onEvent = await upload("event", event.id);
  expect((await opened(sam, onEvent.document)).status).toBe(404);
  await db.insert(schema.eventSalespeople).values({ eventId: event.id, userId: "a0000000-0000-4000-8000-000000000003", position: 1 });
  expect((await opened(sam, onEvent.document)).versions.map((version) => version.id)).toEqual([onEvent.version]);

  // Without the Documents permission it is refused, on a lead of their own too.
  setPolicyMatrix({ ...defaultMatrix, salesperson: { ...defaultMatrix.salesperson, documents: "none" } });
  try {
    expect((await opened(sue, recorded.document)).status).toBe(403);
    expect((await opened(sue, onEvent.document)).status).toBe(403);
  } finally {
    setPolicyMatrix(null);
  }
});
