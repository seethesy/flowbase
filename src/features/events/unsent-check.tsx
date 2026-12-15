import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { T } from "../../app/copy";
import { Button } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { paymentMethodLabels, paymentMethods, type PaymentMethod } from "../../../shared/payments";
import { proposalPath } from "../../../shared/proposals";
import { paymentsApi } from "../../services/payments";
import { proposalsApi } from "../../services/proposals";

// A person may move a record to P Sent or Closed at
// any time.
// When no proposal has been sent on record (P Sent or Closed), or no payment
// has been recorded (Closed), a small alert asks first: "Yes, send" opens the
// primary proposal (the Active one, else the most recently created) or, for a payment, the
// event page; "Already Sent" makes the move; "Dismiss" leaves the status.
// A move to Closing first asks "Move to Closing?" with one optional
// Payment method; Confirm makes the move with it, Cancel leaves the status.

export type UnsentKind = "proposal" | "payment";
// What the confirmation adds to the status change.
export type StatusExtras = { paymentMethod?: PaymentMethod | null };
type Proceed = (extras: StatusExtras) => void;
type Pending = { kind: UnsentKind; eventId: string; proposalId: string | null; proceed: Proceed };

// What hasn't happened yet for a move to `to`, or null when nothing is missing
// (or the check can't be made: it never blocks the move).
export async function unsentFor(eventId: string, to: string): Promise<{ kind: UnsentKind; proposalId: string | null } | null> {
  if (to !== "p_sent" && to !== "closed") return null;
  try {
    const list = await proposalsApi.list(eventId);
    const primary = list.find((proposal) => proposal.active) ?? [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
    const proposalId = primary?.id ?? null;
    // P Sent and Closed both ask when no proposal has been sent on record.
    const details = await Promise.all(list.map((proposal) => proposalsApi.get(proposal.id)));
    const sent = details.some((proposal) => Boolean(proposal.sentAt));
    if (!sent) return { kind: "proposal", proposalId };
    if (to === "p_sent") return null;
    // Closed also asks when no payment has been recorded.
    const paid = (await paymentsApi.get(eventId)).payments.length > 0;
    return paid ? null : { kind: "payment", proposalId };
  } catch {
    return null;
  }
}

// "Move to Closing?" with an optional payment method. a
// centered md dialog (was a popover under the status); Esc or the scrim cancels.
export function ClosingConfirm({ onConfirm, onCancel }: { onConfirm: (paymentMethod: PaymentMethod | null) => void; onCancel: () => void }) {
  const [method, setMethod] = useState<PaymentMethod | "">("");
  return (
    <Dialog
      open
      onClose={onCancel}
      role="alertdialog"
      size="md"
      className="closing-confirm"
      title={<T id="events.closing-confirm.title">Move to Closing?</T>}
      actions={<>
        <Button variant="outline" onClick={onCancel}><T id="events.closing-confirm.cancel">Cancel</T></Button>
        <Button onClick={() => onConfirm(method || null)}><T id="events.closing-confirm.confirm">Confirm</T></Button>
      </>}
    >
      <label className="closing-confirm__method">
        <span><T id="events.closing-confirm.payment-method">Payment method</T></span>
        <Dropdown aria-label="Payment method" value={method} onChange={(event) => setMethod(event.target.value as PaymentMethod | "")}>
          <option value="">—</option>
          {paymentMethods.map((value) => <option key={value} value={value}>{paymentMethodLabels[value]}</option>)}
        </Dropdown>
      </label>
    </Dialog>
  );
}

export function useUnsentCheck(): { check: (eventId: string, to: string, proceed: Proceed) => Promise<void>; alert: ReactNode } {
  const [pending, setPending] = useState<Pending | null>(null);
  const [closing, setClosing] = useState<Proceed | null>(null);
  const navigate = useNavigate();
  const check = async (eventId: string, to: string, proceed: Proceed) => {
    if (to === "closing") {
      setClosing(() => proceed);
      return;
    }
    const missing = await unsentFor(eventId, to);
    if (!missing) proceed({});
    else setPending({ ...missing, eventId, proceed });
  };
  const confirmClosing = closing && (
    <ClosingConfirm
      onCancel={() => setClosing(null)}
      onConfirm={(paymentMethod) => {
        setClosing(null);
        closing({ paymentMethod });
      }}
    />
  );
  // The not-sent question is a centered dialog too.
  const alert = confirmClosing || pending && (
    <Dialog
      open
      onClose={() => setPending(null)}
      role="alertdialog"
      size="sm"
      title={pending.kind === "proposal" ? (
        <T id="events.unsent-alert.proposal">The proposal for this event has not been sent. Proceed?</T>
      ) : (
        <T id="events.unsent-alert.payment">The payment for this event has not been sent. Proceed?</T>
      )}
      actions={<>
        <Button variant="ghost" onClick={() => setPending(null)}>
          <T id="events.unsent-alert.dismiss">Dismiss</T>
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            const { proceed } = pending;
            setPending(null);
            proceed({});
          }}
        >
          <T id="events.unsent-alert.already-sent">Already sent</T>
        </Button>
        <Button
          onClick={() => {
            const { eventId, proposalId, kind } = pending;
            setPending(null);
            navigate(kind === "proposal" && proposalId ? proposalPath(proposalId) : `/events/${eventId}`);
          }}
        >
          <T id="events.unsent-alert.send">Yes, send</T>
        </Button>
      </>}
    />
  );
  return { check, alert };
}
