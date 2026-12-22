import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { leadStatusSchema, type Lead, type LeadEvent } from "../../../shared/leads";
import { pipelineStatuses } from "../../../shared/pipeline";
import { mayOverrideLeadStatus } from "../../../shared/policy";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { TrailBackLink } from "../../app/navigation-trail";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { usageStep } from "../../app/usage";
import { RecordPlaceholder, Button, ErrorText, FoldableSections, PageHeader, RecordLoadError } from "../../components/shared";
import { discardChanges } from "../../components/shared/dialog";
import { PageEditActions } from "../../components/shared/page-edit";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { leadsApi } from "../../services/leads";
import { CommunicationLog } from "../common/communications";
import { NotesCard } from "../notes/notes-card";
import { useLeadCards } from "./lead-cards";
import { LeadHistorySection } from "./lead-history";
import { LeadProposalsSection } from "./lead-proposals";
import { leadTitle } from "./lead-shared";
import { useLeadStatusChange } from "./lead-status-change";
import "./leads.css";

// The lead page, /leads/:id: the inquiry, who sent it and where it came from,
// the lead's proposal, its notes, conversations and history. The lead's status
// changes beside its name; once the lead has an event, a banner under the
// header leads to it.

// The lead's event, under the header: its name and status with Open event. A
// Canceled event (the lead moved back, or was lost) only says so.
function LeadEventBanner({ event }: { event: LeadEvent }) {
  return (
    <div className="lead-event-banner" role="note" aria-label="The lead's event">
      {event.canceled ? (
        <strong><T id="lead-detail.event-banner.canceled">Event canceled</T></strong>
      ) : (
        <span className="lead-event-banner-name">
          <T id="lead-detail.event-banner.event" values={{ name: <strong>{event.name}</strong> }}>{"Event: {name}"}</T>
          {" · "}
          <StatusPill status={event.status} />
        </span>
      )}
      <Button variant="outline" asChild>
        <Link to={`/events/${event.id}`} data-usage="lead.open-event"><T id="lead-detail.event-banner.open">Open event</T></Link>
      </Button>
    </div>
  );
}

// The page's code-default columns, for its grid and its placeholder.
const leadColumns = { columns: [["inquiry", "proposal", "communication-log", "history"], ["contact", "source", "salesperson", "notes", "duplicates", "payload"]], weights: [2, 1] };

