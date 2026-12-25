import { useEffect, useState } from "react";
import { Paperclip } from "lucide-react";
import { addressesIn, type InvoiceSendPreview } from "../../../../shared/invoice-email";
import type { Invoice, InvoiceListRow } from "../../../../shared/invoices";
import { formatCents } from "../../../../shared/payments";
import { formatLongDate } from "../../../../shared/time";
import { T } from "../../../app/copy";
import { Button, ErrorText, FormField, LoadingSkeleton } from "../../../components/shared";
import { Dialog } from "../../../components/shared/dialog";
import { invoicesApi } from "../../../services/invoices";

// Send and Resend. An emailed invoice shows who gets it and what it says, for a
// last change; a card invoice is billed and emailed by Square. A send that
// fails says why and leaves the dialog as it was.
export function SendInvoice({ invoice, onClose, onSent }: { invoice: InvoiceListRow; onClose: () => void; onSent: (invoice: Invoice) => void }) {
  const [preview, setPreview] = useState<InvoiceSendPreview | null>(null);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let open = true;
    invoicesApi.sendPreview(invoice.id).then((loaded) => {
      if (!open) return;
      setPreview(loaded);
      setTo(loaded.to);
      setSubject(loaded.subject);
      setBody(loaded.body);
    }, (cause: Error) => { if (open) setError(cause.message); });
    return () => { open = false; };
  }, [invoice.id]);
  const byEmail = preview?.delivery === "email";
  const again = invoice.status === "sent";
  const send = async () => {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      onSent(await invoicesApi.send(invoice.id, { updatedAt: preview.updatedAt, ...(byEmail && { email: { to: addressesIn(to), subject, body } }) }));
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  };
  return <Dialog open size={byEmail ? "md" : "sm"} onClose={() => !busy && onClose()} className="invoice-send"
    title={again ? <T id="invoices.send-dialog.resend-title" values={{ number: invoice.number }}>{"Resend {number}"}</T>
      : <T id="invoices.send-dialog.title" values={{ number: invoice.number }}>{"Send {number}"}</T>}
    actions={<>
      <Button variant="outline" disabled={busy} onClick={onClose}><T id="invoices.cancel">Cancel</T></Button>
      <Button disabled={busy || !preview || preview.refusal !== null || (byEmail && !addressesIn(to).length)} onClick={() => void send()}>
        {busy ? <T id="invoices.send-dialog.sending">Sending…</T> : again ? <T id="invoices.resend">Resend</T> : <T id="invoices.send">Send</T>}
      </Button>
    </>}>
    {!preview && !error && <LoadingSkeleton compact />}
    {preview && byEmail && <>
      <FormField label={<T id="invoices.send-dialog.to">To</T>} hint={<T id="invoices.send-dialog.to-hint">Separate several addresses with commas.</T>}>
        <input value={to} onChange={(e) => setTo(e.target.value)} /></FormField>
      {preview.cc.length > 0 && <p className="invoice-send-note"><T id="invoices.send-dialog.cc" values={{ addresses: preview.cc.join(", ") }}>{"CC: {addresses}"}</T></p>}
      <FormField label={<T id="invoices.send-dialog.subject">Subject</T>}><input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} /></FormField>
      <FormField label={<T id="invoices.send-dialog.message">Message</T>}><textarea rows={9} value={body} maxLength={8000} onChange={(e) => setBody(e.target.value)} /></FormField>
      <p className="invoice-send-note"><Paperclip size={14} aria-hidden="true" /><T id="invoices.send-dialog.attached" values={{ file: `${invoice.number}.pdf` }}>{"Attached: {file}"}</T></p>
    </>}
    {preview && !byEmail && <>
      <p><strong><T id="invoices.send-dialog.by-square">Delivered by Square</T></strong></p>
      {preview.to && <p><T id="invoices.send-dialog.square-details" values={{ to: preview.to, amount: formatCents(preview.amountCents), date: formatLongDate(preview.dueOn ?? "") }}>
        {"Square emails {to} an invoice for {amount}, due {date}, with a link to pay by card. When it's paid, this invoice is marked Paid."}</T></p>}
    </>}
    <ErrorText message={error || preview?.refusal || ""} />
  </Dialog>;
}
