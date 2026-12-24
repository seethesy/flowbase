import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Role } from "../../../shared/access";
import { baseInvoiceContent } from "../../../shared/document-template";
import type { NotificationPreferences, NotificationType } from "../../../shared/notifications";
import { PDF_TYPE, type ProposalDetail, type ProposalUploadTicket } from "../../../shared/proposals";
import type { SignatureTicket } from "../../../shared/signatures";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { INGEST_JOB_TYPE } from "../../../worker/ingest/receipts";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import type { EmailMessage } from "../../../worker/notifications/email";

// What salespeople hear about their own leads and events, through the real API,
// webhooks, jobs and database: a proposal the client signed or declined, and a
// payment recorded by hand or reported by Square.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const stored = new Map<string, number>();
const env = {
  ASSETS: { fetch },
  APP_URL: "https://flowbase.example",
  STORAGE_BUCKET: "files",
  SUPABASE_S3_ENDPOINT: "https://test.storage.supabase.co/storage/v1/s3",
  SUPABASE_S3_REGION: "us-east-1",
  SUPABASE_S3_ACCESS_KEY_ID: "key",
  SUPABASE_S3_SECRET_ACCESS_KEY: "secret",
  DOCUSIGN_ENGINE: "test",
  DOCUSIGN_CONNECT_HMAC_KEY: "connect-key",
  SQUARE_WEBHOOK_SIGNATURE_KEY: "square-key",
  FILES: {
    head: async (key: string) => (stored.has(key) ? { size: stored.get(key)! } : null),
    put: async (key: string, value: ArrayBuffer) => { stored.set(key, value.byteLength); },
    delete: async () => undefined,
  },
} satisfies Bindings;

