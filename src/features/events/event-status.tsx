import { useState } from "react";
import { Link } from "react-router-dom";
import { eventStatusSchema, type FlowEvent } from "../../../shared/core-records";
import { formatCents } from "../../../shared/payments";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { ErrorText } from "../../components/shared";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { eventsApi } from "../../services/core";
import { useLeadMove } from "../leads/lead-move";
import { askStatusReason, InternalTag, statusOptionsFor } from "./internal-event";
import "./event-status.css";

// A Finished event the client still owes money on, beside its status. It goes
// once the final payment is recorded.
export function BalanceDuePill({ event }: { event: FlowEvent }) {
  if (event.status !== "finished" || !event.balanceDueCents) return null;
  return <span className="badge warning balance-due">
    <T id="events.event-status.balance-due" values={{ amount: formatCents(event.balanceDueCents) }}>{"Balance due {amount}"}</T>
  </span>;
}

// The status beside an event's name, on the event page and its Operations
// page. Admin and the event's salesperson pick it; everyone else sees the
// pill. A client event offers Pending, Preparation and Finished (Pending only
// with a lead: Pending and Preparation move the lead with them, and ask what
// the lead's own status change asks); an internal
// event offers Scheduled, Done and Canceled. A Canceled client event shows the
// pill and why, with Open lead and no picker: its lead brings it back.
export function EventStatusBand({ event: e, canChangeStatus, internal = Boolean(e.internal), onSaved }: {
  event: FlowEvent;
  canChangeStatus: boolean;
  // Shows the Internal tag (the event page's Edit shows the type being picked).
  internal?: boolean;
  onSaved: (event: FlowEvent) => void;
}) {
  const [error, setError] = useState("");
  const { can } = usePermissions();
  const moves = useLeadMove(setError);
  // Canceled by its lead: only the lead changes that.
  const canceledByLead = e.status === "canceled" && !e.internal && Boolean(e.leadId);
  return (
    <div className="record-summary"><div>
      <div className="record-heading-meta">
        {canChangeStatus && !canceledByLead ? (
          <StatusSelect
            label="Event status"
            value={e.status}
            internal={Boolean(e.internal)}
            options={statusOptionsFor(e)}
            onChange={async (value) => {
              setError("");
              const status = eventStatusSchema.parse(value);
              // An internal event's Canceled asks to confirm first.
              const reason = await askStatusReason(e, status);
              if (reason === null) return;
              await moves.moveEvent(e, status, async (answers) => onSaved(await eventsApi.setStatus(e.id, { status, reason, ...answers })));
            }}
          />
        ) : (
          <StatusPill status={e.status} internal={Boolean(e.internal)} />
        )}
        <BalanceDuePill event={e} />
        {internal && <InternalTag />}
        {e.archivedAt && <span className="badge error"><T id="events.event-detail.archived">Archived</T></span>}
      </div>
      {canceledByLead && (
        <p className="event-canceled-note" role="note">
          <T id="events.event-status.canceled-note">Its lead moved back or was lost</T>
          {can("leads.read") && <>{" · "}<Link to={`/leads/${e.leadId}`}><T id="events.event-status.open-lead">Open lead</T></Link></>}
        </p>
      )}
      <ErrorText message={error} />
      {moves.dialog}
    </div></div>
  );
}
