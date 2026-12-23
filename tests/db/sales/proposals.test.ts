import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import type {
  Client,
  FlowEvent,
} from "../../../shared/core-records";
import {
  docxExportHint,
  DOCX_TYPE,
  PDF_TYPE,
  type Proposal,
  type ProposalDetail,
  type ProposalLibraryFile,
  type ProposalUploadTicket,
} from "../../../shared/proposals";
import { emitAddendumReminders } from "../../../worker/records/sales/contracts";
import { insertItems } from "../../fixtures/inventory-tables";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { supabaseFiles } from "../../../worker/attachments/s3";
import { fakeS3 } from "../../worker/fake-s3";
import { leadOfEvent, proposalsOfRecord } from "../lead-of-event";
import type { Lead } from "../../../shared/leads";

// Proposals through the real API and database: the record and its stages
// and immutable file versions.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
// What has "arrived" in the bucket, standing in for the file store.
const stored = new Map<string, number>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: {
    head: async (key: string) =>
      stored.has(key) ? { size: stored.get(key) ?? 0 } : null,
  },
};

const people = {
  admin: "c1220000-0000-4000-8000-000000000001",
  sam: "c1220000-0000-4000-8000-000000000002",
  sue: "c1220000-0000-4000-8000-000000000003",
  kit: "c1220000-0000-4000-8000-000000000004",
};
const signedInAs = (
  userId: string,
  role: Role,
  employmentType: EmploymentType = "full_time",
) => {
  const actor: Actor = { userId, role: employmentType === "part_time" ? "part_time_staff" : role, employmentType };
  const app = createApp({ withDb, resolveActor: async () => actor });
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
  const send = async <T>(
    method: string,
    path: string,
    body?: unknown,
    status = method === "POST" && !path.includes("/stage") && !path.endsWith("/complete")
      ? 201
      : 200,
  ) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs(people.admin, "admin");
const sam = signedInAs(people.sam, "salesperson");
const sue = signedInAs(people.sue, "salesperson");
const kit = signedInAs(people.kit, "kitchen_staff");

const tables = sql`truncate table marketing_orders, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, approval_requests, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, ingest_receipts, jobs, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const newEvent = async (title = "Fall gala") => {
  const juniper = await sam.send<Client>("POST", "/api/clients", {
    name: "Juniper & Co.",
    kind: "organization",
    contacts: [],
  });
  const event = await sam.send<FlowEvent>("POST", "/api/events", {
    title,
    date: "2026-11-14",
    startTime: "18:00",
    clientId: juniper.id,
    status: "pending",
  });
  // The event of a lead at Closing: proposals belong to the lead.
  await leadOfEvent(db, event.id);
  return event;
};
const newProposal = (event: FlowEvent, title = "Gala dinner", as = sam) =>
  as.send<ProposalDetail>("POST", "/api/proposals", {
    eventId: event.id,
    title,
  });
// The lead of a test's event: its proposals and its details are the lead's.
const leadOf = async (event: { id: string }) =>
  (await db.select().from(schema.leads).where(eq(schema.leads.eventId, event.id)))[0];
const move = (proposal: { id: string }, stage: string, reason?: string, as = sam) =>
  as.call("POST", `/api/proposals/${proposal.id}/stage`, { stage, reason });
const jobTypes = async () =>
  (await db.select({ type: schema.jobs.type }).from(schema.jobs)).map(
    (row) => row.type,
  );

describe("proposal record and stages", () => {
  it("creates a proposal in Client communication for the event's salesperson", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    expect(proposal).toMatchObject({
      eventId: event.id,
      clientId: event.client!.id,
      title: "Gala dinner",
      stage: "p_creation",
      assignedSalesperson: { id: people.sam },
      currentVersion: null,
      versions: [],
    });
    expect(proposal.history).toMatchObject([
      { from: null, to: "p_creation", manual: true },
    ]);
    // One or more proposals per event.
    await newProposal(event, "Cocktail option");
    const list = await sam.send<Proposal[]>(
      "GET",
      `/api/proposals?eventId=${event.id}`,
    );
    expect(list.map((row) => row.title)).toEqual(["Gala dinner", "Cocktail option"]);
    expect(await jobTypes()).toContain("event:proposal.created");
  });

  it("lets the salesperson move the manual stages, each audited and in the history", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    expect((await move(proposal, "negotiation")).status).toBe(200);
    const moved = (await (await move(proposal, "closing")).json()) as ProposalDetail;
    expect(moved.stage).toBe("closing");
    expect(moved.history.map((change) => [change.from, change.to])).toEqual([
      ["negotiation", "closing"],
      ["p_creation", "negotiation"],
      [null, "p_creation"],
    ]);
    expect(moved.history[0].actor).toMatchObject({ id: people.sam });
    // Back to an earlier manual stage is fine; staying put is not.
    expect((await move(proposal, "p_creation")).status).toBe(200);
    expect((await move(proposal, "p_creation")).status).toBe(409);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, proposal.id))
      .orderBy(schema.auditLog.createdAt);
    expect(audit.map((row) => row.action)).toEqual([
      "create",
      "update",
      "update",
      "update",
    ]);
    expect(audit[1].changes.stage).toEqual({
      before: "p_creation",
      after: "negotiation",
    });
    const changed = await db
      .select({ payload: schema.jobs.payload })
      .from(schema.jobs)
      .where(sql`${schema.jobs.type} = 'event:proposal.stage_changed'`);
    expect(changed).toHaveLength(3);
  });

  it("keeps Inquiry, Pitching, P Sent and Closed out of manual changes", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    for (const stage of ["inquiry", "pitching", "p_sent", "closed"]) {
      const response = await move(proposal, stage, "", admin);
      expect(response.status, stage).toBe(409);
    }
    const [row] = await db.select().from(schema.proposals);
    expect(row.stage).toBe("p_creation");
  });

  it("needs a reason to mark a proposal lost and keeps Lost final", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const missing = await move(proposal, "lost", "");
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { message: string } }).error.message).toBe(
      "Enter why the proposal was lost.",
    );
    const lost = (await (await move(proposal, "lost", "Went with another caterer")).json()) as ProposalDetail;
    expect(lost).toMatchObject({ stage: "lost", lostReason: "Went with another caterer" });
    expect(lost.history[0]).toMatchObject({
      from: "p_creation",
      to: "lost",
      reason: "Went with another caterer",
    });
    expect((await move(proposal, "closing")).status).toBe(409);
  });

  it("does not move the lead or its event when its proposals are lost", async () => {
    const event = await newEvent();
    const first = await newProposal(event, "Plated");
    const second = await newProposal(event, "Buffet");
    await move(first, "lost", "Too expensive");
    expect(
      (await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).status,
    ).toBe("pending");
    await move(second, "lost", "Date fell through");
    expect(
      (await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).status,
    ).toBe("pending");
    const history = await sam.send<unknown[]>(
      "GET",
      `/api/events/${event.id}/status-history`,
    );
    // Only the creation entry: losing proposals never moved the event.
    expect(history).toEqual([expect.objectContaining({ from: null, to: "pending" })]);
    expect((await leadOf(event)).status).toBe("closing");
    expect(await jobTypes()).not.toContain("event:event.canceled");
  });

  it("leaves an event that is already Lost or Finished alone", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    await admin.send(
      "POST",
      `/api/events/${event.id}/status`,
      { status: "finished" },
      200,
    );
    expect((await move(proposal, "lost", "Cancelled after the event")).status).toBe(200);
    expect(
      (await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).status,
    ).toBe("finished");
  });

  it("shows proposals only to sales roles on events they can open", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    expect((await sue.call("GET", `/api/proposals/${proposal.id}`)).status).toBe(404);
    expect(
      (await sue.call("GET", `/api/proposals?eventId=${event.id}`)).status,
    ).toBe(404);
    expect((await move(proposal, "negotiation", "", sue)).status).toBe(404);
    expect(
      (await sue.call("POST", "/api/proposals", { eventId: event.id, title: "Mine" }))
        .status,
    ).toBe(404);
    expect((await kit.call("GET", `/api/proposals/${proposal.id}`)).status).toBe(403);
    expect((await admin.call("GET", `/api/proposals/${proposal.id}`)).status).toBe(200);
  });

  it("assigns a salesperson's proposal to them and lets Admin pick anyone", async () => {
    const event = await newEvent();
    const mine = await sam.send<ProposalDetail>("POST", "/api/proposals", {
      eventId: event.id,
      title: "Mine",
      assignedSalespersonId: people.sue,
    });
    expect(mine.assignedSalesperson?.id).toBe(people.sam);
    const updated = await admin.send<ProposalDetail>("PUT", `/api/proposals/${mine.id}`, {
      title: "Plated dinner",
      notes: "Client wants a tasting.",
      assignedSalespersonId: people.sue,
    });
    expect(updated).toMatchObject({
      title: "Plated dinner",
      notes: "Client wants a tasting.",
      assignedSalesperson: { id: people.sue },
    });
  });
});

const docx = (fileName = "Gala proposal.docx", size = 48_000) => ({
  fileName,
  contentType: DOCX_TYPE,
  size,
});
const pdf = (fileName = "Gala proposal.pdf", size = 120_000) => ({
  fileName,
  contentType: PDF_TYPE,
  size,
});
// Pretends the browser PUT each file to its signed URL.
const arrive = (ticket: ProposalUploadTicket, sizes: Record<string, number>) => {
  for (const upload of ticket.uploads) {
    const key = decodeURIComponent(
      new URL(upload.url).pathname.replace("/storage/v1/s3/files/", ""),
    );
    stored.set(key, sizes[upload.name]);
  }
};
const upload = async (
  proposal: { id: string },
  files: { docx?: ReturnType<typeof docx>; pdf?: ReturnType<typeof pdf> },
) => {
  const ticket = await sam.send<ProposalUploadTicket>(
    "POST",
    `/api/proposals/${proposal.id}/versions`,
    files,
  );
  arrive(ticket, { docx: files.docx?.size ?? 0, pdf: files.pdf?.size ?? 0 });
  return sam.send<ProposalDetail>(
    "POST",
    `/api/proposals/${proposal.id}/versions/${ticket.versionId}/complete`,
  );
};

describe("proposal approval, revision, booking and addendum", () => {
  const mapping = (versionId: string, guestCount: string, rentalId: string) => ({
    versionId, totalCents: 100_000, fields: { guestCount: { value: guestCount, sourceBlockId: null } },
    lines: [{ id: "chairs", kind: "rental", section: "", name: "Chairs", notes: "", quantity: 20, sourceBlockId: null, catalogId: rentalId, notTracked: false }],
    staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
  });
  const setMapping = async (proposalId: string, data: ReturnType<typeof mapping>) => {
    const response = await sam.call("PUT", `/api/proposals/${proposalId}/mapping`, data);
    expect(response.status, await response.clone().text()).toBe(200);
  };
  const submit = async (proposalId: string) => {
    const response = await sam.call("POST", `/api/proposals/${proposalId}/submit`, {});
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as ProposalDetail;
  };
  const approve = async (id: string) => {
    const response = await admin.call("POST", `/api/approvals/${id}/approve`, { comment: "Ready" });
    expect(response.status, await response.clone().text()).toBe(200);
  };
  const sendProposal = async (id: string) => {
    const response = await sam.call("POST", `/api/proposals/${id}/sent`, { sentAt: "2026-11-01T12:00:00.000Z", method: "email" });
    expect(response.status, await response.clone().text()).toBe(200);
  };

  it("requires current approval, creates a hold, diffs a revision and preserves first booking order", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const [item] = await insertItems(db, { name: "Chairs", kind: "rental", category: "Furniture" });
    const first = await upload(proposal, { docx: docx() });
    await setMapping(proposal.id, mapping(first.versions[0].id, "100", item.id));
    expect((await sam.call("POST", `/api/proposals/${proposal.id}/sent`, { sentAt: "2026-11-01T12:00:00.000Z", method: "email" })).status).toBe(409);
    const submitted = await submit(proposal.id);
    expect(submitted.approval?.status).toBe("pending");
    await approve(submitted.approval!.id);
    await sendProposal(proposal.id);
    // A sent proposal never pulls a lead at Closing, or its event, back.
    expect((await leadOf(event)).status).toBe("closing");
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).status).toBe("pending");
    const [hold] = await db.select().from(schema.reservations);
    expect(hold).toMatchObject({ eventId: event.id, itemId: item.id, quantity: 20, status: "tentative" });
    const contract = { signedAt: "2026-11-02T12:00:00.000Z", clientSigner: "Client", salespersonSigner: "Sam", cardOnFile: true, cardLast4: "1234", attachmentId: null, noFullCardNumberConfirmed: false };
    expect((await sam.call("POST", `/api/proposals/${proposal.id}/contracts`, { ...contract, cardLast4: "12345" })).status).toBe(400);
    expect((await sam.call("POST", `/api/proposals/${proposal.id}/contracts`, contract)).status).toBe(201);
    const allContracts = await sam.send<{ eventId: string; eventTitle: string; openAddendums: number }[]>("GET", "/api/proposals/contracts/all");
    expect(allContracts).toMatchObject([{ eventId: event.id, eventTitle: event.title, openAddendums: 0 }]);
    expect((await kit.call("GET", "/api/proposals/contracts/all")).status).toBe(403);
    expect(await sue.send<unknown[]>("GET", "/api/proposals/contracts/all")).toEqual([]);
    const booked = await sam.send<FlowEvent>("GET", `/api/events/${event.id}`);
    expect(booked.status).toBe("preparation");
    expect((await leadOf(event)).status).toBe("closed");
    expect(booked.bookedAt).toBe(contract.signedAt);
    const second = await upload(proposal, { docx: docx("Revised.docx") });
    expect(second.stage).toBe("closed");
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).planningStaleAt).not.toBeNull();
    await setMapping(proposal.id, mapping(second.versions[0].id, "120", item.id));
    const revised = await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`);
    expect(revised.changeLog.filter((change) => change.path === "fields.guestCount")).toMatchObject([{ oldValue: 100, newValue: 120 }]);
    await approve((await submit(proposal.id)).approval!.id);
    await sendProposal(proposal.id);
    expect((await sam.call("POST", `/api/proposals/${proposal.id}/contracts`, { ...contract, signedAt: "2026-11-05T12:00:00.000Z" })).status).toBe(201);
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).bookedAt).toBe(contract.signedAt);
    const changeId = revised.changeLog.find((change) => change.path === "fields.guestCount")!.id;
    const addendumResponse = await sam.call("POST", `/api/proposals/event/${event.id}/addendums`, { proposalVersionId: second.versions[0].id, changeIds: [changeId], sentAt: "2026-11-01T12:00:00.000Z" });
    expect(addendumResponse.status, await addendumResponse.clone().text()).toBe(201);
    expect(await emitAddendumReminders(db, new Date("2026-11-05T12:00:00.000Z"))).toBe(1);
    expect(await emitAddendumReminders(db, new Date("2026-11-06T12:00:00.000Z"))).toBe(0);
    expect((await jobTypes()).filter((type) => type === "event:addendum.reminder")).toHaveLength(1);
    const [confirmed] = await db.select().from(schema.reservations);
    expect(confirmed.status).toBe("confirmed");
  });

  it("holds the rentals of a proposal sent before its lead had an event once the lead reaches Closing, confirmed at Closed", async () => {
    const juniper = await sam.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] });
    const lead = await sam.send<Lead>("POST", "/api/leads", {
      name: "Jordan Example", email: "jordan@example.test", source: "Phone", eventName: "Fall gala", eventDate: "2026-11-14", guestCount: 100,
    });
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { clientId: juniper.id });
    const proposal = await sam.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title: "Gala dinner" });
    const [item] = await insertItems(db, { name: "Chairs", kind: "rental", category: "Furniture" });
    const first = await upload(proposal, { docx: docx() });
    await setMapping(proposal.id, mapping(first.versions[0].id, "100", item.id));
    await approve((await submit(proposal.id)).approval!.id);
    await sendProposal(proposal.id);
    // Sent while the lead has no event: nothing to hold the chairs for yet.
    expect(await db.select().from(schema.reservations)).toEqual([]);

    const moveLead = (status: string) => admin.send<Lead>("POST", `/api/leads/${lead.id}/status`, { status, reason: "", override: true }, 200);
    await moveLead("closing");
    const [event] = await db.select().from(schema.events).where(eq(schema.events.leadId, lead.id));
    expect(await db.select().from(schema.reservations)).toMatchObject([{ eventId: event.id, itemId: item.id, quantity: 20, status: "tentative" }]);
    await moveLead("closed");
    expect(await db.select().from(schema.reservations)).toMatchObject([{ eventId: event.id, itemId: item.id, quantity: 20, status: "confirmed" }]);
  });

  it("reminds about an unsigned addendum only while it and its event are live and the event has a salesperson", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(), docx: { key: "synthetic.docx", ...docx() },
    }).returning();
    const addendum = { eventId: event.id, proposalId: proposal.id, proposalVersionId: version.id, sentAt: new Date("2026-11-01T12:00:00.000Z") };
    const [live] = await db.insert(schema.addendums).values([addendum, { ...addendum, archivedAt: new Date() }]).returning();
    const now = new Date("2026-11-20T12:00:00.000Z");
    const reminders = async () => (await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:addendum.reminder")))
      .map((job) => (job.payload as { entityId: string }).entityId);
    const set = (values: Partial<typeof schema.events.$inferInsert>) => db.update(schema.events).set(values).where(eq(schema.events.id, event.id));
    await set({ archivedAt: new Date() });
    expect(await emitAddendumReminders(db, now)).toBe(0);
    await set({ archivedAt: null, assignedSalespersonId: null });
    expect(await emitAddendumReminders(db, now)).toBe(0);
    expect(await reminders()).toEqual([]);
    await set({ assignedSalespersonId: people.sam });
    expect(await emitAddendumReminders(db, now)).toBe(1);
    expect(await emitAddendumReminders(db, now)).toBe(0);
    expect(await reminders()).toEqual([live.id]);
  });

  it("signs nothing when the lead has no event to hold the contract: the proposal stays as it was", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const [item] = await insertItems(db, { name: "Chairs", kind: "rental", category: "Furniture" });
    const first = await upload(proposal, { docx: docx() });
    await setMapping(proposal.id, mapping(first.versions[0].id, "100", item.id));
    await approve((await submit(proposal.id)).approval!.id);
    await sendProposal(proposal.id);
    // A lost lead (its event Canceled) whose proposal is still out with the client.
    const lead = await leadOf(event);
    expect((await admin.call("POST", `/api/leads/${lead.id}/status`, { status: "lost", reason: "Went elsewhere", override: true })).status).toBe(200);
    await db.update(schema.proposals).set({ stage: "p_sent" }).where(eq(schema.proposals.id, proposal.id));
    const contract = { signedAt: "2026-11-02T12:00:00.000Z", clientSigner: "Client", salespersonSigner: "Sam", cardOnFile: false, cardLast4: null, attachmentId: null, noFullCardNumberConfirmed: false };
    const refused = await sam.call("POST", `/api/proposals/${proposal.id}/contracts`, contract);
    expect(refused.status, await refused.clone().text()).toBe(409);
    expect((await refused.json()).error.code).toBe("NO_EVENT");
    const [stored] = await db.select().from(schema.proposals).where(eq(schema.proposals.id, proposal.id));
    expect(stored.stage).toBe("p_sent");
    expect(await db.select().from(schema.contracts)).toEqual([]);
    expect((await db.select().from(schema.proposalStageHistory).where(eq(schema.proposalStageHistory.proposalId, proposal.id)))
      .filter((row) => row.toStage === "closed")).toEqual([]);
    expect((await leadOf(event)).status).toBe("lost");
  });

  it("returns a rejected version to revisions and notifies its salesperson with the comment", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const first = await upload(proposal, { docx: docx() });
    await setMapping(proposal.id, { ...mapping(first.versions[0].id, "100", "00000000-0000-4000-8000-000000000001"), lines: [] });
    const submitted = await submit(proposal.id);
    const rejected = await admin.call("POST", `/api/approvals/${submitted.approval!.id}/reject`, { comment: "Please revise the guest count" });
    expect(rejected.status, await rejected.clone().text()).toBe(200);
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).stage).toBe("p_creation");
    const jobs = await db.select({ type: schema.jobs.type, payload: schema.jobs.payload }).from(schema.jobs);
    expect(jobs.some((job) => job.type === "event:approval.decided" && JSON.stringify(job.payload).includes("Please revise the guest count"))).toBe(true);
  });
});

