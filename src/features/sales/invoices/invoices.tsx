import { Dialog, discardChanges } from "../../../components/shared/dialog";
import { Dropdown } from "../../../components/ui/Dropdown";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, Info, Mail, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { invoiceStatuses, type Invoice, type InvoiceContent } from "../../../../shared/invoices";
import { paymentMethodLabels, paymentMethods, type PaymentMethod, formatCents } from "../../../../shared/payments";
import { personPoc } from "../../../../shared/core-records";
import { clientFields } from "../../../../shared/fields/clients";
import { businessToday, formatBusinessDate, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../../shared/time";
import { daysBetween } from "../../../../shared/sub-rentals";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { queryClient } from "../../../app/queryClient";
import { InvoiceStatus } from "./invoice-status";
import { LabelT, Plural, T, useCopy } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { LayoutItem } from "../../../app/live-edit/layout-row";
import { TrailBackLink } from "../../../app/navigation-trail";
import { RecordHeaderActions } from "../../../components/shared/record-header";
import { EventDocsMenu } from "../../events/event-docs";
import { GlanceTiles, RecordPageLayout } from "../../../app/live-edit/record-page";
import { Button, DataTable, ErrorText, FilterBar, FormField, LoadingSkeleton, PageHeader, SearchInput, Section, RecordBubble } from "../../../components/shared";
import { useFilterSet } from "../../../components/filter-row";
import { UnsavedLeaveGuard } from "../../../components/shared/record-edit";
import { initials } from "../../../components/record-display";
import { clientsApi, eventsApi } from "../../../services/core";
import { dateTimeLabel } from "../../inventory/inventory-labels";
import type { ColumnDef } from "@tanstack/react-table";
import { invoicesApi } from "../../../services/invoices";
import { documentsApi } from "../../../services/documents";
import { paymentsApi } from "../../../services/payments";
import { invoiceFigures, withInvoicePart, type InvoicePart } from "./invoice-model";
import "./invoices.css";

export function InvoicesPage() {
  const allowed = usePermissions().can("payments.record");
  const resource = useResource(["invoices"], () => invoicesApi.list(), { enabled: allowed });
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [pay, setPay] = useState<Invoice | null>(null);
  const [error, setError] = useState("");
  const searchPlaceholder = useCopy("invoices.search", "Search client or number");
  const statusLabel = useCopy("invoices.filter", "Status");
  const filters = useFilterSet({ status: [status, setStatus, "all"], search: [search, setSearch, ""] });
  const rows = (resource.data ?? []).filter((row) => (status === "all" || row.status === status) && `${row.clientName} ${row.number}`.toLowerCase().includes(search.toLowerCase()));
  const viewPdf = async (invoice: Invoice) => {
    setError("");
    try { await openInvoicePdf(invoice); } catch (cause) { setError((cause as Error).message); }
  };
  return <><PageHeader pageKey="sales.invoices" title={<T id="invoices.title">Invoices</T>} /><PageGrid pageKey="sales.invoices"><Block id="invoices" name="Invoices" h={24}>
    {!allowed ? <p><T id="invoices.no-permission">Payments permission is required.</T></p> : <>
      {/* FLOW-735: the pill filter bar every list uses. */}
      <FilterBar state={filters} actionsOf="invoices.table" views={false}>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="invoices.search" />
        <LayoutItem id="invoices.status-filter" name="Status"><Dropdown variant="filter" aria-label={statusLabel} value={status} className={status !== "all" ? "is-filtering" : undefined}
          options={[{ value: "all", label: <T id="invoices.all-statuses">All statuses</T> },
            ...invoiceStatuses.map((value) => ({ value, label: value === "pending" ? <T id="invoices.status.pending">Pending</T> : value === "sent" ? <T id="invoices.status.sent">Sent</T> : <T id="invoices.status.paid">Paid</T> }))]}
          onValueChange={setStatus} /></LayoutItem>
      </FilterBar>
      {/* FLOW-707: a small notice above the table, not text on its title. */}
      <p role="note" className="invoice-send-notice"><Info size={14} aria-hidden="true" /><T id="invoices.send-unavailable">Sending is unavailable until email and Square invoice delivery are connected.</T></p>
      <ErrorText message={error || resource.error} />
      {/* FLOW-596: the Data table look, sorting and the pager. FLOW-707: the
          Actions column stays in view at the table's right edge. */}
      <div className="invoices-table">
        <DataTable search={false} data={rows} columns={invoiceColumns(viewPdf, setPay)} copyKey="invoices.table" label={<T id="invoices.label">invoices</T>}
          empty={{ title: <T id="invoices.empty">No invoices yet</T>, description: <T id="invoices.empty-description">An invoice is made when a proposal is signed.</T> }} />
      </div>
      {pay && <PayInvoice invoice={pay} onClose={() => setPay(null)} onPaid={() => { setPay(null); resource.reload(); void queryClient.invalidateQueries({ queryKey: ["invoices"] }); void queryClient.invalidateQueries({ queryKey: ["event-payments", pay.eventId] }); }} />}
    </>}
  </Block></PageGrid></>;
}
function PayInvoice({ invoice, onClose, onPaid }: { invoice: Invoice; onClose: () => void; onPaid: () => void }) {
  const [amount, setAmount] = useState((invoice.balanceDue / 100).toFixed(2));
  const [date, setDate] = useState(utcToBusinessTime(new Date()).date);
  const [method, setMethod] = useState<PaymentMethod>(invoice.method ?? "cash");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError("");
    try { await paymentsApi.record(invoice.eventId, { amountCents: Math.round(Number(amount) * 100), receivedOn: date, method, reference: invoice.number, note: "" }); onPaid(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  return <Dialog open onClose={() => !busy && onClose()} title={<T id="invoices.mark-paid">Mark paid</T>} actions={<><Button variant="outline" disabled={busy} onClick={onClose}><T id="invoices.cancel">Cancel</T></Button><Button disabled={busy || !Number.isFinite(Number(amount)) || Number(amount) <= 0 || !date} onClick={() => void save()}><T id="invoices.record-payment">Record payment</T></Button></>}>
    <FormField label={<T id="invoices.amount">Amount</T>}><input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
    <FormField label={<T id="invoices.payment-date">Payment date</T>}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
    <FormField label={<T id="invoices.method">Method</T>}><Dropdown value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{paymentMethods.map((value) => <option key={value} value={value}>{paymentMethodLabels[value]}</option>)}</Dropdown></FormField><ErrorText message={error} />
  </Dialog>;
}
export function InvoicePage() {
  const { id = "" } = useParams();
  const allowed = usePermissions().can("payments.record");
  const resource = useResource(["invoice", id], () => invoicesApi.get(id), { enabled: allowed });
  if (!allowed) return <><PageHeader pageKey="sales.invoice" title={<T id="invoices.title">Invoices</T>} />
    <p><T id="invoices.no-permission">Payments permission is required.</T></p></>;
  if (resource.error) return <ErrorText message={resource.error} />;
  if (!resource.data) return <LoadingSkeleton />;
  return <InvoiceRecord invoice={resource.data} replace={resource.replace} reload={() => { resource.reload(); void queryClient.invalidateQueries({ queryKey: ["invoices"] }); }} />;
}

// Opens the stored PDF in a new tab.
async function openInvoicePdf(invoice: Invoice) {
  const document = await documentsApi.get(invoice.documentId);
  const url = document.versions[0]?.url;
  if (!url) throw new Error("The PDF is still being generated. Try again shortly.");
  window.open(url, "_blank", "noopener,noreferrer");
}

// "in 188 days", "today", "3 days ago".
function daysFromToday(date: string): ReactNode {
  const days = daysBetween(businessToday(), date);
  return days === 0 ? <T id="invoices.glance.today">today</T>
    : days > 0 ? <Plural id="invoices.glance.in-days" count={days} one="in {count} day" other="in {count} days" />
      : <Plural id="invoices.glance.days-ago" count={-days} one="{count} day ago" other="{count} days ago" />;
}

const money = (cents: number) => (cents / 100).toFixed(2);
const cents = (value: string) => Math.round(Number(value) * 100);

// The Invoice page (FLOW-610): the Option A record page. Line items, Fees,
// discounts and taxes, and Payment instructions are three cards, each with its
// own Edit while the invoice is Pending; there is no separate Review screen.
function InvoiceRecord({ invoice, replace, reload }: { invoice: Invoice; replace: (invoice: Invoice) => void; reload: () => void }) {
  const newAdjustment = useCopy("invoices.new-adjustment", "Adjustment");
  const sendReason = useCopy("invoices.send-unavailable", "Sending is unavailable until email and Square invoice delivery are connected.");
  const event = useResource(["events", invoice.eventId], () => eventsApi.get(invoice.eventId));
  const clientId = event.data?.client?.id ?? null;
  const client = useResource(["clients", clientId], () => clientsApi.get(clientId!), { enabled: Boolean(clientId) });
  const payments = useResource(["event-payments", invoice.eventId], () => paymentsApi.get(invoice.eventId));
  const history = useResource(["invoice", invoice.id, "history"], () => invoicesApi.history(invoice.id));
  const [part, setPart] = useState<InvoicePart | null>(null);
  const [draft, setDraft] = useState<InvoiceContent>(invoice.content);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editable = invoice.status === "pending";
  const dirty = part !== null && JSON.stringify(draft[part]) !== JSON.stringify(invoice.content[part]);
  // While a card is a form, its figures follow the draft.
  const shown = part ? withInvoicePart(invoice.content, part, draft) : invoice.content;
  const figures = invoiceFigures(shown, invoice.paidToDate);
  const start = (next: InvoicePart) => { setError(""); setDraft(invoice.content); setPart(next); };
  const cancel = async () => {
    if (dirty && !(await discardChanges())) return;
    setPart(null);
    setError("");
  };
  const save = async () => {
    if (!part) return;
    setBusy(true);
    setError("");
    try {
      replace(await invoicesApi.save(invoice.id, withInvoicePart(invoice.content, part, draft), invoice.updatedAt));
      setPart(null);
      reload();
      history.reload();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const editAction = (which: InvoicePart) => !editable || (part !== null && part !== which) ? undefined
    : part === which
      ? which === "lines"
        ? <Button variant="outline" onClick={() => setDraft({ ...draft, lines: [...draft.lines, { id: crypto.randomUUID(), section: "", description: "", amountCents: 0 }] })}>
          <Plus size={14} /><T id="invoices.add-line">Add line</T></Button>
        : which === "adjustments"
          ? <Button variant="outline" onClick={() => setDraft({ ...draft, adjustments: [...draft.adjustments, { label: newAdjustment, amountCents: 0 }] })}>
            <Plus size={14} /><T id="invoices.add-adjustment">Add fee, discount or tax</T></Button>
          : undefined
      : <Button variant="outline" onClick={() => start(which)}><Pencil size={14} /><T id="shared.record-edit.edit">Edit</T></Button>;
  // Cancel and Save at the card's foot, with the PDF note (FLOW-610).
  const footer = <div className="card-edit-actions invoice-edit-actions">
    <UnsavedLeaveGuard dirty={dirty} />
    <small><T id="invoices.pdf-refresh">The stored PDF refreshes after saving.</T></small>
    <Button type="button" variant="ghost" onClick={() => void cancel()}><T id="shared.record-edit.cancel">Cancel</T></Button>
    <Button type="submit" disabled={busy}><T id="shared.record-edit.save">Save</T></Button>
  </div>;
  const submit = (formEvent: FormEvent) => { formEvent.preventDefault(); void save(); };
  const setLine = (index: number, change: Partial<InvoiceContent["lines"][number]>) =>
    setDraft({ ...draft, lines: draft.lines.map((one, i) => i === index ? { ...one, ...change } : one) });
  const setAdjustment = (index: number, change: Partial<InvoiceContent["adjustments"][number]>) =>
    setDraft({ ...draft, adjustments: draft.adjustments.map((one, i) => i === index ? { ...one, ...change } : one) });
  const contact = client.data ? client.data.contacts.find((one) => one.id === event.data?.pocContactId) ?? personPoc(client.data.contacts) ?? client.data.contacts[0] : undefined;
  const kind = client.data ? <LabelT id="labels.client-kind" value={client.data.kind}>{clientFields.fields.find((field) => field.key === "kind")?.options?.labels?.[client.data.kind] ?? client.data.kind}</LabelT> : null;
  const method = invoice.method ? paymentMethodLabels[invoice.method] : null;
  const venue = event.data?.venue?.name ?? null;
  const recorded = [...(payments.data?.payments ?? [])].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn));
  const entries = [
    ...(history.data?.rows ?? []).map((entry) => ({
      key: entry.id, at: entry.at, by: entry.actorName ?? null,
      text: entry.action === "create" ? <T id="invoices.history.created">Invoice created</T>
        : <T id="invoices.history.edited">Invoice edited; the stored PDF was refreshed</T>,
    })),
    ...recorded.map((payment) => ({
      key: payment.id, at: payment.recordedAt, by: payment.recordedBy?.name ?? null,
      text: <T id="invoices.history.payment" values={{ amount: formatCents(payment.amountCents), method: paymentMethodLabels[payment.method] }}>{"Payment of {amount} recorded ({method})"}</T>,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const linkToClient = clientId ? <RecordBubble kind="client" id={clientId}>{invoice.clientName}</RecordBubble> : invoice.clientName;
  const linkToEvent = <RecordBubble kind="event" id={invoice.eventId}>{invoice.eventTitle}</RecordBubble>;
  return <>
    {/* The back row the other records have; it also takes Collapse. */}
    <TrailBackLink to="/sales/invoices"><T id="invoices.back">← Invoices</T></TrailBackLink>
    {/* The record header rule: the status beside the number, Mark paid as the
        main action, Documents (the event's, this invoice marked) and More. */}
    <PageHeader pageKey="sales.invoice" title={invoice.number} titleAside={<InvoiceStatus status={invoice.status} />}>
      <RecordHeaderActions
        main={invoice.status !== "paid" && <LayoutItem id="sales.invoice.mark-paid" name="Mark paid">
          <Button disabled={invoice.needsLines || invoice.balanceDue <= 0} onClick={() => setPaying(true)}>
            <Check size={14} /><T id="invoices.mark-paid">Mark paid</T></Button>
        </LayoutItem>}
        documents={<EventDocsMenu eventId={invoice.eventId} current="invoice" />}
        more={[
          { id: "view-pdf", text: "View PDF", label: <T id="invoices.view-pdf">View PDF</T>,
            onSelect: () => { setError(""); openInvoicePdf(invoice).catch((cause: Error) => setError(cause.message)); } },
          // FLOW-544/545 connect delivery; until then Send is greyed out and says why.
          { id: "send", text: invoice.status === "sent" ? "Resend" : "Send", disabled: true, hint: sendReason, onSelect: () => undefined,
            label: invoice.status === "sent" ? <T id="invoices.resend">Resend</T> : <T id="invoices.send">Send</T> },
        ]}
      />
    </PageHeader>
    <ErrorText message={error} />
    <RecordPageLayout pageKey="sales.invoice">
    <PageGrid pageKey="sales.invoice"
      columns={{ above: ["at-a-glance"], columns: [["document", "adjustments", "payment-instructions"], ["client", "event", "payments", "history"]], weights: [2, 1] }}>
      <Block id="at-a-glance" name="At a glance" h={4}>
        <GlanceTiles tiles={[
          { key: "client", label: <T id="invoices.glance.client">Client</T>, value: linkToClient, subline: kind },
          { key: "event", label: <T id="invoices.glance.event">Event</T>, value: linkToEvent, subline: venue },
          { key: "eventDate", label: <T id="invoices.glance.event-date">Event date</T>, value: formatBusinessWeekdayDate(invoice.eventDate), subline: daysFromToday(invoice.eventDate) },
          { key: "total", label: <T id="invoices.glance.total">Total</T>, value: formatCents(figures.total), subline: method },
          // FLOW-707: the server's balance (the list's and Mark paid's), or the
          // draft's while a card is being edited.
          { key: "balanceDue", label: <T id="invoices.glance.balance-due">Balance due</T>, value: formatCents(part ? figures.balanceDue : invoice.balanceDue),
            subline: invoice.paidToDate > 0 ? <T id="invoices.glance.after-paid" values={{ amount: formatCents(invoice.paidToDate) }}>{"after {amount} paid"}</T> : null },
          // The status shows once, beside the number; the glance says when it went out.
          { key: "sent", label: <T id="invoices.glance.sent">Sent</T>,
            value: invoice.sentAt ? formatBusinessWeekdayDate(invoice.sentAt) : <T id="invoices.glance.not-sent">Not sent yet</T> },
        ]} />
      </Block>
      {/* The block keeps its id ("document") so a saved arrangement keeps its place. */}
      <Block id="document" name="Line items" h={12}>
        <Section title={<T id="invoices.line-items">Line items</T>} action={editAction("lines")}>
          <form className={part === "lines" ? "card-edit-form" : undefined} aria-label={part === "lines" ? "Edit line items" : undefined} onSubmit={submit}>
            {invoice.needsLines && part !== "lines" && <p className="task-empty"><T id="invoices.needs-lines">Needs lines</T></p>}
            <div className="table-card"><div className="table-scroll"><table className="invoice-lines" aria-label="Line items">
              <thead><tr>
                <th><T id="invoices.section">Section</T></th>
                <th><T id="invoices.description">Description</T></th>
                <th className="numeric"><T id="invoices.amount">Amount</T></th>
                {part === "lines" && <th><span className="sr-only"><T id="invoices.remove-line">Remove line</T></span></th>}
              </tr></thead>
              <tbody>
                {(part === "lines" ? draft : invoice.content).lines.map((line, index) => part === "lines"
                  ? <tr key={line.id}>
                    <td><input aria-label="Section" value={line.section} maxLength={100} onChange={(e) => setLine(index, { section: e.target.value })} /></td>
                    <td><input aria-label="Description" value={line.description} maxLength={2000} required onChange={(e) => setLine(index, { description: e.target.value })} /></td>
                    <td className="numeric"><input aria-label="Amount" type="number" step="0.01" min="0" value={money(line.amountCents)} onChange={(e) => setLine(index, { amountCents: cents(e.target.value) })} /></td>
                    <td><Button type="button" variant="destructive-ghost" aria-label={`Remove line ${index + 1}`} onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, i) => i !== index) })}><Trash2 size={14} /></Button></td>
                  </tr>
                  : <tr key={line.id}><td>{line.section}</td><td className="invoice-line-description">{line.description}</td><td className="numeric">{formatCents(line.amountCents)}</td></tr>)}
              </tbody>
              <tfoot><tr>
                <th colSpan={2}><T id="invoices.subtotal">Subtotal</T></th>
                <td className="numeric" data-invoice-figure="subtotal">{formatCents(figures.subtotal)}</td>
                {part === "lines" && <td />}
              </tr></tfoot>
            </table></div></div>
            {part === "lines" && footer}
          </form>
        </Section>
      </Block>
      <Block id="adjustments" name="Fees, discounts and taxes" h={8}>
        <Section title={<T id="invoices.adjustments">Fees, discounts and taxes</T>} action={editAction("adjustments")}>
          <form className={part === "adjustments" ? "card-edit-form" : undefined} aria-label={part === "adjustments" ? "Edit fees, discounts and taxes" : undefined} onSubmit={submit}>
            <div className="table-card"><div className="table-scroll"><table className="invoice-adjustments" aria-label="Fees, discounts and taxes">
              <thead><tr>
                <th><T id="invoices.label-column">Label</T></th>
                <th className="numeric"><T id="invoices.amount">Amount</T></th>
                {part === "adjustments" && <th><span className="sr-only"><T id="invoices.remove-adjustment">Remove adjustment</T></span></th>}
              </tr></thead>
              <tbody>
                {(part === "adjustments" ? draft : invoice.content).adjustments.map((line, index) => part === "adjustments"
                  ? <tr key={index}>
                    <td><input aria-label="Fee, discount or tax" value={line.label} maxLength={100} required onChange={(e) => setAdjustment(index, { label: e.target.value })} /></td>
                    <td className="numeric"><input aria-label="Amount" type="number" step="0.01" value={money(line.amountCents)} onChange={(e) => setAdjustment(index, { amountCents: cents(e.target.value) })} /></td>
                    <td><Button type="button" variant="destructive-ghost" aria-label={`Remove ${line.label}`} onClick={() => setDraft({ ...draft, adjustments: draft.adjustments.filter((_, i) => i !== index) })}><Trash2 size={14} /></Button></td>
                  </tr>
                  : <tr key={index}><td>{line.label}</td><td className="numeric">{formatCents(line.amountCents)}</td></tr>)}
              </tbody>
              <tfoot><tr>
                <th><T id="invoices.total">Total</T></th>
                <td className="numeric" data-invoice-figure="total">{formatCents(figures.total)}</td>
                {part === "adjustments" && <td />}
              </tr></tfoot>
            </table></div></div>
            {part === "adjustments" && footer}
          </form>
        </Section>
      </Block>
      <Block id="payment-instructions" name="Payment instructions" h={6}>
        <Section title={<T id="invoices.payment-instructions">Payment instructions</T>} action={editAction("paymentText")}>
          {part === "paymentText"
            ? <form className="card-edit-form" aria-label="Edit payment instructions" onSubmit={submit}>
              <textarea aria-label="Payment instructions" rows={4} maxLength={4000} value={draft.paymentText} onChange={(e) => setDraft({ ...draft, paymentText: e.target.value })} />
              {footer}
            </form>
            : <p className="invoice-payment-text">{invoice.content.paymentText || "—"}</p>}
        </Section>
      </Block>
      <Block id="client" name="Client" h={6}>
        <Section title={<T id="invoices.client">Client</T>}>
          <div className="contact-profile invoice-client">
            <span className="company-avatar large">{initials(invoice.clientName)}</span>
            <div><strong>{linkToClient}</strong>{kind && <small>{kind}</small>}</div>
          </div>
          <ul className="invoice-client-contact">
            <li><Mail size={14} aria-hidden /> {contact?.email || invoice.recipient || "—"}</li>
            <li><Phone size={14} aria-hidden /> {contact?.phone || "—"}</li>
          </ul>
        </Section>
      </Block>
      <Block id="event" name="Event" h={6}>
        <Section title={<T id="invoices.event">Event</T>}>
          <dl className="invoice-facts">
            <dt className="field-label"><T id="invoices.event">Event</T></dt><dd className="field-value">{linkToEvent}</dd>
            <dt className="field-label"><T id="invoices.date">Date</T></dt><dd className="field-value">{formatBusinessWeekdayDate(invoice.eventDate)}</dd>
            <dt className="field-label"><T id="invoices.venue">Venue</T></dt><dd className="field-value">{venue ?? "—"}</dd>
            <dt className="field-label"><T id="invoices.method">Method</T></dt><dd className="field-value">{method ?? "—"}</dd>
          </dl>
        </Section>
      </Block>
      <Block id="payments" name="Payments recorded" h={6}>
        <Section title={<T id="invoices.payments-recorded">Payments recorded</T>}>
          <ErrorText message={payments.error} />
          <div className="table-card"><div className="table-scroll"><table className="invoice-payments" aria-label="Payments recorded">
            <thead><tr><th><T id="invoices.paid-on">Paid on</T></th><th className="numeric"><T id="invoices.amount">Amount</T></th></tr></thead>
            <tbody>
              {recorded.length ? recorded.map((payment) => <tr key={payment.id}>
                <td>{formatBusinessWeekdayDate(payment.receivedOn)}<small className="invoice-payment-method">{paymentMethodLabels[payment.method]}{payment.reference && ` · ${payment.reference}`}</small></td>
                <td className="numeric">{formatCents(payment.amountCents)}</td>
              </tr>)
                : <tr><td colSpan={2} className="task-empty"><T id="invoices.no-payments">No payments recorded yet.</T></td></tr>}
            </tbody>
            <tfoot><tr><th><T id="invoices.outstanding">Balance due</T></th><td className="numeric" data-invoice-figure="balance">{formatCents(invoice.balanceDue)}</td></tr></tfoot>
          </table></div></div>
        </Section>
      </Block>
      <Block id="history" name="History" h={8}>
        <Section title={<T id="invoices.history">History</T>}>
          <ErrorText message={history.error} />
          <ul className="invoice-history" aria-label="Invoice history">
            {entries.map((entry) => <li key={entry.key}>{entry.text}<small>{dateTimeLabel(entry.at)}{entry.by && ` · ${entry.by}`}</small></li>)}
          </ul>
          <p className="invoice-history-foot">
            <span><T id="invoices.sent-on">Sent on</T>: {invoice.sentAt ? formatBusinessWeekdayDate(invoice.sentAt) : <T id="invoices.not-sent">not sent yet</T>}</span>
            <span><T id="invoices.paid-on">Paid on</T>: {invoice.paidAt ? formatBusinessWeekdayDate(invoice.paidAt) : <T id="invoices.not-paid">not paid yet</T>}</span>
          </p>
        </Section>
      </Block>
    </PageGrid>
    </RecordPageLayout>
    {paying && <PayInvoice invoice={invoice} onClose={() => setPaying(false)} onPaid={() => {
      setPaying(false);
      reload();
      payments.reload();
      history.reload();
      void queryClient.invalidateQueries({ queryKey: ["event-payments", invoice.eventId] });
    }} />}
  </>;
}

// FLOW-596: the invoice list's columns for DataTable, each sorting on its value.
function invoiceColumns(viewPdf: (invoice: Invoice) => Promise<void>, pay: (invoice: Invoice) => void): ColumnDef<Invoice, unknown>[] {
  return [
    {
      id: "number", header: "Number", accessorFn: (invoice) => invoice.number,
      cell: ({ row: { original: invoice } }) => <><RecordBubble kind="invoice" id={invoice.id}>{invoice.number}</RecordBubble>{invoice.needsLines && <div><T id="invoices.needs-lines">Needs lines</T></div>}</>,
    },
    { id: "client", header: "Client", accessorFn: (invoice) => invoice.clientName },
    { id: "event", header: "Event", accessorFn: (invoice) => invoice.eventTitle, cell: ({ row: { original: invoice } }) => <RecordBubble kind="event" id={invoice.eventId}>{invoice.eventTitle}</RecordBubble> },
    // FLOW-734: dates read "Dec 8, 2026"; each column still sorts on its stored value.
    { id: "eventDate", header: "Event date", accessorFn: (invoice) => invoice.eventDate, cell: ({ row }) => formatBusinessDate(row.original.eventDate) },
    { id: "method", header: "Method", accessorFn: (invoice) => (invoice.method ? paymentMethodLabels[invoice.method] : "—") },
    { id: "total", header: "Total", accessorFn: (invoice) => invoice.amountTotal, cell: ({ row }) => formatCents(row.original.amountTotal), meta: { numeric: true } },
    { id: "balance", header: "Balance due", accessorFn: (invoice) => invoice.balanceDue, cell: ({ row }) => formatCents(row.original.balanceDue), meta: { numeric: true } },
    { id: "status", header: "Status", accessorFn: (invoice) => invoice.status, cell: ({ row }) => <InvoiceStatus status={row.original.status} /> },
    { id: "sentOn", header: "Sent on", accessorFn: (invoice) => invoice.sentAt ?? "", cell: ({ row }) => formatBusinessDate(row.original.sentAt) || "—" },
    { id: "paidOn", header: "Paid on", accessorFn: (invoice) => invoice.paidAt ?? "", cell: ({ row }) => formatBusinessDate(row.original.paidAt) || "—" },
    {
      id: "actions", header: "Actions", enableSorting: false,
      cell: ({ row: { original: invoice } }) => <div className="invoice-actions">{invoice.status === "pending" ? <Link to={`/sales/invoices/${invoice.id}`}><T id="invoices.review">Review</T></Link> : <Button variant="outline" onClick={() => void viewPdf(invoice)}><T id="invoices.view-pdf">View PDF</T></Button>}
        {invoice.status !== "paid" && <><Button disabled>{invoice.status === "sent" ? <T id="invoices.resend">Resend</T> : <T id="invoices.send">Send</T>}</Button><Button variant="outline" disabled={invoice.needsLines || invoice.balanceDue <= 0} onClick={() => pay(invoice)}><T id="invoices.mark-paid">Mark paid</T></Button></>}
      </div>,
    },
  ];
}
