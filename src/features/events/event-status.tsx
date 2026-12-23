import { useState } from "react";
import { Link } from "react-router-dom";
import { eventStatuses, eventStatusSchema, type FlowEvent } from "../../../shared/core-records";
import { formatCents } from "../../../shared/payments";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { ErrorText } from "../../components/shared";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { useEventStatusChange } from "./event-status-change";
import { InternalTag } from "./internal-event";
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
// page. Admin and the event's salesperson pick any of the four statuses, on an
// internal event too; everyone else sees the pill. Pending and Confirmed move
// the event's lead with them and ask what the lead's own status change asks,
// and Canceled asks first, as the lead moves to Lost (event-status-change.tsx).
// A Canceled event with a lead says why, with Open lead.
export function EventStatusBand({ event: e, canChangeStatus, internal = Boolean(e.internal), onSaved }: {
  event: FlowEvent;
  canChangeStatus: boolean;
  // Shows the Internal tag (the event page's Edit shows the type being picked).
  internal?: boolean;
  onSaved: (event: FlowEvent) => void;
}) {
  const [error, setError] = useState("");
  const { can } = usePermissions();
  const moves = useEventStatusChange({ onSaved, onError: setError });
  const canceledWithLead = e.status === "canceled" && !e.internal && Boolean(e.leadId);
  return (
    <div className="record-summary"><div>
      <div className="record-heading-meta">
        {canChangeStatus ? (
          <StatusSelect
            label="Event status"
            value={e.status}
            options={eventStatuses}
            onChange={(value) => void moves.change(e, eventStatusSchema.parse(value))}
          />
        ) : (
          <StatusPill status={e.status} />
        )}
        <BalanceDuePill event={e} />
        {internal && <InternalTag />}
        {e.archivedAt && <span className="badge error"><T id="events.event-detail.archived">Archived</T></span>}
      </div>
      {canceledWithLead && (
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
