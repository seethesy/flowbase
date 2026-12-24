import { Dropdown } from "../../components/ui/Dropdown";
import { useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import {
  dollarsToCents,
  formatCents,
  paymentHistory,
  paymentMethodLabels,
  paymentMethods,
  scheduleKindLabels,
  scheduleKinds,
  type EventPayments,
  type PaymentInput,
  type PaymentMethod,
  type PaymentSuggestion,
  type ScheduleItem,
  type ScheduleKind,
} from "../../../shared/payments";
import { useResource } from "../../app/useResource";
import {
  Button,
  FormField,
  LoadingSkeleton,
  ErrorText,
  FormDrawer,
  AddField,
  MissingBanner,
  OptionalGroup,
  RequiredGroup,
  RequiredStatus,
  useRequiredFields,
  created,
} from "../../components/shared";
import { paymentsApi } from "../../services/payments";
import { date } from "./event-format";
import { joined, Plural, T, LabelT } from "../../app/copy";
import "./event-payments.css";

// Payment History on the event's Financials card: the payments received and the
// scheduled payments still owed in one list by date, with what is due in total,
// paid and left. Amounts are integer cents everywhere; the forms take dollars.
// The server answers 403 for anyone who may not see the event's payments, so
// the list shows an error rather than an amount.

type ItemForm = {
  id?: string;
  kind: ScheduleKind;
  label: string;
  amount: string;
  dueDate: string;
  source: PaymentSuggestion | null;
};

const centsToDollars = (cents: number) => (cents / 100).toFixed(2);

// What a scheduled payment is for: "Deposit", "Installment — Second third". One
// labelled with its own kind is said once.
function ScheduleName({ item }: { item: ScheduleItem }) {
  return <><LabelT id="labels.schedule-kind" value={item.kind}>{scheduleKindLabels[item.kind]}</LabelT>{item.label && item.label.trim().toLowerCase() !== scheduleKindLabels[item.kind].toLowerCase() && ` — ${item.label}`}</>;
}

export const useEventPayments = (eventId: string) =>
  useResource(["event-payments", eventId], () => paymentsApi.get(eventId));

// `onSaved` runs after every change here: the event's invoice and the balance
// due beside a Finished event's status come from the same payments.
export function EventPaymentHistory({ event, onSaved }: { event: FlowEvent; onSaved: () => void }) {
  const payments = useEventPayments(event.id);
  const [error, setError] = useState("");
  const [itemForm, setItemForm] = useState<ItemForm | null>(null);
  const [payForm, setPayForm] = useState(false);
  const [showPaid, setShowPaid] = useState(false);
  if (payments.error) return <ErrorText message={payments.error} />;
  if (!payments.data) return <LoadingSkeleton />;
  const data = payments.data;
  const showSaved = (saved: EventPayments) => {
    payments.replace(saved);
    onSaved();
  };
  const change = async (run: () => Promise<EventPayments>) => {
    setError("");
    try {
      showSaved(await run());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const { rows, paid } = paymentHistory(data);
  // Changing a scheduled payment, paid or not.
  const itemActions = (item: ScheduleItem) => data.canEdit && (
    <>
      <Button
        variant="ghost"
        aria-label={`Edit ${scheduleKindLabels[item.kind]}`}
        onClick={() =>
          setItemForm({
            id: item.id,
            kind: item.kind,
            label: item.label,
            amount: centsToDollars(item.amountCents),
            dueDate: item.dueDate,
            source: null,
          })
        }
      >
        <T id="event-payments.event-payments-section.edit">Edit</T>
      </Button>
      <Button
        variant="destructive-ghost"
        aria-label={`Remove ${scheduleKindLabels[item.kind]}`}
        onClick={() => change(() => paymentsApi.archiveItem(event.id, item.id))}
      >
        <Trash2 size={14} />
      </Button>
    </>
  );
  const dueOn = (item: ScheduleItem) => <T id="event-payments.history.due" values={{ date: date(item.dueDate) }}>{"Due {date}"}</T>;
  return (
    <div className="payment-history">
      <div className="payments-subhead">
        <h3><T id="event-payments.history.title">Payment History</T></h3>
        {data.canEdit && (
          <span className="page-actions">
            <Button
              variant="outline"
              onClick={() =>
                setItemForm({
                  kind: "deposit",
                  label: "",
                  amount: "",
                  dueDate: "",
                  source: null,
                })
              }
            >
              <Plus size={14} />
              <T id="event-payments.event-payments-section.add-scheduled-payment">Add Scheduled Payment</T>
            </Button>
            <Button onClick={() => setPayForm(true)}>
              <Plus size={14} />
              <T id="event-payments.event-payments-section.record-payment">Record Payment</T>
            </Button>
          </span>
        )}
      </div>
      <ErrorText message={error} />
      <dl className="payments-summary">
        <div>
          <dt><T id="event-payments.event-payments-section.total">Total</T></dt>
          <dd data-testid="payments-total">{formatCents(data.totalCents)}</dd>
        </div>
        <div>
          <dt><T id="event-payments.event-payments-section.paid">Paid</T></dt>
          <dd data-testid="payments-paid">{formatCents(data.paidCents)}</dd>
        </div>
        <div>
          <dt><T id="event-payments.event-payments-section.balance">Balance</T></dt>
          <dd data-testid="payments-balance">{formatCents(data.balanceCents)}</dd>
        </div>
      </dl>
      {data.overdueCount > 0 && (
        <p role="status" className="payments-overdue">
          <Plural id="event-payments.event-payments-section.overdue-across-payments" count={data.overdueCount} one="Overdue: {overdueCents} across {count} payment." other="Overdue: {overdueCents} across {count} payments." values={{ overdueCents: formatCents(data.overdueCents) }} />
        </p>
      )}
      {data.suggestions.length > 0 && data.canEdit && (
        <div className="payments-suggestions">
          <strong><T id="event-payments.event-payments-section.from-the-proposal">From the proposal</T></strong>
          <ul>
            {data.suggestions.map((s) => (
              <li key={`${s.proposalId}:${s.sourceKey}`}>
                <span>
                  {s.text} <small>({s.proposalTitle})</small>
                </span>
                <Button
                  variant="outline"
                  onClick={() =>
                    setItemForm({
                      kind: s.kind,
                      label: s.label,
                      amount: s.amountCents === null ? "" : centsToDollars(s.amountCents),
                      dueDate: s.dueDate ?? "",
                      source: s,
                    })
                  }
                >
                  <T id="event-payments.event-payments-section.add">Add</T>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="muted"><T id="event-payments.history.empty">No payments yet.</T></p>
      ) : (
        <table className="payments-table" aria-label="Payment History">
          <thead>
            <tr>
              <th scope="col"><T id="event-payments.history.date">Date</T></th>
              <th scope="col"><T id="event-payments.history.for">For</T></th>
              <th scope="col"><T id="event-payments.event-payments-section.method">Method</T></th>
              <th scope="col" className="payments-amount"><T id="event-payments.event-payments-section.amount">Amount</T></th>
              <th scope="col"><T id="event-payments.event-payments-section.recorded-by">Recorded By</T></th>
              {data.canEdit && <th scope="col"><span className="sr-only"><T id="event-payments.history.actions">Actions</T></span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => row.type === "received" ? (
              <tr key={row.id} data-payment={row.id}>
                <td>{date(row.date)}</td>
                <td>{row.covers.length ? joined(row.covers.map((item) => <ScheduleName key={item.id} item={item} />), ", ") : "—"}</td>
                <td>
                  <LabelT id="labels.payment-method" value={row.payment.method}>{paymentMethodLabels[row.payment.method]}</LabelT>
                  {row.payment.reference && <small className="muted payments-reference">{row.payment.reference}</small>}
                </td>
                <td className="payments-amount">{formatCents(row.payment.amountCents)}</td>
                <td className="payments-recorder">{row.payment.recordedBy?.name ?? "—"}</td>
                {data.canEdit && <td className="payments-actions">
                  <Button
                    variant="destructive-ghost"
                    aria-label={`Remove Payment of ${formatCents(row.payment.amountCents)}`}
                    onClick={() => change(() => paymentsApi.archivePayment(event.id, row.id))}
                  >
                    <Trash2 size={14} />
                  </Button>
                </td>}
              </tr>
            ) : (
              <tr key={row.id} data-scheduled={row.id} className={row.item.overdue ? "overdue" : undefined}>
                <td>{dueOn(row.item)}</td>
                <td><ScheduleName item={row.item} /></td>
                <td>
                  <span className="muted"><T id="event-payments.history.not-paid">Not Paid Yet</T></span>
                  {row.item.overdue && <> <span className="status-pill status-pill--error"><T id="event-payments.event-payments-section.overdue">Overdue</T></span></>}
                </td>
                {/* What is still owed of one paid in part. */}
                <td className="payments-amount">
                  {formatCents(row.item.remainingCents)}
                  {row.item.paidCents > 0 && <small className="muted payments-reference"><T id="event-payments.history.of" values={{ amount: formatCents(row.item.amountCents) }}>{"of {amount}"}</T></small>}
                </td>
                <td className="payments-recorder">—</td>
                {data.canEdit && <td className="payments-actions">{itemActions(row.item)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {/* The scheduled payments the payments above have covered, to read or change. */}
      {paid.length > 0 && (
        <>
          <Button variant="ghost" aria-expanded={showPaid} onClick={() => setShowPaid(!showPaid)}>
            {showPaid ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
            <Plural id="event-payments.history.paid-schedule" count={paid.length} one="{count} scheduled payment is paid" other="{count} scheduled payments are paid" />
          </Button>
          {showPaid && (
            <ul className="payments-paid" aria-label="Paid Scheduled Payments">
              {paid.map((item) => (
                <li key={item.id}>
                  <span><ScheduleName item={item} /> <small className="muted">{joined([formatCents(item.amountCents), dueOn(item)])}</small></span>
                  <span className="payments-actions">{itemActions(item)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {itemForm && (
        <ScheduleItemDrawer
          form={itemForm}
          onClose={() => setItemForm(null)}
          onSave={async (next) => {
            const input = {
              kind: next.kind,
              label: next.label,
              amountCents: next.cents,
              dueDate: next.dueDate,
              source: itemForm.source
                ? {
                    proposalId: itemForm.source.proposalId,
                    sourceKey: itemForm.source.sourceKey,
                  }
                : null,
            };
            showSaved(
              itemForm.id
                ? await paymentsApi.updateItem(event.id, itemForm.id, input)
                : await paymentsApi.addItem(event.id, input),
            );
            setItemForm(null);
          }}
        />
      )}
      {payForm && (
        <PaymentDrawer
          today={data.today}
          defaultMethod={event.paymentMethod}
          onClose={() => setPayForm(false)}
          onSave={async (input) => {
            const result = await paymentsApi.record(event.id, input);
            return () => { showSaved(result); setPayForm(false); };
          }}
        />
      )}
    </div>
  );
}

function ScheduleItemDrawer({
  form,
  onClose,
  onSave,
}: {
  form: ItemForm;
  onClose: () => void;
  onSave: (value: {
    kind: ScheduleKind;
    label: string;
    cents: number;
    dueDate: string;
  }) => Promise<void>;
}) {
  const [draft, setDraft] = useState(form);
  const [error, setError] = useState("");
  const set = <K extends keyof ItemForm>(key: K, value: ItemForm[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  return (
    <FormDrawer
      onClose={onClose}
      title={form.id ? <T id="event-payments.schedule-item-drawer.edit-scheduled-payment">Edit Scheduled Payment</T> : <T id="event-payments.schedule-item-drawer.add-scheduled-payment">Add Scheduled Payment</T>}
      onSubmit={async () => {
        const cents = dollarsToCents(draft.amount);
        if (cents === null || cents <= 0)
          return setError("Enter an amount greater than $0.");
        if (!draft.dueDate) return setError("Enter a due date.");
        try {
          setError("");
          await onSave({
            kind: draft.kind,
            label: draft.label.trim(),
            cents,
            dueDate: draft.dueDate,
          });
        } catch (err) {
          setError((err as Error).message);
        }
      }}
      error={error}
      saveLabel={<T id="event-payments.schedule-item-drawer.save">Save</T>}
      cancelLabel={<T id="event-payments.schedule-item-drawer.cancel">Cancel</T>}
    >
      <div className="form-grid">
        <FormField label={<T id="event-payments.schedule-item-drawer.type">Type</T>}>
          <Dropdown
            value={draft.kind}
            onChange={(e) => set("kind", e.target.value as ScheduleKind)}
          >
            {scheduleKinds.map((kind) => (
              <option key={kind} value={kind}>
                {scheduleKindLabels[kind]}
              </option>
            ))}
          </Dropdown>
        </FormField>
        <FormField label={<T id="event-payments.schedule-item-drawer.amount">Amount ($)</T>}>
          <input
            inputMode="decimal"
            value={draft.amount}
            onChange={(e) => set("amount", e.target.value)}
          />
        </FormField>
        <FormField label={<T id="event-payments.schedule-item-drawer.due-date">Due Date</T>}>
          <input
            type="date"
            value={draft.dueDate}
            onChange={(e) => set("dueDate", e.target.value)}
          />
        </FormField>
        <FormField label={<T id="event-payments.schedule-item-drawer.label">Label</T>}>
          <input
            value={draft.label}
            maxLength={100}
            onChange={(e) => set("label", e.target.value)}
          />
        </FormField>
      </div>
    </FormDrawer>
  );
}

// Record Payment, an add form that keeps its own verb: Amount and Date
// received (today) in the Required box; Method (the event's payment method),
// Reference (the card-number warning behind its ⓘ) and Note optional.
type PaymentRequired = "amount" | "receivedOn";
function PaymentDrawer({
  today,
  defaultMethod,
  onClose,
  onSave,
}: {
  today: string;
  // The event's payment method, pre-selected (still changeable).
  defaultMethod?: PaymentMethod | null;
  onClose: () => void;
  // Records the payment; the returned function shows it and closes the form.
  onSave: (input: PaymentInput) => Promise<() => void>;
}) {
  const [method, setMethod] = useState<PaymentMethod>(defaultMethod ?? "card");
  const [amount, setAmount] = useState("");
  const [receivedOn, setReceivedOn] = useState(today);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const id = useId();
  const cents = dollarsToCents(amount);
  // An amount counts once it is more than $0.
  const required = useRequiredFields<PaymentRequired>({ amount: cents !== null && cents > 0, receivedOn: Boolean(receivedOn) });
  const { missing, shows } = required;
  const errorOf: Record<PaymentRequired, ReactNode> = {
    amount: <T id="event-payments.payment-drawer.amount-missing">Enter an amount greater than $0.</T>,
    receivedOn: <T id="event-payments.payment-drawer.date-missing">Enter the date received.</T>,
  };
  const nameOf: Record<PaymentRequired, string> = { amount: "Amount", receivedOn: "Date Received" };
  const errorProps = (key: PaymentRequired) => ({ error: shows(key) ? errorOf[key] : undefined, errorId: `${id}-${key}-error` });
  const invalid = (key: PaymentRequired) => ({ "aria-invalid": shows(key) || undefined, "aria-describedby": shows(key) ? `${id}-${key}-error` : undefined });
  return (
    <FormDrawer
      add
      onClose={onClose}
      className="payment-form"
      title={<T id="event-payments.payment-drawer.record-payment">Record Payment</T>}
      onSubmit={async () => {
        if (!required.attempt() || cents === null) return document.getElementById(`${id}-${missing[0] ?? "amount"}`)?.focus();
        try {
          setError("");
          const done = await onSave({
            method,
            amountCents: cents,
            receivedOn,
            reference: reference.trim(),
            note: note.trim(),
          });
          // A payment has no page of its own: the toast has no Open.
          return created({
            lead: <T id="event-payments.payment-drawer.payment-recorded">Payment recorded</T>,
            name: formatCents(cents),
            done,
          });
        } catch (err) {
          setError((err as Error).message);
        }
      }}
      error={error}
      // Nothing red until the first Record Payment.
      footerNote={<RequiredStatus missing={missing.length} tried={required.tried} />}
      saveLabel={<T id="event-payments.payment-drawer.record-payment">Record Payment</T>}
      cancelLabel={<T id="event-payments.payment-drawer.cancel">Cancel</T>}
    >
      <RequiredGroup>
        <div className="payment-form__row">
          <AddField label={<T id="event-payments.payment-drawer.amount">Amount ($)</T>} htmlFor={`${id}-amount`} required {...errorProps("amount")}>
            <input
              id={`${id}-amount`}
              inputMode="decimal"
              aria-required="true"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              {...invalid("amount")}
            />
          </AddField>
          <AddField label={<T id="event-payments.payment-drawer.date-received">Date Received</T>} htmlFor={`${id}-receivedOn`} required {...errorProps("receivedOn")}>
            <input
              id={`${id}-receivedOn`}
              type="date"
              aria-required="true"
              value={receivedOn}
              onChange={(e) => setReceivedOn(e.target.value)}
              {...invalid("receivedOn")}
            />
          </AddField>
        </div>
      </RequiredGroup>
      {required.tried && <MissingBanner count={missing.length}>
        <T id="event-payments.payment-drawer.banner" values={{ fields: missing.map((key) => nameOf[key]).join(" and ") }}>{"Fill in {fields} to record the payment."}</T>
      </MissingBanner>}
      <OptionalGroup>
        <div className="payment-form__row">
          <AddField label={<T id="event-payments.payment-drawer.method">Method</T>} htmlFor={`${id}-method`}>
            <Dropdown
              id={`${id}-method`}
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
            >
              {paymentMethods.map((m) => (
                <option key={m} value={m}>
                  {paymentMethodLabels[m]}
                </option>
              ))}
            </Dropdown>
          </AddField>
          {/* Never a card number: the last 4 digits or a confirmation code. */}
          <AddField label={<T id="event-payments.payment-drawer.reference">Reference</T>} htmlFor={`${id}-reference`}
            hint={<T id="event-payments.payment-drawer.never-enter-a-card-number">Never enter a card number. Use the last 4 digits or a confirmation code as the reference.</T>}>
            <input
              id={`${id}-reference`}
              value={reference}
              maxLength={100}
              onChange={(e) => setReference(e.target.value)}
            />
          </AddField>
        </div>
        <AddField label={<T id="event-payments.payment-drawer.note">Note</T>} htmlFor={`${id}-note`}>
          <textarea
            id={`${id}-note`}
            rows={2}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        </AddField>
      </OptionalGroup>
    </FormDrawer>
  );
}
