import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  movesEmailForward,
  resendableStatuses,
  TEST_SUBJECT_PREFIX,
  type ClientEmail,
  type ClientEmailKind,
  type ClientEmailStatus,
} from "../../../shared/client-emails";
import { email as emailAddress } from "../../../shared/schema-primitives";
import { counted } from "../../../shared/plural";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { clientContacts, clientEmails, leads, users, type ClientEmailAttachment } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { enqueueJob, JOB_MAX_ATTEMPTS, type JobRegistry } from "../../jobs/queue";
import { EmailSendError, escapeHtml, type EmailAttachment } from "../../notifications/email";
import { can } from "../../policy";
import { publishPing } from "../../realtime";
import { findVisibleLead, updateLead, type Touched } from "../leads/leads";
import { getCachedSettings } from "../settings/settings";
import { clientEmailProvider, clientEmailSetup, clientSenderName, emailCaps, emailNotSetUp } from "./client-email-setup";
import { errorFields } from "../../errors";

// The emails the app sends to a client. Each is a row stored before anything is
// sent, under an identity that names the one thing it is about; a second
// request with the same identity sends nothing and gets the first row back. The
// identity is also the provider's idempotency key, so a try repeated after a
// timeout can't deliver twice. The row keeps the message as sent and what
// became of it: the provider's reports arrive at the delivery webhook and only
// ever move a status forwards.
//
// A send is tried at once and, when the provider can't take it, again by the
// job queue with its growing pauses; after the last try it is Failed. An
// address that bounced for good or complained gets nothing more, and two caps
// bound how many emails one address, and everyone together, get in a day.

export const CLIENT_EMAIL_JOB = "client_email.send";
type Row = typeof clientEmails.$inferSelect;
type Env = Partial<Bindings>;

// One attempt is given up on after this long, so another may take over.
const SENDING_MS = 2 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

// An address the app will send to: one mailbox, nothing a mail header could
// read as a second recipient.
const sendable = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
export const validAddress = (value: string | null | undefined) => {
  const parsed = emailAddress.safeParse(value ?? "");
  return parsed.success && sendable.test(parsed.data) ? parsed.data : null;
};

// Who a lead's emails go to: the client's point of contact (else its first
// contact), or whoever inquired while that contact has no address.
export async function leadRecipient(db: DbLike, lead: { clientId: string | null; pocContactId: string | null; email: string }) {
  const contacts = lead.clientId
    ? await db.select({ id: clientContacts.id, email: clientContacts.email }).from(clientContacts)
      .where(and(eq(clientContacts.clientId, lead.clientId), isNull(clientContacts.archivedAt)))
      .orderBy(asc(clientContacts.sortOrder), asc(clientContacts.createdAt))
    : [];
  const contact = contacts.find((one) => one.id === lead.pocContactId) ?? contacts[0];
  return contact?.email.trim() ? { email: contact.email.trim(), fromContact: true } : { email: lead.email.trim(), fromContact: false };
}

// What the audit log keeps of an email: everything but its body.
const auditSnapshot = (row: Row) => ({
  kind: row.kind,
  leadId: row.leadId,
  to: row.toEmail,
  subject: row.subject,
  label: row.label,
  status: row.status,
  reason: row.reason,
  test: row.testMode,
  resendOfId: row.resendOfId,
});

export type QueueInput = {
  kind: ClientEmailKind;
  // "<kind>:<what it is about>": the same identity is never sent twice.
  identity: string;
  leadId: string;
  proposalVersionId?: string | null;
  to: string;
  subject: string;
  body: string;
  label: string;
  template?: { id: string; name: string } | null;
  attachments?: ClientEmailAttachment[];
  resendOfId?: string | null;
};

