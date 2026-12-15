import { fieldAvailable } from "../../../shared/field-availability";
import { Allowed, usePermissions } from "../../app/permissions";
import { DateTimeInput } from "../../components/shared/time-input";
import { formatPhone } from "../../../shared/phone";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { TriangleAlert } from "lucide-react";
import {
  assignedElsewhereMessage,
  BUDGET_MAX,
  defaultLeadSources,
  socialLeadSources,
  leadChannelLabels,
  leadChannelSchema,
  leadDuplicateReasonLabels,
  type Lead,
  type LeadChannel,
  type LeadUpdateInput,
} from "../../../shared/leads";
import { businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { leadsApi } from "../../services/leads";
import { useResource } from "../../app/useResource";
import { handleLabel } from "../../../shared/influencers";
import { Button, Section, InfoItem, ErrorText, FormField, RecordBubble } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { useListLabels } from "../common/list-fields";
import { SummaryLine } from "../leads/lead-inbox";
import { businessDate, duration } from "../leads/lead-shared";
import { SalespeopleNames, SalespeoplePicker } from "./event-salesperson";
import { RecordWarnings } from "./record-warnings";
import { EmailButton } from "../common/email-draft";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { T, LabelT } from "../../app/copy";
import type { JSONContent } from "@tiptap/core";
import { RichTextEditor } from "../../components/rich-text/RichTextEditor";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { emptyRichText } from "../../components/rich-text/extensions";
import { LeadSourceBubble, originLabel } from "../leads/lead-source-bubble";
import "../leads/leads.css";

// A lead is an Events record, so what the lead page showed
// lives on the Event page as cards: who inquired, where the inquiry came from,
// possible duplicates (with Merge), the salesperson, the lead's notes and its
// raw source payload. The event's own fields (name, date, guests, location,
// type) are the Event details card; the status is the page's status.

// The lead cards' Edit mode: the lead fields the cards show, as typed. Saved
// together through PUT /api/leads/:id; only what changed is sent.
type LeadDraft = {
  name: string;
  email: string;
  phone: string;
  budget: string;
  message: string;
  source: string;
  // The person's handle on a social source.
  socialHandle: string;
  channel: LeadChannel;
  // "YYYY-MM-DDTHH:mm", New York time.
  received: string;
  sourceLeadId: string;
  sourceLeadUrl: string;
  lostReason: string;
  notes: JSONContent | null;
};
export const leadDraft = (lead: Lead): LeadDraft => {
  const received = utcToBusinessTime(new Date(lead.receivedAt));
  return {
    name: lead.name,
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    budget: lead.budget ?? "",
    message: lead.message,
    source: lead.source,
    socialHandle: lead.socialHandle ?? "",
    channel: lead.channel,
    received: `${received.date}T${received.time}`,
    sourceLeadId: lead.sourceLeadId,
    sourceLeadUrl: lead.sourceLeadUrl,
    lostReason: lead.lostReason,
    notes: lead.notes ?? null,
  };
};
export function leadChanges(before: LeadDraft, after: LeadDraft, status: Lead["status"]): LeadUpdateInput {
  const changed = (key: keyof LeadDraft) => JSON.stringify(before[key]) !== JSON.stringify(after[key]);
  const input: LeadUpdateInput = {};
  for (const key of ["name", "email", "phone", "message", "source", "socialHandle", "sourceLeadId", "sourceLeadUrl"] as const)
    if (changed(key)) input[key] = after[key].trim();
  if (changed("channel")) input.channel = after.channel;
  // Any text, as typed.
  if (changed("budget")) input.budget = after.budget.trim();
  if (changed("received") && after.received) {
    const [date, time] = after.received.split("T");
    input.receivedAt = businessTimeToUtc(date, time).toISOString();
  }
  // A Lost record's reason; moving to Lost takes it with the status.
  if (changed("lostReason") && status === "lost") input.lostReason = after.lostReason.trim();
  if (changed("notes")) input.notes = after.notes;
  return input;
}

// The lead cards, for the Event page to place in its grid. Null for a viewer
// without lead access (the API answers 403 there too); a card with nothing to
// show (no duplicates, no raw payload) is null. The cards have no
// Edit button of their own; the page's Edit (pageEditing) turns their fields
// into inputs too, and the page's Save calls edit.save. warnings is the
// record's warning badge, for beside the page title.
export type LeadCards = {
  duplicates: ReactNode | null;
  contact: ReactNode;
  source: ReactNode;
  assignment: ReactNode;
  notes: ReactNode;
  payload: ReactNode | null;
  warnings: ReactNode | null;
  edit: { dirty: boolean; save: () => Promise<void> };
};
export function useEventLeadCards(eventId: string, version: string, onChanged: () => void, pageEditing = false): LeadCards | null {
  const permissions = usePermissions();
  const allowed = permissions.can("leads.read");
  const navigate = useNavigate();
  // keepPrevious: a reload after a save keeps the cards (and an open draft) up.
  const lead = useResource(["leads", eventId, version], () => leadsApi.get(eventId), { enabled: allowed, keepPrevious: true });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [draft, setDraft] = useState<LeadDraft | null>(null);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notes, setNotes] = useState<JSONContent>(emptyRichText);
  const listedSources = useListLabels("lead_source");
  const canUpdate = permissions.can("leads.update");
  const l = lead.data;
  // The page's Edit opens and closes the lead's draft.
  const wantDraft = pageEditing && canUpdate && Boolean(l && l.id === eventId);
  const [draftOpen, setDraftOpen] = useState(false);
  if (draftOpen !== wantDraft) {
    setDraftOpen(wantDraft);
    setDraft(wantDraft && l ? leadDraft(l) : null);
    setError("");
  }
  if (!allowed || !l || l.id !== eventId) return null;
  const editing = draft !== null;
  const original = leadDraft(l);
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(original);
  const set = <K extends keyof LeadDraft>(key: K, value: LeadDraft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  const field = (key: "name" | "email" | "phone" | "sourceLeadId" | "socialHandle", label: string, type = "text") => (
    <input aria-label={label} type={type} value={draft?.[key] ?? ""} onChange={(event) => set(key, event.target.value)} />
  );
  // Contact details the viewer may not see come back empty (null): not editable.
  const contactHidden = (l.email as string | null) === null || (l.phone as string | null) === null;
  // Fields the Admin made unavailable for Events don't show and have no input.
  const avail = (key: string) => fieldAvailable("leads", key);
  const sources = [...new Set([...(listedSources.length ? listedSources : defaultLeadSources), l.source, ...(draft ? [draft.source] : [])])];
  const saved = (next: Lead) => {
    lead.replace(next);
    onChanged();
  };
  // Saves what changed; the page's Save calls it and leaves Edit only when it
  // succeeds (a failure shows here and is thrown back to the page).
  const saveEditing = async () => {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const changes = leadChanges(original, draft, l.status);
      if (Object.keys(changes).length) saved(await leadsApi.update(l.id, changes));
    } catch (cause) {
      setError((cause as Error).message);
      throw cause;
    } finally {
      setBusy(false);
    }
  };
  // A merge keeps one record: when it isn't this one, its page opens.
  const resolve = async (run: () => Promise<Lead | null>) => {
    setBusy(true);
    setError("");
    try {
      const kept = await run();
      if (kept && kept.id !== l.id) navigate(`/events/${kept.id}`);
      else if (kept) saved(kept);
      else lead.reload();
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
                      <RecordBubble kind="lead" id={match.lead.id} to={`/events/${match.lead.id}`}>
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
      contact: (
        <>
        {/* Email drafts from a Clients template. */}
        <Section title={<T id="lead-detail.lead-detail.contact">Lead contact</T>} action={editing ? undefined : <LayoutItem id="lead-detail.contact.email" name="Email"><EmailButton eventId={eventId} /></LayoutItem>}>
          <ErrorText message={error} />
          {l.assignedElsewhere && (
            <p role="note" className="demo-callout">
              <TriangleAlert size={14} /> {assignedElsewhereMessage}
            </p>
          )}
          {/* Warnings show beside the page title. */}
          {l.purchased && <p><span className="badge neutral"><T id="lead-detail.lead-detail.purchased">Purchased</T></span></p>}
          <div className="info-grid">
            <InfoItem label={<T id="lead-detail.lead-detail.name">Name</T>} editing={editing} input={field("name", "Name")}>{l.name || "—"}</InfoItem>
            {avail("email") && <InfoItem label={<T id="lead-detail.lead-detail.email">Email</T>} editing={editing} input={contactHidden ? undefined : field("email", "Email", "email")}>{l.email || "—"}</InfoItem>}
            {avail("phone") && <InfoItem label={<T id="lead-detail.lead-detail.phone">Phone</T>} editing={editing} input={contactHidden ? undefined : field("phone", "Phone", "tel")}>{formatPhone(l.phone) || "—"}</InfoItem>}
            {avail("budget") && <InfoItem label={<T id="lead-detail.lead-detail.budget">Budget</T>} editing={editing}
              input={<input aria-label="Budget" maxLength={BUDGET_MAX} value={draft?.budget ?? ""} onChange={(event) => set("budget", event.target.value)} />}>{l.budget || "—"}</InfoItem>}
            {avail("message") && <InfoItem wide label={<T id="lead-detail.lead-detail.message">Message</T>} editing={editing}
              input={<textarea aria-label="Message" rows={4} value={draft?.message ?? ""} onChange={(event) => set("message", event.target.value)} />}>
              {l.message || <T id="lead-detail.lead-detail.no-message">No message.</T>}</InfoItem>}
          </div>
        </Section>
        </>
      ),
      source: (
        <>
        <Section title={<T id="lead-detail.lead-detail.source-card">Lead source</T>}>
          <div className="info-grid">
            {avail("source") && <InfoItem label={<T id="lead-detail.lead-detail.source">Source</T>} editing={editing}
              input={<Dropdown aria-label="Source" variant="field" value={draft?.source ?? l.source}
                options={sources.map((value) => ({ value, label: value }))} onValueChange={(value) => set("source", value)} />}>{originLabel(l.source, l.channel) ? <LeadSourceBubble source={l.source} channel={l.channel} /> : l.source}</InfoItem>}
            {/* a social lead's handle, under its source. */}
            {(socialLeadSources as readonly string[]).includes(draft?.source ?? l.source) && (
              <InfoItem label={<T id="lead-detail.lead-detail.social-handle">Handle</T>} editing={editing} input={field("socialHandle", "Handle")}>
                {l.socialHandle ? handleLabel(l.socialHandle) : "—"}
              </InfoItem>
            )}
            {avail("channel") && <InfoItem label={<T id="lead-detail.lead-detail.channel">Channel</T>} editing={editing}
              input={<Dropdown aria-label="Channel" variant="field" value={draft?.channel ?? l.channel}
                options={leadChannelSchema.options.map((value) => ({
                  value,
                  label: <LabelT id="labels.lead-channel" value={value}>{leadChannelLabels[value]}</LabelT>,
                  text: leadChannelLabels[value],
                }))}
                onValueChange={(value) => set("channel", value as LeadChannel)} />}>
              <LabelT id="labels.lead-channel" value={l.channel}>{leadChannelLabels[l.channel]}</LabelT>
            </InfoItem>}
            {avail("receivedAt") && <InfoItem label={<T id="lead-detail.lead-detail.received">Received</T>} editing={editing}
              input={<DateTimeInput aria-label="Received" value={draft?.received ?? ""} onChange={(event) => set("received", event.target.value)} />}>
              {businessDate(l.receivedAt)}
            </InfoItem>}
            {/* Calculated from Received and the first move off Inquiry: never an input. */}
            {avail("firstRespondedAt") && <InfoItem label={<T id="lead-detail.lead-detail.first-response">First response</T>} editing={editing}>
              {l.firstResponseSeconds === null ? <T id="lead-detail.lead-detail.not-yet">Not yet</T> : duration(l.firstResponseSeconds)}
            </InfoItem>}
            <InfoItem label={<T id="lead-detail.lead-detail.source-lead">Source lead</T>} editing={editing} input={field("sourceLeadId", "Source lead")}>
              {l.sourceLeadId || "—"}
            </InfoItem>
            {/* one click to the lead on its site, to reply there. */}
            {!editing && l.sourceLeadUrl && (
              <InfoItem label={<T id="lead-detail.lead-detail.on-site">On the site</T>}>
                <a href={l.sourceLeadUrl} target="_blank" rel="noreferrer">
                  <T id="lead-detail.lead-detail.open-on-site" values={{ source: l.source }}>{"Open on {source} ↗"}</T>
                </a>
              </InfoItem>
            )}
            {editing && <InfoItem label={<T id="lead-detail.lead-detail.source-lead-link">Source lead link</T>} editing
              input={<input aria-label="Source lead link" type="url" value={draft?.sourceLeadUrl ?? ""} onChange={(event) => set("sourceLeadUrl", event.target.value)} />}>
              {l.sourceLeadUrl || "—"}
            </InfoItem>}
            {l.status === "lost" && avail("lostReason") && (
              <InfoItem wide label={<T id="lead-detail.lead-detail.lost-reason-2">Lost reason</T>} editing={editing}
                input={<textarea aria-label="Lost reason" rows={2} value={draft?.lostReason ?? ""} onChange={(event) => set("lostReason", event.target.value)} />}>
                {l.lostReason}
              </InfoItem>
            )}
          </div>
          {(l.sourceLinks?.length ?? 0) > 1 && (
            <>
              <h3><T id="lead-detail.lead-detail.source-links">Source links</T></h3>
              <ul aria-label="Source links">
                {l.sourceLinks!.map((link) => (
                  <li key={link.leadId}>
                    {link.source} · <LabelT id="labels.lead-channel" value={link.channel}>{leadChannelLabels[link.channel]}</LabelT> ·{" "}
                    {link.sourceLeadUrl ? (
                      <a href={link.sourceLeadUrl} target="_blank" rel="noreferrer">
                        {link.sourceLeadId || <T id="lead-detail.lead-detail.open-on-source">Open on source</T>}
                      </a>
                    ) : (
                      link.sourceLeadId || "—"
                    )}{" "}
                    <small>
                      {link.mergedAt
                        ? <T id="lead-detail.lead-detail.merged-by" values={{ businessDate: businessDate(link.mergedAt), value: link.mergedBy ?? "—" }}>{"merged {businessDate} by {value}"}</T>
                        : <T id="lead-detail.lead-detail.received-2" values={{ businessDate: businessDate(link.receivedAt) }}>{"received {businessDate}"}</T>}
                    </small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
        </>
      ),
      assignment: (
        <>
        <Section title={<T id="lead-detail.lead-detail.assignment">Salespeople</T>}>
          {/* the people's names as bubbles, never their ids, and
              the same Salespeople picker as the event page's Edit; each change
              saves at once. */}
          <p className="lead-salesperson">
            <T id="lead-detail.lead-detail.salespeople">{"Salespeople: "}</T>
            <SalespeopleNames people={l.salespeople} />
          </p>
          <Allowed action="leads.assign">
            <FormField label={<T id="lead-detail.lead-detail.assign-to">Assign to</T>}>
              <SalespeoplePicker value={(l.salespeople ?? []).map((person) => person.id)} disabled={assigning}
                onChange={(ids) => {
                  setAssigning(true); setError("");
                  void leadsApi.assign(l.id, ids).then(saved, (cause: Error) => setError(cause.message)).finally(() => setAssigning(false));
                }} />
            </FormField>
          </Allowed>
        </Section>
        </>
      ),
      notes: (
        <>
        <Section title={<T id="lead-detail.notes.title">Lead notes</T>}>
          {draft ? <RichTextEditor label="Lead notes" value={draft.notes ?? emptyRichText} onChange={(value) => set("notes", value)} />
          : editingNotes ? <form onSubmit={async (event) => {
            event.preventDefault(); setBusy(true); setError("");
            try { saved(await leadsApi.update(l.id, { notes })); setEditingNotes(false); }
            catch (cause) { setError((cause as Error).message); }
            finally { setBusy(false); }
          }}><RichTextEditor label="Lead notes" value={notes} onChange={setNotes} />
            <Button type="submit" disabled={busy}><T id="lead-detail.notes.save">Save notes</T></Button>
            <Button type="button" variant="outline" onClick={() => setEditingNotes(false)}><T id="lead-detail.notes.cancel">Cancel</T></Button>
          </form> : <>{l.notes ? <RichTextView doc={l.notes} /> : <p><T id="lead-detail.notes.empty">No notes yet.</T></p>}
            <Allowed action="leads.update">
              <Button variant="outline" onClick={() => { setNotes(l.notes ?? emptyRichText); setEditingNotes(true); }}><T id="lead-detail.notes.edit">Edit notes</T></Button>
            </Allowed></>}
        </Section>
        </>
      ),
      payload: l.rawPayload === null || l.rawPayload === undefined ? null : (
          <Section title={<T id="lead-detail.lead-detail.raw-payload">Raw payload</T>}>
            <pre className="muted">{JSON.stringify(l.rawPayload, null, 2)}</pre>
          </Section>
      ),
  };
}
