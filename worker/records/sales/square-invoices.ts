import { and, eq, isNull } from "drizzle-orm";
import type { InvoiceDelivery } from "../../../shared/invoice-email";
import { writeAudit } from "../../audit/log";
import type { DbLike } from "../../db/client";
import { squareInvoices } from "../../db/schema";
import { enqueueJob, type JobRegistry } from "../../jobs/queue";
import { squareProvider } from "../../payments/square";

// The invoices made in Square for ours. At most one per invoice is open; a
// replaced or canceled one is kept, so a payment on it is still recorded.

export type SquareInvoiceRow = typeof squareInvoices.$inferSelect;

export async function openSquareInvoice(db: DbLike, invoiceId: string): Promise<SquareInvoiceRow | undefined> {
  const [row] = await db.select().from(squareInvoices).where(and(eq(squareInvoices.invoiceId, invoiceId), isNull(squareInvoices.canceledAt)));
  return row;
}

// One line of an invoice's History about where it went.
export const auditDelivery = (db: DbLike, actor: { userId: string } | null, invoiceId: string, delivery: InvoiceDelivery) =>
  writeAudit(db, actor, { entityType: "invoice", entityId: invoiceId, action: "update", before: { delivery: null }, after: { delivery } });

// Lets an open Square invoice go: it no longer counts here, and a job cancels
// it in Square. The caller holds the invoice's lock and updates its row.
export async function releaseSquareInvoice(db: DbLike, row: SquareInvoiceRow) {
  await db.update(squareInvoices).set({ canceledAt: new Date() }).where(eq(squareInvoices.id, row.id));
  // Paid in full: there is nothing left to cancel.
  if (row.paidCents < row.amountCents) await auditDelivery(db, null, row.invoiceId, { kind: "square_withdrawn" });
  await enqueueJob(db, { type: "square.cancel", payload: { squareInvoiceId: row.squareInvoiceId }, idempotencyKey: `square.cancel:${row.id}` });
}

export function registerSquareInvoices(registry: JobRegistry) {
  registry.register("square.cancel", async (job, { env }) => {
    const provider = squareProvider(env ?? {});
    if (!provider) throw new Error("Square isn't set up, so its invoice wasn't canceled.");
    // Read first: one the client has just paid, or that is canceled already,
    // stays as it is (a payment comes in by the webhook).
    await provider.withdraw(await provider.get((job.payload as { squareInvoiceId: string }).squareInvoiceId));
  });
}
