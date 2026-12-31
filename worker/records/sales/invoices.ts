import { canSeePayments } from "../../../shared/visibility";
import { and, asc, desc, eq, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { invoiceBalance, invoiceNumber, invoiceTotal, type Invoice, type InvoiceContent, type InvoiceListRow, type InvoiceStatement, type invoiceEditSchema } from "../../../shared/invoices";
import { LIST_PAGE } from "../../../shared/list-pages";
import { can } from "../../policy";
import { pricedSectionLabels } from "../../../shared/document-template";
import { estimatedBreakdown, structuredDocumentSchema, structuredInvoiceContent } from "../../../shared/structured-document";
import { utcToBusinessTime } from "../../../shared/time";
import { invoices, events, leads, proposals, proposalVersions, payments, clients, clientContacts, venues, users } from "../../db/schema";
import { paymentMethodLabels, paymentMethods } from "../../../shared/payments";
import type { Db, DbLike } from "../../db/client";
import { ApiError, forbidden, notFound } from "../../hono";
import { listHistoryPage, writeAudit } from "../../audit/log";
import { keyset, type Page, type PageRequest } from "../core/paging";
import { enqueueJob } from "../../jobs/queue";
import { defaultPublishedTemplate, publishedTemplateVersion } from "../settings/document-templates";
import { getSettings } from "../settings/settings";
import { eventDocumentValuesFor } from "./proposal-drafts";
import { findVisibleEvent, visibleEvents } from "../events/events";
import { proposalsOfEvents } from "./proposal-lead";
import { hasSalesperson } from "./salespeople";
import { openSquareInvoice, releaseSquareInvoice } from "./square-invoices";

export type InvoiceRow = typeof invoices.$inferSelect;
type Row = InvoiceRow;
export async function receivedForInvoice(db: DbLike, eventId: string) {
  const [row] = await db.select({ amount: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int` }).from(payments)
    .where(and(eq(payments.eventId, eventId), isNull(payments.archivedAt)));
  return Number(row?.amount ?? 0);
}
// The one balance every screen shows (the Invoices list, the invoice
// page and Mark paid): the total minus the payments recorded now, never a
// stored figure that may be out of date.
const presentFigures = (row: Pick<Row, "amountTotal" | "createdAt" | "updatedAt" | "sentAt" | "paidAt">, received: number) =>
  ({ paidToDate: received, balanceDue: invoiceBalance(row.amountTotal, received), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), sentAt: row.sentAt?.toISOString() ?? null, paidAt: row.paidAt?.toISOString() ?? null });
export function presentInvoice(row: Row, received: number): Invoice {
  // What only sending needs stays here.
  const { sendingAt: _sending, squareSends: _sends, gmailMessageId: _message, ...shown } = row;
  void [_sending, _sends, _message];
  return { ...shown, ...presentFigures(row, received) };
}
// The statement PDF's customer, event details, accepted payment
// methods and payments, read fresh at each render.
export async function invoiceStatement(db: DbLike, eventId: string): Promise<InvoiceStatement> {
  const poc = alias(clientContacts, "poc");
  const [event] = await db.select({
    client: clients.name, pocName: poc.name, pocEmail: poc.email, pocPhone: poc.phone,
    contactName: leads.name, contactEmail: leads.email, contactPhone: leads.phone,
    venue: venues.name, address: events.address, guestCount: events.guestCount, salesperson: users.name,
  }).from(events)
    .leftJoin(leads, eq(leads.id, events.leadId))
    .leftJoin(clients, eq(clients.id, events.clientId))
    .leftJoin(poc, eq(poc.id, events.pocContactId))
    .leftJoin(venues, eq(venues.id, events.venueId))
    .leftJoin(users, eq(users.id, events.assignedSalespersonId))
    .where(eq(events.id, eventId));
  const received = await db.select({ receivedOn: payments.receivedOn, method: payments.method, amountCents: payments.amountCents }).from(payments)
    .where(and(eq(payments.eventId, eventId), isNull(payments.archivedAt))).orderBy(asc(payments.receivedOn), asc(payments.createdAt));
  const { company } = await getSettings(db);
  const name = event?.client || event?.contactName || event?.pocName || "";
  const contact = [event?.pocName, event?.contactName].find((one) => one && one !== name) ?? "";
  return {
    customer: { name, contact, email: event?.pocEmail || event?.contactEmail || "", phone: event?.pocPhone || event?.contactPhone || "" },
    details: { venue: event?.venue || event?.address || "", guestCount: event?.guestCount ?? null, salesperson: event?.salesperson ?? "" },
    acceptedMethods: paymentMethods.filter((method) => company.invoicePaymentText[method].trim()).map((method) => paymentMethodLabels[method]),
    payments: received,
    company: { email: company.email, phone: company.phone },
  };
}
export async function queueInvoicePdf(db: DbLike, row: Row) {
  await enqueueJob(db, { type: "invoice.render", payload: { id: row.id }, idempotencyKey: `invoice.render:${row.id}:${crypto.randomUUID()}` });
}
// Called inside the event status transaction. The global numbering lock makes
// INV-MMDD suffixes safe even when two different events finish concurrently.
export async function ensureEventInvoice(db: DbLike, actor: Actor | null, eventId: string) {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext('flowbase.invoice.number'))`);
  const [existing] = await db.select().from(invoices).where(eq(invoices.eventId, eventId));
  if (existing) return existing;
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) throw notFound("Event");
  // An internal event has no invoice.
  if (event.internal) throw new ApiError(400, "INTERNAL_EVENT", "An internal event has no invoice.");
  const [active] = await db.select({ version: proposalVersions }).from(proposals)
    .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
    .where(and(proposalsOfEvents([eventId]), eq(proposals.active, true), isNull(proposals.archivedAt)));
  const version = active?.version;
  const template = await defaultPublishedTemplate(db as Db, "invoice");
  const { company } = await getSettings(db);
  const values = (await eventDocumentValuesFor(db, [eventId])).get(eventId) ?? {};
  const content: InvoiceContent = { lines: [], adjustments: [], paymentText: event.paymentMethod ? company.invoicePaymentText[event.paymentMethod] : "" };
  if (version?.pricing) {
    content.lines = version.pricing.lines.map((line) => ({ id: line.id, section: line.section || "Other", description: [line.name, line.notes].filter(Boolean).join("\n"), amountCents: Math.round((line.quantity ?? 0) * (line.unitPriceCents ?? 0)) }));
    const difference = version.pricing.totalCents - content.lines.reduce((sum, line) => sum + line.amountCents, 0);
    if (difference) content.adjustments = [{ label: "Fees, discounts and taxes", amountCents: difference }];
  }
  if (version?.document) {
    const doc = structuredDocumentSchema.parse(version.document);
    const sourceTemplate = await publishedTemplateVersion(db, doc.templateVersionId);
    const block = sourceTemplate.content.blocks.find((block) => block.kind === "breakdown");
    const breakdown = estimatedBreakdown(doc, doc.adjustments ?? (block?.kind === "breakdown" ? block.adjustments : []), pricedSectionLabels, doc.values.guestCount !== undefined && /^\d+$/.test(doc.values.guestCount) ? Number(doc.values.guestCount) : event.guestCount);
    Object.assign(content, structuredInvoiceContent(doc, breakdown));
  }
  const date = utcToBusinessTime(event.startsAt).date;
  let suffix = 1;
  while ((await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.number, invoiceNumber(date, suffix)))).length) suffix++;
  const amountTotal = invoiceTotal(content);
  const [row] = await db.insert(invoices).values({
    eventId, number: invoiceNumber(date, suffix), amountTotal, balanceDue: invoiceBalance(amountTotal, await receivedForInvoice(db, eventId)),
    method: event.paymentMethod, documentId: crypto.randomUUID(), needsLines: !content.lines.length,
    content, template: template.content, company: { name: company.name, address: company.address, logo: company.logo, email: company.email, phone: company.phone },
    eventTitle: event.title, eventDate: date, clientName: values.clientName ?? "", recipient: values.email ?? "",
    createdBy: actor?.userId ?? null, updatedBy: actor?.userId ?? null,
  }).returning();
  await writeAudit(db, actor, { entityType: "invoice", entityId: row.id, action: "create", before: null, after: { eventId, number: row.number, amountTotal } });
  await queueInvoicePdf(db, row);
  return row;
}
// A send that was cut off is given up on after this long.
const SENDING_MS = 2 * 60_000;
export const isSending = (row: Row) => row.sendingAt !== null && Date.now() - row.sendingAt.getTime() < SENDING_MS;
async function authorize(db: DbLike, actor: Actor, eventId: string) {
  if (!can(actor, "payments.record")) throw forbidden();
  const event = await findVisibleEvent(db, actor, eventId);
  if (!canSeePayments(actor, event)) throw forbidden();
}
export async function findInvoice(db: DbLike, actor: Actor, id: string): Promise<Row> {
  const [row] = await db.select().from(invoices).where(and(eq(invoices.id, id), isNull(invoices.archivedAt)));
  if (!row) throw notFound("Invoice");
  await authorize(db, actor, row.eventId);
  return row;
}
export async function getInvoice(db: DbLike, actor: Actor, id: string) {
  const row = await findInvoice(db, actor, id);
  return presentInvoice(row, await receivedForInvoice(db, row.eventId));
}
// The invoice's own history: made, and each edit of its lines, fees
// and payment instructions. Same access as the invoice.
export async function invoiceHistory(db: DbLike, actor: Actor, id: string, page: PageRequest = {}) {
  await getInvoice(db, actor, id);
  return listHistoryPage(db, "invoice", id, (changes) => changes, page);
}
// In a query on `invoices` joined to its event: the live payments recorded on
// the event, as receivedForInvoice adds them up.
const receivedSql = sql<number>`(select coalesce(sum(${payments.amountCents}), 0)::int from ${payments} where ${payments.eventId} = ${invoices.eventId} and ${payments.archivedAt} is null)`;
// In a query on `events`: the events whose payments the actor may see, as
// canSeePayments decides for one (every event, only their own, or none).
export const eventsWithPayments = (actor: Actor): SQL | undefined =>
  canSeePayments(actor) ? undefined
    : canSeePayments(actor, { assignedSalespersonId: actor.userId })
      ? or(eq(events.assignedSalespersonId, actor.userId), hasSalesperson(actor.userId))
      : sql`false`;
