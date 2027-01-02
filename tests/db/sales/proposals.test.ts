import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, isNull, sql } from "drizzle-orm";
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
import type { ContractListRow } from "../../../shared/contracts";
import { LIST_PAGE } from "../../../shared/list-pages";
import { emitAddendumReminders } from "../../../worker/records/sales/contracts";
import { insertItems } from "../../fixtures/inventory-tables";
import type { StructuredContext } from "../../../shared/structured-document";
import { leadOfEvent, proposalsOfRecord } from "../lead-of-event";
import type { Lead } from "../../../shared/leads";
import { eventNumber, expectPortions, latestFirst, manyEvents } from "./portions";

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
    status = method === "POST" && !path.endsWith("/status") && !path.endsWith("/complete")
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

const tables = sql`truncate table attachments, notes_docs, marketing_orders, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, approval_requests, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, clients, ingest_receipts, jobs, master_inventory_items, bar_inventory_items, kitchen_ingredients cascade`;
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
// A person's move of the lead, with what it records on the Active proposal.
const moveLead = (leadId: string, status: string, change: object = {}, as = sam) =>
  as.call("POST", `/api/leads/${leadId}/status`, { status, override: true, ...change });
const moved = async (response: Response | Promise<Response>) => {
  const answer = await response;
  expect(answer.status, await answer.clone().text()).toBe(200);
  return (await answer.json()) as Lead;
};
const refusal = async (response: Response | Promise<Response>) => {
  const answer = await response;
  return { status: answer.status, ...((await answer.json()) as { error: { code: string; message: string } }).error };
};
const jobTypes = async () =>
  (await db.select({ type: schema.jobs.type }).from(schema.jobs)).map(
    (row) => row.type,
  );

