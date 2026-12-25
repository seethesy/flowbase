import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { fillInvoiceEmail, invoiceEmailValues, type InvoiceDelivery, type InvoiceSendInput, type InvoiceSendPreview } from "../../../shared/invoice-email";
import { statementRows } from "../../../shared/invoice-model";
import { invoiceBalance, type Invoice } from "../../../shared/invoices";
import { PDF_TYPE } from "../../../shared/proposals";
import { addLocalDays, businessToday, utcToBusinessTime } from "../../../shared/time";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { clientContacts, clients, events, invoices, squareInvoices, users } from "../../db/schema";
import { ApiError } from "../../hono";
import { EmailSendError, escapeHtml } from "../../notifications/email";
import { clientEmailProvider } from "../../notifications/gmail";
import { isOpenAtSquare, isPaidAtSquare, numberTaken, SquareError, squareProvider, type SquareInvoice, type SquareProvider } from "../../payments/square";
import { publishPing } from "../../realtime";
import { getSettings } from "../settings/settings";
import { currentInvoicePdf } from "./invoice-documents";
import { findInvoice, getInvoice, isSending, presentInvoice, queueInvoicePdf, receivedForInvoice, type InvoiceRow } from "./invoices";
import { insertPayment } from "./payments";
import { auditDelivery, openSquareInvoice } from "./square-invoices";
import { errorFields } from "../../errors";

// Sending an invoice to its client. Card invoices are billed through Square,
// which emails them and takes the card; every other one goes out from the
// business Gmail with its PDF attached. Nothing is retried by itself: a failed
// send leaves the invoice as it was and says why.

// Keeps a row's version: a write that isn't a change to the invoice itself.
const sameVersion = { updatedAt: sql`${invoices.updatedAt}` as unknown as Date };
const conflict = (code: string, message: string) => new ApiError(409, code, message);

// Why an invoice can't go out, whatever is set up; null when it can.
function refusalOf(row: Pick<InvoiceRow, "status" | "needsLines">, balanceDue: number) {
  if (row.needsLines) return "Add the invoice's lines first.";
  if (row.status === "paid" || balanceDue <= 0) return "Nothing is owed on this invoice.";
  return null;
}

// Who the invoice goes to: the client's billing contact, else its primary
// contact, else the event's own contact. The event's salesperson and the
// company's own address get a copy.
async function recipientOf(db: DbLike, row: InvoiceRow) {
  const [event] = await db.select({
    clientId: clients.id, clientName: clients.name, kind: clients.kind, squareCustomerId: clients.squareCustomerId,
    pocContactId: events.pocContactId, salesperson: users.email,
  }).from(events)
    .leftJoin(clients, eq(clients.id, events.clientId))
    .leftJoin(users, and(eq(users.id, events.assignedSalespersonId), eq(users.status, "active")))
    .where(eq(events.id, row.eventId));
  const contacts = event?.clientId
    ? await db.select({ id: clientContacts.id, name: clientContacts.name, role: clientContacts.role, email: clientContacts.email }).from(clientContacts)
      .where(and(eq(clientContacts.clientId, event.clientId), isNull(clientContacts.archivedAt), ne(clientContacts.email, "")))
      .orderBy(asc(clientContacts.sortOrder), asc(clientContacts.createdAt))
    : [];
  const contact = contacts.find((one) => one.role === "billing") ?? contacts.find((one) => one.role === "primary_poc")
    ?? contacts.find((one) => one.id === event?.pocContactId);
  return {
    email: contact?.email ?? row.recipient,
    name: contact?.name || row.clientName,
    company: event?.kind === "organization" ? event.clientName ?? "" : "",
    clientId: event?.clientId ?? null,
    squareCustomerId: event?.squareCustomerId ?? null,
    salesperson: event?.salesperson ?? "",
  };
}
const copiesTo = (salesperson: string, company: string, to: string[]) => {
  const taken = new Set(to.map((address) => address.toLowerCase()));
  return [salesperson, company].filter((address) => {
    const key = address.toLowerCase();
    return address !== "" && !taken.has(key) && taken.add(key);
  });
};

