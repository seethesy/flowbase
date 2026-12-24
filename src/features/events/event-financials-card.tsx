import { useState } from "react";
import clsx from "clsx";
import { Plus } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import { paymentMethodLabels, paymentMethods, type PaymentMethod } from "../../../shared/payments";
import { LabelT, T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { queryClient } from "../../app/queryClient";
import { Button, ErrorText, Section } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { eventsApi } from "../../services/core";
import { EventInvoiceStatus } from "../sales/invoices/invoice-status";
import { useEventDocs } from "./event-docs";
import { EventProfit } from "./event-financials";
import { EventPaymentHistory } from "./event-payments";
import "./event-financials.css";

// The Financials card, across the bottom of the event page: revenue, cost and
// profit once the event is Finished, how the client prefers to pay, the event's
// invoice and its payments. Each part is only for who may see it, and every
// change saves on its own, apart from the page's Edit.
export function EventFinancialsCard({ event, sees, canEdit, onEvent, onPaid }: {
  event: FlowEvent;
  sees: { profit: boolean; payments: boolean };
  // May pick the payment method.
  canEdit: boolean;
  // The event as the API has it after its payment method was saved.
  onEvent: (event: FlowEvent) => void;
  // After every change to its payments.
  onPaid: () => void;
}) {
  const { docs, creating, create, error, stateOf } = useEventDocs(event.id);
  const invoice = stateOf("invoice");
  const alone = !sees.payments && invoice === "hidden";
  return (
    <Section title={<T id="event-financials.event-financials-section.financials">Financials</T>}>
      {sees.profit && <LayoutItem id="events.financials-card.profit" name="Revenue, Cost and Profit">
        {event.status === "finished"
          ? <EventProfit event={event} />
          : <p className="muted financials-later"><T id="event-financials.card.later">Revenue, cost and profit appear when the event is Finished.</T></p>}
      </LayoutItem>}
      <LayoutItem id="events.financials-card.payments" name="Payments">
        <div className="financials-frame"><div className={alone ? undefined : "financials-money"}>
          <div className={clsx("financials-facts", alone && "financials-facts--line")}>
            <div>
              <h3><T id="event-financials.payment-method.title">Payment Method</T></h3>
              <EventPaymentMethod event={event} canEdit={canEdit} onEvent={onEvent} />
            </div>
            {invoice !== "hidden" && <div data-testid="financials-invoice">
              <h3><T id="event-financials.invoice.title">Invoice</T></h3>
              <ErrorText message={error || docs.error} />
              {invoice === "open" ? <EventInvoiceStatus eventId={event.id} />
                : invoice === "create" ? (
                  <Button variant="outline" disabled={creating !== null} onClick={() => void create("invoice")}>
                    <Plus size={14} aria-hidden /><T id="event-financials.invoice.create">Create Invoice</T>
                  </Button>
                )
                : <p className="muted"><T id="event-financials.invoice.none">None yet</T></p>}
            </div>}
          </div>
          {sees.payments && <EventPaymentHistory event={event} onSaved={() => {
            // The invoice's balance comes from the same payments.
            void queryClient.invalidateQueries({ queryKey: ["invoices", event.id] });
            onPaid();
          }} />}
        </div></div>
      </LayoutItem>
    </Section>
  );
}

// How the client prefers to pay. It saves when picked, and a new payment starts
// with it.
function EventPaymentMethod({ event, canEdit, onEvent }: { event: FlowEvent; canEdit: boolean; onEvent: (event: FlowEvent) => void }) {
  const notSet = useCopy("event-financials.payment-method.none", "Not set");
  // The method picked, until its save is back.
  const [picked, setPicked] = useState<PaymentMethod | "" | null>(null);
  const [error, setError] = useState("");
  const saved = event.paymentMethod ?? "";
  if (!canEdit)
    return <p className={saved ? undefined : "muted"}>{saved ? <LabelT id="labels.payment-method" value={saved}>{paymentMethodLabels[saved]}</LabelT> : notSet}</p>;
  const pick = async (method: PaymentMethod | "") => {
    setPicked(method);
    setError("");
    try {
      onEvent(await eventsApi.setPaymentMethod(event.id, method || null));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setPicked(null);
    }
  };
  return (
    <>
      <Dropdown aria-label="Payment Method" value={picked ?? saved} disabled={picked !== null}
        options={[{ value: "", label: notSet, text: notSet }, ...paymentMethods.map((method) => ({ value: method, label: paymentMethodLabels[method], text: paymentMethodLabels[method] }))]}
        onValueChange={(value) => void pick(value as PaymentMethod | "")} />
      <ErrorText message={error} />
    </>
  );
}