// Why this address gets nothing now, or null: it bounced for good or
// complained, or a cap is reached.
async function stopReason(tx: DbLike, env: Env, to: string, now: Date): Promise<string | null> {
  const address = sql`lower(${clientEmails.toEmail}) = ${to.toLowerCase()}`;
  const [blocked] = await tx.select({ id: clientEmails.id }).from(clientEmails)
    .where(and(address, eq(clientEmails.blocksAddress, true))).limit(1);
  if (blocked) return "This address bounced or reported an email as spam, so nothing more is sent to it. Correct the address first.";
  // Emails that went out or are about to; one stopped before any try doesn't count.
  const lastDay = and(
    gte(clientEmails.createdAt, new Date(now.getTime() - DAY_MS)),
    or(inArray(clientEmails.status, ["queued", "sent", "delivered", "bounced", "complained"]), sql`${clientEmails.attempts} > 0`),
  );
  const [count] = await tx.select({
    all: sql<number>`count(*)::int`,
    recipient: sql<number>`count(*) filter (where ${address})::int`,
  }).from(clientEmails).where(lastDay);
  const caps = emailCaps(env);
  if (count.recipient >= caps.perRecipient) return `This address already got ${counted(caps.perRecipient, "email")} in the last 24 hours, which is the limit.`;
  if (count.all >= caps.perDay) return `The app already sent ${counted(caps.perDay, "client email")} in the last 24 hours, which is the limit.`;
  return null;
}

// Stores an email and queues its sending, inside the caller's transaction so it
// exists only if the change it belongs to does. An identity already stored
// answers with its row and queues nothing. `actor` is who started it; null for
// an automatic email, whose refusal (a blocked address, a cap) is kept as a
// Failed row. A person is told the refusal instead, and nothing is stored.
export async function queueClientEmail(
  tx: DbLike, env: Env, actor: Pick<Actor, "userId"> | null, input: QueueInput, now = new Date(),
): Promise<{ row: Row; created: boolean }> {
  const existing = async () => (await tx.select().from(clientEmails).where(eq(clientEmails.identity, input.identity)))[0];
  const first = await existing();
  if (first) return { row: first, created: false };
  const setup = clientEmailSetup(env);
  if (setup.state === "not_set_up") throw emailNotSetUp();
  const to = validAddress(input.to);
  if (!to) throw new ApiError(400, "INVALID_REQUEST", "Enter a valid email address.");
  const stopped = await stopReason(tx, env, to, now);
  if (stopped && actor) throw new ApiError(409, "EMAIL_STOPPED", stopped);
  const [salesperson] = await tx.select({ email: users.email }).from(leads)
    .innerJoin(users, eq(users.id, leads.assignedSalespersonId)).where(eq(leads.id, input.leadId));
  const [row] = await tx.insert(clientEmails).values({
    kind: input.kind,
    identity: input.identity,
    leadId: input.leadId,
    proposalVersionId: input.proposalVersionId ?? null,
    toEmail: to,
    // Replies reach the lead's salesperson, else the shared inbox.
    replyTo: validAddress(salesperson?.email) ?? setup.copyTo,
    subject: input.subject.trim(),
    body: input.body.trim(),
    templateId: input.template?.id ?? null,
    templateName: input.template?.name ?? "",
    label: input.label,
    attachments: input.attachments ?? [],
    status: stopped ? "failed" : "queued",
    reason: stopped ?? "",
    testMode: setup.state === "test",
    resendOfId: input.resendOfId ?? null,
    createdBy: actor?.userId ?? null,
    updatedBy: actor?.userId ?? null,
  }).onConflictDoNothing({ target: clientEmails.identity }).returning();
  // Another request stored the same identity in between.
  if (!row) return { row: (await existing())!, created: false };
  await writeAudit(tx, actor, { entityType: "client_email", entityId: row.id, action: "create", before: null, after: auditSnapshot(row) });
  if (!stopped)
    await enqueueJob(tx, { type: CLIENT_EMAIL_JOB, payload: { emailId: row.id }, idempotencyKey: `client_email:${row.id}`, runAt: now });
  return { row, created: true };
}

// An automatic email that was not sent, kept on the lead with why.
export async function recordSkippedEmail(
  tx: DbLike, input: { kind: ClientEmailKind; identity: string; leadId: string; label: string; reason: string; to?: string },
) {
  await tx.insert(clientEmails).values({
    kind: input.kind, identity: input.identity, leadId: input.leadId, label: input.label,
    toEmail: input.to?.trim() ?? "", status: "skipped", reason: input.reason,
  }).onConflictDoNothing({ target: clientEmails.identity });
}

