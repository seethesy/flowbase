import { eq } from "drizzle-orm";
import { attachments, invoices, type AttachmentVariant } from "../../db/schema";
import type { Bindings } from "../../bindings";
import type { JobRegistry } from "../../jobs/queue";
import { buildInvoiceModel } from "../../../shared/invoice-model";
import { renderPdf, type FontLoader } from "../../../shared/doc-pdf";
import { loadCrmName } from "../settings/crm-name";
import { invoiceStatement, presentInvoice, receivedForInvoice } from "./invoices";

const fonts = {
  regular: () => import("@fontsource/playfair-display/files/playfair-display-latin-400-normal.woff"),
  italic: () => import("@fontsource/playfair-display/files/playfair-display-latin-400-italic.woff"),
  bold: () => import("@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff"),
  boldItalic: () => import("@fontsource/playfair-display/files/playfair-display-latin-700-italic.woff"),
};
export const pdfFonts: FontLoader = async (_family, style) => new Uint8Array((await fonts[style]()).default);

// Each snapshot of an invoice has its own object, so a render of older data
// can never overwrite the file of a newer one.
export const invoicePdfKey = (id: string, updatedAt: Date) => `invoices/${id}/${updatedAt.getTime()}.pdf`;

// After the commit; a failed delete only leaves an unreachable file.
async function discard(env: Partial<Bindings>, keys: string[]) {
  if (!keys.length) return;
  try {
    await env.FILES?.delete(keys);
  } catch {
    // Left in the bucket.
  }
}

export function registerInvoiceDocuments(registry: JobRegistry) {
  registry.register("invoice.render", async (job, { db, env }) => {
    if (!env?.FILES?.put) throw new Error("File storage is required to render invoice PDFs.");
    const id = String((job.payload as { id: string }).id);
    // Read and render without a lock: fonts, layout and the upload can take
    // seconds, and edits and payments lock the same row.
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    if (!row) return;
    const model = buildInvoiceModel(presentInvoice(row, await receivedForInvoice(db, row.eventId)), await invoiceStatement(db, row.eventId));
    const { bytes } = await renderPdf(model, pdfFonts, await loadCrmName(db), row.number);
    const key = invoicePdfKey(id, row.updatedAt);
    await env.FILES.put(key, Uint8Array.from(bytes).buffer, { httpMetadata: { contentType: "application/pdf" } });
    const variants: AttachmentVariant[] = [{ name: "original", key, contentType: "application/pdf", size: bytes.length }];
    // A short commit: the invoice is locked only to check that the PDF is still
    // of its current data. Every invoice change queues its own render, so a PDF
    // of older data is dropped and the newer render stores its own.
    const unused = await db.transaction(async (tx) => {
      const [current] = await tx.select({ updatedAt: invoices.updatedAt }).from(invoices).where(eq(invoices.id, id)).for("update");
      const [stored] = await tx.select({ variants: attachments.variants }).from(attachments).where(eq(attachments.id, row.documentId));
      const storedKeys = (stored?.variants ?? []).map((variant) => variant.key);
      if (current?.updatedAt.getTime() !== row.updatedAt.getTime()) return storedKeys.includes(key) ? [] : [key];
      await tx.insert(attachments).values({
        id: row.documentId, documentId: row.documentId, recordType: "event", recordId: row.eventId,
        group: "invoice", fileName: `${row.number}.pdf`, displayName: row.number, docType: "invoice",
        versionNumber: 1, protected: true, status: "ready", variants,
      }).onConflictDoUpdate({ target: attachments.id, set: { variants, updatedAt: new Date() } });
      return storedKeys.filter((old) => old !== key);
    });
    await discard(env, unused);
  });
}
