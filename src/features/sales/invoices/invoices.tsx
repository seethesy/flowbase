/* eslint complexity: ["error", 80] -- the invoice's cards and actions, each shown by its status and the viewer's access. */
import { Dialog } from "../../../components/shared/dialog";
import { Dropdown } from "../../../components/ui/Dropdown";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, Mail, Phone, Plus, Receipt, Trash2, Wallet } from "lucide-react";
import { invoiceStatuses, type Invoice, type InvoiceListRow } from "../../../../shared/invoices";
import { paymentMethodLabels, paymentMethods, type PaymentMethod, formatCents } from "../../../../shared/payments";
import { personPoc } from "../../../../shared/core-records";
import { clientFields } from "../../../../shared/fields/clients";
import { businessToday, formatBusinessDate, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../../shared/time";
import { daysBetween } from "../../../../shared/sub-rentals";
import { usePermissions } from "../../../app/permissions";
import { LoadMore, useWholeList } from "../../../app/paging";
import { useResource } from "../../../app/useResource";
import { queryClient } from "../../../app/queryClient";
import { invoiceDeliverySchema } from "../../../../shared/invoice-email";
import type { HistoryEntry } from "../../../../shared/audit";
import { InvoiceStatus } from "./invoice-status";
import { SendInvoice } from "./send-invoice";
import { LabelT, Plural, T, useCopy } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { FilterItem, LayoutItem } from "../../../app/live-edit/layout-row";
import { TrailBackLink } from "../../../app/navigation-trail";
import { RecordHeaderActions } from "../../../components/shared/record-header";
import { EventDocsMenu } from "../../events/event-docs";
import { GlanceTiles, RecordPageLayout } from "../../../app/live-edit/record-page";
import { Button, DataTable, ErrorText, FilterBar, FormField, LoadingSkeleton, PageHeader, SearchInput, Section, RecordBubble, EmptyState } from "../../../components/shared";
import { useFilterSet } from "../../../components/filter-row";
import { EditingMark, PageEditActions, usePageEdit } from "../../../components/shared/page-edit";
import { initials } from "../../../components/record-display";
import { clientsApi, eventsApi } from "../../../services/core";
import { dateTimeLabel } from "../../inventory/inventory-labels";
import type { ColumnDef } from "../../../components/shared/table-features";
import { invoicesApi } from "../../../services/invoices";
import { documentsApi } from "../../../services/documents";
import { paymentsApi } from "../../../services/payments";
import { invoiceChecks, invoiceContentOf, invoiceDraftOf, invoiceFigures, type InvoiceDraft, type InvoiceDraftAdjustment, type InvoiceDraftLine } from "../../../../shared/invoice-model";
import "./invoices.css";

export function InvoicesPage() {
  const allowed = usePermissions().can("payments.record");
  return <><PageHeader pageKey="sales.invoices" title={<T id="invoices.title">Invoices</T>} /><PageGrid pageKey="sales.invoices"><Block id="invoices" name="Invoices" h={24}>
    {allowed ? <InvoiceList /> : <p><T id="invoices.no-permission">Payments permission is required.</T></p>}
  </Block></PageGrid></>;
}
// The search, the status filter and the sorting work on the invoices that are
// in, and cover every one once the last portion is.
function InvoiceList() {
  const list = useWholeList(["invoices"], invoicesApi.list);
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [pay, setPay] = useState<InvoiceListRow | null>(null);
  const [send, setSend] = useState<InvoiceListRow | null>(null);
  const [error, setError] = useState("");
  const searchPlaceholder = useCopy("invoices.search", "Search client or number");
  const statusLabel = useCopy("invoices.filter", "Status");
  const filters = useFilterSet({ status: [status, setStatus, "all"], search: [search, setSearch, ""] });
  const rows = (list.data ?? []).filter((row) => (status === "all" || row.status === status) && `${row.clientName} ${row.number}`.toLowerCase().includes(search.toLowerCase()));
  const viewPdf = async (invoice: InvoiceListRow) => {
    setError("");
    try { await openInvoicePdf(invoice); } catch (cause) { setError((cause as Error).message); }
  };
  return <>
    {/* the pill filter bar every list uses. */}
    <FilterBar state={filters} actionsOf="invoices.table" views={false}>
      <FilterItem id="invoices.search" name="Search Box" keys={["search"]}>
        <SearchInput value={search} onChange={setSearch} placeholder={searchPlaceholder} copyId="invoices.search" />
      </FilterItem>
      <FilterItem id="invoices.status-filter" name="Status" keys={["status"]}><Dropdown variant="filter" aria-label={statusLabel} value={status} className={status !== "all" ? "is-filtering" : undefined}
        options={[{ value: "all", label: <T id="invoices.all-statuses">All Statuses</T> },
          ...invoiceStatuses.map((value) => ({ value, label: value === "pending" ? <T id="invoices.status.pending">Pending</T> : value === "sent" ? <T id="invoices.status.sent">Sent</T> : <T id="invoices.status.paid">Paid</T> }))]}
        onValueChange={setStatus} /></FilterItem>
    </FilterBar>
    <ErrorText message={error || list.error} />
    {/* the Data table look, sorting and the pager. the
        Actions column stays in view at the table's right edge. */}
    {(list.data || !list.error) && <div className="invoices-table">
      <DataTable loading={!list.data} paging={{ ...list, listKey: JSON.stringify([list.listKey, status, search]) }} search={false} data={rows} columns={invoiceColumns(viewPdf, setPay, setSend)} copyKey="invoices.table" label={<T id="invoices.label">invoices</T>} labelOne={<T id="invoices.label-one">invoice</T>}
        tip={<T id="invoices.empty-description">An invoice is made when a proposal is signed.</T>}
        empty={{ title: <T id="invoices.empty">No invoices yet.</T>, icon: Receipt }} />
    </div>}
    {list.failed && <LoadMore list={list} />}
    {pay && <PayInvoice invoice={pay} onClose={() => setPay(null)} onPaid={() => { setPay(null); list.reload(); void queryClient.invalidateQueries({ queryKey: ["invoices", pay.eventId] }); void queryClient.invalidateQueries({ queryKey: ["event-payments", pay.eventId] }); }} />}
    {send && <SendInvoice invoice={send} onClose={() => setSend(null)} onSent={() => { setSend(null); list.reload(); void queryClient.invalidateQueries({ queryKey: ["invoice", send.id] }); }} />}
  </>;
}
function PayInvoice({ invoice, onClose, onPaid }: { invoice: InvoiceListRow; onClose: () => void; onPaid: () => void }) {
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
  return <Dialog open onClose={() => !busy && onClose()} title={<T id="invoices.mark-paid">Mark Paid</T>} actions={<><Button variant="outline" disabled={busy} onClick={onClose}><T id="invoices.cancel">Cancel</T></Button><Button disabled={busy || !Number.isFinite(Number(amount)) || Number(amount) <= 0 || !date} onClick={() => void save()}><T id="invoices.record-payment">Record Payment</T></Button></>}>
    <FormField label={<T id="invoices.amount">Amount</T>}><input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
    <FormField label={<T id="invoices.payment-date">Payment Date</T>}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
    <FormField label={<T id="invoices.method">Method</T>}><Dropdown value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>{paymentMethods.map((value) => <option key={value} value={value}>{paymentMethodLabels[value]}</option>)}</Dropdown></FormField>
    {invoice.squareInvoiceUrl && <p><T id="invoices.cancels-square">The client's Square invoice is canceled when you record this.</T></p>}
    <ErrorText message={error} />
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
async function openInvoicePdf(invoice: Pick<Invoice, "documentId">) {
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

// The Invoice page: the Option A record page; there is no separate
// Review screen. One Edit in the header, while the invoice is
// Pending, makes Line items, Fees, discounts and taxes and Payment
// instructions editable together; Save changes saves them in one update, so
// the stored PDF is refreshed and the history written once.
function InvoiceRecord({ invoice, replace, reload }: { invoice: Invoice; replace: (invoice: Invoice) => void; reload: () => void }) {
  const newAdjustment = useCopy("invoices.new-adjustment", "Adjustment");
  const sendNeedsLines = useCopy("invoices.send-needs-lines", "Add the invoice's lines first.");
  const sendNothingOwed = useCopy("invoices.send-nothing-owed", "Nothing is owed on this invoice.");
  const sendWhileEditing = useCopy("invoices.send-while-editing", "Save or cancel your changes first.");
  const event = useResource(["events", invoice.eventId], () => eventsApi.get(invoice.eventId));
  const clientId = event.data?.client?.id ?? null;
  const client = useResource(["clients", clientId], () => clientsApi.get(clientId!), { enabled: Boolean(clientId) });
  const payments = useResource(["event-payments", invoice.eventId], () => paymentsApi.get(invoice.eventId));
  const history = useResource(["invoice", invoice.id, "history"], () => invoicesApi.history(invoice.id));
  const [paying, setPaying] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  // Only a Pending invoice changes (the API refuses a sent or paid one).
  const edit = usePageEdit<Invoice, InvoiceDraft>({
    record: invoice,
    canEdit: invoice.status === "pending",
    draftOf: (record) => invoiceDraftOf(record.content),
    checks: invoiceChecks,
    // One request, from the version Edit started on (a stale save reloads).
    save: (record, draft) => invoicesApi.save(record.id, invoiceContentOf(draft), record.updatedAt),
    load: (invoiceId) => invoicesApi.get(invoiceId),
    onSaved: (next) => { replace(next); reload(); history.reload(); },
    what: "invoice",
  });
  const { draft } = edit;
  // Why Send is greyed out; null when the invoice can go out.
  const sendReason = draft ? sendWhileEditing : invoice.needsLines ? sendNeedsLines : invoice.balanceDue <= 0 ? sendNothingOwed : null;
  // While editing, the figures follow the draft as it is typed.
  const figures = invoiceFigures(draft ? invoiceContentOf(draft) : invoice.content, invoice.paidToDate);
  const setLine = (id: string, change: Partial<InvoiceDraftLine>) =>
    edit.update("lines", (lines) => lines.map((one) => one.id === id ? { ...one, ...change } : one));
  const setAdjustment = (key: string, change: Partial<InvoiceDraftAdjustment>) =>
    edit.update("adjustments", (rows) => rows.map((one) => one.key === key ? { ...one, ...change } : one));
  const addLine = draft && <Button variant="outline" onClick={() => edit.update("lines", (lines) => [...lines, { id: crypto.randomUUID(), section: "", description: "", amount: "" }])}>
    <Plus size={14} /><T id="invoices.add-line">Add Line</T></Button>;
  const addAdjustment = draft && <Button variant="outline" onClick={() => edit.update("adjustments", (rows) => [...rows, { key: crypto.randomUUID(), label: newAdjustment, amount: "" }])}>
    <Plus size={14} /><T id="invoices.add-adjustment">Add Fee, Discount or Tax</T></Button>;
  const contact = client.data ? client.data.contacts.find((one) => one.id === event.data?.pocContactId) ?? personPoc(client.data.contacts) ?? client.data.contacts[0] : undefined;
  const kind = client.data ? <LabelT id="labels.client-kind" value={client.data.kind}>{clientFields.fields.find((field) => field.key === "kind")?.options?.labels?.[client.data.kind] ?? client.data.kind}</LabelT> : null;
  const method = invoice.method ? paymentMethodLabels[invoice.method] : null;
  const venue = event.data?.venue?.name ?? null;
  const recorded = [...(payments.data?.payments ?? [])].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn));
  const entries = [
    ...(history.data?.rows ?? []).map((entry) => ({
      key: entry.id, at: entry.at, by: entry.actorName ?? null,
      text: entry.action === "create" ? <T id="invoices.history.created">Invoice created</T>
        : deliveryText(entry) ?? <T id="invoices.history.edited">Invoice edited; the stored PDF was refreshed</T>,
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
        main action, Edit (Cancel and Save changes while editing), Documents
        (the event's, this invoice marked) and More. */}
    <div className="record-heading record-page-heading" data-editing={edit.editing || undefined}>
    <PageHeader pageKey="sales.invoice" eyebrowAside={<EditingMark edit={edit} />} title={invoice.number} titleAside={<InvoiceStatus status={invoice.status} />}>
      <RecordHeaderActions
        main={invoice.status !== "paid" && <LayoutItem id="sales.invoice.mark-paid" name="Mark Paid">
          <Button disabled={invoice.needsLines || invoice.balanceDue <= 0} onClick={() => setPaying(true)}>
            <Check size={14} /><T id="invoices.mark-paid">Mark Paid</T></Button>
        </LayoutItem>}
        edit={edit.canEdit && <LayoutItem id="sales.invoice.edit" name="Edit"><PageEditActions edit={edit} /></LayoutItem>}
        documents={<EventDocsMenu eventId={invoice.eventId} current="invoice" />}
        more={[
          { id: "view-pdf", text: "View PDF", label: <T id="invoices.view-pdf">View PDF</T>,
            onSelect: () => { setError(""); openInvoicePdf(invoice).catch((cause: Error) => setError(cause.message)); } },
          { id: "send", text: invoice.status === "sent" ? "Resend" : "Send", disabled: sendReason !== null, ...(sendReason && { hint: sendReason }), onSelect: () => setSending(true),
            label: invoice.status === "sent" ? <T id="invoices.resend">Resend</T> : <T id="invoices.send">Send</T> },
        ]}
      />
    </PageHeader>
    </div>
    <ErrorText message={error || edit.error} />
    <RecordPageLayout pageKey="sales.invoice">
    <PageGrid pageKey="sales.invoice"
      columns={{ above: ["at-a-glance"], columns: [["document", "adjustments", "payment-instructions"], ["client", "event", "payments", "history"]], weights: [2, 1] }}>
      <Block id="at-a-glance" name="At a Glance" h={4}>
        <GlanceTiles tiles={[
          { key: "client", label: <T id="invoices.glance.client">Client</T>, value: linkToClient, subline: kind },
          { key: "event", label: <T id="invoices.glance.event">Event</T>, value: linkToEvent, subline: venue },
          { key: "eventDate", label: <T id="invoices.glance.event-date">Event Date</T>, value: formatBusinessWeekdayDate(invoice.eventDate), subline: daysFromToday(invoice.eventDate) },
          { key: "total", label: <T id="invoices.glance.total">Total</T>, value: formatCents(figures.total), subline: method },
          // The server's balance (the list's and Mark paid's), or the
          // draft's while the page is being edited.
          { key: "balanceDue", label: <T id="invoices.glance.balance-due">Balance Due</T>, value: formatCents(draft ? figures.balanceDue : invoice.balanceDue),
            subline: invoice.paidToDate > 0 ? <T id="invoices.glance.after-paid" values={{ amount: formatCents(invoice.paidToDate) }}>{"after {amount} paid"}</T> : null },
          // The status shows once, beside the number; the glance says when it went out.
          { key: "sent", label: <T id="invoices.glance.sent">Sent</T>,
            value: invoice.sentAt ? formatBusinessWeekdayDate(invoice.sentAt) : <T id="invoices.glance.not-sent">Not sent yet</T> },
        ]} />
      </Block>
      {/* The block keeps its id ("document") so a saved arrangement keeps its place. */}
      <Block id="document" name="Line Items" h={12}>
        <Section title={<T id="invoices.line-items">Line Items</T>} action={addLine || undefined}>
          {invoice.needsLines && !draft && <p className="muted"><T id="invoices.needs-lines">Needs lines</T></p>}
          <div className="table-card"><div className="table-scroll"><table className="invoice-lines" aria-label="Line Items">
            <thead><tr>
              <th><T id="invoices.section">Section</T></th>
              <th><T id="invoices.description">Description</T></th>
              <th className="numeric"><T id="invoices.amount">Amount</T></th>
              {draft && <th><span className="sr-only"><T id="invoices.remove-line">Remove Line</T></span></th>}
            </tr></thead>
            <tbody>
              {draft
                ? draft.lines.map((line, index) => <tr key={line.id}>
                  <td><input aria-label="Section" value={line.section} maxLength={100} onChange={(e) => setLine(line.id, { section: e.target.value })} /></td>
                  <td><input aria-label="Description" value={line.description} maxLength={2000} onChange={(e) => setLine(line.id, { description: e.target.value })}
                    {...edit.field(`lines.${line.id}.description`, true)} /></td>
                  <td className="numeric"><input aria-label="Amount" type="number" step="0.01" min="0" placeholder="0.00" value={line.amount} onChange={(e) => setLine(line.id, { amount: e.target.value })}
                    {...edit.field(`lines.${line.id}.amount`, true)} /></td>
                  <td><Button type="button" variant="destructive-ghost" aria-label={`Remove Line ${index + 1}`}
                    onClick={() => edit.update("lines", (lines) => lines.filter((one) => one.id !== line.id))}><Trash2 size={14} /></Button></td>
                </tr>)
                : invoice.content.lines.map((line) => <tr key={line.id}><td>{line.section}</td><td className="invoice-line-description">{line.description}</td><td className="numeric">{formatCents(line.amountCents)}</td></tr>)}
            </tbody>
            <tfoot><tr>
              <th colSpan={2}><T id="invoices.subtotal">Subtotal</T></th>
              <td className="numeric" data-invoice-figure="subtotal">{formatCents(figures.subtotal)}</td>
              {draft && <td />}
            </tr></tfoot>
          </table></div></div>
          {draft && <p className="invoice-pdf-note"><T id="invoices.pdf-refresh">The stored PDF refreshes after saving.</T></p>}
        </Section>
      </Block>
      <Block id="adjustments" name="Fees, Discounts and Taxes" h={8}>
        <Section title={<T id="invoices.adjustments">Fees, Discounts and Taxes</T>} action={addAdjustment || undefined}>
          <div className="table-card"><div className="table-scroll"><table className="invoice-adjustments" aria-label="Fees, Discounts and Taxes">
            <thead><tr>
              <th><T id="invoices.label-column">Label</T></th>
              <th className="numeric"><T id="invoices.amount">Amount</T></th>
              {draft && <th><span className="sr-only"><T id="invoices.remove-adjustment">Remove Adjustment</T></span></th>}
            </tr></thead>
            <tbody>
              {draft
                ? draft.adjustments.map((line) => <tr key={line.key}>
                  <td><input aria-label="Fee, Discount or Tax" value={line.label} maxLength={100} onChange={(e) => setAdjustment(line.key, { label: e.target.value })}
                    {...edit.field(`adjustments.${line.key}.label`, true)} /></td>
                  <td className="numeric"><input aria-label="Amount" type="number" step="0.01" placeholder="0.00" value={line.amount} onChange={(e) => setAdjustment(line.key, { amount: e.target.value })}
                    {...edit.field(`adjustments.${line.key}.amount`, true)} /></td>
                  <td><Button type="button" variant="destructive-ghost" aria-label={`Remove ${line.label}`}
                    onClick={() => edit.update("adjustments", (rows) => rows.filter((one) => one.key !== line.key))}><Trash2 size={14} /></Button></td>
                </tr>)
                : invoice.content.adjustments.map((line, index) => <tr key={index}><td>{line.label}</td><td className="numeric">{formatCents(line.amountCents)}</td></tr>)}
            </tbody>
            <tfoot><tr>
              <th><T id="invoices.total">Total</T></th>
              <td className="numeric" data-invoice-figure="total">{formatCents(figures.total)}</td>
              {draft && <td />}
            </tr></tfoot>
          </table></div></div>
        </Section>
      </Block>
      <Block id="payment-instructions" name="Payment Instructions" h={6}>
        <Section title={<T id="invoices.payment-instructions">Payment Instructions</T>}>
          {draft
            ? <textarea className="invoice-payment-input" aria-label="Payment Instructions" rows={4} maxLength={4000} value={draft.paymentText}
              onChange={(e) => edit.set("paymentText", e.target.value)} {...edit.field("paymentText")} />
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
      <Block id="payments" name="Payments Recorded" h={6}>
        <Section title={<T id="invoices.payments-recorded">Payments Recorded</T>}>
          <ErrorText message={payments.error} />
          <div className="table-card"><div className="table-scroll"><table className="invoice-payments" aria-label="Payments Recorded">
            <thead><tr><th><T id="invoices.paid-on">Paid on</T></th><th className="numeric"><T id="invoices.amount">Amount</T></th></tr></thead>
            <tbody>
              {recorded.length ? recorded.map((payment) => <tr key={payment.id}>
                <td>{formatBusinessWeekdayDate(payment.receivedOn)}<small className="invoice-payment-method">{paymentMethodLabels[payment.method]}{payment.reference && ` · ${payment.reference}`}</small></td>
                <td className="numeric">{formatCents(payment.amountCents)}</td>
              </tr>)
                : <tr><td colSpan={2}><EmptyState compact icon={Wallet} title={<T id="invoices.no-payments">No payments recorded yet.</T>} /></td></tr>}
            </tbody>
            <tfoot><tr><th><T id="invoices.outstanding">Balance Due</T></th><td className="numeric" data-invoice-figure="balance">{formatCents(invoice.balanceDue)}</td></tr></tfoot>
          </table></div></div>
        </Section>
      </Block>
      <Block id="history" name="History" h={8}>
        <Section title={<T id="invoices.history">History</T>}>
          <ErrorText message={history.error} />
          <ul className="invoice-history" aria-label="Invoice History">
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
    {sending && <SendInvoice invoice={invoice} onClose={() => setSending(false)} onSent={(next) => {
      setSending(false);
      replace(next);
      reload();
      history.reload();
    }} />}
    {paying && <PayInvoice invoice={invoice} onClose={() => setPaying(false)} onPaid={() => {
      setPaying(false);
      reload();
      payments.reload();
      history.reload();
      void queryClient.invalidateQueries({ queryKey: ["event-payments", invoice.eventId] });
    }} />}
  </>;
}

// A History entry about the invoice going out; null for an edit.
function deliveryText(entry: HistoryEntry): ReactNode {
  const { success, data } = invoiceDeliverySchema.safeParse(entry.changes.delivery?.after);
  if (!success) return null;
  switch (data.kind) {
    case "email": return <T id="invoices.history.emailed" values={{ to: [...data.to, ...data.cc].join(", ") }}>{"Emailed to {to}"}</T>;
    case "square": return <T id="invoices.history.square" values={{ to: data.to.join(", ") }}>{"Sent through Square to {to}"}</T>;
    case "square_withdrawn": return <T id="invoices.history.square-withdrawn">Square invoice canceled; what is owed changed</T>;
    case "square_canceled": return <T id="invoices.history.square-canceled">Canceled in Square; the invoice is Pending again</T>;
  }
}

// The invoice list's columns for DataTable, each sorting on its value.
function invoiceColumns(viewPdf: (invoice: InvoiceListRow) => Promise<void>, pay: (invoice: InvoiceListRow) => void, send: (invoice: InvoiceListRow) => void): ColumnDef<InvoiceListRow, unknown>[] {
  return [
    {
      id: "number", header: "Number", accessorFn: (invoice) => invoice.number,
      cell: ({ row: { original: invoice } }) => <><RecordBubble kind="invoice" id={invoice.id}>{invoice.number}</RecordBubble>{invoice.needsLines && <div><T id="invoices.needs-lines">Needs lines</T></div>}</>,
    },
    { id: "client", header: "Client", accessorFn: (invoice) => invoice.clientName },
    { id: "event", header: "Event", accessorFn: (invoice) => invoice.eventTitle, cell: ({ row: { original: invoice } }) => <RecordBubble kind="event" id={invoice.eventId}>{invoice.eventTitle}</RecordBubble> },
    // Dates read "Dec 8, 2026"; each column still sorts on its stored value.
    { id: "eventDate", header: "Event Date", accessorFn: (invoice) => invoice.eventDate, cell: ({ row }) => formatBusinessDate(row.original.eventDate) },
    { id: "method", header: "Method", accessorFn: (invoice) => (invoice.method ? paymentMethodLabels[invoice.method] : "—") },
    { id: "total", header: "Total", accessorFn: (invoice) => invoice.amountTotal, cell: ({ row }) => formatCents(row.original.amountTotal), meta: { numeric: true } },
    { id: "balance", header: "Balance Due", accessorFn: (invoice) => invoice.balanceDue, cell: ({ row }) => formatCents(row.original.balanceDue), meta: { numeric: true } },
    { id: "status", header: "Status", accessorFn: (invoice) => invoice.status, cell: ({ row }) => <InvoiceStatus status={row.original.status} /> },
    { id: "sentOn", header: "Sent on", accessorFn: (invoice) => invoice.sentAt ?? "", cell: ({ row }) => formatBusinessDate(row.original.sentAt) || "—" },
    { id: "paidOn", header: "Paid on", accessorFn: (invoice) => invoice.paidAt ?? "", cell: ({ row }) => formatBusinessDate(row.original.paidAt) || "—" },
    {
      id: "actions", header: "Actions", enableSorting: false,
      cell: ({ row: { original: invoice } }) => <div className="invoice-actions">{invoice.status === "pending" ? <Link className="tap-target" to={`/sales/invoices/${invoice.id}`}><T id="invoices.review">Review</T></Link> : <Button variant="outline" onClick={() => void viewPdf(invoice)}><T id="invoices.view-pdf">View PDF</T></Button>}
        {invoice.status !== "paid" && <><Button disabled={invoice.needsLines || invoice.balanceDue <= 0} onClick={() => send(invoice)}>{invoice.status === "sent" ? <T id="invoices.resend">Resend</T> : <T id="invoices.send">Send</T>}</Button><Button variant="outline" disabled={invoice.needsLines || invoice.balanceDue <= 0} onClick={() => pay(invoice)}><T id="invoices.mark-paid">Mark Paid</T></Button></>}
      </div>,
    },
  ];
}
