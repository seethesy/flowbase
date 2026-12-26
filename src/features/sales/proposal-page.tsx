import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { FilePenLine, FilePlus2, FileText, Upload } from "lucide-react";
import { leadPath } from "../../../shared/leads";
import { lostLeadRefusal, takesNewVersions, type ProposalDetail } from "../../../shared/proposals";
import { formatCents } from "../../../shared/proposal-pricing";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { TrailBackLink } from "../../app/navigation-trail";
import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { AtAGlance } from "../../app/live-edit/glance";
import { Button, EmptyState, ErrorText, PageHeader, RecordBubble } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { StatusPill } from "../../components/ui/status-pill";
import { ActiveProposalBadge, MakeActiveButton } from "./active-proposal";
import { eventsApi } from "../../services/core";
import { proposalsApi } from "../../services/proposals";
import { beoApi } from "../../services/beo";
import { useUploadError } from "../common/upload-error";
import { GenerateBeoButton, useGenerateBeo } from "../beo/generate-from-proposal";
import { leadsApi } from "../../services/leads";
import { keptProposals, proposalKey } from "./kept-proposals";
import { ProposalPdfView, useProposalPdf } from "./proposal-pdf-view";
import { NotesCard } from "../notes/notes-card";
import { useProposalMore } from "./proposal-more";
import { ProposalReviewDialog } from "./proposal-review";
import { SendProposalButton, SendProposalDialog } from "./proposal-send";
import { SignatureStatus } from "./signature-status";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { EventDocsMenu } from "../events/event-docs";
import { DocumentCard } from "./document-page";
import { useRecordFacts } from "../common/record-facts";
import "../events/event-proposals.css";
import "./proposal-page.css";

// A proposal's own page (/proposals/:id): the header (Active proposal or Make
// active, Send Proposal, Documents, More), At a Glance, the Notes card and the
// Document with its buttons, one under another. It has no status of its own: its lead's status is
// changed on the lead. Its details are edited in the document editor (/edit); the
// title is also edited in the Sales tracker.

// The page's code-default rows, for its grid and its placeholder, and the cards
// as the placeholder draws them.
const proposalColumns = { above: ["at-a-glance", "notes"], columns: [["document"]] };
const placeholderCards = [
  { id: "at-a-glance", name: "At a Glance", h: 4, variant: "stat" as const },
  { id: "notes", name: "Notes", h: 8 },
  { id: "document", name: "Document", h: 30 },
];

// Each proposal has a page of its own, never one that changes from another's.
export function ProposalPage() {
  const { id = "" } = useParams();
  return <OneProposalPage key={id} id={id} />;
}

// Right after a copy is made: what it was made without, because the company
// retired it. Told once, by the dialog that made the copy.
function RetiredNotice() {
  const navigate = useNavigate();
  const location = useLocation();
  const { retired = [], ...state } = (location.state ?? {}) as { retired?: string[] };
  if (!retired.length) return null;
  return (
    <div role="status" className="proposal-retired">
      <p><T id="proposal-page.retired" values={{ names: retired.join(", ") }}>{"Left out of this copy because they are retired: {names}."}</T></p>
      <Button variant="outline" onClick={() => navigate(location, { replace: true, state })}><T id="proposal-page.retired.dismiss">Dismiss</T></Button>
    </div>
  );
}

function OneProposalPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { can } = usePermissions();
  const canWrite = can("proposals.write");
  const detail = useResource(proposalKey(id), () => proposalsApi.get(id), {
    // Download links expire; renew them before they do.
    expiresAt: (data) => data.urlsExpireAt,
    // A new version shows, never the one before it.
    skipOutdated: true,
  });
  // The last two proposals opened stay loaded.
  const opened = Boolean(detail.data);
  useEffect(() => { if (opened) keptProposals.open(id); }, [id, opened]);
  useLayoutEffect(() => () => keptProposals.leave(id), [id]);
  // The proposal's lead, and the lead's event once it has one.
  const leadId = detail.data?.leadId ?? "";
  const lead = useResource(["lead", leadId], () => leadsApi.get(leadId), { enabled: Boolean(leadId) && can("leads.read"), skipOutdated: true });
  const eventId = detail.data?.eventId ?? "";
  const event = useResource(["event", eventId], () => eventsApi.get(eventId), { enabled: Boolean(eventId), skipOutdated: true });
  const eventTitle = event.data?.title ?? (lead.data?.eventName || lead.data?.name) ?? detail.data?.title ?? "Proposal";
  const facts = useRecordFacts({ event: event.data, lead: lead.data, clientId: detail.data?.clientId, loading: event.loading || lead.loading });
  const currentVersion = detail.data?.versions.find((version) => version.current);
  // The document loads once its card scrolls into view and the file's link works,
  // or is there already.
  const [seen, setSeen] = useState(false);
  const wanted = currentVersion && ((seen && !detail.renewing) || keptProposals.file(id, currentVersion.id)) ? currentVersion : undefined;
  const show = useCallback(() => setSeen(true), []);
  const [pages, setPages] = useState(0);
  const pdf = useProposalPdf(wanted, id);
  // The event's BEO, for whoever may see BEOs.
  const beo = useResource(["event-beo", eventId], () => beoApi.get(eventId), { enabled: Boolean(eventId) && can("beos.read"), skipOutdated: true });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const uploadError = useUploadError();
  const proposalMore = useProposalMore();
  // Generate BEO: a version read from a file opens its review first.
  const [reviewing, setReviewing] = useState(false);
  const generateBeo = useGenerateBeo({ onNeedsReview: () => setReviewing(true), onChanged: () => { detail.reload(); beo.reload(); }, setError });
  // Send Proposal's dialog: from the header's button, or More › Send Again….
  const [sendOpen, setSendOpen] = useState<{ again: boolean } | null>(null);
  // The current version's PDF as this page has it, loaded now when its card
  // was never in view.
  const versionPdf = async (versionId: string) => {
    if (currentVersion?.id !== versionId) throw new Error("This proposal has a newer version. Reload the page and send that one.");
    show();
    return (await pdf.ready()).blob;
  };

  const run = async (change: () => Promise<ProposalDetail>) => {
    setError("");
    setBusy(true);
    try {
      detail.replace(await change());
      event.reload();
      return true;
    } catch (cause) {
      setError(uploadError(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const back = <TrailBackLink to={eventId ? `/events/${eventId}` : "/proposals"}><T id="proposal-page.back">← Back</T></TrailBackLink>;
  if (detail.error) return <>{back}<ErrorText message={detail.error} /></>;
  if (!detail.data) return <RecordPlaceholder pageKey="proposals.detail" columns={proposalColumns} cards={placeholderCards} />;
  const p = detail.data;
  // Whoever writes proposals edits the document, unless its lead is Lost.
  const editable = canWrite && takesNewVersions(p.leadStatus);

  const leave = () => {
    // Back to where the person came from, else the record.
    const fromInside = (location.state as { navigationTrail?: unknown[] } | null)?.navigationTrail?.length;
    if (fromInside || window.history.length > 1) navigate(-1);
    else navigate(leadPath(p.leadId, p.eventId), { replace: true });
  };
  const more = proposalMore(p, { run, onDeleted: leave, onSendAgain: () => setSendOpen({ again: true }) });

  const makeBeo = () => { if (p.eventId) void generateBeo.generate({ id: p.id, eventId: p.eventId }); };
  // The BEO field: the event's BEO, or the action that makes it, greyed out
  // while the lead has no event yet. Whoever can't make one reads None.
  const beoView = beo.data;
  const beoId = beoView?.exists ? beoView.id : null;
  const beoValue = beoId ? <RecordBubble kind="beo" to={`/events/${p.eventId}/beo/${beoId}`}>{eventTitle}</RecordBubble>
    : p.eventId && !beoView ? "—"
    : !can("events.write") ? <T id="proposal-page.glance.beo-none">None</T>
    : <GenerateBeoButton busy={generateBeo.busy} disabled={!p.eventId} onClick={() => makeBeo()} />;
  const beoSubline = beoId
    ? (beoView?.source?.version ? <T id="proposal-page.glance.built-from" values={{ version: beoView.source.version }}>{"built from v{version}"}</T> : null)
    : !p.eventId && can("events.write") ? <T id="proposal-page.glance.beo-from-closing">Available from Closing</T> : null;

  // The document editor: on the current version, read from its PDF when that is
  // all there is, or from the default template when there is no version yet.
  const edit = editable && (
    <LayoutItem id="proposal-page.edit-document" name="Edit">
      <Button shortcut="edit-record" variant="outline" asChild data-usage="proposal.edit"><Link to={`/proposals/${p.id}/edit`}><FilePenLine size={14} aria-hidden /><T id="proposal-page.document.edit">Edit</T></Link></Button>
    </LayoutItem>
  );

  return (
    <>
      {back}
      <PageHeader pageKey="proposals.detail" title={p.title} titleAside={
        <span className="document-header-badges">
          {/* the event's Active proposal, or the action to make it so. */}
          {p.active ? <ActiveProposalBadge header /> : <MakeActiveButton header proposal={p} onChanged={() => { detail.reload(); lead.reload(); event.reload(); beo.reload(); }} />}
          {p.unfinished && <span className="badge proposal-file-unfinished"><T id="event-proposals.proposal-row.unfinished">Unfinished</T></span>}
        </span>
      }>
        {/* The record header rule, with Edit in the Document card: Send Proposal
            for whoever writes proposals, Documents (the event's, this proposal
            marked when it is the active one) and More. */}
        <RecordHeaderActions
          main={canWrite && (
            <LayoutItem id="proposal-page.send" name="Send Proposal">
              <SendProposalButton proposal={p} onSend={() => setSendOpen({ again: false })} />
            </LayoutItem>
          )}
          documents={p.eventId && <EventDocsMenu eventId={p.eventId} current={p.active ? "proposal" : undefined} />}
          more={more.items}
          moreExtra={more.extra}
        />
      </PageHeader>
      <ErrorText message={error} />
      <RetiredNotice />
      {reviewing && currentVersion && (
        <ProposalReviewDialog proposalId={p.id} version={currentVersion} canWrite={canWrite}
          onClose={() => setReviewing(false)} onSaved={() => { setReviewing(false); makeBeo(); }} />
      )}
      {sendOpen && (
        <SendProposalDialog proposal={p} again={sendOpen.again} pdf={versionPdf} fileTitle={eventTitle}
          onClose={() => setSendOpen(null)}
          onSent={(sent) => {
            // The proposal is Sent and its lead moved to P Sent.
            detail.replace(sent.proposal);
            if (can("leads.read")) lead.reload();
          }} />
      )}
      <PageGrid pageKey="proposals.detail"
        record={{ source: "proposals", id: p.id, row: p as unknown as Record<string, unknown> }}
        columns={proposalColumns} blockIds={["at-a-glance", "notes", "document"]}>
        <Block id="at-a-glance" name="At a Glance" h={4}>
          {/* An Admin can choose other fields, the total, version and lead's status among them. */}
          <AtAGlance source="proposals" row={p as unknown as Record<string, unknown>} values={{
            event: facts.event.value,
            client: facts.client.value,
            date: facts.date.value,
            venue: facts.venue.value,
            guests: facts.guests.value,
            beo: beoValue,
            leadStatus: <StatusPill status={p.leadStatus} />,
            total: p.pricing ? formatCents(p.pricing.totalCents) : "—",
            currentVersion: p.currentVersion ? <T id="proposal-page.glance.version" values={{ number: p.currentVersion }}>{"v{number}"}</T> : <T id="event-proposals.proposal-drawer.none-yet">None yet</T>,
          }} sublines={{
            client: facts.client.subline,
            date: facts.date.subline,
            venue: facts.venue.subline,
            beo: beoSubline,
          }} />
        </Block>
        <Block id="notes" name="Notes" h={8}><NotesCard place={{ kind: "proposal", key: p.id }} /></Block>
        <Block id="document" name="Document" h={30}>
          {currentVersion ? (
            <DocumentCard edit={edit} file={{ url: pdf.pdf?.url ?? null, ready: pdf.ready }} pages={pages} onSeen={show}>
              <SignatureStatus proposal={p} sending={more.sending} />
              <ProposalPdfView pdf={pdf} onPages={setPages} />
            </DocumentCard>
          ) : (
            <DocumentCard file={null} pages={0}>
              <div className="document-card-start">
                <EmptyState icon={FileText} title={<T id="proposal-page.document.no-version">No version yet.</T>} />
                {canWrite && <p className="muted"><T id="proposal-send.no-version">Add a version before it can be sent</T></p>}
                {editable && (
                  <div className="document-card-start__actions">
                    {edit}
                    <Button variant="outline" disabled={busy} onClick={more.upload}><Upload size={14} aria-hidden /><T id="proposal-page.toolbar.upload-new-version">Upload New Version</T></Button>
                    <Button variant="outline" asChild><Link to={`/proposals/${p.id}/edit?new=template`}><FilePlus2 size={14} aria-hidden /><T id="proposal-page.toolbar.new-from-template">New From Template</T></Link></Button>
                  </div>
                )}
                {canWrite && !editable && <p className="muted">{lostLeadRefusal}</p>}
              </div>
            </DocumentCard>
          )}
        </Block>
      </PageGrid>
    </>
  );
}
