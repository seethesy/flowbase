import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { Dropdown } from "../../components/ui/Dropdown";
import { useId, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import {
  dollarsToCents,
  formatCents,
  paymentMethodLabels,
  paymentMethods,
  scheduleKindLabels,
  scheduleKinds,
  type EventPayments,
  type PaymentInput,
  type PaymentMethod,
  type PaymentSuggestion,
  type ScheduleKind,
} from "../../../shared/payments";
import { useResource } from "../../app/useResource";
import {
  Button,
  FormField,
  LoadingSkeleton,
  Section,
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
import { Plural, T, LabelT } from "../../app/copy";
import "./event-payments.css";

// The event's payment schedule and payment log, with the overdue flag.
// Amounts are integer cents everywhere; the forms take dollars.
// The server answers 403 for anyone who may not see the event's financials, so the
// section shows an error rather than an amount.

type ItemForm = {
  id?: string;
  kind: ScheduleKind;
  label: string;
  amount: string;
  dueDate: string;
  source: PaymentSuggestion | null;
};

const centsToDollars = (cents: number) => (cents / 100).toFixed(2);

// `onSaved` runs after every change here: the balance due beside a Finished
// event's status comes from the same payments.
export function EventPaymentsSection({ event, onSaved }: { event: FlowEvent; onSaved: () => void }) {
  const payments = useResource(["event-payments", event.id], () =>
    paymentsApi.get(event.id),
  );
  const [error, setError] = useState("");
  const [itemForm, setItemForm] = useState<ItemForm | null>(null);
  const [payForm, setPayForm] = useState(false);
  if (payments.error)
    return (
      <Section title={<T id="event-payments.event-payments-section.payments">Payments</T>}>
        <ErrorText message={payments.error} />
      </Section>
    );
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
  return (
    <Section
      title={<T id="event-payments.event-payments-section.payments">Payments</T>}
      action={
        data.canEdit && (
          <Button onClick={() => setPayForm(true)}>
            <Plus size={14} />
            <T id="event-payments.event-payments-section.record-payment">Record payment</T>
          </Button>
        )
      }
    >
      <ErrorText message={error} />
      <PageGrid pageKey="events.payments">
      <Block id="summary" name="Payment summary" h={5}>
      <dl className="payments-summary">
        <div>
          <dt><T id="event-payments.event-payments-section.total">Total</T></dt>
          <dd>{formatCents(data.totalCents)}</dd>
        </div>
        <div>
          <dt><T id="event-payments.event-payments-section.paid">Paid</T></dt>
          <dd>{formatCents(data.paidCents)}</dd>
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
      </Block>
      <Block id="suggestions" name="Payment suggestions" h={8}>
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
      </Block>
      <Block id="schedule" name="Payment schedule" h={12}>
      <div className="payments-subhead">
        <h3><T id="event-payments.event-payments-section.schedule">Schedule</T></h3>
        {data.canEdit && (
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
            <T id="event-payments.event-payments-section.add-scheduled-payment">Add scheduled payment</T>
          </Button>
        )}
      </div>
      {data.schedule.length === 0 ? (
        <p className="muted"><T id="event-payments.event-payments-section.no-scheduled-payments">No scheduled payments.</T></p>
      ) : (
        <div className="table-scroll">
        <table className="payments-table">
          <thead>
            <tr>
              <th><T id="event-payments.event-payments-section.due">Due</T></th>
              <th><T id="event-payments.event-payments-section.item">Item</T></th>
              <th><T id="event-payments.event-payments-section.amount">Amount</T></th>
              <th><T id="event-payments.event-payments-section.paid">Paid</T></th>
              <th><T id="event-payments.event-payments-section.status">Status</T></th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.schedule.map((item) => (
              <tr key={item.id} className={item.overdue ? "overdue" : undefined}>
                <td>{date(item.dueDate)}</td>
                <td>
                  <LabelT id="labels.schedule-kind" value={item.kind}>{scheduleKindLabels[item.kind]}</LabelT>
                  {item.label && ` — ${item.label}`}
                </td>
                <td>{formatCents(item.amountCents)}</td>
                <td>{formatCents(item.paidCents)}</td>
                <td>
                  {item.overdue
                    ? <T id="event-payments.event-payments-section.overdue">Overdue</T>
                    : item.remainingCents === 0
                      ? <T id="event-payments.event-payments-section.paid">Paid</T>
                      : <T id="event-payments.event-payments-section.due">Due</T>}
                </td>
                <td>
                  {data.canEdit && (
                    <>
                      <Button
                        variant="ghost"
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
                        onClick={() =>
                          change(() => paymentsApi.archiveItem(event.id, item.id))
                        }
                      >
                        <Trash2 size={14} />
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      </Block>
      <Block id="received" name="Payments received" h={12}>
      <h3><T id="event-payments.event-payments-section.payments-received">Payments received</T></h3>
      {data.payments.length === 0 ? (
        <p className="muted"><T id="event-payments.event-payments-section.no-payments-recorded">No payments recorded.</T></p>
      ) : (
        <div className="table-scroll">
        <table className="payments-table">
          <thead>
            <tr>
              <th><T id="event-payments.event-payments-section.received">Received</T></th>
              <th><T id="event-payments.event-payments-section.method">Method</T></th>
              <th><T id="event-payments.event-payments-section.amount">Amount</T></th>
              <th><T id="event-payments.event-payments-section.reference">Reference</T></th>
              <th><T id="event-payments.event-payments-section.recorded-by">Recorded by</T></th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.payments.map((p) => (
              <tr key={p.id}>
                <td>{date(p.receivedOn)}</td>
                <td><LabelT id="labels.payment-method" value={p.method}>{paymentMethodLabels[p.method]}</LabelT></td>
                <td>{formatCents(p.amountCents)}</td>
                <td>{p.reference || "—"}</td>
                <td>{p.recordedBy?.name ?? "—"}</td>
                <td>
                  {data.canEdit && (
                    <Button
                      variant="destructive-ghost"
                      aria-label={`Remove payment of ${formatCents(p.amountCents)}`}
                      onClick={() =>
                        change(() => paymentsApi.archivePayment(event.id, p.id))
                      }
                    >
                      <Trash2 size={14} />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      </Block>
      </PageGrid>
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
    </Section>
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
      title={form.id ? <T id="event-payments.schedule-item-drawer.edit-scheduled-payment">Edit scheduled payment</T> : <T id="event-payments.schedule-item-drawer.add-scheduled-payment">Add scheduled payment</T>}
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
        <FormField label={<T id="event-payments.schedule-item-drawer.due-date">Due date</T>}>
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

// Record payment, an add form that keeps its own verb: Amount and Date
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
  const nameOf: Record<PaymentRequired, string> = { amount: "Amount", receivedOn: "Date received" };
  const errorProps = (key: PaymentRequired) => ({ error: shows(key) ? errorOf[key] : undefined, errorId: `${id}-${key}-error` });
  const invalid = (key: PaymentRequired) => ({ "aria-invalid": shows(key) || undefined, "aria-describedby": shows(key) ? `${id}-${key}-error` : undefined });
  return (
    <FormDrawer
      add
      onClose={onClose}
      className="payment-form"
      title={<T id="event-payments.payment-drawer.record-payment">Record payment</T>}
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
      // Nothing red until the first Record payment.
      footerNote={<RequiredStatus missing={missing.length} tried={required.tried} />}
      saveLabel={<T id="event-payments.payment-drawer.record-payment">Record payment</T>}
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
          <AddField label={<T id="event-payments.payment-drawer.date-received">Date received</T>} htmlFor={`${id}-receivedOn`} required {...errorProps("receivedOn")}>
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
