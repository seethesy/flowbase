import { fieldAvailable } from "../../../shared/field-availability";
import { Allowed, usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  BUDGET_MAX,
  defaultLeadSources,
  isOpenLeadStatus,
  leadDuplicateReasonLabels,
  leadEventTypeOptions,
  leadOpens,
  type Lead,
} from "../../../shared/leads";
import { allPages, venuesApi } from "../../services/core";
import { leadsApi } from "../../services/leads";
import { useBusinessSettings } from "../../services/settings";
import { TimeInput } from "../../components/shared/time-input";
import { Button, Section, InfoItem, FormField, RecordBubble } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { ListSelect, useListLabels } from "../common/list-fields";
import { notSet } from "../common/record-facts";
import { SummaryLine } from "./lead-inbox";
import { leadChanges, leadDraft, type LeadDraft } from "./lead-edit";
import { SalespeoplePicker } from "../events/event-salesperson";
import { RecordWarnings } from "../events/record-warnings";
import { T, LabelT } from "../../app/copy";
import "./leads.css";

// The lead page's cards: Details (what the person asked for), possible
// duplicates (with Merge) and its source payload; and, while editing, the
// inputs for what At a glance shows. The status is the page's status.

// The lead cards, for a page to place in its grid. Null until the lead has
// loaded; a card with nothing to show (no duplicates, no source payload) is
// null. The cards have no Edit button of their own; the page's Edit
// (pageEditing) turns their fields into inputs, and the page's Save calls
// edit.save. warnings is the lead's warning badge, for beside the page title.
// glanceInputs takes At a glance's place while editing, else null; assign saves
// the lead's salespeople at once.
export type LeadCards = {
  duplicates: ReactNode | null;
  details: ReactNode;
  glanceInputs: ReactNode | null;
  payload: ReactNode | null;
  warnings: ReactNode | null;
  // A failed save, assignment or merge.
  error: string;
  assign: (ids: string[]) => void;
  assigning: boolean;
  // The page's draft while editing (its title is the lead's Event Name).
  draft: LeadDraft | null;
  set: <K extends keyof LeadDraft>(key: K, value: LeadDraft[K]) => void;
  edit: { dirty: boolean; save: () => Promise<void> };
};
export function useLeadCards(l: Lead | undefined, { onSaved, reload, pageEditing = false }: {
  // The lead as a save, a merge or an assignment left it.
  onSaved: (lead: Lead) => void;
  // Something about the lead changed without an answer to show (a dismissed duplicate).
  reload: () => void;
  pageEditing?: boolean;
}): LeadCards | null {
  const permissions = usePermissions();
  const navigate = useNavigate();
  const eventTypeList = useBusinessSettings().lists.event_type;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [draft, setDraft] = useState<LeadDraft | null>(null);
  const listedSources = useListLabels("lead_source");
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), {
    reference: true,
    enabled: draft !== null && permissions.can("venues.read"),
  });
  const canUpdate = permissions.can("leads.update");
  // The page's Edit opens and closes the lead's draft.
  const wantDraft = pageEditing && canUpdate && Boolean(l);
  const [draftOpen, setDraftOpen] = useState(false);
  if (draftOpen !== wantDraft) {
    setDraftOpen(wantDraft);
    setDraft(wantDraft && l ? leadDraft(l) : null);
    setError("");
  }
  if (!l) return null;
  const editing = draft !== null;
  const original = leadDraft(l);
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(original);
  const set = <K extends keyof LeadDraft>(key: K, value: LeadDraft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  const field = (key: "name" | "email" | "phone" | "location", label: string, type = "text") => (
    <input aria-label={label} type={type} value={draft?.[key] ?? ""} onChange={(event) => set(key, event.target.value)} />
  );
  // Contact details the viewer may not see come back empty (null): not editable.
  const contactHidden = (l.email as string | null) === null || (l.phone as string | null) === null;
  const saved = onSaved;
  const budgetHidden = (l.budget as string | null) === null;
  const assigns = permissions.can("leads.assign") && isOpenLeadStatus(l.status) && !l.archivedAt;
  const assign = (ids: string[]) => {
    setAssigning(true);
    setError("");
    void leadsApi.assign(l.id, ids).then(saved, (cause: Error) => setError(cause.message)).finally(() => setAssigning(false));
  };
  // Fields the Admin made unavailable for leads don't show and have no input.
  const avail = (key: string) => fieldAvailable("leads", key);
  const sources = [...new Set([...(listedSources.length ? listedSources : defaultLeadSources), l.source, ...(draft ? [draft.source] : [])])];
  const eventTypes = leadEventTypeOptions(eventTypeList, draft?.eventType ?? l.eventType);
  // Saves what changed; the page's Save calls it and leaves Edit only when it
  // succeeds (a failure shows here and is thrown back to the page).
  const saveEditing = async () => {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const changes = leadChanges(original, draft);
      if (Object.keys(changes).length) saved(await leadsApi.update(l.id, changes));
    } catch (cause) {
      setError((cause as Error).message);
      throw cause;
    } finally {
      setBusy(false);
    }
  };
  // A merge keeps one record: when it isn't this one, it opens.
  const resolve = async (run: () => Promise<Lead | null>) => {
    setBusy(true);
    setError("");
    try {
      const kept = await run();
      if (kept && kept.id !== l.id) navigate(leadOpens(kept));
      else if (kept) saved(kept);
      else reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const duplicates = l.duplicates ?? [];
  return {
      warnings: <RecordWarnings lead={l} onChanged={saved} />,
      edit: { dirty, save: saveEditing },
      error, assign, assigning, draft, set,
      duplicates: duplicates.length === 0 ? null : (
          <Section title={<T id="lead-detail.lead-detail.possible-duplicates">Possible duplicates</T>}>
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
                          <T id="lead-detail.lead-detail.merge-into-this-lead">Merge into this lead</T>
                        </Button>
                      </Allowed>
                    )}
                    {match.client && !l.convertedClientId && (
                      <Allowed action="leads.merge">
                        <Button variant="outline" disabled={busy} onClick={() => void resolve(() => leadsApi.linkClient(match.duplicateId))}>
                          <T id="lead-detail.lead-detail.link-client">Link client</T>
                        </Button>
                      </Allowed>
                    )}
                    <Allowed action="leads.merge">
                      <Button variant="ghost" disabled={busy} onClick={() => void resolve(() => leadsApi.dismiss(match.duplicateId))}>
                        <T id="lead-detail.lead-detail.not-a-duplicate">Not a duplicate</T>
                      </Button>
                    </Allowed>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
      ),
      glanceInputs: !editing ? null : (
        <Section title={<T id="lead-detail.glance-edit.title">Client, Date, Venue and Source</T>}>
          <div className="info-grid">
            <InfoItem label={<T id="lead-detail.glance-edit.name">Client Name</T>} editing input={field("name", "Client Name")}>{l.name || notSet}</InfoItem>
            {avail("phone") && !contactHidden && <InfoItem label={<T id="lead-detail.glance-edit.phone">Phone</T>} editing input={field("phone", "Phone", "tel")}>{l.phone}</InfoItem>}
            {avail("email") && !contactHidden && <InfoItem label={<T id="lead-detail.glance-edit.email">Email</T>} editing input={field("email", "Email", "email")}>{l.email}</InfoItem>}
            {avail("eventDate") && <InfoItem label={<T id="lead-detail.glance-edit.date">Date</T>} editing
              input={<input aria-label="Date" type="date" value={draft.eventDate} onChange={(event) => set("eventDate", event.target.value)} />}>{l.eventDate}</InfoItem>}
            <InfoItem label={<T id="lead-detail.glance-edit.start-time">Start Time</T>} editing
              input={<TimeInput aria-label="Start Time" value={draft.eventTime} onChange={(event) => set("eventTime", event.target.value)} />}>{l.eventTime}</InfoItem>
            <InfoItem label={<T id="lead-detail.glance-edit.end-time">End Time</T>} editing
              input={<TimeInput aria-label="End Time" value={draft.eventEndTime} onChange={(event) => set("eventEndTime", event.target.value)} />}>{l.eventEndTime}</InfoItem>
            {permissions.can("venues.read") && <InfoItem label={<T id="lead-detail.glance-edit.venue">Venue</T>} editing
              input={<Dropdown aria-label="Venue" variant="field" searchable value={draft.venueId}
                options={[{ value: "", label: <T id="lead-detail.glance-edit.no-venue">No venue (use an address)</T>, text: "No venue" },
                  ...(venues.data ?? []).map((venue) => ({ value: venue.id, label: venue.name, text: venue.name }))]}
                onValueChange={(value) => set("venueId", value)} />}>{l.venueId}</InfoItem>}
            {avail("location") && <InfoItem label={<T id="lead-detail.glance-edit.address">Address</T>} editing input={field("location", "Address")}>{l.location}</InfoItem>}
            {avail("source") && <InfoItem label={<T id="lead-detail.glance-edit.source">Source</T>} editing
              input={<Dropdown aria-label="Source" variant="field" value={draft.source}
                options={sources.map((value) => ({ value, label: value }))} onValueChange={(value) => set("source", value)} />}>{l.source}</InfoItem>}
            <InfoItem label={<T id="lead-detail.glance-edit.source-link">Source Link</T>} editing
              input={<input aria-label="Source Link" type="url" value={draft.sourceLeadUrl} onChange={(event) => set("sourceLeadUrl", event.target.value)} />}>{l.sourceLeadUrl}</InfoItem>
          </div>
          {l.clientId && <p className="muted"><T id="lead-detail.glance-edit.client-record">This lead has a client record: At a glance shows the phone and email from that record, not the ones here.</T></p>}
          {assigns && (
            <FormField label={<T id="lead-detail.glance-edit.salespeople">Salespeople, saved as you change them</T>}>
              <SalespeoplePicker value={(l.salespeople ?? []).map((person) => person.id)} disabled={assigning} onChange={assign} />
            </FormField>
          )}
        </Section>
      ),
      details: (
        <Section title={<T id="lead-detail.details.title">Details</T>}>
          <div className="info-grid lead-details-grid">
            {avail("guestCount") && <InfoItem label={<T id="lead-detail.details.guests">Guests</T>} editing={editing}
              input={<input aria-label="Guests" type="number" min={0} value={draft?.guestCount ?? ""} onChange={(event) => set("guestCount", event.target.value)} />}>
              {l.guestCount ?? notSet}</InfoItem>}
            {avail("budget") && !budgetHidden && <InfoItem label={<T id="lead-detail.details.budget">Budget</T>} editing={editing}
              input={<input aria-label="Budget" maxLength={BUDGET_MAX} value={draft?.budget ?? ""} onChange={(event) => set("budget", event.target.value)} />}>{l.budget || notSet}</InfoItem>}
            {/* Picked from the Event types list only; nothing is typed. */}
            {avail("eventType") && <InfoItem label={<T id="lead-detail.details.event-type">Event Type</T>} editing={editing}
              input={<Dropdown aria-label="Event Type" variant="field" value={draft?.eventType ?? ""}
                options={[{ value: "", label: <T id="lead-detail.details.event-type-none">Not set</T>, text: "Not set" },
                  ...eventTypes.map((type) => ({ value: type, label: type, text: type }))]}
                onValueChange={(value) => set("eventType", value)} />}>{l.eventType || notSet}</InfoItem>}
            {/* The event's Food service style; the event's own once there is one. */}
            {avail("foodServiceStyle") && <InfoItem label={<T id="lead-detail.details.service-style">Service Style</T>} editing={editing}
              input={<ListSelect label="Service Style" list="food_service_style" value={draft?.foodServiceStyle ?? ""} onChange={(value) => set("foodServiceStyle", value)} />}>
              {l.foodServiceStyle || notSet}</InfoItem>}
            {avail("message") && <InfoItem wide label={<T id="lead-detail.details.client-notes">Client Notes</T>} editing={editing}
              input={<textarea aria-label="Client Notes" rows={4} value={draft?.message ?? ""} onChange={(event) => set("message", event.target.value)} />}>
              {l.message ? <span className="lead-client-notes">{l.message}</span> : notSet}</InfoItem>}
          </div>
        </Section>
      ),
      payload: l.rawPayload === null || l.rawPayload === undefined ? null : (
          <Section title={<T id="lead-detail.lead-detail.raw-payload">Source payload</T>}>
            <pre className="muted">{JSON.stringify(l.rawPayload, null, 2)}</pre>
          </Section>
      ),
  };
}