export function LeadDetail() {
  const { id = "" } = useParams();
  const { actor, can } = usePermissions();
  const lead = useResource(["leads", id], () => leadsApi.get(id));
  // Edit turns the cards' fields into inputs, saved together.
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusError, setStatusError] = useState("");
  // Editing belongs to one lead: opening another leaves it.
  const [editingFor, setEditingFor] = useState(id);
  if (editingFor !== id) {
    setEditingFor(id);
    setEditing(false);
    setStatusError("");
  }
  const l = lead.data;
  const saved = (next: Lead) => lead.replace(next);
  const cards = useLeadCards(l, { onSaved: saved, reload: lead.reload, pageEditing: editing });
  const status = useLeadStatusChange({ onSaved: saved, onError: setStatusError });
  // An Inquiry lead on show: the qualify workflow starts (App usage analytics).
  const inquiryId = l?.status === "inquiry" ? l.id : null;
  useEffect(() => {
    if (inquiryId) usageStep("lead.inquiry-opened", { kind: "lead", id: inquiryId });
  }, [inquiryId]);
  const back = (
    <TrailBackLink to="/leads">
      <T id="lead-detail.lead-detail.all-leads">← All leads</T>
    </TrailBackLink>
  );
  // A 403 is the no-access page; a lead the viewer can't see is not found.
  if (lead.error)
    return <RecordLoadError load={lead} backTo="/leads" trail={back}
      title={<T id="lead-detail.lead-detail.no-access">You can't open this lead</T>} />;
  if (!l || !cards) return <RecordPlaceholder pageKey="leads.detail" columns={leadColumns} />;
  // The address of a lead merged into another opens the lead that was kept.
  if (l.id !== id) return <Navigate to={`/leads/${l.id}`} replace />;
  const canEdit = can("leads.update");
  // Admin and the lead's salespeople set any status from any status; everyone
  // else sees the pill.
  const picksStatus = canEdit && Boolean(actor && mayOverrideLeadStatus(actor, [l.assignedSalespersonId, ...(l.salespeople ?? []).map((person) => person.id)]));
  const cancelEditing = async () => {
    if (cards.edit.dirty && !(await discardChanges())) return;
    setEditing(false);
  };
  // A failed save shows on the Inquiry card and keeps Edit open.
  const saveEditing = async () => {
    setSaving(true);
    try {
      await cards.edit.save();
      setEditing(false);
      return true;
    } catch {
      // The card shows why.
      return false;
    } finally {
      setSaving(false);
    }
  };
  const statusBand = (
    <div className="record-summary"><div>
      <div className="record-heading-meta">
        {picksStatus ? (
          <StatusSelect label="Lead status" value={l.status} options={pipelineStatuses}
            onChange={(value) => void status.change(l, leadStatusSchema.parse(value), { override: true })} />
        ) : (
          <StatusPill status={l.status} />
        )}
        {/* the lead's warnings, a triangle right of the status. */}
        {cards.warnings}
        {l.archivedAt && <span className="badge error"><T id="lead-detail.lead-detail.archived">Archived</T></span>}
      </div>
      <ErrorText message={statusError} />
      {status.dialog}
    </div></div>
  );
  return (
    <>
      {back}
      <div className="record-heading record-page-heading" data-editing={editing || undefined}>
        <PageHeader pageKey="leads.detail" title={leadTitle(l)} titleAside={statusBand}
          eyebrowAside={editing && <T id="lead-detail.lead-detail.editing">{" · Editing"}</T>}>
          {/* The record header rule: one Edit for the page; Cancel and Save changes take its place while editing. */}
          <RecordHeaderActions
            edit={canEdit && <LayoutItem id="leads.detail.edit" name="Edit">
              <PageEditActions edit={{ editing, dirty: cards.edit.dirty, saving, start: () => setEditing(true), cancel: cancelEditing, submit: saveEditing }} />
            </LayoutItem>}
          />
        </PageHeader>
      </div>
      {l.event && <LeadEventBanner event={l.event} />}
      <RecordPageLayout pageKey="leads.detail">
        <PageGrid
          pageKey="leads.detail"
          columns={leadColumns}
          record={{ source: "leads", id: l.id, row: l as unknown as Record<string, unknown> }}
        >
          <Block id="inquiry" name="Inquiry" h={8}><FoldableSections defaultOpen>{cards.inquiry}</FoldableSections></Block>
          {can("proposals.read") && (
            <Block id="proposal" name="Proposal" h={6}>
              <FoldableSections defaultOpen><LeadProposalsSection lead={l} onLeadChanged={lead.reload} /></FoldableSections>
            </Block>
          )}
          {/* Its clients.read gate: without it the block isn't rendered. */}
          {can("clients.read") && (
            <Block id="communication-log" name="Communication log" h={6}>
              <FoldableSections defaultOpen><CommunicationLog target={{ leadId: l.id }} /></FoldableSections>
            </Block>
          )}
          <Block id="history" name="History" h={2}>
            <FoldableSections defaultOpen={false}><LeadHistorySection leadId={l.id} version={`${l.updatedAt}:${l.status}`} /></FoldableSections>
          </Block>
          <Block id="contact" name="Contact" h={6}><FoldableSections defaultOpen>{cards.contact}</FoldableSections></Block>
          <Block id="source" name="Source" h={6}><FoldableSections defaultOpen>{cards.source}</FoldableSections></Block>
          <Block id="salesperson" name="Salesperson" h={4}><FoldableSections defaultOpen>{cards.assignment}</FoldableSections></Block>
          {/* The lead's own notes, which stay with it once it has an event. */}
          <Block id="notes" name="Notes" h={4}><FoldableSections defaultOpen><NotesCard place={{ kind: "lead", key: l.id }} /></FoldableSections></Block>
          {cards.duplicates && <Block id="duplicates" name="Possible duplicates" h={6}><FoldableSections defaultOpen>{cards.duplicates}</FoldableSections></Block>}
          {cards.payload && <Block id="payload" name="Source payload" h={2}><FoldableSections defaultOpen={false}>{cards.payload}</FoldableSections></Block>}
        </PageGrid>
      </RecordPageLayout>
    </>
  );
}