describe("proposal record", () => {
  it("creates a proposal in Client communication for the event's salesperson", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    expect(proposal).toMatchObject({
      eventId: event.id,
      clientId: event.client!.id,
      title: "Gala dinner",
      leadStatus: "closing",
      assignedSalesperson: { id: people.sam },
      currentVersion: null,
      versions: [],
      history: [],
    });
    // One or more proposals per event.
    await newProposal(event, "Cocktail option");
    const list = await sam.send<Proposal[]>(
      "GET",
      `/api/proposals?eventId=${event.id}`,
    );
    expect(list.map((row) => row.title)).toEqual(["Gala dinner", "Cocktail option"]);
    expect(await jobTypes()).toContain("event:proposal.created");
  });

  it("has no status to set: the old addresses are gone and saving it takes none", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const contract = { signedAt: "2026-11-02T12:00:00.000Z", clientSigner: "Client", salespersonSigner: "Sam", cardOnFile: false, cardLast4: null, attachmentId: null, noFullCardNumberConfirmed: false };
    for (const as of [admin, sam])
      for (const [path, body] of [["stage", { stage: "negotiation" }], ["import-stage", { stage: "closed" }],
        ["sent", { sentAt: "2026-11-01T12:00:00.000Z", method: "email" }], ["contracts", contract]] as const)
        expect((await as.call("POST", `/api/proposals/${proposal.id}/${path}`, body)).status, path).toBe(404);
    const [before] = await db.select().from(schema.proposals);
    await sam.call("PUT", `/api/proposals/${proposal.id}`, { title: "Gala dinner", stage: "closed", leadStatus: "closed" });
    const [after] = await db.select().from(schema.proposals);
    expect(after.stage).toBe(before.stage);
    expect((await leadOf(event)).status).toBe("closing");
    expect(await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).toMatchObject({ leadStatus: "closing", history: [] });
  });

  it("shows proposals only to sales roles on events they can open", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    expect((await sue.call("GET", `/api/proposals/${proposal.id}`)).status).toBe(404);
    expect(
      (await sue.call("GET", `/api/proposals?eventId=${event.id}`)).status,
    ).toBe(404);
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
      assignedSalespersonId: people.sue,
    });
    expect(updated).toMatchObject({
      title: "Plated dinner",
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

describe("proposal sending, revision, booking and addendum", () => {
  const mapping = (versionId: string, guestCount: string, rentalId: string) => ({
    versionId, totalCents: 100_000, fields: { guestCount: { value: guestCount, sourceBlockId: null } },
    lines: [{ id: "chairs", kind: "rental", section: "", name: "Chairs", notes: "", quantity: 20, sourceBlockId: null, catalogId: rentalId, notTracked: false }],
    staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
  });
  const setMapping = async (proposalId: string, data: ReturnType<typeof mapping>) => {
    const response = await sam.call("PUT", `/api/proposals/${proposalId}/mapping`, data);
    expect(response.status, await response.clone().text()).toBe(200);
  };
  const sent = { sentAt: "2026-11-01T12:00:00.000Z", method: "email" };
  const contract = { signedAt: "2026-11-02T12:00:00.000Z", clientSigner: "Client", salespersonSigner: "Sam", cardOnFile: true, cardLast4: "1234", attachmentId: null, noFullCardNumberConfirmed: false };
  const newLead = async () => {
    const juniper = await sam.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] });
    const lead = await sam.send<Lead>("POST", "/api/leads", {
      name: "Jordan Example", email: "jordan@example.test", source: "Phone", eventName: "Fall gala", eventDate: "2026-11-14", guestCount: 100,
    });
    return sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { clientId: juniper.id });
  };
  const ofLead = (lead: Lead, title: string) => sam.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title });
  const detail = (id: string) => sam.send<ProposalDetail>("GET", `/api/proposals/${id}`);
  const jobsOf = async (type: string) => (await db.select().from(schema.jobs)).filter((job) => job.type === type);

  it("a lead's move to P Sent records when and how on its Active proposal, with no approval step", async () => {
    const lead = await newLead();
    const plated = await ofLead(lead, "Plated");
    await upload(plated, { docx: docx() });
    const buffet = await ofLead(lead, "Buffet");
    await upload(buffet, { docx: docx() });
    await sam.send("POST", `/api/proposals/${plated.id}/activate`, {}, 200);
    await db.delete(schema.jobs);
    expect((await moved(moveLead(lead.id, "p_sent", { sent: { ...sent, method: "google_docs" } }))).status).toBe("p_sent");
    expect(await detail(plated.id)).toMatchObject({ leadStatus: "p_sent", sentAt: sent.sentAt, sentMethod: "google_docs" });
    expect((await detail(plated.id)).versions[0].sentAt).toBe(sent.sentAt);
    expect(await detail(buffet.id)).toMatchObject({ leadStatus: "p_sent", sentAt: null, sentMethod: null });
    expect(await db.select().from(schema.approvalRequests)).toEqual([]);
    // Whatever follows a lead's move runs off one event, once.
    expect(await jobsOf("event:lead.status_changed")).toHaveLength(1);
    expect((await jobTypes()).filter((type) => type.includes("stage_changed"))).toEqual([]);
    const [audit] = (await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, plated.id))).filter((row) => "sentAt" in row.changes);
    expect(audit).toMatchObject({ action: "update", createdBy: people.sam });
  });

  it("a lead with no proposal moves to P Sent and Closed with nothing recorded, and a proposal with no version refuses a sent date", async () => {
    const lead = await newLead();
    // P Creation is skipped, so no proposal was started for it.
    expect((await moved(moveLead(lead.id, "p_sent", { sent }))).status).toBe("p_sent");
    expect((await moved(moveLead(lead.id, "closed", { sent, contract }))).status).toBe("closed");
    expect(await db.select().from(schema.contracts)).toEqual([]);
    const other = await newLead();
    await ofLead(other, "Plated");
    expect(await refusal(moveLead(other.id, "p_sent", { sent }))).toMatchObject({ status: 409, code: "VERSION_REQUIRED", message: "Add a version of the proposal first." });
    expect((await sam.send<Lead>("GET", `/api/leads/${other.id}`)).status).toBe("inquiry");
    // Without the record the move goes ahead.
    expect((await moved(moveLead(other.id, "p_sent"))).status).toBe("p_sent");
  });

  it("moves the lead to Closed with its signed contract, once the proposal has a sent date, and keeps the first booking date", async () => {
    const event = await newEvent();
    const { id: leadId } = await leadOf(event);
    const proposal = await newProposal(event);
    const [item] = await insertItems(db, { name: "Chairs", kind: "rental", category: "Furniture" });
    const first = await upload(proposal, { docx: docx() });
    await setMapping(proposal.id, mapping(first.versions[0].id, "100", item.id));
    // Not sent yet: refused, and nothing of the move stays.
    expect(await refusal(moveLead(leadId, "closed", { contract }))).toMatchObject({ status: 409, code: "INVALID_TRANSITION", message: "Record when the proposal was sent before its signed contract." });
    expect((await moveLead(leadId, "closed", { sent, contract: { ...contract, cardLast4: "12345" } })).status).toBe(400);
    expect((await leadOf(event)).status).toBe("closing");
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).status).toBe("pending");
    expect(await db.select().from(schema.contracts)).toEqual([]);
    expect((await detail(proposal.id)).sentAt).toBeNull();
    await db.delete(schema.jobs);
    await moved(moveLead(leadId, "closed", { sent, contract }));
    expect(await jobsOf("event:lead.status_changed")).toHaveLength(1);
    expect(await jobsOf("event:event.preparation")).toHaveLength(1);
    // Leads › Contracts lists it against the Active proposal.
    const allContracts = await sam.send<{ eventId: string; eventTitle: string; openAddendums: number }[]>("GET", "/api/proposals/contracts/all");
    expect(allContracts).toMatchObject([{ eventId: event.id, eventTitle: event.title, proposalId: proposal.id, proposalTitle: "Gala dinner", versionId: first.versions[0].id, clientSigner: "Client", openAddendums: 0 }]);
    expect((await kit.call("GET", "/api/proposals/contracts/all")).status).toBe(403);
    expect(await sue.send<unknown[]>("GET", "/api/proposals/contracts/all")).toEqual([]);
    const booked = await sam.send<FlowEvent>("GET", `/api/events/${event.id}`);
    expect(booked).toMatchObject({ status: "preparation", bookedAt: contract.signedAt });
    expect((await leadOf(event)).status).toBe("closed");
    expect(await db.select().from(schema.reservations)).toMatchObject([{ eventId: event.id, itemId: item.id, quantity: 20, status: "confirmed" }]);

    // A new version goes on a proposal that was sent and signed; nothing moves.
    const second = await upload(proposal, { docx: docx("Revised.docx") });
    expect(second).toMatchObject({ leadStatus: "closed", currentVersion: 2 });
    expect(second.versions.find((version) => version.number === 1)?.sentAt).toBe(sent.sentAt);
    expect((await leadOf(event)).status).toBe("closed");
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).planningStaleAt).not.toBeNull();
    await setMapping(proposal.id, mapping(second.versions[0].id, "120", item.id));
    const revised = await detail(proposal.id);
    expect(revised.changeLog.filter((change) => change.path === "fields.guestCount")).toMatchObject([{ oldValue: 100, newValue: 120 }]);
    // Back to Closing and Closed again with the revised contract.
    await moved(moveLead(leadId, "closing"));
    await moved(moveLead(leadId, "closed", { sent, contract: { ...contract, signedAt: "2026-11-05T12:00:00.000Z" } }));
    expect(await db.select().from(schema.contracts)).toHaveLength(2);
    expect((await sam.send<FlowEvent>("GET", `/api/events/${event.id}`)).bookedAt).toBe(contract.signedAt);
    const changeId = revised.changeLog.find((change) => change.path === "fields.guestCount")!.id;
    const addendumResponse = await sam.call("POST", `/api/proposals/event/${event.id}/addendums`, { proposalVersionId: second.versions[0].id, changeIds: [changeId], sentAt: "2026-11-01T12:00:00.000Z" });
    expect(addendumResponse.status, await addendumResponse.clone().text()).toBe(201);
    expect(await emitAddendumReminders(db, new Date("2026-11-05T12:00:00.000Z"))).toBe(1);
    expect(await emitAddendumReminders(db, new Date("2026-11-06T12:00:00.000Z"))).toBe(0);
    expect((await jobTypes()).filter((type) => type === "event:addendum.reminder")).toHaveLength(1);
  });

  it("records the contract when the event's status makes the same move", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    await upload(proposal, { docx: docx() });
    await db.delete(schema.jobs);
    const response = await sam.call("POST", `/api/events/${event.id}/status`, { status: "preparation", sent, contract });
    expect(response.status, await response.clone().text()).toBe(200);
    expect((await leadOf(event)).status).toBe("closed");
    expect(await db.select().from(schema.contracts)).toMatchObject([{ proposalId: proposal.id, eventId: event.id, clientSigner: "Client" }]);
    expect(await jobsOf("event:lead.status_changed")).toHaveLength(1);
    expect(await jobsOf("event:event.preparation")).toHaveLength(1);
  });

  it("keeps the note a lead was marked Lost with, and takes no new version then", async () => {
    const event = await newEvent();
    const { id: leadId } = await leadOf(event);
    const proposal = await newProposal(event);
    await upload(proposal, { docx: docx() });
    await moved(moveLead(leadId, "p_sent", { sent }));
    // Sent: still takes a new version, and the lead stays where it is.
    expect(await upload(proposal, { docx: docx("Second.docx") })).toMatchObject({ currentVersion: 2, leadStatus: "p_sent" });
    expect((await moved(moveLead(leadId, "lost", { reason: "Went with another caterer" }))).lostReason).toBe("Went with another caterer");
    expect(await refusal(sam.call("POST", `/api/proposals/${proposal.id}/versions`, { docx: docx("Third.docx") })))
      .toMatchObject({ status: 409, message: "This proposal's lead is Lost, so it takes no new versions." });
    expect(await detail(proposal.id)).toMatchObject({ leadStatus: "lost", currentVersion: 2 });
  });

  it("records only what the person may: another salesperson moves nothing, and no kitchen role does", async () => {
    const event = await newEvent();
    const { id: leadId } = await leadOf(event);
    await upload(await newProposal(event), { docx: docx() });
    expect((await moveLead(leadId, "closed", { sent, contract }, sue)).status).toBe(404);
    expect((await moveLead(leadId, "closed", { sent, contract }, kit)).status).toBe(403);
    expect((await leadOf(event)).status).toBe("closing");
    expect(await db.select().from(schema.contracts)).toEqual([]);
  });

  it("holds the rentals of a proposal sent before its lead had an event once the lead reaches Closing, confirmed at Closed", async () => {
    const lead = await newLead();
    const proposal = await ofLead(lead, "Gala dinner");
    const [item] = await insertItems(db, { name: "Chairs", kind: "rental", category: "Furniture" });
    const first = await upload(proposal, { docx: docx() });
    await setMapping(proposal.id, mapping(first.versions[0].id, "100", item.id));
    await moved(moveLead(lead.id, "p_sent", { sent }));
    // Sent while the lead has no event: nothing to hold the chairs for yet.
    expect(await db.select().from(schema.reservations)).toEqual([]);

    await moved(moveLead(lead.id, "closing"));
    const [event] = await db.select().from(schema.events).where(eq(schema.events.leadId, lead.id));
    expect(await db.select().from(schema.reservations)).toMatchObject([{ eventId: event.id, itemId: item.id, quantity: 20, status: "tentative" }]);
    await moved(moveLead(lead.id, "closed"));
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
});

