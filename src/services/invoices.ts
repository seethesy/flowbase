import { invoiceSchema, type InvoiceContent } from "../../shared/invoices";
import { historyEntrySchema } from "../../shared/audit";
import { at, request, requestPage } from "./core";
export const invoicesApi = {
  list: (eventId?: string) => request(invoiceSchema.array(), `/api/invoices${eventId ? `?eventId=${encodeURIComponent(eventId)}` : ""}`),
  get: (id: string) => request(invoiceSchema, at("invoices", id)),
  // The invoice's own history (made, each edit).
  history: (id: string) => requestPage(historyEntrySchema, `${at("invoices", id)}/history`),
  save: (id: string, content: InvoiceContent, updatedAt: string) => request(invoiceSchema, at("invoices", id), "PUT", { content, updatedAt }),
};
