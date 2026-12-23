import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { attachments, auditLog, beos, contracts, deletions, proposals, proposalVersions } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { DeletedRecord } from "../../../shared/deletions";
import { DOCX_TYPE, type Proposal, type ProposalDetail, type ProposalLibraryFile } from "../../../shared/proposals";

// Deleting a proposal archives it with its versions (restorable from
// Company settings › History); the Admin can delete it permanently, removing its files.
// Only the Admin and the record's salesperson; a signed or BEO'd
// proposal only by the Admin.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
// The bucket, standing in for the file store.
const bucket = new Set<string>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: {
    head: async () => null,
    delete: async (keys: string | string[]) => {
      for (const key of [keys].flat()) bucket.delete(key);
    },
  },
};
const people: Record<"admin" | "sam" | "mia", Actor> = {
  admin: { userId: "f4000000-0000-4000-8000-000000000001", role: "admin" },
  sam: { userId: "f4000000-0000-4000-8000-000000000002", role: "salesperson" },
  // Sees every event and writes proposals, but is neither Admin nor the salesperson.
  mia: { userId: "f4000000-0000-4000-8000-000000000003", role: "sales_manager" as Role },
};
const as = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => people[who] });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      env,
    );
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
};
const admin = as("admin");
const sam = as("sam");
const mia = as("mia");

