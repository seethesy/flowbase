import { canSeePayments } from "../../../shared/visibility";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { invoiceBalance, invoiceNumber, invoiceTotal, type Invoice, type InvoiceContent, type InvoiceStatement, type invoiceEditSchema } from "../../../shared/invoices";
import { can } from "../../policy";
import { pricedSectionLabels } from "../../../shared/document-template";
import { estimatedBreakdown, structuredDocumentSchema } from "../../../shared/structured-document";
import { utcToBusinessTime } from "../../../shared/time";
import { invoices, events, proposals, proposalVersions, payments, clients, clientContacts, venues, users } from "../../db/schema";
import { paymentMethodLabels, paymentMethods } from "../../../shared/payments";
import type { Db, DbLike } from "../../db/client";
import { ApiError, forbidden, notFound } from "../../hono";
import { listHistoryPage, writeAudit } from "../../audit/log";
import type { PageRequest } from "../core/paging";
import { enqueueJob } from "../../jobs/queue";
import { defaultPublishedTemplate, publishedTemplateVersion } from "../settings/document-templates";
import { getSettings } from "../settings/settings";
import { draftValuesFor } from "./proposal-drafts";
import { findVisibleEvent } from "../events/events";

type Row = typeof invoices.$inferSelect;
export async function receivedForInvoice(db: DbLike, eventId: string) {
  const [row] = await db.select({ amount: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int` }).from(payments)
    .where(and(eq(payments.eventId, eventId), isNull(payments.archivedAt)));
  return Number(row?.amount ?? 0);
}
// The one balance every screen shows (the Invoices list, the invoice
// page and Mark paid): the total minus the payments recorded now, never a
// stored figure that may be out of date.
export function presentInvoice(row: Row, received: number): Invoice {
  return { ...row, paidToDate: received, balanceDue: invoiceBalance(row.amountTotal, received), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), sentAt: row.sentAt?.toISOString() ?? null, paidAt: row.paidAt?.toISOString() ?? null };
}
// The statement PDF's customer, event details, accepted payment
// methods and payments, read fresh at each render.
export async function invoiceStatement(db: DbLike, eventId: string): Promise<InvoiceStatement> {
  const poc = alias(clientContacts, "poc");
  const [event] = await db.select({
    client: clients.name, pocName: poc.name, pocEmail: poc.email, pocPhone: poc.phone,
    contactName: events.contactName, contactEmail: events.contactEmail, contactPhone: events.contactPhone,
    venue: venues.name, address: events.address, guestCount: events.guestCount, salesperson: users.name,
  }).from(events)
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
    .where(and(eq(proposals.eventId, eventId), eq(proposals.active, true), isNull(proposals.archivedAt)));
  const version = active?.version;
  const template = await defaultPublishedTemplate(db as Db, "invoice");
  const { company } = await getSettings(db);
  const values = (await draftValuesFor(db, [eventId])).get(eventId) ?? {};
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
    // Preserve section totals, including negative custom lines and discounts.
    // Each fee is its own line (the PDF prints one row per fee); a
    // negative fee is a discount.
    const feeLines = doc.fees.filter((line) => line.amountCents > 0)
      .map((line) => ({ id: `fees:${line.id}`, section: pricedSectionLabels.fees, description: line.name.trim() || "Fee", amountCents: line.amountCents }));
    const sectionLine = (section: (typeof breakdown.sections)[number]) => ({ id: section.key, section: section.label, description: section.label, amountCents: Math.max(0, section.cents) });
    content.lines = [
      ...breakdown.sections.filter((section) => section.section && section.key !== "fees").map(sectionLine),
      ...feeLines,
      ...breakdown.sections.filter((section) => !section.section).map(sectionLine),
    ];
    const describe: Record<string, string[]> = {
      catering_quote: [...doc.catering.menuItems.map((item) => item.name), ...doc.catering.customItems.map((item) => [item.name, item.details].filter(Boolean).join(" — "))],
      drinks: doc.drinks.flatMap((pack) => [pack.name, ...pack.lines]),
      staffing: doc.staffing.map((line) => `${line.position}: ${line.count} × ${line.hours} hours`),
      rentals: doc.rentals.map((line) => `${line.item} × ${line.quantity}`),
      ...Object.fromEntries(doc.customSections.map((section) => [`custom:${section.id}`, section.lines.map((line) => line.name)])),
    };
    content.lines = content.lines.map((line) => ({ ...line, description: (describe[line.id]?.join("\n") || line.description).slice(0, 2000) }));
    content.adjustments = breakdown.adjustments.map((line) => ({ label: line.label, amountCents: line.cents, type: line.type }));
    for (const section of breakdown.sections.filter((section) => section.cents < 0 && section.key !== "fees")) content.adjustments.push({ label: section.label, amountCents: section.cents, type: "discount" });
    for (const line of doc.fees.filter((line) => line.amountCents < 0)) content.adjustments.push({ label: line.name.trim().slice(0, 100) || "Fee", amountCents: line.amountCents, type: "discount" });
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
async function authorize(db: DbLike, actor: Actor, eventId: string) {
  if (!can(actor, "payments.record")) throw forbidden();
  const event = await findVisibleEvent(db, actor, eventId);
  if (!canSeePayments(actor, event)) throw forbidden();
}
export async function getInvoice(db: DbLike, actor: Actor, id: string) {
  const [row] = await db.select().from(invoices).where(and(eq(invoices.id, id), isNull(invoices.archivedAt)));
  if (!row) throw notFound("Invoice");
  await authorize(db, actor, row.eventId);
  return presentInvoice(row, await receivedForInvoice(db, row.eventId));
}
// The invoice's own history: made, and each edit of its lines, fees
// and payment instructions. Same access as the invoice.
export async function invoiceHistory(db: DbLike, actor: Actor, id: string, page: PageRequest = {}) {
  await getInvoice(db, actor, id);
  return listHistoryPage(db, "invoice", id, (changes) => changes, page);
}
export async function listInvoices(db: DbLike, actor: Actor, eventId?: string) {
  if (!can(actor, "payments.record")) throw forbidden();
  const rows = await db.select().from(invoices).where(and(isNull(invoices.archivedAt), eventId ? eq(invoices.eventId, eventId) : undefined)).orderBy(desc(invoices.eventDate), desc(invoices.createdAt));
  const result: Invoice[] = [];
  for (const row of rows) {
    try { await authorize(db, actor, row.eventId); }
    catch (error) { if (error instanceof ApiError && [403, 404].includes(error.status)) continue; throw error; }
    result.push(presentInvoice(row, await receivedForInvoice(db, row.eventId)));
  }
  return result;
}
export async function editInvoice(db: Db, actor: Actor, id: string, input: z.infer<typeof invoiceEditSchema>) {
  const invoice = await getInvoice(db, actor, id);
  await db.transaction(async (tx) => {
    // Payments and edits share the event lock so balance updates cannot be lost.
    await tx.select({ id: events.id }).from(events).where(eq(events.id, invoice.eventId)).for("update");
    const [before] = await tx.select().from(invoices).where(eq(invoices.id, id)).for("update");
    if (before.status !== "pending") throw new ApiError(409, "INVOICE_SENT", "Only Pending invoices can be edited.");
    if (before.updatedAt.toISOString() !== input.updatedAt) throw new ApiError(409, "STALE", "This invoice changed. Reload before saving.");
    const amountTotal = invoiceTotal(input.content);
    const [after] = await tx.update(invoices).set({ content: input.content, amountTotal, balanceDue: invoiceBalance(amountTotal, await receivedForInvoice(tx, before.eventId)), needsLines: !input.content.lines.length, updatedBy: actor.userId }).where(eq(invoices.id, id)).returning();
    await writeAudit(tx, actor, { entityType: "invoice", entityId: id, action: "update", before: { content: before.content }, after: { content: after.content } });
    await queueInvoicePdf(tx, after);
  });
  return getInvoice(db, actor, id);
}
export async function syncInvoicePayments(db: DbLike, eventId: string, receivedOn?: string) {
  const [row] = await db.select().from(invoices).where(eq(invoices.eventId, eventId)).for("update");
  if (!row) return;
  const balanceDue = invoiceBalance(row.amountTotal, await receivedForInvoice(db, eventId));
  const status = balanceDue === 0 && !row.needsLines ? "paid" : row.sentAt ? "sent" : "pending";
  const [after] = await db.update(invoices).set({ balanceDue, status, paidAt: status === "paid" ? row.paidAt ?? new Date(`${receivedOn ?? utcToBusinessTime(new Date()).date}T12:00:00Z`) : null }).where(eq(invoices.id, row.id)).returning();
  await queueInvoicePdf(db, after);
}