// The live invoices the actor may open, as `authorize` decides for one: events
// they can see whose payments they may see.
function visibleInvoices(actor: Actor): SQL | undefined {
  if (!can(actor, "payments.record")) throw forbidden();
  return and(isNull(invoices.archivedAt), visibleEvents(actor), eventsWithPayments(actor));
}
// A list's columns: never the lines, the template or the company with its logo.
const listColumns = {
  id: invoices.id, eventId: invoices.eventId, number: invoices.number, status: invoices.status,
  eventTitle: invoices.eventTitle, eventDate: invoices.eventDate, clientName: invoices.clientName, recipient: invoices.recipient,
  amountTotal: invoices.amountTotal, method: invoices.method, sentAt: invoices.sentAt, paidAt: invoices.paidAt,
  createdAt: invoices.createdAt, updatedAt: invoices.updatedAt, squareInvoiceUrl: invoices.squareInvoiceUrl,
  needsLines: invoices.needsLines, documentId: invoices.documentId, received: receivedSql,
};
type ListRow = Pick<Row, Exclude<keyof typeof listColumns, "received">> & { received: number };
const invoiceRows = (db: DbLike) =>
  db.select(listColumns).from(invoices).innerJoin(events, eq(events.id, invoices.eventId));
const presentRow = ({ received, ...row }: ListRow): InvoiceListRow => ({ ...row, ...presentFigures(row, Number(received)) });