describe("proposal file upload and versions", () => {
  it("numbers each upload, marks the newest current and keeps older ones downloadable", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const first = await upload(proposal, { docx: docx(), pdf: pdf() });
    expect(first.currentVersion).toBe(1);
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
    // One link per file, which opens it inline under the uploaded file's name.
    expect(new URL(v1.pdf!.url).searchParams.get("response-content-disposition")).toMatch(/^inline; filename="Gala proposal\.pdf"/);
    expect(Object.keys(v1.pdf!).sort()).toEqual(["fileName", "size", "url"]);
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
    const documents = await admin.send<{ id: string; proposalId: string | null }[]>("GET", "/api/documents?docType=proposal");
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ id: proposal.id, proposalId: proposal.id });
    const opened = () => admin.send<{ versions: { fileName: string; downloadUrl: string | null }[] }>("GET", `/api/documents/${proposal.id}`);
    const { versions } = await opened();
    expect(versions.map((version) => version.fileName)).toEqual(["Luana_Holiday_Party_125.pdf"]);
    expect(new URL(versions[0].downloadUrl!).searchParams.get("response-content-disposition"))
      .toMatch(/^attachment; filename="Luana_Holiday_Party_125\.pdf"/);
    // A second version stays one document.
    await upload(proposal, { docx: docx(), pdf: pdf() });
    expect(await admin.send("GET", "/api/documents?docType=proposal")).toHaveLength(1);
    expect((await opened()).versions).toHaveLength(2);
  });

  it("takes no versions on a Lost lead's proposal", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    await moved(moveLead((await leadOf(event)).id, "lost", { reason: "Client went quiet" }));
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
      final: false,
    });
    expect(byId.get(cocktails.id)).toMatchObject({ versionNumber: 1, docx: { fileName: "Cocktails.docx" } });
    expect(byId.get(never.id)).toMatchObject({ versionId: null, versionNumber: null, uploadedAt: null, docx: null, pdf: null });
    expect(listed.filter((row) => row.uploadedAt).map((row) => row.proposalId)).toEqual([dinner.id, cocktails.id]);
    // No event details beyond the name.
    expect(Object.keys(listed[0].lead).sort()).toEqual(["id", "name", "status"]);
    // It names the files and links none, so it answers without file storage too.
    expect(JSON.stringify(listed)).not.toContain("https://");
    const bare = createApp({ withDb, resolveActor: async () => ({ userId: people.sam, role: "salesperson", employmentType: "full_time" }) });
    const answer = await bare.request("/api/proposals/files", {}, { ASSETS: env.ASSETS });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(listed);
    // An archived proposal leaves the library.
    await db.update(schema.proposals).set({ archivedAt: new Date() }).where(eq(schema.proposals.id, cocktails.id));
    expect((await files()).map((row) => row.proposalId).sort()).toEqual([dinner.id, never.id].sort());
  });

  it("shows no label by default and Final once its contract is signed", async () => {
    const event = await newEvent();
    const proposal = await newProposal(event);
    const uploaded = await upload(proposal, { docx: docx(), pdf: pdf() });
    const versionId = uploaded.versions[0].id;
    expect(await files()).toMatchObject([{ final: false, pdf: { fileName: "Gala proposal.pdf" } }]);
    // Its lead at Closed alone doesn't make it Final; a signed contract does.
    await moved(moveLead((await leadOf(event)).id, "closed"));
    expect((await files())[0].final).toBe(false);
    await db.insert(schema.contracts).values({ eventId: event.id, proposalId: proposal.id, versionId,
      signedAt: new Date("2026-10-03T12:00:00.000Z"), clientSigner: "Client", salespersonSigner: "Sam" });
    expect((await files())[0]).toMatchObject({ final: true });
    // A newer version is not the signed contract.
    const next = await upload(proposal, { docx: docx("Addendum.docx") });
    expect((await files())[0]).toMatchObject({ versionId: next.versions[0].id, final: false });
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

describe("more contracts and proposals than two portions hold", () => {
  // Each event's lead with one proposal, seven of them created at one time.
  const seed = async () => {
    await manyEvents(db, 1_202, { mine: people.sam, theirs: people.sue });
    await db.execute(sql`insert into leads (event_name, status, assigned_salesperson_id, event_id) select title, 'closed', assigned_salesperson_id, id from events`);
    await db.execute(sql`update events e set lead_id = l.id from leads l where l.event_id = e.id`);
    await db.execute(sql`insert into proposals (lead_id, title, created_at) select e.lead_id, 'Proposal of ' || e.title, e.starts_at - interval '100 days' from events e`);
  };
  const addVersion = (number: number, days: number, which = sql`true`) => db.execute(sql`
    insert into proposal_versions (proposal_id, number, status, completed_at, docx)
    select p.id, ${number}::int, 'ready', p.created_at + ${days}::int * interval '1 day', jsonb_build_object('key', p.id || '/${sql.raw(String(number))}.docx', 'fileName', e.title || ' v${sql.raw(String(number))}.docx', 'contentType', ${DOCX_TYPE}::text, 'size', 10)
    from proposals p join events e on e.lead_id = p.lead_id where ${which}
  `);
  const idsOf = <Row extends { owner: string | null; at: Date; createdAt: Date; id: string }>(rows: Row[], owner?: string) =>
    latestFirst(owner ? rows.filter((row) => row.owner === owner) : rows);

  it("answers the contracts in portions, the latest signed first, each with its event's open addendums and its file's document", async () => {
    await seed();
    await addVersion(1, 1);
    await db.execute(sql`
      insert into contracts (event_id, proposal_id, version_id, signed_at, client_signer, salesperson_signer, created_at)
      select e.id, p.id, v.id, e.starts_at, 'Client', 'Sam', now() - (${eventNumber} % 3) * interval '1 minute'
      from events e join proposals p on p.lead_id = e.lead_id join proposal_versions v on v.proposal_id = p.id
    `);
    const eventNamed = async (title: string) => (await db.select().from(schema.events).where(eq(schema.events.title, title)))[0].id;
    await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.title, "Event 10"));
    await db.update(schema.contracts).set({ archivedAt: new Date() }).where(eq(schema.contracts.eventId, await eventNamed("Event 11")));
    // Out for signature: two on one of the oldest, one on one of the latest.
    // One signed and one removed don't count.
    const [oldest, latest] = [await eventNamed("Event 5"), await eventNamed("Event 1201")];
    const [contract] = await db.select().from(schema.contracts).where(eq(schema.contracts.eventId, oldest));
    const addendum = { eventId: oldest, proposalId: contract.proposalId, proposalVersionId: contract.versionId, sentAt: new Date() };
    await db.insert(schema.addendums).values([addendum, addendum, { ...addendum, signedAt: new Date() }, { ...addendum, archivedAt: new Date() }, { ...addendum, eventId: latest }]);
    // Its file is the second version of a document.
    const [documentId, attachmentId] = [crypto.randomUUID(), crypto.randomUUID()];
    await db.insert(schema.attachments).values({ id: attachmentId, documentId, versionNumber: 2, recordType: "event", recordId: oldest, fileName: "contract.pdf", docType: "contract", status: "ready", variants: [] });
    await db.update(schema.contracts).set({ attachmentId }).where(eq(schema.contracts.id, contract.id));

    const live = await db.select({ id: schema.contracts.id, at: schema.contracts.signedAt, createdAt: schema.contracts.createdAt, owner: schema.events.assignedSalespersonId })
      .from(schema.contracts).innerJoin(schema.events, eq(schema.events.id, schema.contracts.eventId))
      .where(and(isNull(schema.contracts.archivedAt), isNull(schema.events.archivedAt)));
    expect(live).toHaveLength(1_200);
    const path = "/api/proposals/contracts/all";
    const { pages } = await expectPortions<ContractListRow>((asked) => admin.call("GET", asked), path, LIST_PAGE.contracts, (row) => row.id, idsOf(live));
    await expectPortions<ContractListRow>((asked) => sam.call("GET", asked), path, LIST_PAGE.contracts, (row) => row.id, idsOf(live, people.sam));
    expect(pages.at(-1)!.find((row) => row.id === contract.id)).toMatchObject({ eventTitle: "Event 5", openAddendums: 2, attachmentId, documentId });
    expect(pages.flat().filter((row) => row.openAddendums).map((row) => [row.eventTitle, row.openAddendums])).toEqual([["Event 1201", 1], ["Event 5", 2]]);
    expect(pages.flat().filter((row) => row.documentId)).toHaveLength(1);
  });

  it("answers the proposals in portions, by the latest upload or by creation, each with its latest version", async () => {
    await seed();
    // One in four has no version, one in four a second one, uploaded long after.
    await addVersion(1, 1, sql`${eventNumber} % 4 <> 1`);
    await addVersion(2, 90, sql`${eventNumber} % 4 = 0`);
    // An upload that never finished is no version.
    await db.execute(sql`insert into proposal_versions (proposal_id, status, docx) select p.id, 'pending', '{"key":"pending.docx","fileName":"pending.docx","contentType":"text/plain","size":1}' from proposals p`);
    await db.update(schema.proposals).set({ archivedAt: new Date() }).where(eq(schema.proposals.title, "Proposal of Event 10"));
    await db.update(schema.leads).set({ archivedAt: new Date() }).where(eq(schema.leads.eventName, "Event 11"));

    const versions = await db.select().from(schema.proposalVersions).where(eq(schema.proposalVersions.status, "ready"));
    const latestOf = new Map<string, (typeof versions)[number]>();
    for (const version of versions) if (version.number! > (latestOf.get(version.proposalId)?.number ?? 0)) latestOf.set(version.proposalId, version);
    const live = (await db.select({ id: schema.proposals.id, createdAt: schema.proposals.createdAt, owner: schema.leads.assignedSalespersonId })
      .from(schema.proposals).innerJoin(schema.leads, eq(schema.leads.id, schema.proposals.leadId))
      .where(and(isNull(schema.proposals.archivedAt), isNull(schema.leads.archivedAt))))
      .map((row) => ({ ...row, at: latestOf.get(row.id)?.completedAt ?? row.createdAt }));
    expect(live).toHaveLength(1_200);
    const { rows } = await expectPortions<ProposalLibraryFile>((asked) => admin.call("GET", asked), "/api/proposals/files", LIST_PAGE.proposals, (row) => row.proposalId, idsOf(live));
    await expectPortions<ProposalLibraryFile>((asked) => sam.call("GET", asked), "/api/proposals/files", LIST_PAGE.proposals, (row) => row.proposalId, idsOf(live, people.sam));
    const shown = (row: ProposalLibraryFile) => [row.proposalId, row.versionId, row.versionNumber, row.uploadedAt, row.docx?.fileName ?? null];
    expect(rows.map(shown)).toEqual(rows.map(({ proposalId, lead }) => {
      const version = latestOf.get(proposalId);
      return [proposalId, version?.id ?? null, version?.number ?? null, version?.completedAt?.toISOString() ?? null, version ? `${lead.name} v${version.number}.docx` : null];
    }));
  });
});