const notSetUp = {
  email: "Email from the business Gmail isn't set up, so invoices can't be sent yet.",
  square: "Square isn't set up, so card invoices can't be sent yet.",
};
const deliveryOf = (row: Pick<InvoiceRow, "method">) => (row.method === "card" ? "square" as const : "email" as const);
const isSetUp = (env: Partial<Bindings>, delivery: "email" | "square") =>
  Boolean(delivery === "square" ? squareProvider(env) : clientEmailProvider(env));

// What the Send dialog opens with.
export async function invoiceSendPreview(db: Db, actor: Actor, env: Partial<Bindings>, id: string): Promise<InvoiceSendPreview> {
  const row = await findInvoice(db, actor, id);
  const invoice = presentInvoice(row, await receivedForInvoice(db, row.eventId));
  const { company } = await getSettings(db);
  const recipient = await recipientOf(db, row);
  const delivery = deliveryOf(row);
  const values = invoiceEmailValues(invoice);
  const square = delivery === "square";
  return {
    delivery,
    refusal: refusalOf(row, invoice.balanceDue) ?? (isSetUp(env, delivery) ? null : notSetUp[delivery])
      ?? (square && !recipient.email ? "The client has no email. Add one first." : null),
    to: recipient.email,
    cc: square ? [] : copiesTo(recipient.salesperson, company.invoiceEmail.cc, [recipient.email]),
    subject: square ? "" : fillInvoiceEmail(company.invoiceEmail.subject, values),
    body: square ? "" : fillInvoiceEmail(company.invoiceEmail.body, values),
    amountCents: invoice.balanceDue,
    dueOn: square ? addLocalDays(businessToday(), company.invoiceDueDays) : null,
    updatedAt: invoice.updatedAt,
  };
}

// Takes the invoice for one send, from the version the person looked at.
async function claim(db: Db, id: string, updatedAt: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update");
    if (isSending(row)) throw conflict("SENDING", "This invoice is being sent already.");
    if (row.updatedAt.toISOString() !== updatedAt) throw conflict("STALE", "This invoice changed. Close this and try again.");
    const balanceDue = invoiceBalance(row.amountTotal, await receivedForInvoice(tx, row.eventId));
    const refusal = refusalOf(row, balanceDue);
    if (refusal) throw conflict("INVALID_TRANSITION", refusal);
    await tx.update(invoices).set({ sendingAt: new Date(), ...sameVersion }).where(eq(invoices.id, id));
    return { row, balanceDue };
  });
}

// The invoice went out: Sent, unless it was paid meanwhile, with a line in its
// History and in its event's.
async function markSent(tx: DbLike, actor: Actor, row: InvoiceRow, change: Partial<typeof invoices.$inferInsert>, delivery: Extract<InvoiceDelivery, { to: string[] }>) {
  const [current] = await tx.select({ status: invoices.status }).from(invoices).where(eq(invoices.id, row.id)).for("update");
  const [after] = await tx.update(invoices)
    .set({ ...change, status: current.status === "paid" ? "paid" : "sent", sentAt: new Date(), sendingAt: null, updatedBy: actor.userId })
    .where(eq(invoices.id, row.id)).returning();
  await auditDelivery(tx, actor, row.id, delivery);
  const how = delivery.kind === "square" ? "sent through Square to" : "emailed to";
  await writeAudit(tx, actor, { entityType: "event", entityId: row.eventId, action: "update",
    before: { invoiceSent: null }, after: { invoiceSent: `${row.number} ${how} ${delivery.to.join(", ")}` } });
  await queueInvoicePdf(tx, after);
}

