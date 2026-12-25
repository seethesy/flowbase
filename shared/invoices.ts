import { z } from "zod";
import { id, localDate } from "./schema-primitives";
import { paymentMethodSchema, type PaymentMethod } from "./payments";
import { templateContentSchema } from "./document-template";

export const invoiceStatuses = ["pending", "sent", "paid"] as const;
const money = z.number().int().min(0).max(2_000_000_000);
export const invoiceContentSchema = z.object({
  lines: z.array(z.object({ id: z.string().min(1), section: z.string().max(100), description: z.string().min(1).max(2000), amountCents: money })).max(500),
  // type: a fee prints as its own item row on the PDF; a discount,
  // tax or untyped adjustment prints under the Subtotal.
  adjustments: z.array(z.object({ label: z.string().min(1).max(100), amountCents: z.number().int().min(-2_000_000_000).max(2_000_000_000), type: z.enum(["fee", "discount", "tax"]).optional() })).max(30),
  paymentText: z.string().max(4000),
}).refine((content) => new Set(content.lines.map((line) => line.id)).size === content.lines.length, "Each invoice line needs a unique id.");
export type InvoiceContent = z.infer<typeof invoiceContentSchema>;
export const invoiceTotal = (content: InvoiceContent) => Math.max(0, content.lines.reduce((sum, line) => sum + line.amountCents, 0) + content.adjustments.reduce((sum, line) => sum + line.amountCents, 0));
export const invoiceBalance = (total: number, received: number) => Math.max(0, total - received);
export const invoiceNumber = (date: string, suffix = 1) => `INV-${date.slice(5, 7)}${date.slice(8, 10)}${suffix === 1 ? "" : `-${suffix}`}`;
export const invoiceSchema = z.object({
  id, eventId: id, number: z.string(), status: z.enum(invoiceStatuses),
  eventTitle: z.string(), eventDate: localDate, clientName: z.string(), recipient: z.string(),
  amountTotal: money, balanceDue: money, paidToDate: money, method: paymentMethodSchema.nullable(),
  sentAt: z.string().nullable(), paidAt: z.string().nullable(), createdAt: z.string(), updatedAt: z.string(),
  // The Square page where a card invoice is paid, while there is one.
  squareInvoiceUrl: z.string().nullable().optional(),
  needsLines: z.boolean(), documentId: id, content: invoiceContentSchema, template: templateContentSchema,
  // email and phone are absent on invoices made before they existed.
  company: z.object({ name: z.string(), address: z.string(), logo: z.string().nullable(), email: z.string().optional(), phone: z.string().optional() }),
});
export type Invoice = z.infer<typeof invoiceSchema>;
// An invoice in a list (Sales › Invoices, an event's page): what its columns,
// buttons and dialogs use. Opening one loads its lines, template and company.
export const invoiceRowSchema = invoiceSchema.omit({ content: true, template: true, company: true });
export type InvoiceListRow = z.infer<typeof invoiceRowSchema>;
export const invoiceEditSchema = z.object({ content: invoiceContentSchema, updatedAt: z.string().datetime({ offset: true }) }).strict()
  .refine(({ content }) => invoiceTotal(content) <= 2_000_000_000, "The invoice total is too large.");

// What the statement PDF prints beyond the invoice row, read when it
// is rendered: the customer, the event's details, the accepted payment methods
// and the payments received, and the company's current email and phone (used
// when the invoice's own copy of the company has none).
export type InvoiceStatement = {
  customer: { name: string; contact: string; email: string; phone: string };
  details: { venue: string; guestCount: number | null; salesperson: string };
  acceptedMethods: string[];
  payments: { receivedOn: string; method: PaymentMethod; amountCents: number }[];
  company: { email: string; phone: string };
};
