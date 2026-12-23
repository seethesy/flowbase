import { useEffect, useState } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { TriangleAlert } from "lucide-react";
import { assignedElsewhereMessage, leadOpens, leadPath, leadStatusSchema, type Lead } from "../../../shared/leads";
import { leadPage } from "../../../shared/page-layout-defaults";
import { pipelineStatuses } from "../../../shared/pipeline";
import { mayOverrideLeadStatus } from "../../../shared/policy";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { keepTrailState, TrailBackLink, useOpensInstead } from "../../app/navigation-trail";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { usageStep } from "../../app/usage";
import { RecordPlaceholder, ErrorText, FoldableSections, PageHeader, RecordLoadError } from "../../components/shared";
import { discardChanges } from "../../components/shared/dialog";
import { PageEditActions, RecordTitleInput } from "../../components/shared/page-edit";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { leadsApi } from "../../services/leads";
import { CommunicationLog, followUpPerson } from "../common/communications";
import { EmailButton, emailPermission } from "../common/email-draft";
import { NotesCard } from "../notes/notes-card";
import { useLeadCards } from "./lead-cards";
import { LeadHistorySection } from "./lead-history";
import { CreateProposalButton, CreateProposalDialog } from "../sales/create-proposal";
import { LeadGlance } from "./lead-glance";
import { asksForLeadPage } from "./lead-page-state";
import { LeadProposalsSection } from "./lead-proposals";
import { leadEventTitle } from "./lead-shared";
import { useLeadStatusChange } from "./lead-status-change";
import "./leads.css";

// The lead page, /leads/:id, titled with the lead's Event Name: At a glance,
// then Notes and Communication Log beside Details and Proposals, then the
// folded History and Source payload. The lead's status changes beside its name.
// A lead that has an event opens the event instead, except from that event's
// Lead chip (lead-page-state.ts); the back link above the title then leads back
// to it. A lead that gets its event while its page is open stays on it.
const { columns: leadColumns, heights } = leadPage;