// ---- Sending -----------------------------------------------------------------------

// A failure another try can't fix.
class PermanentFailure extends Error {}

async function loadAttachments(env: Env, files: ClientEmailAttachment[]): Promise<EmailAttachment[]> {
  const loaded: EmailAttachment[] = [];
  for (const file of files) {
    if (!env.FILES?.get) throw new PermanentFailure("File storage is not set up, so the attachment could not be read.");
    const stored = await env.FILES.get(file.key);
    if (!stored) throw new PermanentFailure(`${file.fileName} is no longer in storage.`);
    loaded.push({ fileName: file.fileName, contentType: file.contentType, data: new Uint8Array(await stored.arrayBuffer()) });
  }
  return loaded;
}

const paragraphs = (text: string) =>
  text.split(/\n{2,}/).map((part) => `<p>${escapeHtml(part).replaceAll("\n", "<br>")}</p>`).join("");

// The message as the provider gets it. In test mode it goes to the shared inbox
// only, marked as a test and naming who it would have gone to.
function messageOf(row: Row, test: boolean, copyTo: string, senderName: string, attachments: EmailAttachment[]) {
  const body = test ? `Test mode: this email would have gone to ${row.toEmail}.\n\n${row.body}` : row.body;
  return {
    senderName,
    to: test ? copyTo : row.toEmail,
    ...(!test && copyTo.toLowerCase() !== row.toEmail.toLowerCase() ? { bcc: [copyTo] } : {}),
    replyTo: row.replyTo || copyTo,
    subject: test ? `${TEST_SUBJECT_PREFIX}${row.subject}` : row.subject,
    text: body,
    html: paragraphs(body),
    idempotencyKey: row.identity,
    ...(attachments.length ? { attachments } : {}),
    // The delivery reports carry it back, so a report finds its row even when
    // the provider's own id was never stored.
    tags: { client_email: row.id },
  };
}

// Whether another try may succeed: the provider is busy or unreachable. A
// spent sending quota, like any other refusal, won't clear in the time the
// tries take.
function isTemporary(error: unknown) {
  if (error instanceof PermanentFailure) return false;
  if (!(error instanceof EmailSendError)) return true;
  if (/quota|invalid_idempot/i.test(error.message)) return false;
  return error.status === 429 || error.status === 409 || error.status >= 500;
}

function failureReason(error: unknown, temporary: boolean) {
  if (error instanceof PermanentFailure) return error.message;
  if (temporary) return "The email service could not be reached after several tries.";
  const said = error instanceof EmailSendError ? /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(error.message)?.[1] : undefined;
  return `The email service refused the email${said ? `: ${said.replaceAll('\\"', '"').slice(0, 200)}` : "."}`;
}

// What an attempt settles on, unless a delivery report got there first.
async function settle(db: Db, row: Row, values: Partial<typeof clientEmails.$inferInsert>) {
  await db.transaction(async (tx) => {
    const [after] = await tx.update(clientEmails).set({ ...values, sendingAt: null })
      .where(and(eq(clientEmails.id, row.id), eq(clientEmails.status, "queued"))).returning();
    if (after) await writeAudit(tx, null, { entityType: "client_email", entityId: row.id, action: "update", before: auditSnapshot(row), after: auditSnapshot(after) });
    else if (values.providerMessageId)
      await tx.update(clientEmails).set({ providerMessageId: values.providerMessageId, sendingAt: null })
        .where(and(eq(clientEmails.id, row.id), isNull(clientEmails.providerMessageId)));
  });
}

export type Delivery = "sent" | "failed" | "retry" | "busy" | "done";