const people = {
  admin: "c1083000-0000-4000-8000-000000000001",
  sam: "c1083000-0000-4000-8000-000000000002",
  rae: "c1083000-0000-4000-8000-000000000003",
  mark: "c1083000-0000-4000-8000-000000000004",
};
const roles: Record<keyof typeof people, Role> = { admin: "admin", sam: "salesperson", rae: "salesperson", mark: "marketing" };
const signedInAs = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role: roles[who], employmentType: "full_time" }) });
  const call = async (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, env);
  const send = async <T>(method: string, path: string, body?: unknown) => {
    const response = await call(method, path, body);
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const sam = signedInAs("sam");
const rae = signedInAs("rae");
const mark = signedInAs("mark");

const mails: EmailMessage[] = [];
let registry: JobRegistry;
// Runs every due job, emails included, as the cron does.
async function drain() {
  for (let i = 0; i < 20; i += 1)
    if (!(await runDueJobs(db, registry, { env, maxAttempts: 1 })).claimed) break;
  expect(await db.select({ type: schema.jobs.type, error: schema.jobs.lastError }).from(schema.jobs).where(eq(schema.jobs.status, "failed"))).toEqual([]);
}
// Who was told what, in the bell, and who was emailed about it.
const told = async (type: NotificationType) =>
  (await db.select().from(schema.notifications).where(eq(schema.notifications.type, type))
    .orderBy(schema.notifications.createdAt, schema.notifications.userId))
    .map(({ userId, title, body, link }) => ({ who: nameOf(userId), title, body, link }));
const nameOf = (userId: string) => Object.entries(people).find(([, id]) => id === userId)?.[0];
const emailed = (subject: RegExp) => mails.filter((mail) => subject.test(mail.subject)).map((mail) => mail.to.split("@")[0]).sort();
const tick = (who: keyof typeof people, type: NotificationType, email: boolean) =>
  signedInAs(who).send("PUT", "/api/notifications/preferences", { email: { [type]: email } });

const tables = sql`truncate table notifications, notification_preferences, sms_outbox, proposal_signatures, square_invoices, invoices, payments, events, leads, client_contacts, clients, users, settings, audit_log, ingest_receipts, jobs, attachments cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  stored.clear();
  mails.length = 0;
  registry = createJobRegistry({ emailProvider: () => ({ name: "fake", send: async (message) => { mails.push(message); } }) });
  await db.insert(schema.users).values((Object.keys(people) as (keyof typeof people)[]).map((who, i) => ({
    id: people[who], email: `${who}@sales.example`, name: who, role: roles[who], mobile: `202555019${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

// A post from an outside service, twice when it says so, and the jobs it queues.
async function outside(path: string, body: string, header: string, signature: string, times = 1) {
  for (let i = 0; i < times; i += 1) {
    const response = await createApp({ withDb }).request(path, { method: "POST", body, headers: { [header]: signature } }, env);
    expect(response.status).toBe(i ? 200 : 202);
  }
  await drain();
}

describe("a client's answer to a proposal", () => {
  async function addVersion(proposalId: string) {
    const ticket = await admin.send<ProposalUploadTicket>("POST", `/api/proposals/${proposalId}/versions`,
      { pdf: { fileName: "Gala.pdf", contentType: PDF_TYPE, size: 100 } });
    stored.set(`proposal/${proposalId}/${ticket.versionId}/proposal.pdf`, 100);
    return admin.send<ProposalDetail>("POST", `/api/proposals/${proposalId}/versions/${ticket.versionId}/complete`, {});
  }
  // A lead of Sam's and Rae's with a proposal and its first version.
  async function newProposal() {
    const [lead] = await db.insert(schema.leads).values({
      name: "Olivia Park", email: "olivia@juniper.example", eventName: "Fall gala", eventDate: "2026-11-14", startTime: "18:00",
      source: "Website", channel: "manual", status: "p_creation", assignedSalespersonId: people.sam, receivedAt: new Date("2026-10-01T15:00:00Z"),
    }).returning();
    await db.insert(schema.leadSalespeople).values({ leadId: lead.id, userId: people.rae, position: 1 });
    const made = await admin.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title: "Gala dinner" });
    return addVersion(made.id);
  }
  // Sends the current version for signature; answers the envelope.
  async function sendForSignature(proposal: ProposalDetail) {
    const ticket = await admin.send<SignatureTicket>("POST", `/api/proposals/${proposal.id}/signatures`, {
      versionId: proposal.versions.find((version) => version.current)!.id, size: 200,
      fields: { signature: { page: 1, x: 150, y: 460 }, date: { page: 1, x: 400, y: 480 } },
    });
    stored.set(`proposal/${proposal.id}/signatures/${ticket.id}/proposal.pdf`, 200);
    await admin.send("POST", `/api/proposals/${proposal.id}/signatures/${ticket.id}/send`, {});
    const [row] = await db.select().from(schema.proposalSignatures).where(eq(schema.proposalSignatures.id, ticket.id));
    return row.envelopeId!;
  }
  const docusign = (envelopeId: string, event: string, times = 1) => {
    const body = JSON.stringify({ event, generatedDateTime: "2026-11-02T15:00:00Z", data: { accountId: "a", envelopeId } });
    return outside("/api/ingest/docusign", body, "X-DocuSign-Signature-1", createHmac("sha256", "connect-key").update(body).digest("base64"), times);
  };

  it("signed: tells each of the lead's salespeople once, however often the webhook arrives", async () => {
    const proposal = await newProposal();
    const envelope = await sendForSignature(proposal);
    await docusign(envelope, "envelope-delivered");
    expect(await told("proposal_answered")).toEqual([]);
    await docusign(envelope, "envelope-completed", 2);
    // A message that comes late, and the jobs run again from the start.
    await docusign(envelope, "envelope-declined");
    await db.update(schema.ingestReceipts).set({ processedAt: null });
    await db.update(schema.jobs).set({ status: "pending" }).where(inArray(schema.jobs.type, [INGEST_JOB_TYPE, "event:proposal.answered"]));
    await drain();
    const answers = await told("proposal_answered");
    expect(answers.map((one) => one.who).sort()).toEqual(["rae", "sam"]);
    expect(answers[0]).toMatchObject({
      title: "Proposal signed: Fall gala", body: expect.stringMatching(/ signed the proposal\.$/), link: `/proposals/${proposal.id}`,
    });
    // Emailed without anyone having ticked it.
    expect(emailed(/^Proposal signed/)).toEqual(["rae", "sam"]);
  });

  it("declined: says declined", async () => {
    await docusign(await sendForSignature(await newProposal()), "envelope-declined", 2);
    const answers = await told("proposal_answered");
    expect(answers.map((one) => [one.who, one.title, one.body]).sort()).toEqual([
      ["rae", "Proposal declined: Fall gala", "Olivia Park declined the proposal."],
      ["sam", "Proposal declined: Fall gala", "Olivia Park declined the proposal."],
    ]);
  });

  it("a second revision tells nobody until the client signs it, which is news of its own", async () => {
    const proposal = await newProposal();
    const first = await sendForSignature(proposal);
    await docusign(first, "envelope-completed");
    const revised = await addVersion(proposal.id);
    const second = await sendForSignature(revised);
    await drain();
    expect(await told("proposal_answered")).toHaveLength(2);
    await docusign(second, "envelope-completed", 2);
    // The first envelope's message once more changes nothing.
    await docusign(first, "envelope-voided");
    const answers = await told("proposal_answered");
    expect(answers.map((one) => one.who).sort()).toEqual(["rae", "rae", "sam", "sam"]);
    expect(answers.every((one) => one.title === "Proposal signed: Fall gala")).toBe(true);
  });

  it("emails nobody who unticked it, and tells nobody about a deleted lead", async () => {
    await tick("rae", "proposal_answered", false);
    await docusign(await sendForSignature(await newProposal()), "envelope-completed");
    expect(await told("proposal_answered")).toHaveLength(2);
    expect(emailed(/^Proposal signed/)).toEqual(["sam"]);
    const deleted = await newProposal();
    const envelope = await sendForSignature(deleted);
    await db.update(schema.leads).set({ archivedAt: new Date() }).where(eq(schema.leads.id, deleted.leadId));
    await docusign(envelope, "envelope-completed");
    expect(await told("proposal_answered")).toHaveLength(2);
  });
});