const tables = sql`truncate table marketing_orders, deletions, approval_requests, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, attachments, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, audit_log, event_status_history, event_salespeople, events, client_contacts, clients, jobs cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  bucket.clear();
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

// Sam's event with one proposal and one uploaded version (files in the bucket and
// on the event's Documents).
const setup = async () => {
  const juniper = await sam<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] }, 201);
  const event = await sam<FlowEvent>("POST", "/api/events", { title: "Fall gala", date: "2026-11-14", startTime: "18:00", clientId: juniper.id }, 201);
  await leadOfEvent(db, event.id);
  const proposal = await sam<ProposalDetail>("POST", "/api/proposals", { eventId: event.id, title: "Gala dinner" }, 201);
  const versionId = crypto.randomUUID();
  const docx = { key: `proposal/${proposal.id}/${versionId}/proposal.docx`, fileName: "gala.docx", contentType: DOCX_TYPE, size: 10 };
  const pdf = { key: `proposal/${proposal.id}/${versionId}/proposal.pdf`, fileName: "gala.pdf", contentType: "application/pdf", size: 10 };
  await db.insert(proposalVersions).values({ id: versionId, proposalId: proposal.id, docx, pdf, status: "ready", number: 1, completedAt: new Date() });
  await db.update(proposals).set({ currentVersionId: versionId }).where(eq(proposals.id, proposal.id));
  await db.insert(attachments).values({
    recordType: "event", recordId: event.id, group: "generated", fileName: docx.fileName, documentId: proposal.id,
    displayName: proposal.title, docType: "proposal", versionNumber: 1, status: "ready",
    variants: [{ name: "original", key: docx.key, contentType: docx.contentType, size: docx.size }],
  });
  bucket.add(docx.key);
  bucket.add(pdf.key);
  return { event, proposal, versionId };
};
const listed = async (eventId: string) => (await sam<Proposal[]>("GET", `/api/proposals?eventId=${eventId}`)).map((row) => row.id);

describe("delete a proposal", () => {
  it("archives it with its versions, and Company settings › History restores both", async () => {
    const { event, proposal, versionId } = await setup();
    // The record's salesperson may delete it and sees Delete.
    expect((await sam<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).canDelete).toBe(true);
    expect(await sam("DELETE", `/api/proposals/${proposal.id}`)).toEqual({ id: proposal.id, deleted: true });

    expect(await listed(event.id)).toEqual([]);
    expect((await admin<ProposalLibraryFile[]>("GET", "/api/proposals/files")).map((row) => row.proposalId)).toEqual([]);
    await sam("GET", `/api/proposals/${proposal.id}`, undefined, 404);
    const [version] = await db.select().from(proposalVersions).where(eq(proposalVersions.id, versionId));
    expect(version.archivedAt).not.toBeNull();
    const [document] = await db.select().from(attachments).where(eq(attachments.documentId, proposal.id));
    expect(document.archivedAt).not.toBeNull();
    // Stage history and the audit log are kept; the delete is audited.
    expect((await db.select().from(auditLog).where(eq(auditLog.entityId, proposal.id))).map((row) => row.action)).toContain("archive");

    const archived = await admin<DeletedRecord[]>("GET", "/api/deletions");
    expect(archived).toEqual([expect.objectContaining({ entityType: "proposal", entityId: proposal.id, name: "Gala dinner" })]);
    await admin("POST", "/api/deletions/proposal/restore", { ids: [proposal.id] });

    expect(await listed(event.id)).toEqual([proposal.id]);
    const restored = await sam<ProposalDetail>("GET", `/api/proposals/${proposal.id}`);
    expect(restored.versions.map((row) => row.id)).toEqual([versionId]);
    const [back] = await db.select().from(attachments).where(eq(attachments.documentId, proposal.id));
    expect(back.archivedAt).toBeNull();
    expect((await db.select().from(auditLog).where(eq(auditLog.entityId, proposal.id))).map((row) => row.action)).toContain("restore");
  });

  it("deletes it permanently from Company settings › History, removing its files", async () => {
    const { proposal } = await setup();
    await sam("DELETE", `/api/proposals/${proposal.id}`);
    // Only the Admin deletes permanently, and only a deleted proposal.
    await sam("POST", "/api/deletions/proposal/purge", { ids: [proposal.id] }, 403);
    expect(bucket.size).toBe(2);
    expect(await admin("POST", "/api/deletions/proposal/purge", { ids: [proposal.id] })).toEqual({ purged: [proposal.id], skipped: [] });
    expect(bucket.size).toBe(0);
    // The rows are deleted, the proposal's versions with it.
    expect(await db.select().from(proposals).where(eq(proposals.id, proposal.id))).toEqual([]);
    expect(await db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, proposal.id))).toEqual([]);
    expect(await db.select().from(attachments).where(eq(attachments.documentId, proposal.id))).toEqual([]);
    // Gone from Archived and no longer restorable.
    expect(await admin<DeletedRecord[]>("GET", "/api/deletions")).toEqual([]);
    expect(await admin("POST", "/api/deletions/proposal/restore", { ids: [proposal.id] })).toEqual({ restored: [] });
    const [row] = await db.select().from(deletions).where(eq(deletions.entityId, proposal.id));
    expect(row.purgedBy).toBe(people.admin.userId);
  });

  it("refuses a signed or BEO'd proposal for the salesperson (409); the Admin may delete it", async () => {
    const { event, proposal, versionId } = await setup();
    await db.insert(contracts).values({
      eventId: event.id, proposalId: proposal.id, versionId, signedAt: new Date(),
      clientSigner: "Client", salespersonSigner: "Sam",
    });
    const refused = await sam<{ error: { message: string } }>("DELETE", `/api/proposals/${proposal.id}`, undefined, 409);
    expect(JSON.stringify(refused)).toContain("has a signed contract");
    expect(await listed(event.id)).toEqual([proposal.id]);

    await db.delete(contracts);
    await db.insert(beos).values({ eventId: event.id, sourceProposalId: proposal.id });
    expect(JSON.stringify(await sam("DELETE", `/api/proposals/${proposal.id}`, undefined, 409))).toContain("produced a BEO");

    await admin("DELETE", `/api/proposals/${proposal.id}`);
    expect(await listed(event.id)).toEqual([]);
  });

  it("refuses anyone but the Admin and the record's salesperson", async () => {
    const { event, proposal } = await setup();
    const seen = await mia<ProposalDetail>("GET", `/api/proposals/${proposal.id}`);
    expect(seen.canDelete).toBe(false);
    expect((await mia<Proposal[]>("GET", `/api/proposals?eventId=${event.id}`))[0].canDelete).toBe(false);
    await mia("DELETE", `/api/proposals/${proposal.id}`, undefined, 403);
    expect(await mia("POST", "/api/deletions/proposal", { ids: [proposal.id] })).toEqual({
      deleted: [],
      skipped: [{ id: proposal.id, name: "", reason: "You don't have access to this." }],
    });
    expect((await admin<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).canDelete).toBe(true);
    expect(await listed(event.id)).toEqual([proposal.id]);
  });
});