// One event's invoices, archived or not, when the actor may open them.
export async function listInvoices(db: DbLike, actor: Actor, eventId: string): Promise<InvoiceListRow[]> {
  const rows = await invoiceRows(db)
    .where(and(visibleInvoices(actor), eq(invoices.eventId, eventId)))
    .orderBy(desc(invoices.eventDate), desc(invoices.createdAt), desc(invoices.id));
  return rows.map(presentRow);
}
// Every invoice the actor may open, a page at a time, latest event first. It
// leaves out archived events, except when it is asked for one event's.
export async function listInvoicesPage(db: DbLike, actor: Actor, eventId?: string, page: Pick<PageRequest, "cursor" | "limit"> = {}): Promise<Page<InvoiceListRow>> {
  const paging = keyset<ListRow>([
    { column: sql`${invoices.eventDate}::text`, type: "text", desc: true, of: (row) => row.eventDate },
    { column: invoices.createdAt, type: "timestamp", desc: true, of: (row) => row.createdAt },
    { column: invoices.id, type: "uuid", desc: true, of: (row) => row.id },
  ], page, LIST_PAGE.invoices);
  const rows = await invoiceRows(db)
    .where(and(visibleInvoices(actor), eventId ? eq(invoices.eventId, eventId) : isNull(events.archivedAt), paging.where))
    .orderBy(...paging.orderBy)
    .limit(paging.limit);
  return paging.page(rows, (kept) => kept.map(presentRow));
}
// The invoices still owed money, soonest event first (Sales › Overview's Needs
// action): not paid, with their lines filled in and a balance left now.
export async function unpaidInvoices(db: DbLike, actor: Actor, limit: number) {
  const rows = await db
    .select({ id: invoices.id, number: invoices.number, eventId: invoices.eventId, clientName: invoices.clientName, eventTitle: invoices.eventTitle,
      startsAt: events.startsAt, amountTotal: invoices.amountTotal, received: receivedSql })
    .from(invoices)
    .innerJoin(events, eq(events.id, invoices.eventId))
    .where(and(visibleInvoices(actor), isNull(events.archivedAt), ne(invoices.status, "paid"), eq(invoices.needsLines, false), sql`${invoices.amountTotal} > ${receivedSql}`))
    .orderBy(asc(events.startsAt), desc(invoices.eventDate), desc(invoices.createdAt), desc(invoices.id))
    .limit(limit);
  return rows.map(({ amountTotal, received, ...row }) => ({ ...row, balanceDue: invoiceBalance(amountTotal, Number(received)) }));
}
export async function editInvoice(db: Db, actor: Actor, id: string, input: z.infer<typeof invoiceEditSchema>) {
  const invoice = await getInvoice(db, actor, id);
  await db.transaction(async (tx) => {
    // Payments and edits share the event lock so balance updates cannot be lost.
    await tx.select({ id: events.id }).from(events).where(eq(events.id, invoice.eventId)).for("update");
    const [before] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update");
    if (before.status !== "pending") throw new ApiError(409, "INVOICE_SENT", "Only Pending invoices can be edited.");
    if (isSending(before)) throw new ApiError(409, "INVOICE_SENT", "This invoice is being sent. Reload the page in a moment.");
    if (before.updatedAt.toISOString() !== input.updatedAt) throw new ApiError(409, "STALE", "This invoice changed. Reload before saving.");
    const amountTotal = invoiceTotal(input.content);
    const [after] = await tx.update(invoices).set({ content: input.content, amountTotal, balanceDue: invoiceBalance(amountTotal, await receivedForInvoice(tx, before.eventId)), needsLines: !input.content.lines.length, updatedBy: actor.userId }).where(eq(invoices.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "invoice", entityId: id, action: "update", before: { content: before.content }, after: { content: after.content } });
    await queueInvoicePdf(tx, after);
  });
  return getInvoice(db, actor, id);
}
// Keeps the invoice in step with the event's payments. A Square invoice that no
// longer asks for the balance due (a payment recorded by hand, or one taken
// back) is canceled there, and what is still owed waits to be sent again.
export async function syncInvoicePayments(db: DbLike, eventId: string, receivedOn?: string) {
  const [row] = await db.select().from(invoices).where(eq(invoices.eventId, eventId)).for("update");
  if (!row) return;
  const balanceDue = invoiceBalance(row.amountTotal, await receivedForInvoice(db, eventId));
  const open = await openSquareInvoice(db, row.id);
  const outdated = open !== undefined && open.amountCents - open.paidCents !== balanceDue;
  if (outdated) await releaseSquareInvoice(db, open);
  const delivered = row.sentAt !== null && (row.gmailMessageId !== null || (row.squareInvoiceId !== null && !outdated));
  const status = balanceDue === 0 && !row.needsLines ? "paid" : delivered ? "sent" : "pending";
  const [after] = await db.update(invoices).set({
    balanceDue, status, sentAt: status === "pending" ? null : row.sentAt,
    ...(outdated && { squareInvoiceId: null, squareInvoiceUrl: null }),
    paidAt: status === "paid" ? row.paidAt ?? new Date(`${receivedOn ?? utcToBusinessTime(new Date()).date}T12:00:00Z`) : null,
  }).where(eq(invoices.id, row.id)).returning();
  await queueInvoicePdf(db, after);
}
