import { formatCents } from "../../../../shared/payments";
import type { Invoice } from "../../../../shared/invoices";
import { T } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { RecordBubble } from "../../../components/shared/record-bubble";
import { invoicesApi } from "../../../services/invoices";
import "./invoices.css";

export function InvoiceStatus({ status }: { status: Invoice["status"] }) {
  // The shared status bubble; each invoice status keeps one color.
  const tone = status === "paid" ? "success" : status === "sent" ? "info" : "neutral";
  return <span className={`status-pill status-pill--${tone} invoice-status invoice-status-${status}`}>
    {status === "paid" ? <T id="invoices.status.paid">Paid</T> : status === "sent" ? <T id="invoices.status.sent">Sent</T> : <T id="invoices.status.pending">Pending</T>}
  </span>;
}
export function useEventInvoices(eventId: string) {
  const allowed = usePermissions().can("payments.record");
  const resource = useResource(["invoices", eventId], () => invoicesApi.ofEvent(eventId), { enabled: allowed });
  return { allowed, resource };
}
export function EventInvoiceStatus({ eventId }: { eventId: string }) {
  const { allowed, resource } = useEventInvoices(eventId);
  if (!allowed || !resource.data?.length) return null;
  return <div className="event-invoices">{resource.data.map((invoice) => <span key={invoice.id}><RecordBubble kind="invoice" id={invoice.id}>{invoice.number}</RecordBubble> <InvoiceStatus status={invoice.status} />{invoice.balanceDue > 0 && <span>· <T id="invoices.outstanding">Balance Due</T> {formatCents(invoice.balanceDue)}</span>}</span>)}</div>;
}
