import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Actor, Role } from "../../../shared/access";
import type { LeadStatus } from "../../../shared/leads";
import type { ClientEmail, ProposalSend, ProposalSendPdfTicket, ProposalSendResult } from "../../../shared/client-emails";
import { DOCX_TYPE, PDF_TYPE, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { invalidateSettings } from "../../../worker/records/settings/settings";

// Send proposal through the real API and database, with the email service and
// the file store stood in for: one email per version with its PDF, the
// proposal marked Sent and its lead moved, together or not at all.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
// What has "arrived" in the bucket.
const stored = new Map<string, number>();
const env = {
  ASSETS: { fetch },
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  FILES: {
    head: async (key: string) => (stored.has(key) ? { size: stored.get(key) ?? 0 } : null),
    get: async (key: string) => (stored.has(key) ? { arrayBuffer: async () => new TextEncoder().encode("%PDF-synthetic").buffer } : null),
  },
  EMAIL_API_KEY: "re_test",
  EMAIL_FROM: "Maple Catering <hello@maple.example>",
  EMAIL_COPY_TO: "inbox@maple.example",
  EMAIL_TEST_MODE: "off",
  APP_ENV: "production",
} as unknown as Bindings;

const people = { admin: "c9580000-0000-4000-8000-000000000001", sam: "c9580000-0000-4000-8000-000000000002", kit: "c9580000-0000-4000-8000-000000000003" };
const signedInAs = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown, vars: Bindings = env) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, vars);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs(people.admin, "admin");
const sam = signedInAs(people.sam, "salesperson");
const kit = signedInAs(people.kit, "kitchen_staff");
const refusal = async (response: Response | Promise<Response>) => {
  const answer = await response;
  return { status: answer.status, ...((await answer.json()) as { error: { code: string; message: string } }).error };
};

const service = vi.fn<typeof fetch>(async () => Response.json({ id: `re_${crypto.randomUUID()}` }));
type Sent = { from: string; to: string[]; bcc?: string[]; reply_to?: string; subject: string; text: string; attachments?: { filename: string; content: string }[] };
const sent = () => service.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Sent);
const emails = () => db.select().from(schema.clientEmails).orderBy(schema.clientEmails.createdAt);

