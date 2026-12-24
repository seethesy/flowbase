import { z } from "zod";
import { email, text } from "./schema-primitives";
import { formatCents } from "./payments";
import { formatLongDate } from "./time";

// The email an invoice goes out with: Company settings › Company › Invoices
// holds its subject and message, whose fields in braces fill in from the
// invoice, and the Send dialog shows both for a last change.

export const invoiceEmailFields = ["client", "event", "event_date", "number", "total", "balance_due"] as const;
export type InvoiceEmailField = (typeof invoiceEmailFields)[number];

export const invoiceEmailSubject = text(200).min(1, "Enter the email's subject.");
export const invoiceEmailBody = text(8000).min(1, "Enter the email's message.");
export const defaultInvoiceEmail = {
  subject: "Invoice {number} for {event}",
  body: [
    "Hi {client},",
    "Your invoice {number} for {event} on {event_date} is attached. The total is {total} and the balance due is {balance_due}. How to pay is on the invoice.",
    "Thank you!",
  ].join("\n\n"),
  cc: "",
};

type Source = { clientName: string; eventTitle: string; eventDate: string; number: string; amountTotal: number; balanceDue: number };
export const invoiceEmailValues = (invoice: Source): Record<InvoiceEmailField, string> => ({
  client: invoice.clientName,
  event: invoice.eventTitle,
  event_date: formatLongDate(invoice.eventDate),
  number: invoice.number,
  total: formatCents(invoice.amountTotal),
  balance_due: formatCents(invoice.balanceDue),
});
// Anything else in braces stays as it was typed.
export const fillInvoiceEmail = (template: string, values: Record<InvoiceEmailField, string>) =>
  template.replace(/\{([a-z_]+)\}/g, (typed, name: string) => (Object.hasOwn(values, name) ? values[name as InvoiceEmailField] : typed));

export const MAX_INVOICE_RECIPIENTS = 10;
const address = email.min(1, "Enter an email address.").refine((value) => !/[<>,;"]/.test(value), "Enter each email address on its own.");
// What the Send dialog shows before anything goes out.
export const invoiceSendPreviewSchema = z.object({
  // Card invoices go through Square, which emails its own message.
  delivery: z.enum(["email", "square"]),
  // Why it can't be sent now; null when it can.
  refusal: z.string().nullable(),
  to: z.string(),
  cc: z.array(z.string()),
  subject: z.string(),
  body: z.string(),
  amountCents: z.number().int(),
  // When a card invoice sent today is due.
  dueOn: z.string().nullable(),
  updatedAt: z.string(),
});
export type InvoiceSendPreview = z.infer<typeof invoiceSendPreviewSchema>;

// `email` is what the person made of the message; a card invoice has none.
export const invoiceSendSchema = z.object({
  updatedAt: z.string().datetime({ offset: true }),
  email: z.object({
    to: z.array(address).min(1, "Enter an email address.").max(MAX_INVOICE_RECIPIENTS, `Send to ${MAX_INVOICE_RECIPIENTS} addresses at most.`),
    subject: invoiceEmailSubject,
    body: invoiceEmailBody,
  }).optional(),
}).strict();
export type InvoiceSendInput = z.infer<typeof invoiceSendSchema>;

// The addresses typed in the dialog's To box, separated by commas, semicolons,
// spaces or lines.
export const addressesIn = (typed: string) => [...new Set(typed.split(/[\s,;]+/).filter(Boolean))];

// What an invoice's History says about each send, and about its Square invoice.
export const invoiceDeliverySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("email"), to: z.array(z.string()), cc: z.array(z.string()) }),
  z.object({ kind: z.literal("square"), to: z.array(z.string()) }),
  // Canceled by Flowbase, because what is owed changed.
  z.object({ kind: z.literal("square_withdrawn") }),
  // Canceled in Square itself.
  z.object({ kind: z.literal("square_canceled") }),
]);
export type InvoiceDelivery = z.infer<typeof invoiceDeliverySchema>;
