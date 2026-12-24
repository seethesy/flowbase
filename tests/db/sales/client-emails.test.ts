import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Role } from "../../../shared/access";
import type { ClientEmail } from "../../../shared/client-emails";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { JobRegistry, runDueJobs } from "../../../worker/jobs/queue";
import { queueClientEmail, registerClientEmailSending, sendNow, type QueueInput } from "../../../worker/records/sales/client-emails";
import { invalidateSettings } from "../../../worker/records/settings/settings";

// The emails the app sends to clients, through the real database and API with
// the email service stood in for: sent once, with what became of each kept.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);

const signingKey = Buffer.from("client-email-test-signing-key").toString("base64");
// Set up and in test mode: this is not production.
const testing = {
  ASSETS: { fetch },
  EMAIL_API_KEY: "re_test",
  EMAIL_FROM: "hello@maple.example",
  EMAIL_COPY_TO: "inbox@maple.example",
  EMAIL_WEBHOOK_SECRET: `whsec_${signingKey}`,
} satisfies Bindings;
// Production with test mode turned off: emails reach clients.
const live = { ...testing, EMAIL_TEST_MODE: "off", APP_ENV: "production" } satisfies Bindings;

const people = { admin: "c9560000-0000-4000-8000-000000000001", sam: "c9560000-0000-4000-8000-000000000002", kit: "c9560000-0000-4000-8000-000000000003" };
const signedInAs = (userId: string, role: Role, vars: Bindings = live) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId, role, employmentType: "full_time" }) });
  return (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, vars);
};
const admin = signedInAs(people.admin, "admin");

// The email service: every call it got, answering what `answers` holds next
// (accepted when it holds nothing).
const answers: (() => Response)[] = [];
const service = vi.fn<typeof fetch>(async () => answers.shift()?.() ?? Response.json({ id: `re_${crypto.randomUUID()}` }));
const sentBodies = () => service.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
const refuses = (status: number, message: string) => () => Response.json({ statusCode: status, message, name: "error" }, { status });

const tables = sql`truncate table client_emails, lead_status_history, lead_salespeople, leads, client_contacts, clients, settings, audit_log, jobs, users cascade`;
let leadId = "";
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  invalidateSettings();
  answers.length = 0;
  service.mockClear();
  vi.stubGlobal("fetch", service);
  await db.insert(schema.users).values([
    { id: people.admin, email: "ada@maple.example", name: "Ada Admin", role: "admin", mobile: "(202) 555-0101", status: "active" },
    { id: people.sam, email: "sam@maple.example", name: "Sam Seller", role: "salesperson", mobile: "(202) 555-0102", status: "active" },
    { id: people.kit, email: "kit@maple.example", name: "Kit Cook", role: "staff", mobile: "(202) 555-0103", status: "active" },
  ]);
  await db.insert(schema.settings).values({ key: "company", value: { name: "Maple Catering" } });
  const [lead] = await db.insert(schema.leads).values({
    name: "Olivia Park", email: "olivia@juniper.example", eventName: "Fall gala", source: "Website", channel: "manual",
    status: "inquiry", assignedSalespersonId: people.sam, receivedAt: new Date("2026-10-01T15:00:00Z"),
  }).returning();
  leadId = lead.id;
});
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const email = (over: Partial<QueueInput> = {}): QueueInput => ({
  kind: "proposal_sent", identity: "proposal_sent:version-1", leadId, to: "olivia@juniper.example",
  subject: "Your proposal", body: "Hi Olivia,\n\nYour proposal is attached.", label: "Proposal sent · v1", ...over,
});
// Stores an email as a person (or automatically, with null) and makes the first try.
async function send(input: QueueInput, env: Bindings = live, actor: { userId: string } | null = { userId: people.sam }) {
  const queued = await db.transaction((tx) => queueClientEmail(tx, env, actor, input));
  if (queued.created) await sendNow(db, env, queued.row.id);
  return (await db.select().from(schema.clientEmails).where(eq(schema.clientEmails.id, queued.row.id)))[0];
}
const rows = () => db.select().from(schema.clientEmails).orderBy(schema.clientEmails.createdAt);
const registry = () => registerClientEmailSending(new JobRegistry());