const tables = sql`truncate table client_emails, email_templates, settings, proposal_versions, proposal_stage_history, proposals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, events, client_contacts, clients, jobs, users cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  stored.clear();
  await db.execute(tables);
  invalidateSettings();
  service.mockClear();
  vi.stubGlobal("fetch", service);
  await db.insert(schema.users).values([
    { id: people.admin, email: "ada@maple.example", name: "Ada Admin", role: "admin", status: "active", mobile: "(202) 555-0101" },
    { id: people.sam, email: "sam@maple.example", name: "Sam Sample", role: "salesperson", status: "active", mobile: "(202) 555-0102" },
    { id: people.kit, email: "kit@maple.example", name: "Kit Cook", role: "kitchen_staff", status: "active", mobile: "(202) 555-0103" },
  ]);
  await db.insert(schema.settings).values({ key: "company", value: { name: "Maple Catering" } });
});
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

// A lead at P Creation with its client's address, and a proposal on it.
async function newProposal({ status = "p_creation" as LeadStatus, email = "dana.alder@example.test" } = {}) {
  const [lead] = await db.insert(schema.leads).values({
    channel: "app", source: "Website", name: "Dana Alder", email, eventName: "Fall gala", eventType: "Wedding", eventDate: "2026-11-14",
    status, assignedSalespersonId: people.sam,
  }).returning();
  const proposal = await sam.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title: "Gala dinner" }, 201);
  return { lead, proposal };
}
const file = (kind: "docx" | "pdf", size: number) =>
  ({ fileName: `Gala proposal.${kind}`, contentType: kind === "docx" ? DOCX_TYPE : PDF_TYPE, size });
const keyOf = (address: string) => decodeURIComponent(new URL(address).pathname.replace("/storage/v1/s3/files/", ""));
// Uploads a version: a Word file, with a PDF of it unless told otherwise.
async function upload(proposal: { id: string }, { pdf = true } = {}) {
  const files = { docx: file("docx", 48_000), ...(pdf && { pdf: file("pdf", 120_000) }) };
  const ticket = await sam.send<ProposalUploadTicket>("POST", `/api/proposals/${proposal.id}/versions`, files, 201);
  for (const one of ticket.uploads) stored.set(keyOf(one.url), one.name === "pdf" ? 120_000 : 48_000);
  return sam.send<ProposalDetail>("POST", `/api/proposals/${proposal.id}/versions/${ticket.versionId}/complete`);
}
const dialog = (id: string, as = sam) => as.send<ProposalSend>("GET", `/api/proposals/${id}/send`);
const press = (id: string, opened: ProposalSend, change: object = {}, as = sam, vars: Bindings = env) =>
  as.call("POST", `/api/proposals/${id}/send`, {
    versionId: opened.version?.id, to: opened.to, subject: opened.subject, message: opened.message, requestId: crypto.randomUUID(), ...change,
  }, vars);
const leadNow = async (id: string) => (await db.select().from(schema.leads).where(eq(schema.leads.id, id)))[0];
const proposalNow = async (id: string) => (await db.select().from(schema.proposals).where(eq(schema.proposals.id, id)))[0];

it("the dialog opens with the version, the client's address and the Proposal sent template filled in", async () => {
  const { proposal } = await newProposal();
  expect(await dialog(proposal.id)).toMatchObject({ setup: "live", enabled: true, version: null, to: "dana.alder@example.test" });
  const saved = await upload(proposal);
  const opened = await dialog(proposal.id);
  expect(opened).toMatchObject({
    setup: "live", enabled: true, to: "dana.alder@example.test", templateName: "Proposal sent",
    version: { id: saved.versions[0].id, number: 1, pdfStored: true },
    subject: "Your proposal for Fall gala",
  });
  expect(opened.message).toBe([
    "Hi Dana,", "Your proposal for Fall gala on Nov 14, 2026 is attached.",
    "Have a look and let me know about any changes. I'm happy to walk you through it.", "Best,", "Sam Sample\nsam@maple.example · (202) 555-0102",
  ].join("\n\n"));
  expect(Date.parse(opened.version!.savedAt)).not.toBeNaN();
  // Someone who can't change proposals gets no dialog.
  expect((await kit.call("GET", `/api/proposals/${proposal.id}/send`)).status).toBeGreaterThanOrEqual(403);
});

it("Send emails the version's PDF once, marks the proposal Sent by email from the app and moves the lead to P Sent", async () => {
  const { lead, proposal } = await newProposal();
  await upload(proposal);
  const opened = await dialog(proposal.id);
  const answer = await press(proposal.id, opened);
  expect(answer.status, await answer.clone().text()).toBe(200);
  const result = (await answer.json()) as ProposalSendResult;
  expect(result.proposal).toMatchObject({ id: proposal.id, sentMethod: "app_email", leadStatus: "p_sent" });
  expect(result.proposal.sentAt).not.toBeNull();
  expect(result.email).toMatchObject({ kind: "proposal_sent", label: "Proposal sent · v1", to: "dana.alder@example.test", status: "sent", startedByName: "Sam Sample" });
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({
    from: "Maple Catering <hello@maple.example>", to: ["dana.alder@example.test"], bcc: ["inbox@maple.example"], reply_to: "sam@maple.example",
    subject: opened.subject, text: opened.message,
  });
  expect(sent()[0].attachments).toHaveLength(1);
  expect(sent()[0].attachments![0].filename).toMatch(/Proposal v1.*\.pdf$/);
  expect(atob(sent()[0].attachments![0].content)).toBe("%PDF-synthetic");
  expect((await leadNow(lead.id)).status).toBe("p_sent");
  // The lead's Emails card lists it.
  expect(await sam.send<ClientEmail[]>("GET", `/api/leads/${lead.id}/emails`)).toMatchObject([{ id: result.email.id, label: "Proposal sent · v1" }]);
});

it("a second press, or the same request again, sends one email", async () => {
  const { proposal } = await newProposal();
  await upload(proposal);
  const opened = await dialog(proposal.id);
  const requestId = crypto.randomUUID();
  const [first, second] = await Promise.all([press(proposal.id, opened, { requestId }), press(proposal.id, opened, { requestId })]);
  expect([first.status, second.status]).toEqual([200, 200]);
  const third = (await (await press(proposal.id, opened)).json()) as ProposalSendResult;
  expect(third.email.id).toBe(((await first.json()) as ProposalSendResult).email.id);
  expect(await emails()).toHaveLength(1);
  expect(service).toHaveBeenCalledTimes(1);
});

it("Send again is a second email on purpose, once per press, and keeps the date the version was first sent", async () => {
  const { proposal } = await newProposal();
  await upload(proposal);
  const opened = await dialog(proposal.id);
  await press(proposal.id, opened);
  const { sentAt } = await proposalNow(proposal.id);
  const requestId = crypto.randomUUID();
  expect((await press(proposal.id, opened, { again: true, requestId })).status).toBe(200);
  expect((await press(proposal.id, opened, { again: true, requestId })).status).toBe(200);
  expect(await emails()).toHaveLength(2);
  expect(service).toHaveBeenCalledTimes(2);
  expect((await proposalNow(proposal.id)).sentAt).toEqual(sentAt);
});

it("an invalid To address is refused and nothing is sent or marked", async () => {
  const { lead, proposal } = await newProposal();
  await upload(proposal);
  const opened = await dialog(proposal.id);
  for (const to of ["", "dana.alder", "dana@example", "dana@example.test, other@example.test"])
    expect(await refusal(press(proposal.id, opened, { to })), to).toMatchObject({ status: 400 });
  expect(await emails()).toEqual([]);
  expect(service).not.toHaveBeenCalled();
  expect(await proposalNow(proposal.id)).toMatchObject({ sentAt: null, sentMethod: null });
  expect((await leadNow(lead.id)).status).toBe("p_creation");
});

it("the edited address, subject and message are what is sent and what the record shows", async () => {
  const { lead, proposal } = await newProposal();
  await upload(proposal);
  const opened = await dialog(proposal.id);
  const change = { to: "dana.work@example.test", subject: "Gala dinner, second look", message: "Dana,\n\nHere is the dinner we talked about.\n\nSam" };
  expect((await press(proposal.id, opened, change)).status).toBe(200);
  expect(sent()[0]).toMatchObject({ to: ["dana.work@example.test"], subject: change.subject, text: change.message });
  expect(await sam.send<ClientEmail[]>("GET", `/api/leads/${lead.id}/emails`)).toMatchObject([{ to: change.to, subject: change.subject, body: change.message }]);
  // A field the template could not fill has to be typed in or taken out first.
  const next = await newProposal({ email: "riley@example.test" });
  await db.update(schema.leads).set({ eventDate: null }).where(eq(schema.leads.id, next.lead.id));
  await upload(next.proposal);
  const unfilled = await dialog(next.proposal.id);
  expect(unfilled.message).toContain("[Event date]");
  expect(await refusal(press(next.proposal.id, unfilled))).toMatchObject({ status: 400, message: "Fill in or remove [Event date] before sending." });
  expect(service).toHaveBeenCalledTimes(1);
});

it("saving or uploading a version sends nothing", async () => {
  const { proposal } = await newProposal();
  await upload(proposal);
  await upload(proposal);
  await dialog(proposal.id);
  expect(await emails()).toEqual([]);
  expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "client_email.send"))).toEqual([]);
  expect(service).not.toHaveBeenCalled();
});

it("with proposal emails switched off, or client email not set up, nothing is sent or marked", async () => {
  const { lead, proposal } = await newProposal();
  await upload(proposal);
  const opened = await dialog(proposal.id);
  const unset = { ...env, EMAIL_COPY_TO: "" };
  expect(await sam.send<ProposalSend>("GET", `/api/proposals/${proposal.id}/send`)).toMatchObject({ setup: "live", enabled: true });
  expect(await refusal(press(proposal.id, opened, {}, sam, unset as Bindings))).toMatchObject({ status: 409, code: "EMAIL_NOT_SET_UP" });
  await admin.send("PUT", "/api/automated-emails", { proposalDelivery: { enabled: false } });
  expect(await dialog(proposal.id)).toMatchObject({ enabled: false });
  expect(await refusal(press(proposal.id, opened))).toMatchObject({ status: 409, code: "EMAIL_OFF", message: "Proposal emails are switched off in Company settings." });
  expect(await emails()).toEqual([]);
  expect(service).not.toHaveBeenCalled();
  expect(await proposalNow(proposal.id)).toMatchObject({ sentAt: null, sentMethod: null });
  expect((await leadNow(lead.id)).status).toBe("p_creation");
});

it("a version that is no longer the current one is refused, and a new version can be sent in its turn", async () => {
  const { proposal } = await newProposal();
  await upload(proposal);
  const first = await dialog(proposal.id);
  expect((await press(proposal.id, first)).status).toBe(200);
  await upload(proposal);
  // The new version has not been sent.
  expect(await proposalNow(proposal.id)).toMatchObject({ sentAt: null });
  expect(await refusal(press(proposal.id, first))).toMatchObject({ status: 409, message: "This proposal has a newer version. Reload the page and send that one." });
  const second = await dialog(proposal.id);
  expect(second.version).toMatchObject({ number: 2 });
  expect((await press(proposal.id, second)).status).toBe(200);
  expect((await emails()).map((row) => row.label)).toEqual(["Proposal sent · v1", "Proposal sent · v2"]);
  expect(await proposalNow(proposal.id)).toMatchObject({ sentMethod: "app_email" });
});

it("a version with no PDF in storage is sent with the PDF the browser made for it", async () => {
  const { proposal } = await newProposal();
  await upload(proposal, { pdf: false });
  const opened = await dialog(proposal.id);
  expect(opened.version).toMatchObject({ pdfStored: false });
  expect(await refusal(press(proposal.id, opened))).toMatchObject({ status: 400 });
  const ticket = await sam.send<ProposalSendPdfTicket>("POST", `/api/proposals/${proposal.id}/send/pdf`, { versionId: opened.version!.id, size: 9_000 }, 201);
  expect(keyOf(ticket.url)).toBe(`proposal/${proposal.id}/${opened.version!.id}/sent/${ticket.uploadId}.pdf`);
  // Not arrived yet: nothing is sent.
  expect((await press(proposal.id, opened, { upload: { uploadId: ticket.uploadId, size: 9_000 } })).status).toBe(404);
  stored.set(keyOf(ticket.url), 9_000);
  expect((await press(proposal.id, opened, { upload: { uploadId: ticket.uploadId, size: 9_000 } })).status).toBe(200);
  expect(sent()).toHaveLength(1);
  expect(sent()[0].attachments).toHaveLength(1);
});

it("a lead already past P Sent keeps its status, and a refused email marks nothing", async () => {
  const closing = await newProposal({ status: "closing" });
  await upload(closing.proposal);
  expect((await press(closing.proposal.id, await dialog(closing.proposal.id))).status).toBe(200);
  expect((await leadNow(closing.lead.id)).status).toBe("closing");
  expect(await proposalNow(closing.proposal.id)).toMatchObject({ sentMethod: "app_email" });
  // An address that bounced before is stopped before anything is recorded.
  await db.update(schema.clientEmails).set({ status: "bounced", blocksAddress: true });
  const next = await newProposal();
  await upload(next.proposal);
  expect(await refusal(press(next.proposal.id, await dialog(next.proposal.id)))).toMatchObject({ status: 409, code: "EMAIL_STOPPED" });
  expect(await proposalNow(next.proposal.id)).toMatchObject({ sentAt: null, sentMethod: null });
  expect((await leadNow(next.lead.id)).status).toBe("p_creation");
  expect(await emails()).toHaveLength(1);
});
