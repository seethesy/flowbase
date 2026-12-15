import { forwardRef, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TriangleAlert } from "lucide-react";
import {
  assignedElsewhereMessage,
  leadWarningLabels,
  needsReviewCauseLabels,
  type Lead,
  type LeadWarning,
  type NeedsReviewCause,
} from "../../../shared/leads";
import { FloatingPopover } from "../../app/live-edit/floating-popover";
import { Allowed } from "../../app/permissions";
import { T, LabelT, Plural } from "../../app/copy";
import { Button, ErrorText, RecordBubble } from "../../components/shared";
import { leadsApi } from "../../services/leads";
import { businessDate } from "../leads/lead-shared";
import "../leads/leads.css";

// A record's warnings. A small amber triangle right of
// the Status dropdown (or pill) on the event and Operations pages. Hovering or
// focusing it lists each warning and its causes; clicking it opens the list
// with links and a Dismiss button for whoever may edit the lead. A dismissal is
// for everyone and goes in the record's history.
export function RecordWarnings({ lead, onChanged }: { lead: Lead; onChanged: (lead: Lead) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const anchor = useRef<HTMLButtonElement>(null);
  const warnings = lead.warnings ?? [];
  if (!warnings.length) return null;
  const dismiss = async (warning: LeadWarning) => {
    setBusy(true);
    setError("");
    try {
      const next = await leadsApi.dismissWarning(lead.id, warning.kind);
      onChanged(next);
      if (!next.warnings?.length) setOpen(false);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="record-warnings">
      <WarningTriangle ref={anchor} warnings={warnings} lead={lead} expanded={open} onClick={() => setOpen((current) => !current)}
        footer={<T id="events.record-warnings.click-for-details">Click for details or to dismiss.</T>} />
      {open && (
        <FloatingPopover className="record-warnings-popover" label="Warnings" onClose={() => setOpen(false)}>
          <ul className="record-warnings-list">
            {warnings.map((warning) => (
              <li key={warning.kind}>
                <strong><LabelT id="labels.lead-warning" value={warning.kind}>{leadWarningLabels[warning.kind]}</LabelT></strong>
                <ul>
                  {warning.causes.map((cause) => <li key={cause}><Cause lead={lead} warning={warning} cause={cause} /></li>)}
                </ul>
                <Allowed action="leads.update">
                  <Button variant="outline" disabled={busy} onClick={() => void dismiss(warning)}>
                    <T id="events.record-warnings.dismiss">Dismiss</T>
                  </Button>
                </Allowed>
              </li>
            ))}
          </ul>
          <ErrorText message={error} />
        </FloatingPopover>
      )}
    </span>
  );
}

// The warning triangle's accessible name: the one warning's label, or "2 warnings".
export const warningsName = (warnings: readonly LeadWarning[]) =>
  warnings.length === 1 ? leadWarningLabels[warnings[0].kind] : `${warnings.length} warnings`;

// The warning triangle, the same in the Leads, Pipeline and
// Dashboard rows and beside a record's status. Hover or keyboard focus shows
// each warning and its causes in plain words; the tip is drawn on the page's
// top layer so a table's scroll box never cuts it. With onClick it is a button
// (the record page opens the list); in a table it only shows the tip, and a
// click opens the record as the rest of the row does.
type TriangleProps = {
  warnings: readonly LeadWarning[];
  // The record's detail (duplicates by name); a table row has only the warnings.
  lead?: Lead;
  footer?: ReactNode;
  onClick?: () => void;
  expanded?: boolean;
};
export const WarningTriangle = forwardRef<HTMLButtonElement, TriangleProps>(function WarningTriangle(
  { warnings, lead, footer, onClick, expanded },
  ref,
) {
  const id = useId();
  const [tip, setTip] = useState<{ top: number; left: number } | null>(null);
  if (!warnings.length) return null;
  const show = (event: { currentTarget: HTMLElement }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setTip({ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 300)) });
  };
  const hide = () => setTip(null);
  const name = warningsName(warnings);
  const handlers = { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide, "aria-describedby": tip ? id : undefined };
  const glyph = <TriangleAlert size={14} aria-hidden />;
  return (
    <>
      {onClick ? (
        <button ref={ref} type="button" className="warning-triangle" aria-label={name} aria-haspopup="dialog" aria-expanded={expanded}
          onClick={() => { hide(); onClick(); }} {...handlers}>{glyph}</button>
      ) : (
        <span className="warning-triangle" tabIndex={0} role="img" aria-label={name} {...handlers}>{glyph}</span>
      )}
      {tip && !expanded && createPortal(
        <div id={id} role="tooltip" className="warning-triangle-tip" style={{ top: tip.top, left: tip.left }}>
          {warnings.map((warning) => (
            <div key={warning.kind} className="warning-triangle-tip__warning">
              <strong><LabelT id="labels.lead-warning" value={warning.kind}>{leadWarningLabels[warning.kind]}</LabelT></strong>
              <ul>{warningCauses(warning, lead).map((cause, index) => <li key={index}>{cause}</li>)}</ul>
            </div>
          ))}
          {footer && <p className="warning-triangle-tip__footer">{footer}</p>}
        </div>,
        document.body,
      )}
    </>
  );
});

// Each cause in plain words. A duplicate names the other record when the
// record's detail is loaded; a table row counts them ("1 other record").
function warningCauses(warning: LeadWarning, lead?: Lead): ReactNode[] {
  if (warning.kind === "needs_review")
    return warning.causes.map((cause) => <LabelT id="labels.needs-review-cause" value={cause}>{needsReviewCauseLabels[cause as NeedsReviewCause] ?? cause}</LabelT>);
  if (lead?.duplicates) {
    const named = warning.causes.map((cause) => lead.duplicates?.find((duplicate) => duplicate.duplicateId === cause))
      .flatMap((match) => match?.lead ? [match.lead.name ? `${match.lead.name} (${businessDate(match.lead.receivedAt)})` : ""] : match?.client ? [match.client.name] : [])
      .filter(Boolean);
    if (named.length === warning.causes.length) return named;
  }
  return [<Plural id="events.record-warnings.other-records" count={warning.causes.length} one="{count} other record" other="{count} other records" />];
}

// What prompted one cause, in plain words.
function Cause({ lead, warning, cause }: { lead: Lead; warning: LeadWarning; cause: string }) {
  if (warning.kind === "needs_review")
    return <LabelT id="labels.needs-review-cause" value={cause}>{needsReviewCauseLabels[cause as NeedsReviewCause] ?? cause}</LabelT>;
  const match = lead.duplicates?.find((duplicate) => duplicate.duplicateId === cause);
  if (match?.lead)
    return (
      <T id="events.record-warnings.looks-like-the-lead-from" values={{
        name: <RecordBubble kind="lead" id={match.lead.id} to={`/events/${match.lead.id}`}>{match.lead.name || <T id="lead-detail.lead-detail.unnamed-lead">Unnamed lead</T>}</RecordBubble>,
        received: businessDate(match.lead.receivedAt),
      }}>{"Looks like the lead from {name} received {received}"}</T>
    );
  if (match?.client)
    return (
      <T id="events.record-warnings.looks-like-client" values={{
        name: <RecordBubble kind="client" id={match.client.id}>{match.client.name}</RecordBubble>,
      }}>{"Looks like the client {name}"}</T>
    );
  // A match on a record this person can't see.
  return <>{lead.assignedElsewhere ? assignedElsewhereMessage : <T id="events.record-warnings.a-record-you-cant-see">Looks like a record you can't open.</T>}</>;
}
