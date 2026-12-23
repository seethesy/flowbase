import { z } from "zod";

// What a Square webhook says of an invoice. Messages can arrive twice or out of
// order, so a payment is read as the total paid so far, never as a difference.

const invoiceMessage = z.object({
  created_at: z.string().optional(),
  data: z.object({ object: z.object({ invoice: z.object({
    id: z.string().min(1),
    payment_requests: z.array(z.object({ total_completed_amount_money: z.object({ amount: z.number().int().min(0) }).optional() })).default([]),
  }) }) }),
});
export type SquareInvoiceChange =
  | { kind: "paid"; squareInvoiceId: string; paidCents: number; at: Date }
  | { kind: "canceled"; squareInvoiceId: string };

// Null for an event Flowbase doesn't act on.
export function squareInvoiceChange(message: unknown, receivedAt: Date): SquareInvoiceChange | null {
  const { type } = z.object({ type: z.string() }).parse(message);
  if (type !== "invoice.payment_made" && type !== "invoice.canceled") return null;
  const { created_at: createdAt, data: { object: { invoice } } } = invoiceMessage.parse(message);
  if (type === "invoice.canceled") return { kind: "canceled", squareInvoiceId: invoice.id };
  const at = new Date(createdAt ?? "");
  return {
    kind: "paid", squareInvoiceId: invoice.id,
    paidCents: invoice.payment_requests.reduce((sum, one) => sum + (one.total_completed_amount_money?.amount ?? 0), 0),
    at: Number.isNaN(at.getTime()) ? receivedAt : at,
  };
}