// One try at sending a queued email. "retry": the provider couldn't take it and
// another try follows; with `final` that try was the last and the email is
// Failed. "busy": another attempt is at it. "done": it was no longer queued.
export async function deliverClientEmail(db: Db, env: Env, id: string, options: { final?: boolean; now?: Date } = {}): Promise<Delivery> {
  const now = options.now ?? new Date();
  const [row] = await db.update(clientEmails)
    .set({ sendingAt: now, attempts: sql`${clientEmails.attempts} + 1` })
    .where(and(
      eq(clientEmails.id, id), eq(clientEmails.status, "queued"),
      or(isNull(clientEmails.sendingAt), lt(clientEmails.sendingAt, new Date(now.getTime() - SENDING_MS))),
    )).returning();
  if (!row) {
    const [current] = await db.select({ status: clientEmails.status }).from(clientEmails).where(eq(clientEmails.id, id));
    return current?.status === "queued" ? "busy" : "done";
  }
  const setup = clientEmailSetup(env);
  const provider = clientEmailProvider(env);
  if (!provider) {
    await settle(db, row, { status: "failed", reason: "Client email is not set up." });
    return "failed";
  }
  // An email queued in test mode stays a test; one queued live is a test too
  // when test mode has been turned on since.
  const test = row.testMode || setup.state !== "live";
  try {
    // The stand-in provider sends nothing, so it reads no file.
    const attachments = provider.name === "test" ? [] : await loadAttachments(env, row.attachments);
    const senderName = clientSenderName(env, (await getCachedSettings(db)).company.name);
    const sent = await provider.send(messageOf(row, test, setup.copyTo, senderName, attachments));
    await settle(db, row, { status: "sent", testMode: test, sentAt: now, providerMessageId: sent?.id ?? null });
    return "sent";
  } catch (error) {
    const temporary = isTemporary(error);
    console.error(JSON.stringify({
      event: "client_email_send_failed", emailId: id, temporary,
      ...(error instanceof EmailSendError ? { status: error.status } : {}),
      ...errorFields(error),
    }));
    if (temporary && !options.final) {
      await db.update(clientEmails).set({ sendingAt: null }).where(and(eq(clientEmails.id, id), eq(clientEmails.status, "queued")));
      return "retry";
    }
    await settle(db, row, { status: "failed", testMode: test, reason: failureReason(error, temporary) });
    return "failed";
  }
}

// The first try, right after the email was stored. Whatever goes wrong here is
// left to the queued job.
export async function sendNow(db: Db, env: Env, id: string) {
  await deliverClientEmail(db, env, id).catch(() => undefined);
}

export function registerClientEmailSending(registry: JobRegistry) {
  registry.register(CLIENT_EMAIL_JOB, async (job, { db, env }) => {
    const { emailId } = job.payload as { emailId: string };
    const outcome = await deliverClientEmail(db, env ?? {}, emailId, { final: job.attempts >= JOB_MAX_ATTEMPTS });
    // Jobs answer no request, so the open pages are told here.
    if (outcome === "sent" || outcome === "failed") await publishPing(env as Bindings, ["communications", "leads"]).catch(() => undefined);
    if (outcome === "retry") throw new Error("The email service could not take the email; it is tried again.");
    if (outcome === "busy") throw new Error("Another attempt is sending this email.");
  });
  return registry;
}

// ---- Delivery reports --------------------------------------------------------------

export type DeliveryReport = {
  status: Extract<ClientEmailStatus, "sent" | "delivered" | "bounced" | "complained" | "failed">;
  // The provider's id of the message, and the row's own id from the message's tag.
  providerMessageId: string | null;
  emailId: string | null;
  at: Date;
  reason: string;
  // The address can't be delivered to again: a hard bounce or a complaint.
  permanent: boolean;
};

// Applies one report from the provider. A report about an email this table
// doesn't hold, one that arrives twice and one that arrives after a later
// status all change nothing. Answers whether anything changed.
export async function applyDeliveryReport(db: Db, report: DeliveryReport): Promise<boolean> {
  return db.transaction(async (tx) => {
    const matches = [
      report.providerMessageId ? eq(clientEmails.providerMessageId, report.providerMessageId) : undefined,
      report.emailId ? eq(clientEmails.id, report.emailId) : undefined,
    ].filter((match) => match !== undefined);
    if (!matches.length) return false;
    const [row] = await tx.select().from(clientEmails).where(or(...matches)).limit(1).for("update");
    if (!row || !movesEmailForward({ status: row.status, reportedByProvider: row.providerEventAt !== null }, report.status)) return false;
    const [after] = await tx.update(clientEmails).set({
      status: report.status,
      reason: report.reason,
      providerEventAt: report.at,
      providerMessageId: row.providerMessageId ?? report.providerMessageId,
      // A test went to the shared inbox, so it says nothing about the client's address.
      blocksAddress: report.permanent && !row.testMode,
      sendingAt: null,
    }).where(eq(clientEmails.id, row.id)).returning();
    await writeAudit(tx, null, { entityType: "client_email", entityId: row.id, action: "update", before: auditSnapshot(row), after: auditSnapshot(after) });
    return true;
  });
}