// The email service's delivery report, signed as it signs them.
function report(type: string, data: Record<string, unknown>, { signed = true, key = signingKey, id = `msg_${crypto.randomUUID()}` } = {}) {
  const body = JSON.stringify({ type, created_at: new Date().toISOString(), data });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", Buffer.from(key, "base64")).update(`${id}.${timestamp}.${body}`).digest("base64");
  const app = createApp({ withDb });
  return app.request("/api/ingest/email-events", {
    method: "POST", body,
    headers: signed ? { "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` } : {},
  }, live);
}

it("sends once from the company address, replies to the salesperson, copies the shared inbox", async () => {
  const row = await send(email());
  expect(service).toHaveBeenCalledTimes(1);
  const [, init] = service.mock.calls[0];
  expect(init?.headers).toMatchObject({ "Idempotency-Key": "proposal_sent:version-1" });
  expect(sentBodies()[0]).toMatchObject({
    from: "Maple Catering <hello@maple.example>",
    to: ["olivia@juniper.example"],
    bcc: ["inbox@maple.example"],
    reply_to: "sam@maple.example",
    subject: "Your proposal",
    text: "Hi Olivia,\n\nYour proposal is attached.",
    tags: [{ name: "client_email", value: row.id }],
  });
  expect(row).toMatchObject({ status: "sent", testMode: false, createdBy: people.sam, attempts: 1, replyTo: "sam@maple.example" });
  expect(row.providerMessageId).toMatch(/^re_/);
  expect(await rows()).toHaveLength(1);
});

it("replies go to the shared inbox when the lead has no salesperson", async () => {
  await db.update(schema.leads).set({ assignedSalespersonId: null }).where(eq(schema.leads.id, leadId));
  await send(email());
  expect(sentBodies()[0]).toMatchObject({ reply_to: "inbox@maple.example" });
});

it("the same identity asked for twice is one email and one row", async () => {
  const first = await send(email());
  const second = await send(email({ subject: "Something else" }));
  expect(second.id).toBe(first.id);
  expect(service).toHaveBeenCalledTimes(1);
  expect(await rows()).toHaveLength(1);
});

it("a signed report moves the email to Delivered, or to Bounced with the reason", async () => {
  const delivered = await send(email());
  expect((await report("email.delivered", { email_id: delivered.providerMessageId })).status).toBe(200);
  const bounced = await send(email({ identity: "proposal_sent:version-2" }));
  // Found by the tag it was sent with when the service's id is not the one stored.
  await report("email.bounced", { email_id: "re_other", tags: { client_email: bounced.id }, bounce: { message: "Address not found", type: "Permanent" } });
  expect(await rows()).toMatchObject([
    { id: delivered.id, status: "delivered", reason: "", blocksAddress: false },
    { id: bounced.id, status: "bounced", reason: "Address not found", blocksAddress: true },
  ]);
});

it("refuses a report that is unsigned or signed with another key, and changes nothing", async () => {
  const row = await send(email());
  expect((await report("email.delivered", { email_id: row.providerMessageId }, { signed: false })).status).toBe(401);
  expect((await report("email.delivered", { email_id: row.providerMessageId }, { key: Buffer.from("someone-else").toString("base64") })).status).toBe(401);
  expect((await rows())[0].status).toBe("sent");
});

it("a report that arrives late or twice never moves a status backwards", async () => {
  const row = await send(email());
  const bounce = { email_id: row.providerMessageId, bounce: { message: "Mailbox full", type: "Transient" } };
  expect(await (await report("email.bounced", bounce)).json()).toEqual({ received: true, changed: true });
  expect(await (await report("email.delivered", { email_id: row.providerMessageId })).json()).toEqual({ received: true, changed: false });
  expect(await (await report("email.sent", { email_id: row.providerMessageId })).json()).toEqual({ received: true, changed: false });
  expect(await (await report("email.bounced", bounce)).json()).toEqual({ received: true, changed: false });
  expect((await rows())[0]).toMatchObject({ status: "bounced", reason: "Mailbox full", blocksAddress: false });
  // A report about an email the app did not send is answered and ignored.
  expect((await report("email.delivered", { email_id: "re_unknown" })).status).toBe(200);
});

it("tries again after a temporary failure and ends Sent", async () => {
  answers.push(refuses(503, "Service unavailable"));
  const first = await send(email());
  expect(first).toMatchObject({ status: "queued", attempts: 1, sendingAt: null });
  const summary = await runDueJobs(db, registry(), { env: live });
  expect(summary).toMatchObject({ succeeded: 1, failed: 0 });
  expect((await rows())[0]).toMatchObject({ status: "sent", attempts: 2 });
  expect(service).toHaveBeenCalledTimes(2);
});

it("is Failed with the reason after the last try, and at once when the service refuses it", async () => {
  for (let count = 0; count < 8; count += 1) answers.push(refuses(503, "Service unavailable"));
  await send(email());
  let at = Date.now();
  for (let run = 0; run < 5; run += 1) {
    at += 2 * 60 * 60_000;
    const now = new Date(at);
    await runDueJobs(db, registry(), { env: live, now: () => now });
  }
  expect((await rows())[0]).toMatchObject({ status: "failed", attempts: 6, reason: "The email service could not be reached after several tries." });
  answers.length = 0;
  answers.push(refuses(422, "The attachment is too large"));
  const refused = await send(email({ identity: "proposal_sent:version-2" }));
  expect(refused).toMatchObject({ status: "failed", attempts: 1, reason: "The email service refused the email: The attachment is too large" });
});

it("in test mode the email goes to the shared inbox only, marked as a test and naming the real recipient", async () => {
  const row = await send(email(), { ...live, EMAIL_TEST_MODE: "on" });
  const [body] = sentBodies();
  expect(body.to).toEqual(["inbox@maple.example"]);
  expect(body.bcc).toBeUndefined();
  expect(body.subject).toBe("[TEST] Your proposal");
  expect(String(body.text).startsWith("Test mode: this email would have gone to olivia@juniper.example.")).toBe(true);
  expect(row).toMatchObject({ status: "sent", testMode: true, toEmail: "olivia@juniper.example" });
  // Anything but "off" is on.
  await send(email({ identity: "proposal_sent:version-2" }), { ...live, EMAIL_TEST_MODE: "false" });
  expect(sentBodies()[1].to).toEqual(["inbox@maple.example"]);
});

it("is refused as not set up, and sends nothing, without the shared inbox", async () => {
  const unset = { ...live, EMAIL_COPY_TO: "" };
  await expect(send(email(), unset)).rejects.toMatchObject({ status: 409, code: "EMAIL_NOT_SET_UP" });
  expect(service).not.toHaveBeenCalled();
  expect(await rows()).toEqual([]);
});

it("outside production no call to the email service names a client's address", async () => {
  await send(email(), { ...testing, EMAIL_TEST_MODE: "off" });
  await send(email({ identity: "proposal_sent:version-2" }), { ...testing, EMAIL_TEST_MODE: "off", APP_ENV: "preview" });
  expect(service).toHaveBeenCalledTimes(2);
  for (const [, init] of service.mock.calls) {
    const body = JSON.parse(String(init?.body)) as { to: string[]; cc?: string[]; bcc?: string[] };
    expect([...body.to, ...(body.cc ?? []), ...(body.bcc ?? [])]).toEqual(["inbox@maple.example"]);
  }
  expect((await rows()).every((row) => row.testMode)).toBe(true);
});

it("Fix and resend makes a second row linked to the first, and can save the address", async () => {
  await db.update(schema.leads).set({ email: "olivia@junper.example" }).where(eq(schema.leads.id, leadId));
  const first = await send(email({ to: "olivia@junper.example" }));
  await report("email.bounced", { email_id: first.providerMessageId, bounce: { message: "Address not found", type: "Permanent" } });
  const requestId = crypto.randomUUID();
  const resend = () => admin("POST", `/api/leads/${leadId}/emails/${first.id}/resend`, { to: "olivia@juniper.example", saveToClient: true, requestId });
  const response = await resend();
  expect(response.status, await response.clone().text()).toBe(201);
  const again = (await response.json()) as ClientEmail;
  expect(again).toMatchObject({ resendOfId: first.id, to: "olivia@juniper.example", status: "sent", startedByName: "Ada Admin", label: "Proposal sent · v1" });
  expect((await db.select().from(schema.leads).where(eq(schema.leads.id, leadId)))[0].email).toBe("olivia@juniper.example");
  // The same press again sends nothing more.
  expect(((await (await resend()).json()) as ClientEmail).id).toBe(again.id);
  expect(service).toHaveBeenCalledTimes(2);
  expect(await rows()).toHaveLength(2);
  // An email that went out fine can't be sent again.
  const refused = await admin("POST", `/api/leads/${leadId}/emails/${again.id}/resend`, { to: "olivia@juniper.example", requestId: crypto.randomUUID() });
  expect(refused.status).toBe(409);
});

it("an address that bounced for good or complained gets nothing more until it changes", async () => {
  const first = await send(email());
  await report("email.complained", { email_id: first.providerMessageId });
  // A person is told why; nothing is stored.
  await expect(send(email({ identity: "proposal_sent:version-2" }))).rejects.toMatchObject({ status: 409, code: "EMAIL_STOPPED" });
  // An automatic email is kept as Failed with the reason.
  const automatic = await send(email({ kind: "inquiry_received", identity: "inquiry_received:receipt-1" }), live, null);
  expect(automatic).toMatchObject({ status: "failed", attempts: 0, createdBy: null });
  expect(automatic.reason).toContain("reported an email as spam");
  // Another address is not held back.
  expect(await send(email({ identity: "proposal_sent:version-3", to: "olivia.park@juniper.example" }))).toMatchObject({ status: "sent" });
  expect(service).toHaveBeenCalledTimes(2);
});

it("stops at the cap for one address and at the cap for the day", async () => {
  const capped = { ...live, EMAIL_RECIPIENT_DAILY_CAP: "2", EMAIL_DAILY_CAP: "3" };
  await send(email({ identity: "a" }), capped);
  await send(email({ identity: "b" }), capped);
  await expect(send(email({ identity: "c" }), capped)).rejects.toMatchObject({ status: 409, code: "EMAIL_STOPPED" });
  await send(email({ identity: "d", to: "noah@juniper.example" }), capped);
  const over = await send(email({ kind: "inquiry_received", identity: "e", to: "mia@juniper.example" }), capped, null);
  expect(over).toMatchObject({ status: "failed" });
  expect(over.reason).toContain("3 client emails in the last 24 hours");
  expect(service).toHaveBeenCalledTimes(3);
});

it("only sends to an address that passes validation", async () => {
  for (const to of ["", "olivia", "olivia@juniper", "olivia@juniper.example, noah@juniper.example", "Olivia <olivia@juniper.example>"])
    await expect(send(email({ to }))).rejects.toMatchObject({ status: 400 });
  expect(service).not.toHaveBeenCalled();
});

it("audits the send and each status it reaches, without the message", async () => {
  const row = await send(email());
  await report("email.delivered", { email_id: row.providerMessageId });
  const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "client_email")).orderBy(schema.auditLog.createdAt);
  expect(audit.map((entry) => [entry.action, entry.createdBy])).toEqual([["create", people.sam], ["update", null], ["update", null]]);
  expect(audit[0].changes).toMatchObject({ to: { after: "olivia@juniper.example" }, subject: { after: "Your proposal" }, status: { after: "queued" } });
  expect(audit[2].changes).toEqual({ status: { before: "sent", after: "delivered" } });
  expect(JSON.stringify(audit)).not.toContain("Your proposal is attached");
});

it("lists a lead's emails newest first for whoever can open the lead, hiding the address from those without contact details", async () => {
  await send(email({ kind: "inquiry_received", identity: "inquiry_received:receipt-1", label: "We got your inquiry" }), live, null);
  await send(email());
  const listed = (await (await admin("GET", `/api/leads/${leadId}/emails`)).json()) as ClientEmail[];
  expect(listed.map((one) => [one.label, one.startedByName, one.to, one.status])).toEqual([
    ["Proposal sent · v1", "Sam Seller", "olivia@juniper.example", "sent"],
    ["We got your inquiry", null, "olivia@juniper.example", "sent"],
  ]);
  expect(listed[0]).toMatchObject({ subject: "Your proposal", body: "Hi Olivia,\n\nYour proposal is attached.", canResend: false, test: false });
  // Someone who may not open leads gets nothing.
  expect((await signedInAs(people.kit, "staff")("GET", `/api/leads/${leadId}/emails`)).status).toBe(403);
});