// Opening a page never makes or changes a proposal. A version is saved only by
// a person: an upload, or a save in the editor. Word drafts an earlier
// generator made stay as they are.
describe("proposals without a file, and Word drafts", () => {
  beforeEach(async () => { await db.delete(schema.attachments); });
  const library = () => sam.send<ProposalLibraryFile[]>("GET", "/api/proposals/files");
  const detail = (id: string) => sam.send<ProposalDetail>("GET", `/api/proposals/${id}`);
  const rows = async () => ({
    proposals: await db.select().from(schema.proposals).orderBy(schema.proposals.id),
    versions: await db.select().from(schema.proposalVersions).orderBy(schema.proposalVersions.id),
    files: await db.select().from(schema.attachments).orderBy(schema.attachments.id),
  });
  // A Word file in Documents › Templates.
  const wordTemplate = () => db.insert(schema.attachments).values({ recordType: "document", recordId: crypto.randomUUID(),
    documentId: crypto.randomUUID(), fileName: "Proposal template.docx", displayName: "Proposal template", docType: "template", status: "ready",
    variants: [{ name: "original", key: "documents/template/original.docx", contentType: DOCX_TYPE, size: 100 }] });
  // A version an earlier generator filled in, with its priced lines.
  const wordDraft = async (proposalId: string) => {
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId, number: 1, status: "ready", completedAt: new Date("2026-10-01T12:00:00Z"),
      docx: { key: `proposal/${proposalId}/draft.docx`, fileName: "Gala-dinner-draft.docx", contentType: DOCX_TYPE, size: 900 },
      draft: { values: { eventTitle: "Fall gala", clientName: "Juniper & Co.", guestCount: "100" }, unfilled: ["Phone", "Menu option"] },
      pricing: {
        lines: [{ id: "drink:x", kind: "drink", section: "Drinks", name: "Synthetic open bar", notes: "", quantity: 100, unitPriceCents: 4_500 }],
        percentRows: [], subtotalCents: 450_000, totalCents: 450_000,
      },
    }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposalId));
    return version;
  };

  it("Proposals and Documents leave a proposal without a version, and a Word draft whose lead changed, as they are", async () => {
    await wordTemplate();
    const empty = await newProposal(await newEvent());
    const brunch = await newEvent("Spring brunch");
    const drafted = await newProposal(brunch, "Brunch");
    await wordDraft(drafted.id);
    await db.update(schema.leads).set({ guestCount: 140, location: "1 Synthetic Way" }).where(eq(schema.leads.eventId, brunch.id));
    const before = await rows();
    for (let visit = 0; visit < 2; visit++) {
      const listed = await library();
      expect(listed.find((row) => row.proposalId === empty.id)).toMatchObject({ docx: null, pdf: null, unfinished: false });
      expect(listed.find((row) => row.proposalId === drafted.id)).toMatchObject({ versionNumber: 1, unfinished: true });
      await sam.send("GET", "/api/documents");
      await detail(empty.id);
      await detail(drafted.id);
    }
    expect(await rows()).toEqual(before);
  });

  it("P Creation makes one proposal without a version, and saving its editor makes version 1", async () => {
    await wordTemplate();
    const lead = await sam.send<Lead>("POST", "/api/leads", { source: "Phone", name: "Juniper Example", eventName: "Fall gala", eventDate: "2026-11-14" }, 201);
    const ofLead = () => db.select().from(schema.proposals).where(eq(schema.proposals.leadId, lead.id));
    expect(await ofLead()).toHaveLength(0);
    await moved(moveLead(lead.id, "p_creation"));
    const made = await ofLead();
    expect(made).toMatchObject([{ title: "Fall gala", currentVersionId: null }]);
    expect(await detail(made[0].id)).toMatchObject({ currentVersion: null, versions: [], unfinished: false });
    // Edit opens the editor filled from the default template and the lead.
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${made[0].id}/structured/new`, {}, 200);
    expect(fresh.versionId).toBeNull();
    expect(fresh.values).toMatchObject({ eventTitle: "Fall gala" });
    const ticket = await sam.send<ProposalUploadTicket>("POST", `/api/proposals/${made[0].id}/versions`,
      { docx: docx(), pdf: pdf(), document: { ...fresh.document, values: fresh.values } });
    arrive(ticket, { docx: docx().size, pdf: pdf().size });
    expect(await sam.send<ProposalDetail>("POST", `/api/proposals/${made[0].id}/versions/${ticket.versionId}/complete`))
      .toMatchObject({ currentVersion: 1, versions: [{ number: 1, structured: true }] });
    expect(await ofLead()).toHaveLength(1);
  });

  it("saving a lead or its guest count makes no version, and a sent proposal keeps its sent date", async () => {
    await wordTemplate();
    const event = await newEvent();
    const lead = await leadOf(event);
    const proposal = await newProposal(event);
    const version = await wordDraft(proposal.id);
    const sentAt = new Date("2026-10-02T12:00:00Z");
    await db.update(schema.proposals).set({ sentAt, sentMethod: "email" }).where(eq(schema.proposals.id, proposal.id));
    await db.update(schema.proposalVersions).set({ sentAt, sentMethod: "email" }).where(eq(schema.proposalVersions.id, version.id));
    const before = await rows();
    await sam.send<Lead>("PUT", `/api/leads/${lead.id}`, { guestCount: 150, eventName: "Fall gala dinner" });
    expect((await rows()).versions).toEqual(before.versions);
    expect(await detail(proposal.id)).toMatchObject({ currentVersion: 1, sentAt: sentAt.toISOString() });
  });

  it("a Word draft still shows its file, its total and Unfinished, and New from template starts the editor beside it", async () => {
    const proposal = await newProposal(await newEvent());
    const version = await wordDraft(proposal.id);
    const shown = await detail(proposal.id);
    expect(shown).toMatchObject({ currentVersion: 1, unfinished: true, totalCents: 450_000, currentGenerated: true,
      versions: [{ id: version.id, number: 1, structured: false, docx: { fileName: "Gala-dinner-draft.docx" } }] });
    expect(shown.pricing?.lines).toMatchObject([{ name: "Synthetic open bar", quantity: 100 }]);
    expect((await library())[0]).toMatchObject({ unfinished: true });
    const fresh = await sam.send<StructuredContext>("POST", `/api/proposals/${proposal.id}/structured/new`, {}, 200);
    expect(fresh.versionId).toBeNull();
    // Nothing is saved until the person saves; an upload then takes its place.
    expect((await detail(proposal.id)).currentVersion).toBe(1);
    await upload(proposal, { docx: docx() });
    expect((await library())[0]).toMatchObject({ versionNumber: 2, unfinished: false });
  });

  it("no address fills a Word template any more", async () => {
    const proposal = await newProposal(await newEvent());
    expect((await sam.call("POST", `/api/proposals/${proposal.id}/generate`, { lines: [] })).status).toBe(404);
  });

  // The Proposals list's notice follows the structured default
  // template (Company settings › Company › Templates), seeded as the base default.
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
    // Every proposal of the lead shows the lead's status.
    const status = await admin.call("POST", `/api/leads/${(await leadOf(event)).id}/status`, { status: "negotiation", reason: "" });
    expect(status.status, await status.clone().text()).toBe(200);
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${plated.id}`)).leadStatus).toBe("negotiation");
    expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${buffet.id}`)).leadStatus).toBe("negotiation");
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

  it("saves the method in the event's Edit mode", async () => {
    const event = await newEvent();
    const { id: leadId } = await leadOf(event);
    await moved(moveLead(leadId, "negotiation"));
    await moved(moveLead(leadId, "closing", { paymentMethod: "check" }));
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
