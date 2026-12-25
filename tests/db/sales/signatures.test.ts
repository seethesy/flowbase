import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import postgres from "postgres";
import { eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import { PDF_TYPE, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import type { SignatureTicket } from "../../../shared/signatures";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { registerIngestProcessing } from "../../../worker/ingest/receipts";
import { JobRegistry, runDueJobs } from "../../../worker/jobs/queue";
import { purgeRows } from "../../../worker/records/settings/purge";

// Sending a proposal for signature through the real API and database, with
// DocuSign stood in for, and what its webhook does to the proposal and lead.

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
  DOCUSIGN_ENGINE: "test",
  DOCUSIGN_CONNECT_HMAC_KEY: "connect-key",
  FILES: {
    head: async (key: string) => (stored.has(key) ? { size: stored.get(key)! } : null),
    put: async (key: string, value: ArrayBuffer) => { stored.set(key, value.byteLength); },
    delete: async () => undefined,
  },
} satisfies Bindings;

const people = { admin: "c6300000-0000-4000-8000-000000000001", manager: "c6300000-0000-4000-8000-000000000002", sam: "c6300000-0000-4000-8000-000000000003" };
const signedInAs = (userId: string, role: Role, vars: Bindings = env) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId, role, employmentType: "full_time" }) });
  const call = async (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, vars);
  const send = async <T>(method: string, path: string, body?: unknown) => {
    const response = await call(method, path, body);
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs(people.admin, "admin");
const manager = signedInAs(people.manager, "sales_manager");
const sam = signedInAs(people.sam, "salesperson");

const tables = sql`truncate table proposal_signatures, contracts, attachments, proposal_versions, proposals, lead_status_history, lead_salespeople, leads, events, client_contacts, clients, audit_log, ingest_receipts, jobs cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

async function addVersion(proposalId: string) {
  const ticket = await admin.send<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`,
    { pdf: { fileName: "Gala.pdf", contentType: PDF_TYPE, size: 100 } });
  stored.set(`proposal/${proposalId}/${ticket.versionId}/proposal.pdf`, 100);
  return admin.send<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`, {});
}
// A lead at P Creation with one proposal and its first version.
async function newProposal(lead: Partial<typeof schema.leads.$inferInsert> = {}) {
  const [row] = await db.insert(schema.leads).values({
    name: "Olivia Park", email: "olivia@juniper.example", eventName: "Fall gala", eventDate: "2026-11-14", startTime: "18:00",
    source: "Website", channel: "manual", status: "p_creation", assignedSalespersonId: people.sam, receivedAt: new Date("2026-10-01T15:00:00Z"), ...lead,
  }).returning();
  const made = await admin.send<ProposalDetail>("POST", "/api/proposals", { leadId: row.id, title: "Gala dinner" });
  return addVersion(made.id);
}
const fields = { signature: { page: 1, x: 150, y: 460 }, date: { page: 1, x: 400, y: 480 } };
const currentOf = (proposal: ProposalDetail) => proposal.versions.find((version) => version.current)!.id;
const start = (proposal: ProposalDetail, as = manager) =>
  as.call("POST", `/api/proposals/${proposal.id}/signatures`, { versionId: currentOf(proposal), size: 200, fields });
async function sign(proposal: ProposalDetail, as = manager) {
  const started = await start(proposal, as);
  expect(started.status, await started.clone().text()).toBe(201);
  const ticket = (await started.json()) as SignatureTicket;
  stored.set(`proposal/${proposal.id}/signatures/${ticket.id}/proposal.pdf`, 200);
  return as.send<ProposalDetail>("POST", `/api/proposals/${proposal.id}/signatures/${ticket.id}/send`, {});
}
const envelopeOf = async (proposal: ProposalDetail) =>
  (await db.select().from(schema.proposalSignatures).where(eq(schema.proposalSignatures.id, proposal.signatures[0].id)))[0].envelopeId!;
// DocuSign's message, and the job it queues.
async function webhook(envelopeId: string, event: string, { at = "2026-11-02T15:00:00Z", key = "connect-key" } = {}) {
  const body = JSON.stringify({ event, generatedDateTime: at, data: { accountId: "a", envelopeId } });
  const response = await createApp({ withDb }).request("/api/ingest/docusign", {
    method: "POST", body, headers: { "X-DocuSign-Signature-1": createHmac("sha256", key).update(body).digest("base64") },
  }, env);
  // The jobs a status change queues have no handler here.
  await runDueJobs(db, registerIngestProcessing(new JobRegistry()), { maxAttempts: 1, batchSize: 200, env });
  expect(await db.select().from(schema.ingestReceipts).where(isNull(schema.ingestReceipts.processedAt))).toEqual([]);
  return response.status;
}
const read = (proposal: ProposalDetail) => admin.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`);