// No answer came: the request may have gone through.
const unanswered = (error: unknown) => error instanceof TypeError || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name));
function sendFailure(error: unknown, invoiceId: string, delivery: "email" | "square") {
  if (error instanceof ApiError) return error;
  // The provider's code is logged; its sentence is for the person who pressed Send.
  console.error(JSON.stringify({ event: "invoice_send_failed", invoiceId, delivery,
    ...(error instanceof SquareError ? { status: error.status, code: error.code }
      : error instanceof EmailSendError ? { status: error.status }
        : errorFields(error)) }));
  if (error instanceof EmailSendError) return new ApiError(502, "SEND_FAILED", `The invoice wasn't sent. ${error.message}`);
  if (error instanceof SquareError)
    return new ApiError(502, "SEND_FAILED", `The invoice wasn't sent. Square answered ${error.status}: ${error.detail || error.code || "no reason given"}`);
  if (unanswered(error))
    return new ApiError(502, "SEND_FAILED", delivery === "square"
      ? "Square didn't answer. Try again in a few minutes; the client won't be billed twice."
      : "Gmail didn't answer, so the invoice may have gone out. Look in the account's Sent folder before sending it again.");
  return error;
}

export async function sendInvoice(db: Db, actor: Actor, env: Partial<Bindings>, id: string, input: InvoiceSendInput): Promise<Invoice> {
  const delivery = deliveryOf(await findInvoice(db, actor, id));
  if (!isSetUp(env, delivery)) throw new ApiError(503, "SENDING_UNAVAILABLE", notSetUp[delivery]);
  if (delivery === "email" && !input.email) throw new ApiError(400, "INVALID_REQUEST", "Enter who the invoice goes to.");
  const { row, balanceDue } = await claim(db, id, input.updatedAt);
  try {
    if (delivery === "square") await sendThroughSquare(db, actor, squareProvider(env)!, row, balanceDue);
    else await sendByEmail(db, actor, env, row, input.email!);
  } catch (error) {
    await db.update(invoices).set({ sendingAt: null, ...sameVersion }).where(eq(invoices.id, id));
    throw sendFailure(error, id, delivery);
  }
  return getInvoice(db, actor, id);
}

async function sendByEmail(db: Db, actor: Actor, env: Partial<Bindings>, row: InvoiceRow, email: NonNullable<InvoiceSendInput["email"]>) {
  const { company } = await getSettings(db);
  const cc = copiesTo((await recipientOf(db, row)).salesperson, company.invoiceEmail.cc, email.to);
  const data = await currentInvoicePdf(db, env, row);
  const sent = await clientEmailProvider(env)!.send({
    to: email.to.join(", "), cc, senderName: row.company.name, subject: email.subject, text: email.body,
    html: email.body.split(/\n{2,}/).map((block) => `<p>${escapeHtml(block).replaceAll("\n", "<br>")}</p>`).join(""),
    attachments: [{ fileName: `${row.number}.pdf`, contentType: PDF_TYPE, data }],
    idempotencyKey: `invoice:${row.id}:${row.updatedAt.getTime()}`,
  });
  await db.transaction((tx) => markSent(tx, actor, row, { gmailMessageId: sent?.id ?? "" }, { kind: "email", to: email.to, cc }));
}

// The Square invoice stopped counting before a new one is made in its place.
async function dropSquareInvoice(db: Db, invoiceId: string, ledgerId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update");
    await tx.update(squareInvoices).set({ canceledAt: new Date() }).where(eq(squareInvoices.id, ledgerId));
    const [after] = await tx.update(invoices)
      .set({ squareInvoiceId: null, squareInvoiceUrl: null, ...(row.status === "sent" && { status: "pending" as const, sentAt: null }), ...sameVersion })
      .where(eq(invoices.id, invoiceId)).returning();
    await queueInvoicePdf(tx, after);
  });
}