describe("proposal file upload and versions", () => {
  it("numbers each upload, marks the newest current and keeps older ones downloadable", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const first = await upload(proposal, { docx: docx(), pdf: pdf() });
    expect(first.stage).toBe("p_creation");
    expect(first.currentVersion).toBe(1);
    expect(first.history[0]).toMatchObject({ from: null, to: "p_creation" });
    await move(proposal, "negotiation");
    const second = await upload(proposal, { docx: docx("Gala proposal v2.docx") });
    expect(second.currentVersion).toBe(2);
    expect(
      second.versions.map((version) => [version.number, version.current]),
    ).toEqual([
      [2, true],
      [1, false],
    ]);
    const [, v1] = second.versions;
    expect(v1.docx?.fileName).toBe("Gala proposal.docx");
    expect(v1.pdf?.fileName).toBe("Gala proposal.pdf");
    expect(new URL(v1.docx!.url).searchParams.get("X-Amz-Expires")).toBe("300");
    // The view link opens inline and the download link saves, both
    // under the uploaded file's name.
    expect(new URL(v1.pdf!.url).searchParams.get("response-content-disposition")).toMatch(/^inline; filename="Gala proposal\.pdf"/);
    expect(new URL(v1.pdf!.downloadUrl).searchParams.get("response-content-disposition")).toMatch(/^attachment; filename="Gala proposal\.pdf"/);
    expect(second.versions[0].pdf).toBeNull();
    expect(second.versions[0].uploadedBy).toMatchObject({ id: people.sam });
    expect(await jobTypes()).toContain("event:proposal.version_uploaded");
  });

  it("generates storage keys and completes only once every file has arrived", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const ticket = await sam.send<ProposalUploadTicket>(
      "POST",
      `/api/proposals/${proposal.id}/versions`,
      { docx: docx("../../etc/passwd.docx"), pdf: pdf() },
    );
    expect(ticket.uploads.map((item) => item.name)).toEqual(["docx", "pdf"]);
    for (const item of ticket.uploads)
      expect(new URL(item.url).pathname).not.toContain("passwd");
    const complete = `/api/proposals/${proposal.id}/versions/${ticket.versionId}/complete`;
    arrive(ticket, { docx: 48_000, pdf: 0 });
    expect((await sam.call("POST", complete)).status).toBe(404);
    arrive(ticket, { docx: 48_000, pdf: 120_000 });
    expect((await sam.call("POST", complete)).status).toBe(200);
    expect((await sam.call("POST", complete)).status).toBe(409);
    // A pending upload that never completes takes no number.
    await sam.send("POST", `/api/proposals/${proposal.id}/versions`, { docx: docx() });
    const detail = await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`);
    expect(detail.versions.map((version) => version.number)).toEqual([1]);
  });

  it("removes a pending version whose files never reached storage, and never a ready one", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const ticket = await sam.send<ProposalUploadTicket>(
      "POST", `/api/proposals/${proposal.id}/versions`, { docx: docx(), pdf: pdf() });
    const version = `/api/proposals/${proposal.id}/versions/${ticket.versionId}`;
    // Only its uploader cancels it.
    expect((await admin.call("POST", `${version}/cancel`)).status).toBe(404);
    expect(await sam.send("POST", `${version}/cancel`, {}, 200)).toEqual({ id: ticket.versionId, cancelled: true });
    expect(await db.select().from(schema.proposalVersions)).toHaveLength(0);
    expect((await sam.call("POST", `${version}/complete`)).status).toBe(404);
    const { versions } = await upload(proposal, { docx: docx() });
    expect(versions.map((item) => item.number)).toEqual([1]);
    const ready = `/api/proposals/${proposal.id}/versions/${versions[0].id}/cancel`;
    expect((await sam.call("POST", ready)).status).toBe(409);
    expect(await db.select().from(schema.proposalVersions)).toHaveLength(1);
  });

  it("has no API that changes or deletes a version's files", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const { versions } = await upload(proposal, { docx: docx() });
    const version = `/api/proposals/${proposal.id}/versions/${versions[0].id}`;
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      expect((await admin.call(method, version, { docx: docx() })).status, method).toBe(404);
      expect((await admin.call(method, `${version}/docx`)).status, method).toBe(404);
    }
    expect((await admin.call("POST", `${version}/archive`)).status).toBe(404);
    // Attachments can't reach proposal files either.
    expect(
      (
        await admin.call(
          "GET",
          `/api/attachments?recordType=proposal&recordId=${proposal.id}`,
        )
      ).status,
    ).toBe(400);
    const [row] = await db.select().from(schema.proposalVersions);
    expect(row).toMatchObject({ number: 1, status: "ready" });
  });

  // A PDF alone is a version.
  it("rejects an upload with no usable file with the export hint", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    for (const body of [
      {},
      { docx: pdf() },
      { docx: { ...docx(), fileName: "Gala proposal.pdf" } },
      { docx: { ...docx(), contentType: "application/msword", fileName: "Gala.doc" } },
    ]) {
      const response = await sam.call(
        "POST",
        `/api/proposals/${proposal.id}/versions`,
        body,
      );
      expect(response.status).toBe(400);
      expect(
        ((await response.json()) as { error: { message: string } }).error.message,
      ).toBe(docxExportHint);
    }
    expect(await db.select().from(schema.proposalVersions)).toHaveLength(0);
  });

  // A PDF-only version is a real version, listed in Leads ›
  // Proposals and once in Documents, where it opens its proposal page.
  it("takes a PDF-only version and lists it once in Proposals and Documents", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const detail = await upload(proposal, { pdf: pdf("Luana_Holiday_Party_125.pdf") });
    expect(detail.currentVersion).toBe(1);
    expect(detail.versions[0]).toMatchObject({ docx: null, pdf: { fileName: "Luana_Holiday_Party_125.pdf" } });
    const [row] = await sam.send<ProposalLibraryFile[]>("GET", "/api/proposals/files");
    expect(row).toMatchObject({ proposalId: proposal.id, docx: null, pdf: { fileName: "Luana_Holiday_Party_125.pdf" }, active: true });
    const documents = (await admin.send<{ id: string; proposalId: string | null; docType: string; versions: { fileName: string; downloadUrl: string | null }[] }[]>(
      "GET", "/api/documents")).filter((document) => document.docType === "proposal");
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ id: proposal.id, proposalId: proposal.id });
    expect(documents[0].versions.map((version) => version.fileName)).toEqual(["Luana_Holiday_Party_125.pdf"]);
    expect(new URL(documents[0].versions[0].downloadUrl!).searchParams.get("response-content-disposition"))
      .toMatch(/^attachment; filename="Luana_Holiday_Party_125\.pdf"/);
    // A second version stays one document.
    await upload(proposal, { docx: docx(), pdf: pdf() });
    const again = (await admin.send<{ docType: string; versions: unknown[] }[]>("GET", "/api/documents"))
      .filter((document) => document.docType === "proposal");
    expect(again).toHaveLength(1);
    expect(again[0].versions).toHaveLength(2);
  });

  it("takes no versions on a sent, signed or lost proposal", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    await move(proposal, "lost", "Client went quiet");
    const response = await sam.call(
      "POST",
      `/api/proposals/${proposal.id}/versions`,
      { docx: docx() },
    );
    expect(response.status).toBe(409);
  });
});

describe("proposal review and mapping", () => {
  it("blocks an unmatched rental by name, then saves staffing without duplicating or clearing assignments", async () => {
    const event = await newEvent();
    await db.update(schema.events).set({ endsAt: new Date("2026-11-15T03:00:00.000Z") }).where(eq(schema.events.id, event.id));
    const proposal = await upload(await newProposal(event), { docx: docx() });
    const versionId = proposal.versions[0].id;
    const line = { id: "rental-1", kind: "rental", section: "", name: "Gold chairs", notes: "", quantity: 12, sourceBlockId: "block-2", catalogId: null, notTracked: false };
    const mapping = { versionId, totalCents: 100_000, fields: {}, lines: [line], staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [] };
    const path = `/api/proposals/${proposal.id}/mapping`;
    const blocked = await sam.call("PUT", path, mapping);
    expect(blocked.status).toBe(400);
    expect(await blocked.text()).toContain("Gold chairs");
    const ready = { ...mapping, lines: [{ ...line, notTracked: true }], staffing: [{ position: "Server", count: 1, sourceBlockId: "block-3" }], paymentSchedule: [{ value: "Deposit $500 due at signing", sourceBlockId: "block-4" }] };
    const missingTotal = await sam.call("PUT", path, { ...ready, totalCents: null });
    expect(missingTotal.status).toBe(400);
    expect(await missingTotal.text()).toContain("Confirm the total");
    expect((await sam.call("PUT", path, ready)).status).toBe(200);
    const [slot] = await db.select().from(schema.eventStaffSlots);
    await db.insert(schema.users).values({ id: people.kit, email: "kit-proposal@example.test", role: "kitchen_staff", mobile: "" }).onConflictDoNothing();
    await db.update(schema.eventStaffSlots).set({ assigneeId: people.kit }).where(eq(schema.eventStaffSlots.id, slot.id));
    expect((await sam.call("PUT", path, ready)).status).toBe(200);
    const slots = await db.select().from(schema.eventStaffSlots);
    expect(slots).toHaveLength(1);
    expect(slots[0].assigneeId).toBe(people.kit);
    expect(await sam.send("GET", path)).toMatchObject({ paymentSchedule: [{ value: "Deposit $500 due at signing" }] });
  });
});

describe("staffing mapped before the lead has its event", () => {
  it("asks for the event end time first, and makes the slots with the event", async () => {
    const lead = await sam.send<Lead>("POST", "/api/leads", {
      name: "Jordan Example", email: "jordan@example.test", source: "Phone", eventName: "Fall gala", eventDate: "2026-11-14",
    });
    const proposal = await upload(await sam.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title: "Gala dinner" }), { docx: docx() });
    const mapping = {
      versionId: proposal.versions[0].id, totalCents: 100_000, fields: {}, lines: [],
      staffing: [{ position: "Server", count: 2, sourceBlockId: null }], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
    };
    const path = `/api/proposals/${proposal.id}/mapping`;
    const refused = await sam.call("PUT", path, mapping);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatchObject({ code: "EVENT_TIME_REQUIRED", message: "Set the event end time before mapping staffing slots." });
    expect(await db.select().from(schema.proposalMappings)).toEqual([]);
    // Without staffing it saves; with an end time on the lead, staffing does too.
    expect((await sam.call("PUT", path, { ...mapping, staffing: [] })).status).toBe(200);
    await db.update(schema.leads).set({ startTime: "18:00", endTime: "22:00" }).where(eq(schema.leads.id, lead.id));
    expect((await sam.call("PUT", path, mapping)).status).toBe(200);
    expect(await db.select().from(schema.eventStaffSlots)).toEqual([]);
    expect((await admin.call("POST", `/api/leads/${lead.id}/status`, { status: "closing", reason: "", override: true })).status).toBe(200);
    expect((await db.select().from(schema.eventStaffSlots)).map((slot) => slot.position)).toEqual(["Server", "Server"]);
  });
});

describe("Proposals library", () => {
  const files = (as = sam) => as.send<ProposalLibraryFile[]>("GET", "/api/proposals/files");
  const age = (versionId: string, completedAt: string) =>
    db.update(schema.proposalVersions).set({ completedAt: new Date(completedAt) })
      .where(eq(schema.proposalVersions.id, versionId));

  // Every proposal, each with its latest uploaded version.
  it("lists every proposal with its latest uploaded version, and those with none yet", async () => {
    const gala = await newEvent();
    const brunch = await newEvent("Spring brunch");
    const dinner = await newProposal(gala, "Gala dinner");
    const cocktails = await newProposal(gala, "Gala cocktails");
    const never = await newProposal(brunch, "Brunch, never uploaded");
    const first = await upload(dinner, { docx: docx("Dinner v1.docx"), pdf: pdf("Dinner v1.pdf") });
    const second = await upload(dinner, { docx: docx("Dinner v2.docx") });
    const other = await upload(cocktails, { docx: docx("Cocktails.docx") });
    await age(first.versions[0].id, "2026-10-01T12:00:00.000Z");
    await age(second.versions[0].id, "2026-10-03T12:00:00.000Z");
    await age(other.versions[0].id, "2026-10-02T12:00:00.000Z");
    const listed = await files();
    // Both of the gala's proposals and the brunch's, newest upload first; the
    // never-uploaded one (newest created, no upload) sorts by its creation.
    expect(listed).toHaveLength(3);
    const byId = new Map(listed.map((row) => [row.proposalId, row]));
    expect(byId.get(dinner.id)).toMatchObject({
      title: "Gala dinner",
      event: { id: gala.id, name: "Fall gala" },
      versionNumber: 2,
      uploadedAt: "2026-10-03T12:00:00.000Z",
      docx: { fileName: "Dinner v2.docx" },
      pdf: null,
      approved: false,
      final: false,
    });
    expect(byId.get(cocktails.id)).toMatchObject({ versionNumber: 1, docx: { fileName: "Cocktails.docx" } });
    expect(byId.get(never.id)).toMatchObject({ versionId: null, versionNumber: null, uploadedAt: null, docx: null, pdf: null });
    expect(listed.filter((row) => row.uploadedAt).map((row) => row.proposalId)).toEqual([dinner.id, cocktails.id]);
    // No event details beyond the name.
    expect(Object.keys(listed[0].lead).sort()).toEqual(["id", "name"]);
    expect(new URL(byId.get(dinner.id)!.docx!.url).searchParams.get("X-Amz-Expires")).toBe("300");
    // An archived proposal leaves the library.
    await db.update(schema.proposals).set({ archivedAt: new Date() }).where(eq(schema.proposals.id, cocktails.id));
    expect((await files()).map((row) => row.proposalId).sort()).toEqual([dinner.id, never.id].sort());
  });

  it("shows no label by default, Approved once approved and Final once its contract is signed", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const uploaded = await upload(proposal, { docx: docx(), pdf: pdf() });
    const versionId = uploaded.versions[0].id;
    expect(await files()).toMatchObject([{ approved: false, final: false, pdf: { fileName: "Gala proposal.pdf" } }]);
    const request = { subjectType: "proposal_version", subjectId: versionId, summary: "Gala", approverRole: "admin" as const };
    await db.insert(schema.approvalRequests).values({ ...request, status: "rejected", createdAt: new Date("2026-10-01T12:00:00.000Z") });
    expect((await files())[0].approved).toBe(false);
    await db.insert(schema.approvalRequests).values({ ...request, status: "approved", createdAt: new Date("2026-10-02T12:00:00.000Z") });
    expect((await files())[0]).toMatchObject({ approved: true, final: false });
    // The proposal's stage alone doesn't make it Final; a signed contract does.
    await db.update(schema.proposals).set({ stage: "closed" }).where(eq(schema.proposals.id, proposal.id));
    expect((await files())[0].final).toBe(false);
    await db.insert(schema.contracts).values({ eventId: event.id, proposalId: proposal.id, versionId,
      signedAt: new Date("2026-10-03T12:00:00.000Z"), clientSigner: "Client", salespersonSigner: "Sam" });
    expect((await files())[0]).toMatchObject({ approved: true, final: true });
    // A newer version is neither approved nor the signed contract.
    const next = await upload(proposal, { docx: docx("Addendum.docx") });
    expect((await files())[0]).toMatchObject({ versionId: next.versions[0].id, approved: false, final: false });
  });

  it("shows only files for events the person can open", async () => {
    const event = await newEvent();
    await upload(await newProposal(event), { docx: docx() });
    expect(await files(sam)).toHaveLength(1);
    expect(await files(admin)).toHaveLength(1);
    // Another salesperson sees only their own events.
    expect(await files(sue)).toEqual([]);
    expect((await kit.call("GET", "/api/proposals/files")).status).toBe(403);
  });

  it("shows the name set on the event page", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    await upload(proposal, { docx: docx() });
    await sam.send("PUT", `/api/proposals/${proposal.id}`, { title: "Gala dinner final" });
    expect((await files())[0].title).toBe("Gala dinner final");
  });
});

// With the draft generator: a proposal with no uploaded file gets a
// draft filled in from the Admin's proposal template, tagged "Unfinished" until
// the details are complete; an event with two proposals is counted on each row.
describe("Generated proposal drafts and duplicate proposals", () => {
  const objects = new Map<string, Uint8Array>();
  const files = env.FILES as typeof env.FILES & Record<string, unknown>;
  const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
  // A synthetic look-alike of a proposal template: a placeholder split across
  // runs, one in a table, and a quote placeholder no event detail fills.
  const templateXml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>`
    + `<w:p>${run("Proposal for [Event")}${run(" Title]")}</w:p>`
    + `<w:p>${run("Client: [Client Name] · [Phone] · [Email]")}</w:p>`
    + `<w:tbl><w:tr><w:tc><w:p>${run("[Date], [Time] at [Location] for [# of Guests] guests ([Duration])")}</w:p></w:tc></w:tr></w:tbl>`
    + `<w:p>${run("Option A: [Menu option]")}</w:p>`
    + `</w:body></w:document>`;
  const templateKey = "documents/template/original.docx";
  const unzipText = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["word/document.xml"]);
  const library = () => sam.send<ProposalLibraryFile[]>("GET", "/api/proposals/files");

  beforeEach(async () => {
    objects.clear();
    files.get = async (key: string) => objects.has(key) ? { arrayBuffer: async () => objects.get(key)!.slice().buffer } : null;
    files.put = async (key: string, value: ArrayBuffer) => { objects.set(key, new Uint8Array(value)); };
    await db.delete(schema.attachments);
  });
  afterAll(() => { delete files.get; delete files.put; });

  const uploadTemplate = async () => {
    const bytes = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(templateXml) });
    objects.set(templateKey, bytes);
    const documentId = crypto.randomUUID();
    await db.insert(schema.attachments).values({ recordType: "document", recordId: documentId, documentId,
      fileName: "Proposal template.docx", displayName: "Proposal template", docType: "template", status: "ready",
      variants: [{ name: "original", key: templateKey, contentType: DOCX_TYPE, size: bytes.length }] });
  };

  it("drafts a file-less proposal from the template and tags it Unfinished until it is complete", async () => {
    // Made before the template existed (existing proposals too).
    const event = await newEvent();
    const proposal = await newProposal(event);
    await uploadTemplate();
    const [first] = await library();
    expect(first).toMatchObject({ proposalId: proposal.id, versionNumber: 1, unfinished: true, active: true });
    expect(first.docx?.fileName).toBe("Gala-dinner-draft.docx");
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, proposal.id));
    const text = unzipText(objects.get(version.docx!.key)!);
    expect(text).toContain("Proposal for Fall gala");
    expect(text).toContain("Client: Juniper &amp; Co. · [Phone] · [Email]");
    expect(text).toContain("November 14, 2026, 6:00 PM at [Location] for [# of Guests] guests ([Duration])");
    expect(version.draft?.unfilled).toEqual(expect.arrayContaining(["Phone", "Email", "Location", "# of Guests", "Duration", "Menu option"]));
    // Listing again makes nothing new while the details are unchanged.
    await library();
    expect(await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, proposal.id))).toHaveLength(1);
    // The details come in: a fresh draft fills them; the menu option still needs a person.
    const juniper = event.client!.id;
    const [contact] = await db.insert(schema.clientContacts).values({ clientId: juniper, name: "Olivia Park", role: "primary_poc",
      phone: "555-0100", email: "olivia@juniper.example" }).returning();
    await db.update(schema.leads).set({ pocContactId: contact.id, location: "1 Synthetic Way", guestCount: 120,
      endTime: "22:00" }).where(eq(schema.leads.eventId, event.id));
    const [second] = await library();
    expect(second).toMatchObject({ versionNumber: 2, unfinished: true });
    const [, latest] = await db.select().from(schema.proposalVersions)
      .where(eq(schema.proposalVersions.proposalId, proposal.id)).orderBy(schema.proposalVersions.number);
    expect(unzipText(objects.get(latest.docx!.key)!)).toContain("Olivia Park · 555-0100 · olivia@juniper.example");
    expect(latest.draft?.unfilled).toEqual(["Menu option"]);
    // A salesperson's own upload replaces the draft and the tag clears.
    await upload(proposal, { docx: docx() });
    const [uploaded] = await library();
    expect(uploaded).toMatchObject({ versionNumber: 3, unfinished: false });
  });

  // The same regeneration with the Supabase backend in FILES.
  it("drafts and regenerates through Supabase Storage", async () => {
    const s3 = fakeS3({
      get: (key) => objects.has(key) ? { body: objects.get(key)!.slice().buffer, contentType: "" } : undefined,
      set: (key, value) => void objects.set(key, new Uint8Array(value.body)),
      delete: (key) => void objects.delete(key),
      keys: () => objects.keys(),
    }, { bucket: "files", basePath: "/storage/v1/s3" });
    const supabase = supabaseFiles({ endpoint: "https://project.storage.supabase.co/storage/v1/s3", region: "us-east-1",
      bucket: "files", accessKeyId: "id", secretAccessKey: "secret" }, s3.fetch);
    files.get = supabase.get;
    files.put = supabase.put;
    const event = await newEvent();
    const proposal = await newProposal(event);
    await uploadTemplate();
    expect((await library())[0]).toMatchObject({ proposalId: proposal.id, versionNumber: 1, unfinished: true });
    await db.update(schema.leads).set({ guestCount: 150 }).where(eq(schema.leads.eventId, event.id));
    expect((await library())[0]).toMatchObject({ versionNumber: 2 });
    const versions = await db.select().from(schema.proposalVersions)
      .where(eq(schema.proposalVersions.proposalId, proposal.id)).orderBy(schema.proposalVersions.number);
    expect(unzipText(objects.get(versions[1].docx!.key)!)).toContain("Proposal for Fall gala");
    expect(s3.requests.some((request) => request.method === "PUT")).toBe(true);
  });

  it("clears Unfinished when every detail and placeholder is filled", async () => {
    const event = await newEvent();
    const [contact] = await db.insert(schema.clientContacts).values({ clientId: event.client!.id, name: "Olivia Park", role: "primary_poc",
      phone: "555-0100", email: "olivia@juniper.example" }).returning();
    await db.update(schema.leads).set({ pocContactId: contact.id, location: "1 Synthetic Way", guestCount: 120,
      endTime: "22:00" }).where(eq(schema.leads.eventId, event.id));
    const proposal = await newProposal(event);
    await uploadTemplate();
    objects.set(templateKey, zipSync({ "word/document.xml": strToU8(templateXml.replace("Option A: [Menu option]", "Option A: Buffet")) }));
    expect((await library())[0]).toMatchObject({ unfinished: false, versionNumber: 1 });
    expect(await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).toMatchObject({ unfinished: false, currentVersion: 1 });
  });

  // A lead reaching P Creation starts with one proposal drafted from the template.
  it("moving a lead to P Creation drafts its one proposal from the template, shown Unfinished", async () => {
    await uploadTemplate();
    const lead = await sam.send<Lead>("POST", "/api/leads", { source: "Phone", name: "Juniper Example", eventName: "Fall gala", eventDate: "2026-11-14" }, 201);
    // At Inquiry: no proposal yet.
    const ofLead = () => db.select().from(schema.proposals).where(eq(schema.proposals.leadId, lead.id));
    expect(await ofLead()).toHaveLength(0);
    await sam.send("POST", `/api/leads/${lead.id}/status`, { status: "p_creation" }, 200);
    const made = await ofLead();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ title: "Fall gala", stage: "p_creation" });
    const detail = await sam.send<ProposalDetail>("GET", `/api/proposals/${made[0].id}`);
    expect(detail).toMatchObject({ currentVersion: 1, unfinished: true });
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.proposalId, made[0].id));
    expect(unzipText(objects.get(version.docx!.key)!)).toContain("Proposal for Fall gala");
    expect((await library())).toHaveLength(1);
  });

  // No template, no proposal; the Admin's page asks for one.
  it("makes no proposal without a template and reports the template missing", async () => {
    const event = await newEvent();
    expect(await db.select().from(schema.proposals).where(proposalsOfRecord(event.id))).toEqual([]);
    expect(await admin.send("GET", "/api/proposals/template")).toMatchObject({ exists: false });
    await uploadTemplate();
    expect(await admin.send("GET", "/api/proposals/template")).toMatchObject({ exists: true });
  });

  // The Proposals list's notice follows the structured default
  // template (Company settings › Templates), seeded as the base default.
  it("reports whether a default structured proposal template exists", async () => {
    expect(await admin.send("GET", "/api/proposals/template")).toMatchObject({ structured: true });
    const [base] = await db.select({ id: schema.documentTemplates.id }).from(schema.documentTemplates)
      .where(sql`${schema.documentTemplates.documentType} = 'proposal' and ${schema.documentTemplates.isDefault}`);
    await db.update(schema.documentTemplates).set({ isDefault: false }).where(eq(schema.documentTemplates.id, base.id));
    try {
      expect(await admin.send("GET", "/api/proposals/template")).toMatchObject({ structured: false });
    } finally {
      // Not truncated between tests: the base default comes back.
      await db.update(schema.documentTemplates).set({ isDefault: true }).where(eq(schema.documentTemplates.id, base.id));
    }
  });

  it("makes no draft without a template", async () => {
    const event = await newEvent();
    await newProposal(event);
    expect((await library())[0]).toMatchObject({ docx: null, unfinished: false });
  });

  // No duplicate warning; exactly one Active proposal per event.
  it("marks one Active proposal per event", async () => {
    const gala = await newEvent();
    const brunch = await newEvent("Spring brunch");
    await newProposal(gala, "Gala dinner");
    await newProposal(gala, "Gala cocktails");
    await newProposal(brunch, "Brunch");
    const rows = await library();
    expect(Object.fromEntries(rows.map((row) => [row.title, row.active])))
      .toEqual({ "Gala dinner": false, "Gala cocktails": true, Brunch: true });
    expect(rows[0]).not.toHaveProperty("eventProposalCount");
  });
  // Save on the proposal page's Edit fields.
  const line = (id: string, name: string, quantity: number | null, unitPriceCents: number | null) =>
    ({ id, kind: "menu", section: "Mains", name, notes: "", quantity, unitPriceCents });
  it("saves priced lines as a new version from the template, with the totals and a pricing table", async () => {
    await uploadTemplate();
    const event = await newEvent();
    const proposal = await newProposal(event);
    await library();
    const saved = await sam.send<ProposalDetail>("POST", `/api/proposals/${proposal.id}/generate`, {
      lines: [line("a", "Short rib", 3, 2500), line("b", "Chef station", 1, 10000), line("c", "Bread", 2, null)],
      percentRows: [{ id: "tax", label: "Sales tax", percent: 10 }],
    }, 200);
    expect(saved.currentVersion).toBe(2);
    expect(saved.versions.map((version) => version.number)).toEqual([2, 1]);
    expect(saved.currentGenerated).toBe(true);
    expect(saved.pricing).toMatchObject({ subtotalCents: 17500, totalCents: 19250, percentRows: [{ label: "Sales tax", percent: 10 }] });
    const [version] = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.id, saved.versions[0].id));
    const text = unzipText(objects.get(version.docx!.key)!);
    expect(text).toContain("Proposal for Fall gala");
    expect(text).toContain("Short rib");
    expect(text).toContain("$75.00");
    expect(text).toContain("$175.00");
    expect(text).toContain("Sales tax (10%)");
    expect(text).toContain("$192.50");
    // A later change to the record's details redrafts it with the same lines.
    await db.update(schema.leads).set({ guestCount: 140 }).where(eq(schema.leads.eventId, event.id));
    await library();
    const after = await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`);
    expect(after.currentVersion).toBe(3);
    expect(after.pricing?.totalCents).toBe(19250);
  });

  it("asks before replacing an uploaded version, and refuses at a stage that takes no versions", async () => {
    await uploadTemplate();
    const event = await newEvent();
    const proposal = await newProposal(event);
    await upload(proposal, { docx: docx() });
    const body = { lines: [line("a", "Short rib", 1, 2500)] };
    const ask = await sam.call("POST", `/api/proposals/${proposal.id}/generate`, body);
    expect(ask.status).toBe(409);
    expect(await ask.json()).toMatchObject({ error: { code: "CONFIRM_REPLACE" } });
    const saved = await sam.send<ProposalDetail>("POST", `/api/proposals/${proposal.id}/generate`, { ...body, confirmReplace: true }, 200);
    expect(saved.currentVersion).toBe(2);
    await move(proposal, "lost", "Went elsewhere");
    const refused = await sam.call("POST", `/api/proposals/${proposal.id}/generate`, { ...body, confirmReplace: true });
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("takes no new versions");
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).currentVersion).toBe(2);
  });

  it("refuses without a proposal template", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const response = await sam.call("POST", `/api/proposals/${proposal.id}/generate`, { lines: [] });
    expect(response.status).toBe(409);
    expect(await response.text()).toContain("proposal template");
  });
});

// A move to Closing may name the payment method, kept on the event.
describe("Active proposal", () => {
  const active = async (eventId: string) =>
    (await db.select({ id: schema.proposals.id }).from(schema.proposals)
      .where(sql`${proposalsOfRecord(eventId)} and ${schema.proposals.active} and ${schema.proposals.archivedAt} is null`))
      .map((row) => row.id);

  it("makes the first proposal Active and each new one Active", async () => {
    const event = await newEvent();
    const first = await newProposal(event, "Plated");
    expect(first.active).toBe(true);
    const second = await newProposal(event, "Buffet");
    expect(second.active).toBe(true);
    expect(await active(event.id)).toEqual([second.id]);
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${first.id}`)).active).toBe(false);
  });

  // Make active moves the mark, and the event's status sync and Event
  // details Proposal link follow it.
  it("moves Active to another proposal, which the event then uses", async () => {
    const event = await newEvent();
    const plated = await newProposal(event, "Plated");
    await upload(plated, { pdf: pdf("Plated.pdf") });
    const buffet = await newProposal(event, "Buffet");
    await upload(buffet, { pdf: pdf("Buffet.pdf") });
    const docs = async () => (await sam.send<{ proposal: { url: string | null } }>("GET", `/api/events/${event.id}/docs`)).proposal.url;
    // The Event details Proposal button opens the Active proposal's page.
    expect(await docs()).toBe(`/proposals/${buffet.id}`);
    const made = await sam.send<ProposalDetail>("POST", `/api/proposals/${plated.id}/activate`, {}, 200);
    expect(made.active).toBe(true);
    expect(await active(event.id)).toEqual([plated.id]);
    // An app page, never a file download.
    expect(await docs()).toBe(`/proposals/${plated.id}`);
    // A person moving the lead moves its Active proposal.
    const status = await admin.call("POST", `/api/leads/${(await leadOf(event)).id}/status`, { status: "negotiation", reason: "" });
    expect(status.status, await status.clone().text()).toBe(200);
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${plated.id}`)).stage).toBe("negotiation");
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${buffet.id}`)).stage).not.toBe("negotiation");
    // Already Active: nothing changes. Someone who can't write proposals can't.
    await sam.send("POST", `/api/proposals/${plated.id}/activate`, {}, 200);
    expect((await kit.call("POST", `/api/proposals/${buffet.id}/activate`, {})).status).toBe(403);
    // A salesperson who can't see the event gets 404.
    expect((await sue.call("POST", `/api/proposals/${buffet.id}/activate`, {})).status).toBe(404);
  });

  // Deleting the Active proposal makes the newest remaining one Active;
  // restoring it doesn't take the mark back.
  it("passes Active on when the Active proposal is deleted", async () => {
    const event = await newEvent();
    const plated = await newProposal(event, "Plated");
    const buffet = await newProposal(event, "Buffet");
    const family = await newProposal(event, "Family style");
    await sam.send("POST", `/api/proposals/${plated.id}/activate`, {}, 200);
    await sam.send("DELETE", `/api/proposals/${plated.id}`, undefined, 200);
    expect(await active(event.id)).toEqual([family.id]);
    await sam.send("DELETE", `/api/proposals/${family.id}`, undefined, 200);
    expect(await active(event.id)).toEqual([buffet.id]);
    await admin.send("POST", "/api/deletions/proposal/restore", { ids: [plated.id] }, 200);
    expect(await active(event.id)).toEqual([buffet.id]);
  });

  // Deleting a proposal's file on Documents deletes the proposal (restorable),
  // and Documents never makes a loose Proposal file.
  it("deletes the proposal from Documents and refuses loose Proposal uploads", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event, "Plated");
    await upload(proposal, { pdf: pdf() });
    await sam.send("POST", `/api/documents/${proposal.id}/archive`, {}, 200);
    expect((await sam.call("GET", `/api/proposals/${proposal.id}`)).status).toBe(404);
    await sam.send("POST", `/api/documents/${proposal.id}/restore`, {}, 200);
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).active).toBe(true);
    const loose = await admin.call("POST", "/api/documents", { name: "Menu", docType: "proposal", recordType: "event",
      recordId: event.id, fileName: "Menu.pdf", contentType: PDF_TYPE, size: 1000 });
    expect(loose.status).toBe(400);
    const retyped = await admin.call("PATCH", `/api/documents/${proposal.id}`, { docType: "other" });
    expect(retyped.status).toBe(400);
  });
});

