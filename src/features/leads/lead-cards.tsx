import { fieldAvailable } from "../../../shared/field-availability";
import { canReadField } from "../../../shared/fields";
import { formatCents } from "../../../shared/payments";
import { Allowed, usePermissions } from "../../app/permissions";
import { useState, type ReactNode } from "react";
import { useNavigate } from "../../app/use-navigate";
import {
  BUDGET_MAX,
  leadDuplicateReasonLabels,
  leadEventTypeOptions,
  leadOpens,
  type Lead,
  type LostDetails,
} from "../../../shared/leads";
import { leadsApi } from "../../services/leads";
import { useBusinessSettings } from "../../services/settings";
import type { PageEdit } from "../../components/shared/page-edit";
import { Button, Section, InfoItem, RecordBubble } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { ListSelect, useArchivedMarks } from "../common/list-fields";
import { notSet } from "../common/record-facts";
import { SummaryLine } from "./lead-inbox";
import type { LeadDraft } from "./lead-edit";
import { CompetitorBox, LostBudgetBox } from "./lost-details";
import { RecordWarnings } from "../events/record-warnings";
import { T, LabelT } from "../../app/copy";
import "./leads.css";

// The lead page's cards: Details (what the person asked for and, on a lost
// lead, what is known of the loss), possible
// duplicates (with Merge) and its source payload. The status is the page's status.