async function sendThroughSquare(db: Db, actor: Actor, provider: SquareProvider, row: InvoiceRow, balanceDue: number) {
  const { company } = await getSettings(db);
  const recipient = await recipientOf(db, row);
  if (!recipient.email) throw conflict("EMAIL_REQUIRED", "The client has no email. Add one first.");
  const dueOn = addLocalDays(businessToday(), company.invoiceDueDays);
  const customerId = await provider.customer({ email: recipient.email, name: recipient.name, company: recipient.company, knownId: recipient.squareCustomerId });
  if (recipient.clientId && customerId !== recipient.squareCustomerId)
    await db.update(clients).set({ squareCustomerId: customerId, updatedAt: sql`${clients.updatedAt}` as unknown as Date }).where(eq(clients.id, recipient.clientId));

  let live: SquareInvoice | null = null;
  const open = await openSquareInvoice(db, row.id);
  if (open) {
    const there = await provider.get(open.squareInvoiceId);
    if (isPaidAtSquare(there.status)) throw conflict("INVALID_TRANSITION", "The client just paid this invoice in Square. The payment shows here within a few minutes.");
    const same = isOpenAtSquare(there.status) && open.amountCents - open.paidCents === balanceDue && (there.customerId ?? customerId) === customerId;
    // One that went out in a send that was cut off is already with the client.
    if (same && !row.sentAt) live = there;
    else if (same) live = await provider.remind(there, dueOn).catch((error: unknown) => {
      // Square won't change this one: it is replaced.
      if (error instanceof SquareError && error.status < 500) return null;
      throw error;
    });
    if (!live) {
      await provider.withdraw(await provider.get(open.squareInvoiceId));
      await dropSquareInvoice(db, row.id, open.id);
    }
  }
  live ??= await provider.publish(await draftInSquare(db, actor, provider, row, { balanceDue, customerId, dueOn }));
  const { id: squareInvoiceId, url } = live;

  const sent = await db.transaction(async (tx) => {
    await tx.select({ id: events.id }).from(events).where(eq(events.id, row.eventId)).for("update");
    const [ledger] = await tx.select({ canceledAt: squareInvoices.canceledAt }).from(squareInvoices).where(eq(squareInvoices.squareInvoiceId, squareInvoiceId));
    // A payment recorded during the send let it go; a job cancels it.
    if (ledger.canceledAt) return false;
    await markSent(tx, actor, row, { squareInvoiceId, squareInvoiceUrl: url }, { kind: "square", to: [recipient.email] });
    return true;
  });
  if (!sent) throw balanceChanged();
}
const balanceChanged = () => conflict("STALE", "What is owed changed while the invoice was being sent, so it was withdrawn. Close this and send it again.");

// Makes the invoice in Square and stores its id before the client hears of it.
async function draftInSquare(db: Db, actor: Actor, provider: SquareProvider, row: InvoiceRow, { balanceDue, customerId, dueOn }: { balanceDue: number; customerId: string; dueOn: string }) {
  const { items, totals } = statementRows(row.content);
  const received = row.amountTotal - balanceDue;
  const rows = [...items, ...totals, { label: "Payments received", amountCents: -received }].filter((one) => one.amountCents !== 0);
  let sends = row.squareSends;
  let draft: SquareInvoice | null = null;
  for (let tries = 1; !draft; tries += 1) {
    try {
      // Square takes each number once, so a second invoice for the same event is "-R1".
      draft = await provider.createDraft({
        key: `${row.id}:${sends}`, number: sends ? `${row.number}-R${sends}` : row.number, customerId,
        title: row.eventTitle || row.number, serviceDate: row.eventDate, dueOn, rows, totalCents: balanceDue,
      });
    } catch (error) {
      const taken = numberTaken(error);
      // Without a clear no, the number may be used up.
      if (taken || !(error instanceof SquareError) || error.status >= 500) sends += 1;
      if (taken && tries < 3) continue;
      await db.update(invoices).set({ squareSends: sends, ...sameVersion }).where(eq(invoices.id, row.id));
      throw error;
    }
  }
  const made = draft;
  const kept = await db.transaction(async (tx) => {
    await tx.select({ id: events.id }).from(events).where(eq(events.id, row.eventId)).for("update");
    await tx.update(invoices).set({ squareSends: sends + 1, ...sameVersion }).where(eq(invoices.id, row.id));
    if (invoiceBalance(row.amountTotal, await receivedForInvoice(tx, row.eventId)) !== balanceDue) return false;
    // From here on, a payment recorded by hand lets this invoice go.
    await tx.insert(squareInvoices).values({ invoiceId: row.id, squareInvoiceId: made.id, amountCents: balanceDue, createdBy: actor.userId, updatedBy: actor.userId });
    return true;
  });
  if (kept) return made;
  await provider.withdraw(made);
  throw balanceChanged();
}