describe("Payment method at Closing", () => {
  it("saves the method on the event with the lead's move to Closing, and none leaves it empty", async () => {
    const closing = async (event: FlowEvent, paymentMethod?: string) => {
      const lead = await leadOf(event);
      await sam.send("POST", `/api/leads/${lead.id}/status`, { status: "negotiation" }, 200);
      const moved = await sam.send<Lead>("POST", `/api/leads/${lead.id}/status`, { status: "closing", ...(paymentMethod && { paymentMethod }) }, 200);
      expect(moved.status).toBe("closing");
      return { lead, event: await sam.send<FlowEvent>("GET", `/api/events/${event.id}`) };
    };
    const first = await closing(await newEvent(), "zelle");
    expect(first.event).toMatchObject({ status: "pending", paymentMethod: "zelle" });
    const other = await closing(await newEvent("Spring brunch"));
    expect(other.event.paymentMethod).toBeNull();
    const bad = await sam.call("POST", `/api/leads/${other.lead.id}/status`, { status: "negotiation", paymentMethod: "bitcoin" });
    expect(bad.status).toBe(400);
  });

  it("saves the method when a proposal moves to Closing and in the event's Edit mode", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    await sam.send("POST", `/api/proposals/${proposal.id}/stage`, { stage: "closing", reason: "", paymentMethod: "check" }, 200);
    const reloaded = await sam.send<FlowEvent>("GET", `/api/events/${event.id}`);
    expect(reloaded.paymentMethod).toBe("check");
    const edited = await sam.send<FlowEvent>("PUT", `/api/events/${event.id}`, {
      title: reloaded.title, date: reloaded.date, startTime: reloaded.startTime, clientId: reloaded.client?.id ?? null,
      paymentMethod: "wire", updatedAt: reloaded.updatedAt,
    }, 200);
    expect(edited.paymentMethod).toBe("wire");
    // Omitted keeps it.
    const kept = await sam.send<FlowEvent>("PUT", `/api/events/${event.id}`, {
      title: edited.title, date: edited.date, startTime: edited.startTime, clientId: edited.client?.id ?? null, updatedAt: edited.updatedAt,
    }, 200);
    expect(kept.paymentMethod).toBe("wire");
  });
});