// The lead cards, for a page to place in its grid. Null until the lead has
// loaded; a card with nothing to show (no duplicates, no source payload) is
// null. The cards have no Edit button of their own; the page's Edit turns the
// fields of Details into boxes. warnings is the lead's warning badge, for beside
// the page title. assign saves the lead's salespeople at once.
export type LeadCards = {
  duplicates: ReactNode | null;
  details: ReactNode;
  payload: ReactNode | null;
  warnings: ReactNode | null;
  // A failed assignment or merge.
  error: string;
  assign: (ids: string[]) => void;
  assigning: boolean;
};
export function useLeadCards(l: Lead | undefined, { onSaved, reload, edit, eventLocked }: {
  // The lead as a save, a merge or an assignment left it.
  onSaved: (lead: Lead) => void;
  // Something about the lead changed without an answer to show (a dismissed duplicate).
  reload: () => void;
  edit: PageEdit<LeadDraft>;
  // The lead has an event with the same details, which this person can't change.
  eventLocked: boolean;
}): LeadCards | null {
  const navigate = useNavigate();
  const eventTypeList = useBusinessSettings().lists.event_type;
  const marked = useArchivedMarks("lost_reason");
  const { actor } = usePermissions();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  if (!l) return null;
  const { draft, editing, set } = edit;
  const editsShared = editing && !eventLocked;
  // A budget the viewer may not see comes back empty (null): it isn't shown.
  const budgetHidden = (l.budget as string | null) === null;
  // What was entered about a lost lead's loss.
  const showsLost = (key: keyof LostDetails) => actor !== null && canReadField(actor, "leads", key, l);
  const assign = (ids: string[]) => {
    setAssigning(true);
    setError("");
    void leadsApi.assign(l.id, ids).then(onSaved, (cause: Error) => setError(cause.message)).finally(() => setAssigning(false));
  };
  // Fields the Admin made unavailable for leads don't show and have no input.
  const avail = (key: string) => fieldAvailable("leads", key);
  const eventTypes = leadEventTypeOptions(eventTypeList, draft?.eventType ?? l.eventType);
  // A merge keeps one record: when it isn't this one, it opens.
  const resolve = async (run: () => Promise<Lead | null>) => {
    setBusy(true);
    setError("");
    try {
      const kept = await run();
      if (kept && kept.id !== l.id) navigate(leadOpens(kept));
      else if (kept) onSaved(kept);
      else reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const duplicates = l.duplicates ?? [];
  return {
      warnings: <RecordWarnings lead={l} onChanged={onSaved} />,
      error, assign, assigning,
      duplicates: duplicates.length === 0 ? null : (
          <Section title={<T id="lead-detail.lead-detail.possible-duplicates">Possible Duplicates</T>}>
            <ul className="duplicate-list">
              {duplicates.map((match) => (
                <li key={match.duplicateId} className="duplicate-pair">
                  <p>
                    <strong><LabelT id="labels.lead-duplicate-reason" value={match.reason}>{leadDuplicateReasonLabels[match.reason]}</LabelT></strong>
                  </p>
                  {match.lead ? (
                    <p>
                      <RecordBubble kind="lead" id={match.lead.id}>
                        {match.lead.name || <T id="lead-detail.lead-detail.unnamed-lead">Unnamed lead</T>}
                      </RecordBubble>{" "}
                      <small><SummaryLine lead={match.lead} /></small>
                    </p>
                  ) : (
                    match.client && (
                      <p>
                        <T id="lead-detail.lead-detail.client">{"Client "}</T>
                        <RecordBubble kind="client" id={match.client.id}>{match.client.name}</RecordBubble>
                      </p>
                    )
                  )}
                  <div className="page-actions">
                    {match.lead && (
                      <Allowed action="leads.merge">
                        <Button variant="outline" disabled={busy} onClick={() => void resolve(() => leadsApi.merge(match.duplicateId, l.id))}>
                          <T id="lead-detail.lead-detail.merge-into-this-lead">Merge Into This Lead</T>
                        </Button>
                      </Allowed>
                    )}
                    {match.client && !l.convertedClientId && (
                      <Allowed action="leads.merge">
                        <Button variant="outline" disabled={busy} onClick={() => void resolve(() => leadsApi.linkClient(match.duplicateId))}>
                          <T id="lead-detail.lead-detail.link-client">Link Client</T>
                        </Button>
                      </Allowed>
                    )}
                    <Allowed action="leads.merge">
                      <Button variant="ghost" disabled={busy} onClick={() => void resolve(() => leadsApi.dismiss(match.duplicateId))}>
                        <T id="lead-detail.lead-detail.not-a-duplicate">Not a Duplicate</T>
                      </Button>
                    </Allowed>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
      ),
      details: (
        <Section title={<T id="lead-detail.details.title">Details</T>} editing={editing}>
          <div className="info-grid lead-details-grid">
            {avail("guestCount") && <InfoItem label={<T id="lead-detail.details.guests">Guests</T>} editing={editsShared}
              input={<input aria-label="Guests" type="number" min={0} value={draft?.guestCount ?? ""} onChange={(event) => set("guestCount", event.target.value)} />}>
              {l.guestCount ?? notSet}</InfoItem>}
            {avail("budget") && !budgetHidden && <InfoItem label={<T id="lead-detail.details.budget">Budget</T>} editing={editing}
              input={<input aria-label="Budget" maxLength={BUDGET_MAX} value={draft?.budget ?? ""} onChange={(event) => set("budget", event.target.value)} />}>{l.budget || notSet}</InfoItem>}
            {/* Picked from the Event types list only; nothing is typed. */}
            {avail("eventType") && <InfoItem label={<T id="lead-detail.details.event-type">Event Type</T>} editing={editsShared}
              input={<Dropdown aria-label="Event Type" variant="field" value={draft?.eventType ?? ""}
                options={[{ value: "", label: <T id="lead-detail.details.event-type-none">Not set</T>, text: "Not set" },
                  ...eventTypes.map((type) => ({ value: type, label: type, text: type }))]}
                onValueChange={(value) => set("eventType", value)} />}>{l.eventType || notSet}</InfoItem>}
            {/* The event's Food service style; the event's own once there is one. */}
            {avail("foodServiceStyle") && <InfoItem label={<T id="lead-detail.details.service-style">Service Style</T>} editing={editsShared}
              input={<ListSelect label="Service Style" list="food_service_style" value={draft?.foodServiceStyle ?? ""} onChange={(value) => set("foodServiceStyle", value)} />}>
              {l.foodServiceStyle || notSet}</InfoItem>}
            {avail("message") && <InfoItem wide label={<T id="lead-detail.details.client-notes">Client Notes</T>} editing={editing}
              input={<textarea aria-label="Client Notes" rows={4} value={draft?.message ?? ""} onChange={(event) => set("message", event.target.value)} />}>
              {l.message ? <span className="lead-client-notes">{l.message}</span> : notSet}</InfoItem>}
          </div>
          {l.status === "lost" && <div className="info-grid lead-lost-grid">
            {showsLost("lostCategory") && <InfoItem label={<T id="lead-detail.details.lost-reason">Lost Reason</T>} editing={editing}
              input={<ListSelect label="Lost Reason" list="lost_reason" value={draft?.lostCategory ?? ""} onChange={(value) => set("lostCategory", value)} />}>
              {l.lostCategory ? marked(l.lostCategory) : notSet}</InfoItem>}
            {showsLost("lostCompetitor") && <InfoItem label={<T id="lead-detail.details.competitor">Competitor</T>} editing={editing}
              input={<CompetitorBox value={draft?.lostCompetitor ?? ""} onChange={(value) => set("lostCompetitor", value)} />}>
              {l.lostCompetitor || notSet}</InfoItem>}
            {showsLost("lostBudgetCents") && <InfoItem label={<T id="lead-detail.details.lost-budget">Budget When Lost</T>} editing={editing}
              input={<LostBudgetBox aria-label="Budget When Lost" value={draft?.lostBudget ?? ""} onChange={(value) => set("lostBudget", value)} {...edit.field("lostBudget")} />}>
              {typeof l.lostBudgetCents === "number" ? formatCents(l.lostBudgetCents) : notSet}</InfoItem>}
            {showsLost("lostReason") && <InfoItem wide label={<T id="lead-detail.details.lost-note">Lost Note</T>} editing={editing}
              input={<textarea aria-label="Lost Note" rows={3} maxLength={1000} value={draft?.lostReason ?? ""} onChange={(event) => set("lostReason", event.target.value)} />}>
              {l.lostReason ? <span className="lead-client-notes">{l.lostReason}</span> : notSet}</InfoItem>}
          </div>}
        </Section>
      ),
      payload: l.rawPayload === null || l.rawPayload === undefined ? null : (
          <Section title={<T id="lead-detail.lead-detail.raw-payload">Source Payload</T>}>
            <pre className="muted">{JSON.stringify(l.rawPayload, null, 2)}</pre>
          </Section>
      ),
  };
}
