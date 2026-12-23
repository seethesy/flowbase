import type { ReactNode } from "react";
import type { EventStatus, FlowEvent } from "../../../shared/core-records";
import { hasEventAt, leadStatusLabels } from "../../../shared/leads";
import { LabelT, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { showToast } from "../../components/shared/toast";
import { EventStatusName } from "../../components/ui/status-pill";
import { eventsApi } from "../../services/core";
import { useLeadMove } from "../leads/lead-move";
import { confirmCancelEvent } from "./record-confirm";

// A person changing an event's status, the same way wherever it is picked (the
// event page, its Operations page, the Events tables). Canceled asks first: an
// event whose lead isn't Lost yet moves that lead to Lost with it, so it asks
// for the reason; any other event asks only about itself. Pending and Confirmed
// ask what the same move of the event's lead to Closing or Closed asks
// (lead-move.tsx). The two change in one save, or neither does. Bringing a
// canceled event back leaves its lead where it is, and a message says so. In a table, an event whose new status the table
// doesn't list leaves it, and the message says what changed.

// Whether canceling the event moves a lead to Lost. The lead is read fresh: it
// may have moved since the page loaded, and a table's rows don't carry it.
async function losesLead(event: FlowEvent) {
  if (event.internal || !event.leadId) return false;
  const { lead } = await eventsApi.get(event.id);
  return Boolean(lead && lead.status !== "lost");
}

export function useEventStatusChange({ onSaved, onError, listed }: {
  // The event as the change left it.
  onSaved: (event: FlowEvent) => void;
  onError: (message: string) => void;
  // The statuses the table lists; left out on the event's own pages.
  listed?: readonly EventStatus[];
}): {
  change: (event: FlowEvent, status: EventStatus) => Promise<void>;
  // The question a change is waiting on; render it once on the screen.
  dialog: ReactNode;
} {
  const { can } = usePermissions();
  const moves = useLeadMove(onError);
  const change = async (event: FlowEvent, status: EventStatus) => {
    onError("");
    try {
      const reason = status === "canceled" ? await confirmCancelEvent(await losesLead(event)) : "";
      if (reason === null) return;
      await moves.moveEvent(event, status, async (answers) => {
        const saved = await eventsApi.setStatus(event.id, { status, reason, ...answers });
        announce(event, saved, listed, can("leads.read"));
        onSaved(saved);
      });
    } catch (cause) {
      onError((cause as Error).message);
    }
  };
  return { change, dialog: moves.dialog };
}

function announce(before: FlowEvent, saved: FlowEvent, listed: readonly EventStatus[] | undefined, opensLead: boolean) {
  const left = Boolean(listed && !listed.includes(saved.status));
  const lead = before.status === "canceled" && !saved.internal && saved.lead && !hasEventAt(saved.lead.status) ? saved.lead : null;
  if (!left && !lead) return;
  const gone = <T id="events.status-change.left-list">It left this list.</T>;
  const still = lead && <T id="events.status-change.lead-still" values={{
    status: <LabelT id="labels.pipeline-status" value={lead.status}>{leadStatusLabels[lead.status]}</LabelT>,
  }}>{"Its lead is still {status}."}</T>;
  showToast({
    lead: <T id="events.status-change.now" values={{ name: saved.title, status: <EventStatusName status={saved.status} /> }}>{"{name} is now {status}"}</T>,
    text: <>{left && gone}{left && still && " "}{still}</>,
    ...(lead && opensLead && { href: `/leads/${lead.id}` }),
  });
}

