import type { ReactNode } from "react";
import type { Lead, LeadStatus } from "../../../shared/leads";
import type { PaymentMethod } from "../../../shared/payments";
import { T } from "../../app/copy";
import { showToast } from "../../components/shared/toast";
import { leadsApi } from "../../services/leads";
import { confirmLost } from "../events/record-confirm";
import { useUnsentCheck } from "../events/unsent-check";

// A person changing a lead's status, the same way wherever it is picked:
// Lost asks to confirm with an optional reason; Closing asks for an optional
// payment method; P Sent and Closed ask first when no proposal is sent or no
// payment recorded. A change that makes the lead's event (the first move to
// Closing or Closed) says "Event created", with Open going to the event.

// What the toast says for the event a status change just made.
export const eventCreatedToast = (event: { id: string; name: string }) => ({
  lead: <T id="leads.status-change.event-created">Event created</T>,
  text: event.name,
  href: `/events/${event.id}`,
  check: true,
});

export function useLeadStatusChange({ onSaved, onError }: {
  // The lead as the change left it.
  onSaved: (lead: Lead) => void;
  onError: (message: string) => void;
}): {
  // `override`: the lead's own page, where Admin and the lead's salespeople
  // may set any status from any status.
  change: (lead: Pick<Lead, "id" | "name">, status: LeadStatus, options?: { override?: boolean }) => Promise<void>;
  // The question a change is waiting on; render it once on the screen.
  alert: ReactNode;
} {
  const unsent = useUnsentCheck();
  const change = async (lead: Pick<Lead, "id" | "name">, status: LeadStatus, options: { override?: boolean } = {}) => {
    onError("");
    const save = async (extras: { reason?: string; paymentMethod?: PaymentMethod | null }) => {
      try {
        const saved = await leadsApi.setStatus(lead.id, { status, ...extras, ...(options.override && { override: true }) });
        if (saved.eventCreated) showToast(eventCreatedToast(saved.eventCreated));
        onSaved(saved);
      } catch (cause) {
        onError((cause as Error).message);
      }
    };
    if (status === "lost") {
      const reason = await confirmLost({ name: lead.name || "Unnamed lead" });
      if (reason === null) return;
      await save({ reason });
      return;
    }
    await unsent.check(lead.id, status, ({ paymentMethod }) => void save({ paymentMethod }));
  };
  return { change, alert: unsent.alert };
}