describe("bulk-imported proposals", () => {
  const importStage = (proposal: { id: string }, stage: string, as = admin) =>
    as.call("POST", `/api/proposals/${proposal.id}/import-stage`, { stage });

  it("takes the row's choice as its stage, without moving the lead or its event", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event, "Imported proposal", admin);
    await upload(proposal, { docx: docx(), pdf: pdf() });
    const response = await importStage(proposal, "closed");
    expect(response.status, await response.clone().text()).toBe(200);
    const imported = (await response.json()) as ProposalDetail;
    expect(imported).toMatchObject({ stage: "closed", currentVersion: 1 });
    expect(imported.history[0]).toMatchObject({ from: "p_creation", to: "closed", manual: false, reason: "Imported" });
    // History is imported as it was: the lead's status and its event's stay where they are.
    const [row] = await db.select({ status: schema.events.status }).from(schema.events).where(eq(schema.events.id, event.id));
    expect(row.status).toBe("pending");
    expect((await leadOf(event)).status).toBe("closing");
    // The same stage again changes nothing; Lost needs no reason here.
    expect((await importStage(proposal, "closed")).status).toBe(200);
    expect((await admin.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).history).toHaveLength(2);
    expect(((await (await importStage(proposal, "lost")).json()) as ProposalDetail).stage).toBe("lost");
  });

  it("is for whoever runs imports (Admin) only", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    expect((await importStage(proposal, "closed", sam)).status).toBe(403);
    expect((await importStage(proposal, "nonsense")).status).toBe(400);
  });
});