// The Square invoice a webhook speaks of, with its event locked as every
// payment takes it. One Flowbase didn't make is none of ours.
async function lockSquareInvoice(tx: DbLike, squareInvoiceId: string) {
  const [found] = await tx.select({ id: squareInvoices.id, invoiceId: invoices.id, eventId: invoices.eventId }).from(squareInvoices)
    .innerJoin(invoices, eq(invoices.id, squareInvoices.invoiceId)).where(eq(squareInvoices.squareInvoiceId, squareInvoiceId));
  if (!found) return null;
  await tx.select({ id: events.id }).from(events).where(eq(events.id, found.eventId)).for("update");
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, found.invoiceId)).for("update");
  const [ledger] = await tx.select().from(squareInvoices).where(eq(squareInvoices.id, found.id)).for("update");
  return { invoice, ledger };
}
// Jobs answer no request, so the open pages are told here.
const tellPages = (env: Partial<Bindings>) => publishPing(env as Bindings, ["events", "sales"]).catch(() => undefined);

// Square's total paid so far on an invoice: what isn't in the payment log yet
// is recorded as one card payment. The same or an older total records nothing.
export async function applySquarePayment(db: Db, env: Partial<Bindings>, change: { squareInvoiceId: string; paidCents: number; at: Date }) {
  const recorded = await db.transaction(async (tx) => {
    const found = await lockSquareInvoice(tx, change.squareInvoiceId);
    if (!found) return false;
    const amountCents = change.paidCents - found.ledger.paidCents;
    if (amountCents <= 0) return false;
    await tx.update(squareInvoices).set({ paidCents: change.paidCents }).where(eq(squareInvoices.id, found.ledger.id));
    await insertPayment(tx, null, found.invoice.eventId, {
      method: "card", amountCents, receivedOn: utcToBusinessTime(change.at).date, reference: found.invoice.number, note: "Paid online through Square",
    });
    return true;
  });
  if (recorded) await tellPages(env);
}

// Someone canceled the invoice in Square: what is owed can be sent again. One
// that Flowbase let go itself is already done with.
export async function applySquareCancellation(db: Db, env: Partial<Bindings>, squareInvoiceId: string) {
  const canceled = await db.transaction(async (tx) => {
    const found = await lockSquareInvoice(tx, squareInvoiceId);
    if (!found || found.ledger.canceledAt) return false;
    const { invoice, ledger } = found;
    await tx.update(squareInvoices).set({ canceledAt: new Date() }).where(eq(squareInvoices.id, ledger.id));
    const [after] = await tx.update(invoices)
      .set({ squareInvoiceId: null, squareInvoiceUrl: null, ...(invoice.status !== "paid" && { status: "pending" as const, sentAt: null }) })
      .where(eq(invoices.id, invoice.id)).returning();
    await auditDelivery(tx, null, invoice.id, { kind: "square_canceled" });
    await queueInvoicePdf(tx, after);
    return true;
  });
  if (canceled) await tellPages(env);
}