it("sends the current version to the client and moves the lead to P Sent", async () => {
  const proposal = await newProposal();
  const offered = await manager.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`);
  expect(offered.signing).toEqual({ signer: { name: "Olivia Park", email: "olivia@juniper.example" }, refusal: null });
  const sent = await sign(proposal);
  expect(sent).toMatchObject({ leadStatus: "p_sent", sentMethod: "docusign", signatures: [{ versionNumber: 1, status: "sent", signerName: "Olivia Park", signedUrl: null }] });
  expect(sent.signatures[0].history.map((step) => step.status)).toEqual(["sent"]);
  // One envelope: it can't go out twice.
  expect(sent.signing?.refusal).toBe("This version is already out for signature.");
  expect((await start(sent)).status).toBe(409);
  expect(await db.select().from(schema.proposalSignatures)).toHaveLength(1);
});

it("signed: the PDF is the lead's contract and the lead is Closed, once", async () => {
  const proposal = await sign(await newProposal());
  const envelopeId = await envelopeOf(proposal);
  expect(await webhook(envelopeId, "envelope-delivered", { at: "2026-11-02T14:00:00Z" })).toBe(202);
  expect((await read(proposal)).signatures[0].status).toBe("delivered");
  // DocuSign writes the envelope's id in either case.
  expect(await webhook(envelopeId.toUpperCase(), "envelope-completed")).toBe(202);
  const signed = await read(proposal);
  expect(signed.leadStatus).toBe("closed");
  expect(signed.signatures[0]).toMatchObject({ status: "completed", signedUrl: expect.stringContaining("signed.pdf") });
  expect(signed.signatures[0].history.slice(1)).toEqual([
    { status: "delivered", at: "2026-11-02T14:00:00.000Z" }, { status: "completed", at: "2026-11-02T15:00:00.000Z" }]);
  const contracts = await db.select().from(schema.contracts);
  expect(contracts).toHaveLength(1);
  expect(contracts[0]).toMatchObject({ eventId: signed.eventId, versionId: currentOf(proposal), clientSigner: "Olivia Park", salespersonSigner: "", signedAt: new Date("2026-11-02T15:00:00Z") });
  const [file] = await db.select().from(schema.attachments).where(eq(schema.attachments.id, contracts[0].attachmentId!));
  expect(file).toMatchObject({ recordType: "lead", recordId: proposal.leadId, docType: "contract", status: "ready" });
  expect(stored.has(file.variants[0].key)).toBe(true);
  // The same message again, and one that comes late, change nothing.
  expect(await webhook(envelopeId, "envelope-completed")).toBe(200);
  await webhook(envelopeId, "envelope-voided");
  expect(await read(proposal)).toMatchObject({ leadStatus: "closed", signatures: [{ status: "completed" }] });
  expect(await db.select().from(schema.contracts)).toHaveLength(1);
  expect(await db.select().from(schema.attachments).where(eq(schema.attachments.docType, "contract"))).toHaveLength(1);
  // The app added it, says the lead's History, and the proposal's own PDF isn't there.
  const history = await admin.send<HistoryEntry[]>("GET", `/api/leads/${proposal.leadId}/history`);
  expect(history.filter((entry) => entry.file)).toMatchObject([{ actorId: null, actorName: null, file: { change: "added", kind: "document", names: [file.displayName] } }]);
});

it("refuses a message with the wrong signature and records nothing", async () => {
  const proposal = await sign(await newProposal());
  expect(await webhook(await envelopeOf(proposal), "envelope-completed", { key: "guessed" })).toBe(401);
  expect(await db.select().from(schema.ingestReceipts)).toHaveLength(0);
  expect(await read(proposal)).toMatchObject({ leadStatus: "p_sent", signatures: [{ status: "sent" }] });
});

it("declined shows, changes no status, and it can be sent again", async () => {
  const proposal = await sign(await newProposal());
  await webhook(await envelopeOf(proposal), "envelope-declined");
  const declined = await read(proposal);
  expect(declined).toMatchObject({ leadStatus: "p_sent", signing: { refusal: null }, signatures: [{ status: "declined" }] });
  const again = await sign(declined);
  expect(again.signatures.map((request) => request.status)).toEqual(["sent", "declined"]);
  expect(await envelopeOf(again)).not.toBe(await envelopeOf(declined));
});

it("a newer version sent voids the one still waiting; signing an older one closes on that version", async () => {
  const first = await sign(await newProposal());
  const newer = await addVersion(first.id);
  expect(newer.signatures[0]).toMatchObject({ versionId: currentOf(first), status: "sent" });
  const second = await sign(newer);
  expect(second.signatures.map(({ versionNumber, status }) => [versionNumber, status])).toEqual([[2, "sent"], [1, "voided"]]);
  await addVersion(first.id);
  await webhook(await envelopeOf(second), "envelope-completed");
  const [contract] = await db.select().from(schema.contracts);
  expect(contract.versionId).toBe(currentOf(newer));
});

it("is refused with no client email, and to whoever isn't Admin or Sales Manager", async () => {
  const silent = await newProposal({ email: "" });
  expect((await read(silent)).signing).toBeNull();
  const refused = await start(silent);
  expect(refused.status).toBe(409);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("EMAIL_REQUIRED");
  const proposal = await newProposal({ name: "Sol Sample", email: "sol@sample.example" });
  // A salesperson writes proposals but doesn't send them for signature.
  expect((await sam.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).signing).toBeNull();
  expect((await start(proposal, sam)).status).toBe(403);
  expect(await db.select().from(schema.proposalSignatures)).toHaveLength(0);
});

it("isn't offered while DocuSign isn't set up", async () => {
  const proposal = await newProposal();
  const bare = signedInAs(people.admin, "admin", { ...env, DOCUSIGN_ENGINE: "" });
  expect((await bare.send<ProposalDetail>("GET", `/api/proposals/${proposal.id}`)).signing).toBeNull();
  expect((await start(proposal, bare)).status).toBe(503);
});

it("deleting the lead for good takes its requests and their files", async () => {
  const proposal = await sign(await newProposal());
  const keys = await db.transaction((tx) => purgeRows(tx, "leads", proposal.leadId));
  expect(keys).toContain(`proposal/${proposal.id}/signatures/${proposal.signatures[0].id}/proposal.pdf`);
  expect(await db.select().from(schema.proposalSignatures)).toHaveLength(0);
});