export function LeadDetail() {
  const { id = "" } = useParams();
  const { actor, can } = usePermissions();
  // Which page opens depends on the event, so a copy known to be out of date
  // never decides it.
  const lead = useResource(["leads", id], () => leadsApi.get(id), { skipOutdated: true });
  const here = asksForLeadPage(useLocation().state);
  // Edit turns the cards' fields into inputs, saved together.
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [creating, setCreating] = useState(false);
  // Editing belongs to one lead: opening another leaves it.
  const [editingFor, setEditingFor] = useState(id);
  if (editingFor !== id) {
    setEditingFor(id);
    setEditing(false);
    setStatusError("");
    setCreating(false);
  }
  const l = lead.data;
  // The lead this page is open on, once it has loaded and stays here.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const stays = l && l.id === id && (openOn === id || here || leadOpens(l) === leadPath(id));
  if (stays && openOn !== id) setOpenOn(id);
  useOpensInstead(leadPath(id), stays ? leadOpens(l) : null);
  const saved = (next: Lead) => lead.replace(next);
  const cards = useLeadCards(l, { onSaved: saved, reload: lead.reload, pageEditing: editing });
  const status = useLeadStatusChange({ onSaved: saved, onError: setStatusError });
  // An Inquiry lead on show: the qualify workflow starts (App usage analytics).
  const inquiryId = l?.status === "inquiry" ? l.id : null;
  useEffect(() => {
    if (inquiryId) usageStep("lead.inquiry-opened", { kind: "lead", id: inquiryId });
  }, [inquiryId]);
  const back = l?.event && can("events.read") ? (
    <TrailBackLink fixed usage="lead.open-event" to={`/events/${l.event.id}`}>← {l.event.name}</TrailBackLink>
  ) : (
    <TrailBackLink to="/leads">
      <T id="lead-detail.lead-detail.all-leads">← All leads</T>
    </TrailBackLink>
  );
  // A 403 is the no-access page; a lead the viewer can't see is not found.
  if (lead.error)
    return <RecordLoadError load={lead} backTo="/leads" trail={back}
      title={<T id="lead-detail.lead-detail.no-access">You can't open this lead</T>} />;
  if (!l || !cards) return <RecordPlaceholder pageKey="leads.detail" columns={leadColumns} />;
  // The address of a lead merged into another opens the lead that was kept, and
  // a lead that has an event opens the event.
  if (!stays) return <Navigate to={leadOpens(l)} replace state={keepTrailState} />;
  const canEdit = can("leads.update");
  // Email drafts to the lead's client, as Email on an event does.
  const emails = can(emailPermission({ leadId: l.id }));
  const draft = cards.draft;
  // Admin and the lead's salespeople set any status from any status; everyone
  // else sees the pill.
  const picksStatus = canEdit && Boolean(actor && mayOverrideLeadStatus(actor, [l.assignedSalespersonId, ...(l.salespeople ?? []).map((person) => person.id)]));
  const cancelEditing = async () => {
    if (cards.edit.dirty && !(await discardChanges())) return;
    setEditing(false);
  };
  // A failed save shows under the header and keeps Edit open.
  const saveEditing = async () => {
    setSaving(true);
    try {
      await cards.edit.save();
      setEditing(false);
      return true;
    } catch {
      // The line under the header says why.
      return false;
    } finally {
      setSaving(false);
    }
  };
  // At a glance and the Proposals card open the same dialog.
  const createProposal = (variant?: "outline") => can("proposals.write") ? <CreateProposalButton variant={variant} onClick={() => setCreating(true)} /> : null;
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
        <PageHeader pageKey="leads.detail" title={draft ? <RecordTitleInput label="Event Name" value={draft.eventName} onChange={(value) => cards.set("eventName", value)} data-edit-field="eventName" /> : leadEventTitle(l)} titleAside={statusBand}
          eyebrowAside={editing && <T id="lead-detail.lead-detail.editing">{" · Editing"}</T>}>
          {/* The record header rule: one Edit for the page; Cancel and Save changes take its place while editing. */}
          <RecordHeaderActions
            edit={canEdit && <LayoutItem id="leads.detail.edit" name="Edit">
              <PageEditActions edit={{ editing, dirty: cards.edit.dirty, saving, start: () => setEditing(true), cancel: cancelEditing, submit: saveEditing }} />
            </LayoutItem>}
            email={emails && !editing && <EmailButton leadId={l.id} />}
          />
        </PageHeader>
      </div>
      <ErrorText message={cards.error} />
      {l.assignedElsewhere && (
        <p role="note" className="demo-callout">
          <TriangleAlert size={14} aria-hidden /> {assignedElsewhereMessage}
        </p>
      )}
      <RecordPageLayout pageKey="leads.detail">
        <PageGrid
          pageKey="leads.detail"
          columns={leadColumns}
          record={{ source: "leads", id: l.id, row: l as unknown as Record<string, unknown> }}
        >
          <Block id="at-a-glance" name="At a glance" h={heights["at-a-glance"]}>
            {cards.glanceInputs ?? <LeadGlance lead={l} createProposal={createProposal("outline")} onAssign={cards.assign} assigning={cards.assigning} />}
          </Block>
          {/* The lead's own notes, which stay with it once it has an event. */}
          <Block id="notes" name="Notes" h={heights.notes}><FoldableSections defaultOpen><NotesCard place={{ kind: "lead", key: l.id }} /></FoldableSections></Block>
          {/* Its clients.read gate: without it the block isn't rendered. */}
          {can("clients.read") && (
            <Block id="communication-log" name="Communication Log" h={heights["communication-log"]}>
              <FoldableSections defaultOpen><CommunicationLog target={{ leadId: l.id }} salesperson={followUpPerson(l)} /></FoldableSections>
            </Block>
          )}
          <Block id="details" name="Details" h={heights.details}><FoldableSections defaultOpen>{cards.details}</FoldableSections></Block>
          {can("proposals.read") && (
            <Block id="proposal" name="Proposals" h={heights.proposal}>
              <FoldableSections defaultOpen><LeadProposalsSection lead={l} createProposal={createProposal()} onLeadChanged={lead.reload} /></FoldableSections>
            </Block>
          )}
          {cards.duplicates && <Block id="duplicates" name="Possible duplicates" h={heights.duplicates}><FoldableSections defaultOpen>{cards.duplicates}</FoldableSections></Block>}
          <Block id="history" name="History" h={heights.history}>
            <FoldableSections defaultOpen={false}><LeadHistorySection leadId={l.id} version={`${l.updatedAt}:${l.status}`} /></FoldableSections>
          </Block>
          {cards.payload && <Block id="payload" name="Source payload" h={heights.payload}><FoldableSections defaultOpen={false}>{cards.payload}</FoldableSections></Block>}
        </PageGrid>
      </RecordPageLayout>
      {creating && <CreateProposalDialog leadId={l.id} title={l.eventName?.trim() || l.name} onClose={() => setCreating(false)} />}
    </>
  );
}