// ---- On the lead -------------------------------------------------------------------

const mayResend = (actor: Actor) => can(actor, "leads.update");

export const toClientEmail = (actor: Actor, row: Row, startedByName: string | null): ClientEmail => ({
  id: row.id,
  kind: row.kind,
  label: row.label,
  to: can(actor, "contacts.read") ? row.toEmail : "",
  subject: row.subject,
  body: row.body,
  status: row.status,
  reason: row.reason,
  test: row.testMode,
  startedByName: row.createdBy ? startedByName ?? "Someone" : null,
  resendOfId: row.resendOfId,
  canResend: resendableStatuses.includes(row.status) && mayResend(actor),
  createdAt: row.createdAt.toISOString(),
});

export async function clientEmailOf(db: DbLike, actor: Actor, id: string): Promise<ClientEmail> {
  const [found] = await db.select({ row: clientEmails, name: users.name }).from(clientEmails)
    .leftJoin(users, eq(users.id, clientEmails.createdBy)).where(eq(clientEmails.id, id));
  if (!found) throw notFound("Email");
  return toClientEmail(actor, found.row, found.name);
}

// A lead's emails, newest first, for everyone who can open the lead.
export async function listLeadEmails(db: Db, actor: Actor, leadId: string): Promise<ClientEmail[]> {
  const lead = await findVisibleLead(db, actor, leadId);
  const rows = await db.select({ row: clientEmails, name: users.name }).from(clientEmails)
    .leftJoin(users, eq(users.id, clientEmails.createdBy))
    .where(and(eq(clientEmails.leadId, lead.id), isNull(clientEmails.archivedAt)))
    .orderBy(desc(clientEmails.createdAt), desc(clientEmails.id));
  return rows.map(({ row, name }) => toClientEmail(actor, row, name));
}

// Fix and Resend: a bounced or failed email goes out again to a corrected
// address, as a new row linked to the first. `requestId` names the press, so a
// double press sends one. The corrected address can be saved as the client's.
export async function resendClientEmail(
  db: Db, env: Env, actor: Actor, leadId: string, emailId: string,
  input: { to: string; saveToClient: boolean; requestId: string }, touched?: Touched,
): Promise<ClientEmail> {
  if (!mayResend(actor)) throw forbidden();
  const lead = await findVisibleLead(db, actor, leadId);
  const [first] = await db.select().from(clientEmails)
    .where(and(eq(clientEmails.id, emailId), eq(clientEmails.leadId, lead.id), isNull(clientEmails.archivedAt)));
  if (!first) throw notFound("Email");
  if (!resendableStatuses.includes(first.status))
    throw new ApiError(409, "INVALID_TRANSITION", "Only a bounced or failed email can be sent again.");
  if (clientEmailSetup(env).state === "not_set_up") throw emailNotSetUp();
  if (input.saveToClient) {
    const shown = await leadRecipient(db, lead);
    await updateLead(db, actor, lead.id, shown.fromContact ? { clientContact: { email: input.to } } : { email: input.to }, touched);
    touched?.("clients");
  }
  const { row } = await db.transaction((tx) => queueClientEmail(tx, env, actor, {
    kind: first.kind,
    identity: `${first.identity}:again:${input.requestId}`,
    leadId: lead.id,
    proposalVersionId: first.proposalVersionId,
    to: input.to,
    subject: first.subject,
    body: first.body,
    label: first.label,
    template: first.templateId ? { id: first.templateId, name: first.templateName } : null,
    attachments: first.attachments,
    resendOfId: first.id,
  }));
  await sendNow(db, env, row.id);
  return clientEmailOf(db, actor, row.id);
}
