import { invoiceRowSchema, invoiceSchema, type InvoiceContent } from "../../shared/invoices";
import { invoiceSendPreviewSchema, type InvoiceSendInput } from "../../shared/invoice-email";
import { historyEntrySchema } from "../../shared/audit";
import { at, request, requestPage } from "./core";
export const invoicesApi = {
  list: (eventId?: string) => request(invoiceRowSchema.array(), `/api/invoices${eventId ? `?eventId=${encodeURIComponent(eventId)}` : ""}`),
  get: (id: string) => request(invoiceSchema, at("invoices", id)),
  // The invoice's own history (made, each edit).
  history: (id: string) => requestPage(historyEntrySchema, `${at("invoices", id)}/history`),
  save: (id: string, content: InvoiceContent, updatedAt: string) => request(invoiceSchema, at("invoices", id), "PUT", { content, updatedAt }),
  // What the Send dialog opens with, and the send itself.
  sendPreview: (id: string) => request(invoiceSendPreviewSchema, `${at("invoices", id)}/send`),
  send: (id: string, input: InvoiceSendInput) => request(invoiceSchema, `${at("invoices", id)}/send`, "POST", input),
};
