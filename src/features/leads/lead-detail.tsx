import { useEffect, useState } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { TriangleAlert } from "lucide-react";
import { assignedElsewhereMessage, leadOpens, leadPath, leadStatusSchema, type Lead } from "../../../shared/leads";
import { leadPage } from "../../../shared/page-layout-defaults";
import { pipelineStatuses } from "../../../shared/pipeline";
import { mayOverrideLeadStatus } from "../../../shared/policy";
import { T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { keepTrailState, TrailBackLink, useOpensInstead } from "../../app/navigation-trail";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { usageStep } from "../../app/usage";
import { ErrorText, FoldableSections, PageHeader, RecordLoadError } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { EditingMark, EditingNote, PageEditActions, RecordTitleInput, usePageEdit } from "../../components/shared/page-edit";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { focusInvalidTime } from "../../components/shared/time-input";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { leadsApi } from "../../services/leads";
import { refreshRecords } from "../common/shared-details";
import { CommunicationLog, followUpPerson } from "../common/communications";
import { EmailButton, emailPermission } from "../common/email-draft";
import { NotesCard } from "../notes/notes-card";
import { useLeadCards } from "./lead-cards";
import { BAD_LOST_BUDGET, badLostBudget, leadDraft, leadSave, lostDraft } from "./lead-edit";
import { LeadHistorySection } from "./lead-history";
import { CreateProposalButton, CreateProposalDialog } from "../sales/create-proposal";
import { LeadGlance } from "./lead-glance";
import { LeadEmailsSection } from "./lead-emails";
import { asksForLeadPage } from "./lead-page-state";
import { LeadProposalsSection } from "./lead-proposals";
import { leadEventTitle } from "./lead-shared";
import { useLeadStatusChange } from "./lead-status-change";
import "./leads.css";

// The lead page, /leads/:id, titled with the lead's Event Name: At a glance,
// then Notes, Communication Log and Emails beside Details and Proposals, then
// the folded History and Source payload. The lead's status changes beside its name.
// A lead that has an event opens the event instead, except from that event's
// Lead chip (lead-page-state.ts); the back link above the title then leads back
// to it. A lead that gets its event while its page is open stays on it.
const { columns: leadColumns, heights } = leadPage;

// The page's cards that save by themselves, as the line above it in Edit names
// them; `shown` are the blocks this person has on the page.
function useOwnSavingCards(shown: readonly string[]): string[] {
  const names = {
    notes: useCopy("notes.card.title", "Notes"),
    "communication-log": `the ${useCopy("communications.communication-log.communication-log", "Communication Log")}`,
    proposal: useCopy("lead-detail.proposal.heading", "Proposals"),
  };
  return Object.entries(names).flatMap(([id, name]) => (shown.includes(id) ? [name] : []));
}

export function LeadDetail() {
  const { id = "" } = useParams();
  const { actor, can } = usePermissions();
  // Which page opens depends on the event, so a copy known to be out of date
  // never decides it.
  const lead = useResource(["leads", id], () => leadsApi.get(id), { skipOutdated: true });
  const here = asksForLeadPage(useLocation().state);
  const [statusError, setStatusError] = useState("");
  const [creating, setCreating] = useState(false);
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  // A failed status change belongs to one lead.
  const [shownFor, setShownFor] = useState(id);
  if (shownFor !== id) {
    setShownFor(id);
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
  // Edit turns the page's fields into boxes, saved together: the lead, its event
  // where the two share the field, and the client's phone and email.
  const canEdit = can("leads.update");
  const edit = usePageEdit({
    record: l,
    canEdit,
    draftOf: leadDraft,
    checks: [(draft) => l?.status === "lost" && badLostBudget(draft) && { field: "lostBudget", message: BAD_LOST_BUDGET }],
    save: async (base, draft) => {
      const before = leadDraft(base);
      // Only a lost lead shows what is known of the loss, so only its is saved.
      const input = leadSave(before, l?.status === "lost" ? draft : { ...draft, ...lostDraft(base) });
      const next = input ? await leadsApi.update(base.id, input) : l ?? base;
      if (input) refreshRecords({ clientId: next.clientId, eventId: next.event?.id });
      return next;
    },
    load: leadsApi.get,
    onSaved: saved,
    what: "lead",
  });
  // An event the lead opens has the same name, client, date, venue, guests, type
  // and service style: they change only for someone who may change events too.
  const eventLocked = Boolean(l?.event?.opens && !l.event.canceled && !can("events.write"));
  const cards = useLeadCards(l, { onSaved: saved, reload: lead.reload, edit, eventLocked });
  const ownSaving = useOwnSavingCards(visibleIds);
  const status = useLeadStatusChange({
    onSaved: (next) => {
      saved(next);
      const { lostCategory, lostCompetitor, lostBudgetCents, lostReason } = next;
      edit.adopt({ lostCategory, lostCompetitor, lostBudgetCents, lostReason });
    },
    onError: setStatusError,
  });
  // An Inquiry lead on show: the qualify workflow starts (App usage analytics).
  const inquiryId = l?.status === "inquiry" ? l.id : null;
  useEffect(() => {
    if (inquiryId) usageStep("lead.inquiry-opened", { kind: "lead", id: inquiryId });
  }, [inquiryId]);
  const back = l?.event && can("events.read") ? (
    <TrailBackLink fixed usage="lead.open-event" to={`/events/${l.event.id}`}>← {l.event.name}</TrailBackLink>
  ) : (
    <TrailBackLink to="/leads">
      <T id="lead-detail.lead-detail.all-leads">← All Leads</T>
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
  // Email drafts to the lead's client, as Email on an event does.
  const emails = can(emailPermission({ leadId: l.id }));
  const { draft, editing } = edit;
  // Admin and the lead's salespeople set any status from any status; everyone
  // else sees the pill.
  const picksStatus = canEdit && Boolean(actor && mayOverrideLeadStatus(actor, [l.assignedSalespersonId, ...(l.salespeople ?? []).map((person) => person.id)]));
  // At a glance and the Proposals card open the same dialog. The proposal opens
  // on its own page, so what is typed in Edit is settled first.
  const startProposal = async () => {
    if (edit.dirty && !(await edit.cancel())) return;
    setCreating(true);
  };
  const createProposal = (variant?: "outline") => can("proposals.write") ? <CreateProposalButton variant={variant} onClick={() => void startProposal()} /> : null;
  const statusBand = (
    <div className="record-summary"><div>
      <div className="record-heading-meta">
        {picksStatus ? (
          <StatusSelect label="Lead Status" value={l.status} options={pipelineStatuses}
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
        <PageHeader pageKey="leads.detail" title={draft && !eventLocked ? <RecordTitleInput label="Event Name" value={draft.eventName} onChange={(value) => edit.set("eventName", value)} {...edit.field("eventName")} /> : leadEventTitle(l)} titleAside={statusBand}
          eyebrowAside={<EditingMark edit={edit} />}>
          {/* The record header rule: one Edit for the page; Cancel and Save Changes take the place of its buttons while editing. */}
          <RecordHeaderActions
            edit={canEdit && <LayoutItem id="leads.detail.edit" name="Edit">
              <PageEditActions save={<T id="lead-detail.lead-detail.save-changes">Save Changes</T>}
                edit={{ ...edit, submit: async () => !focusInvalidTime() && edit.submit() }} />
            </LayoutItem>}
            email={emails && !editing && <EmailButton leadId={l.id} />}
          />
        </PageHeader>
      </div>
      <ErrorText message={edit.error || cards.error} />
      {editing && <EditingNote cards={ownSaving} />}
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
          onVisibleIds={setVisibleIds}
        >
          <Block id="at-a-glance" name="At a Glance" h={heights["at-a-glance"]}>
            <LeadGlance lead={l} edit={edit} eventLocked={eventLocked} createProposal={createProposal("outline")} onAssign={cards.assign} assigning={cards.assigning} />
          </Block>
          {/* The lead's own notes, which stay with it once it has an event. */}
          <Block id="notes" name="Notes" h={heights.notes}><FoldableSections defaultOpen><NotesCard place={{ kind: "lead", key: l.id }} /></FoldableSections></Block>
          {/* Its clients.read gate: without it the block isn't rendered. */}
          {can("clients.read") && (
            <Block id="communication-log" name="Communication Log" h={heights["communication-log"]}>
              <FoldableSections defaultOpen><CommunicationLog target={{ leadId: l.id }} salesperson={followUpPerson(l)} /></FoldableSections>
            </Block>
          )}
          {/* Everyone who can open the lead reads its emails. */}
          <Block id="emails" name="Emails" h={heights.emails}>
            <FoldableSections defaultOpen>
              <LeadEmailsSection key={l.id} leadId={l.id} onAddressSaved={() => { lead.reload(); refreshRecords({ clientId: l.clientId, eventId: l.event?.id }); }} />
            </FoldableSections>
          </Block>
          <Block id="details" name="Details" h={heights.details}><FoldableSections defaultOpen>{cards.details}</FoldableSections></Block>
          {can("proposals.read") && (
            <Block id="proposal" name="Proposals" h={heights.proposal}>
              <FoldableSections defaultOpen><LeadProposalsSection lead={l} createProposal={createProposal()} onLeadChanged={lead.reload} /></FoldableSections>
            </Block>
          )}
          {cards.duplicates && <Block id="duplicates" name="Possible Duplicates" h={heights.duplicates}><FoldableSections defaultOpen>{cards.duplicates}</FoldableSections></Block>}
          <Block id="history" name="History" h={heights.history}>
            <FoldableSections defaultOpen={false}><LeadHistorySection leadId={l.id} version={`${l.updatedAt}:${l.status}`} /></FoldableSections>
          </Block>
          {cards.payload && <Block id="payload" name="Source Payload" h={heights.payload}><FoldableSections defaultOpen={false}>{cards.payload}</FoldableSections></Block>}
        </PageGrid>
      </RecordPageLayout>
      {creating && <CreateProposalDialog leadId={l.id} title={l.eventName?.trim() || l.name} onClose={() => setCreating(false)} />}
    </>
  );
}