describe("a payment", () => {
  // An event Sam sells with the others.
  async function newEvent(others: (keyof typeof people)[] = ["rae"]) {
    const [person] = await db.insert(schema.clients).values({ name: "Juniper Example", kind: "organization" }).returning();
    const [event] = await db.insert(schema.events).values({
      title: "Example gala", startsAt: new Date("2026-12-31T18:00:00Z"), status: "finished", clientId: person.id, assignedSalespersonId: people.sam,
    }).returning();
    if (others.length)
      await db.insert(schema.eventSalespeople).values(others.map((who, i) => ({ eventId: event.id, userId: people[who], position: i + 1 })));
    return event;
  }
  const pay = (eventId: string, as: typeof admin) =>
    as.send("POST", `/api/events/${eventId}/payments`, { method: "check", amountCents: 50_000, receivedOn: "2026-12-02", reference: "", note: "" });

  it("recorded by hand tells the event's other salespeople its amount, and emails who chose it", async () => {
    const event = await newEvent(["rae", "admin"]);
    await tick("sam", "payment_received", true);
    await tick("rae", "payment_received", true);
    await pay(event.id, sam);
    await drain();
    const payments = await told("payment_received");
    expect(payments.map((one) => one.who).sort()).toEqual(["admin", "rae"]);
    expect(payments[0]).toMatchObject({
      title: "Payment received: Example gala", body: "$500.00 · Check", link: `/events/${event.id}?tab=payments`,
    });
    // Off by email until ticked, which Admin didn't.
    expect(emailed(/^Payment received/)).toEqual(["rae"]);
    expect(mails.find((mail) => /^Payment received/.test(mail.subject))!.text).toContain("$500.00");
  });

  it("recorded by someone who isn't one of them tells them all", async () => {
    const event = await newEvent();
    await pay(event.id, admin);
    await drain();
    expect((await told("payment_received")).map((one) => one.who).sort()).toEqual(["rae", "sam"]);
  });

  it("reported by Square tells all of them, once however often the webhook arrives", async () => {
    const event = await newEvent();
    const [invoice] = await db.insert(schema.invoices).values({
      eventId: event.id, number: "INV-1231", amountTotal: 121_000, balanceDue: 121_000, method: "card", status: "sent", sentAt: new Date(),
      squareInvoiceId: "square-1", documentId: crypto.randomUUID(), content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 121_000 }], adjustments: [], paymentText: "" },
      template: baseInvoiceContent(),
      company: { name: "Example Catering", address: "", logo: null }, eventTitle: "Example gala", eventDate: "2026-12-31",
      clientName: "Juniper Example", recipient: "alex@example.com",
    }).returning();
    await db.insert(schema.squareInvoices).values({ invoiceId: invoice.id, squareInvoiceId: "square-1", amountCents: 121_000 });
    const square = (eventId: string, paid: number, times = 1) => {
      const body = JSON.stringify({ merchant_id: "m", type: "invoice.payment_made", event_id: eventId, created_at: "2026-12-03T15:00:00Z", data: { type: "invoice", id: "square-1",
        object: { invoice: { id: "square-1", payment_requests: [{ uid: "request", total_completed_amount_money: { amount: paid, currency: "USD" } }] } } } });
      const address = "https://flowbase.example/api/webhooks/square";
      return outside(address, body, "x-square-hmacsha256-signature", createHmac("sha256", "square-key").update(address + body).digest("base64"), times);
    };
    await square("first", 50_000, 2);
    // The same total under another event id is no new payment.
    await square("second", 50_000);
    const payments = await told("payment_received");
    expect(payments.map((one) => one.who).sort()).toEqual(["rae", "sam"]);
    expect(payments[0].body).toBe("$500.00 · Card (Square)");
    await square("third", 121_000);
    expect((await told("payment_received")).filter((one) => one.who === "sam").map((one) => one.body).sort()).toEqual(["$500.00 · Card (Square)", "$710.00 · Card (Square)"]);
  });

  it("taken back before anyone was told tells nobody", async () => {
    const event = await newEvent();
    await pay(event.id, admin);
    const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.eventId, event.id));
    await admin.send("POST", `/api/events/${event.id}/payments/${payment.id}/archive`, {});
    await drain();
    expect(await told("payment_received")).toEqual([]);
  });

  it("is neither listed for nor told to a salesperson who can't see payments", async () => {
    const event = await newEvent(["mark"]);
    const listed = await mark.send<NotificationPreferences>("GET", "/api/notifications/preferences");
    expect(listed.preferences.map((one) => one.type)).not.toContain("payment_received");
    expect((await rae.send<NotificationPreferences>("GET", "/api/notifications/preferences")).preferences.map((one) => one.type)).toContain("payment_received");
    expect((await mark.call("PUT", "/api/notifications/preferences", { email: { payment_received: true } })).status).toBe(403);
    await db.insert(schema.notificationPreferences).values({ userId: people.mark, type: "payment_received", email: true, sms: false });
    await pay(event.id, admin);
    await drain();
    expect((await told("payment_received")).map((one) => one.who)).toEqual(["sam"]);
    expect(await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, people.mark), eq(schema.notifications.type, "payment_received")))).toEqual([]);
    expect(emailed(/^Payment received/)).toEqual([]);
  });
});
