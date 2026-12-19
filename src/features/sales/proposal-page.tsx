import { discardChanges } from "../../components/shared/dialog";
import { focusInvalidTime } from "../../components/shared/time-input";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { FilePenLine, Pencil, Upload } from "lucide-react";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import {
  proposalStageLabels,
  proposalUploadRefusal,
  uploadableProposalStages,
  type ProposalDetail,
  type ProposalStage,
} from "../../../shared/proposals";
import { formatCents, pricedFromMapping } from "../../../shared/proposal-pricing";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { TrailBackLink } from "../../app/navigation-trail";
import { T, LabelT } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { usePageLayout } from "../../app/live-edit/layout-state";
import { FieldCard } from "../../app/live-edit/field-card";
import { AtAGlance } from "../../app/live-edit/glance";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import {
  RecordPlaceholder,
  Button,
  ConfirmationDialog,
  ErrorText,
  InfoItem,
  LoadingSkeleton,
  PageHeader,
  Section,
  UnsavedLeaveGuard,
  RecordBubble,
} from "../../components/shared";
import { refreshCards } from "../../components/custom-card";
import { StatusPill } from "../../components/ui/status-pill";
import { ActiveProposalBadge, MakeActiveButton } from "./active-proposal";
import { allPages, eventsApi, venuesApi } from "../../services/core";
import { proposalsApi, uploadProposalVersion } from "../../services/proposals";
import { beoApi } from "../../services/beo";
import { useUploadError } from "../common/upload-error";
import { GenerateBeoButton } from "../beo/generate-from-proposal";
import { BeoStatusPill } from "../beo/beo-status";
import type { EventDraft } from "../events/event-form";
import { leadsApi } from "../../services/leads";
import { leadDraftOf, leadInputOf } from "./lead-draft";
import { ProposalDownloadMenu } from "./proposal-download";
import { ProposalPdfView, useProposalPdf } from "./proposal-pdf-view";
import { ProposalStatusControl } from "./proposal-status";
import { useProposalMore } from "./proposal-more";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { EventDocsMenu } from "../events/event-docs";
import { ChangeLogCard, DocumentCard, DocumentClientCard, DocumentEventCard, clientKindText, useClientSummary } from "./document-page";
import { PrintBusy, usePdfPrint } from "../../components/print/print-document";
import {
  EventDetailsEditor,
  PricedLinesEditor,
  lineDraftsOf,
  percentDraftsOf,
  percentRowsOf,
  pricedLinesOf,
  type LineDraft,
  type PercentDraft,
} from "./proposal-edit-fields";
import "../events/event-proposals.css";
import "./proposal-page.css";

// A proposal's own page (/proposals/:id), laid out as
// Option A, like the Event page: the header (Status bubble, Active
// proposal or Make active, Edit, Documents, More), At a glance, the
// Document preview and Proposal details, and a rail of Event, Client, Versions
// and the Change log. The Review, Stage history and Stage and booking cards
// are gone: their actions live in the Status dropdown and More.
// Edit shows the proposal as fields: its own title and notes, the
// record's details (synced: they write the lead/event) and priced line items
// whose totals calculate as they are typed. Save makes a new version from the
// proposal template.

const stamp = formatBusinessDateTime;
const kilobytes = (size: number) => `${Math.max(1, Math.round(size / 1024))} KB`;

function StageText({ stage }: { stage: string }) {
  const label = proposalStageLabels[stage as ProposalStage];
  return label ? <LabelT id="labels.proposal-stage" value={stage}>{label}</LabelT> : <>{stage}</>;
}

// What Edit mode holds until Save or Cancel.
type EditDraft = {
  facts: { title: string; notes: string };
  event: EventDraft | null;
  lines: LineDraft[];
  percentRows: PercentDraft[];
};

// The page's code-default columns, for its grid and its placeholder.
const proposalColumns = { columns: [["document", "proposal-facts"], ["event", "client", "versions", "change-log"]], above: ["at-a-glance"], weights: [2, 1] };

export function ProposalPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { can } = usePermissions();
  const canWrite = can("proposals.write");
  const detail = useResource(["proposal", id], () => proposalsApi.get(id), {
    // Download links expire; renew them before they do.
    expiresAt: (data) => data.urlsExpireAt,
  });
  // The proposal's lead, and the lead's event once it has one.
  const leadId = detail.data?.leadId ?? "";
  const lead = useResource(["lead", leadId], () => leadsApi.get(leadId), { enabled: Boolean(leadId) && can("leads.read") });
  const eventId = detail.data?.eventId ?? "";
  const event = useResource(["event", eventId], () => eventsApi.get(eventId), { enabled: Boolean(eventId) });
  const eventTitle = event.data?.title ?? (lead.data?.eventName || lead.data?.name) ?? detail.data?.title ?? "Proposal";
  const currentVersion = detail.data?.versions.find((version) => version.current);
  // The Document preview loads once it scrolls into view, or for Print.
  const [wantPdf, setWantPdf] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [pages, setPages] = useState(0);
  const pdf = useProposalPdf(eventTitle, wantPdf ? currentVersion : undefined);
  // The rail and glance: the event's documents (its BEO, when the
  // viewer may see BEOs), this proposal's signed contract and addendums.
  const docs = useResource(["event-docs", eventId], () => eventsApi.docs(eventId), { enabled: Boolean(eventId) });
  const contracts = useResource(["proposal-contracts", eventId], () => proposalsApi.contracts(eventId), { enabled: Boolean(eventId) });
  const addendums = useResource(["proposal-addendums", eventId], () => proposalsApi.addendums(eventId), { enabled: Boolean(eventId) });
  const beoAllowed = Boolean(docs.data?.beo.allowed);
  const beo = useResource(["event-beo", eventId], () => beoApi.get(eventId), { enabled: Boolean(eventId) && beoAllowed });
  const client = useClientSummary(detail.data?.clientId ?? event.data?.client?.id);
  const [error, setError] = useState("");
  // Print waits for the PDF, then opens the print dialog over this
  // page; the button spins meanwhile.
  const pdfPrint = usePdfPrint();
  useEffect(() => {
    if (!printing) return;
    if (pdf.pdf) {
      setPrinting(false);
      void pdfPrint.print(pdf.pdf.blob);
    } else if (pdf.error) {
      setPrinting(false);
      pdfPrint.setError(pdf.error);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the print state changes on every render.
  }, [printing, pdf.pdf, pdf.error]);
  const printBusy = printing || pdfPrint.busy;
  const [busy, setBusy] = useState(false);
  const uploadError = useUploadError();
  // Edit mode.
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [base, setBase] = useState<EditDraft | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [editError, setEditError] = useState("");
  const editing = draft !== null;
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), { reference: true, enabled: editing });
  // A different proposal (same page component) leaves Edit mode.
  const [draftFor, setDraftFor] = useState(id);
  const versionInput = useRef<HTMLInputElement>(null);
  const showPdf = useCallback(() => setWantPdf(true), []);
  const pageLayout = usePageLayout("proposals.detail", [], null);
  const proposalMore = useProposalMore();
  if (draftFor !== id) {
    setDraftFor(id);
    setDraft(null);
    setBase(null);
    setEditError("");
  }

  const run = async (change: () => Promise<ProposalDetail>) => {
    setError("");
    setBusy(true);
    try {
      detail.replace(await change());
      event.reload();
      contracts.reload();
      addendums.reload();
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
  // Then the PDF view's own indicator, until its pages are drawn.
  if (!detail.data) return <RecordPlaceholder pageKey="proposals.detail" columns={proposalColumns} />;
  const p = detail.data;
  const mayUpload = (uploadableProposalStages as readonly ProposalStage[]).includes(p.stage);

  const startEditing = async () => {
    setEditError("");
    try {
      // The lead's details as they are now.
      const [current, mapping] = await Promise.all([
        leadsApi.get(p.leadId),
        p.pricing ? Promise.resolve(null) : proposalsApi.mapping(p.id).then((found) => found ?? proposalsApi.previousMapping(p.id)).catch(() => null),
      ]);
      const next: EditDraft = {
        facts: { title: p.title, notes: p.notes },
        event: leadDraftOf(current),
        lines: lineDraftsOf(p.pricing?.lines ?? pricedFromMapping(mapping?.lines ?? [])),
        percentRows: percentDraftsOf(p.pricing?.percentRows ?? []),
      };
      lead.replace(current);
      setBase(next);
      setDraft(next);
    } catch (cause) {
      setEditError((cause as Error).message);
    }
  };
  const changed = (key: keyof EditDraft) => Boolean(draft && base && JSON.stringify(draft[key]) !== JSON.stringify(base[key]));
  const dirty = editing && (changed("facts") || changed("event") || changed("lines") || changed("percentRows"));
  const cancelEditing = async () => {
    if (dirty && !(await discardChanges())) return;
    setDraft(null);
    setBase(null);
    setEditError("");
  };
  const save = async (replaceConfirmed: boolean) => {
    if (focusInvalidTime()) return;
    if (!draft || !base) return;
    // A change to the record's details or the priced lines makes a new version;
    // the proposal's own title and notes alone don't.
    const newVersion = changed("event") || changed("lines") || changed("percentRows");
    if (!draft.facts.title.trim()) return setEditError("Title is required.");
    const priced = pricedLinesOf(draft.lines);
    if (priced.error) return setEditError(priced.error);
    const percents = percentRowsOf(draft.percentRows);
    if (percents.error) return setEditError(percents.error);
    if (draft.event && !draft.event.title.trim())
      return setEditError("The event's name is required.");
    // Refused before anything is saved.
    if (newVersion && !mayUpload) return setEditError(proposalUploadRefusal(p.stage));
    // An uploaded or hand-edited version is replaced only once confirmed.
    if (newVersion && p.currentVersion && !p.currentGenerated && !replaceConfirmed) return setConfirmReplace(true);
    setBusy(true);
    setEditError("");
    try {
      if (changed("facts")) detail.replace(await proposalsApi.update(p.id, { title: draft.facts.title.trim(), notes: draft.facts.notes }));
      if (changed("event") && draft.event) lead.replace(await leadsApi.update(p.leadId, leadInputOf(draft.event)));
      if (newVersion)
        detail.replace(await proposalsApi.generate(p.id, { lines: priced.lines, percentRows: percents.rows, confirmReplace: replaceConfirmed }));
      else detail.reload();
      setDraft(null);
      setBase(null);
      // The page's "This record" cards show the saved values (as useRecordEdit does).
      void refreshCards();
    } catch (cause) {
      setEditError(uploadError(cause));
    } finally {
      setBusy(false);
    }
  };

  const leave = () => {
    // Back to where the person came from, else the record.
    const fromInside = (location.state as { navigationTrail?: unknown[] } | null)?.navigationTrail?.length;
    if (fromInside || window.history.length > 1) navigate(-1);
    else navigate(p.eventId ? `/events/${p.eventId}` : `/leads/${p.leadId}`, { replace: true });
  };

  const inputs: Partial<Record<string, ReactNode | null>> = draft
    ? {
        title: <input aria-label="Title" value={draft.facts.title} maxLength={200} onChange={(e) => setDraft({ ...draft, facts: { ...draft.facts, title: e.target.value } })} />,
        notes: <textarea aria-label="Notes" value={draft.facts.notes} maxLength={5000} onChange={(e) => setDraft({ ...draft, facts: { ...draft.facts, notes: e.target.value } })} />,
      }
    : {};
  const editor = draft ? recordFieldEditor({ source: "proposals", inputs }) : null;


  const reloadAll = () => { detail.reload(); lead.reload(); event.reload(); contracts.reload(); addendums.reload(); beo.reload(); };
  const e = event.data;
  const contract = contracts.data?.filter((each) => each.proposalId === p.id).sort((a, b) => Date.parse(b.signedAt) - Date.parse(a.signedAt))[0];
  const addendum = addendums.data?.filter((each) => each.proposalId === p.id).sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))[0];
  const beoView = beo.data;
  const beoUrl = docs.data?.beo.url ?? null;
  // The header's Edit (the former Edit document): the document editor
  // for a version it can edit, or for no
  // version yet, where it starts from the default template; else the page's
  // own Edit mode.
  const editDocument = canWrite && mayUpload
    ? (!currentVersion || currentVersion.docx || currentVersion.structured
      ? <Button variant="outline" asChild data-usage="proposal.edit"><Link to={`/proposals/${p.id}/edit`}><FilePenLine size={14} aria-hidden /><T id="proposal-page.header.edit">Edit</T></Link></Button>
      : <Button variant="outline" disabled={busy || editing} onClick={() => void startEditing()} data-usage="proposal.edit"><FilePenLine size={14} aria-hidden /><T id="proposal-page.header.edit">Edit</T></Button>)
    : null;
  const more = proposalMore(p, { eventTitle, run, onChanged: reloadAll, onDeleted: leave, setError,
    print: { busy: printBusy, start: () => { setWantPdf(true); setPrinting(true); } } });
  const statusDate = p.history[0]?.at;
  // The Proposal details card's Edit: the page's Edit mode.
  const factsAction = canWrite && (
                <span className="page-actions">
                  {editing ? <>
                    <Button variant="outline" onClick={cancelEditing} disabled={busy}><T id="proposal-page.toolbar.cancel">Cancel</T></Button>
                    <Button onClick={() => void save(false)} disabled={busy || !dirty}><T id="proposal-page.toolbar.save">Save</T></Button>
                  </> : <Button variant="outline" onClick={() => void startEditing()} disabled={busy} data-usage="proposal.edit"><Pencil size={14} aria-hidden /><T id="proposal-page.toolbar.edit">Edit</T></Button>}
                </span>);

  // The event's BEO, beside this proposal.
  const beoTile = !beoAllowed ? null : beoView?.exists && beoView.status ? (
    <span className="glance-other-document">
      {beoUrl ? <Link to={beoUrl} aria-label="Open the BEO"><BeoStatusPill status={beoView.status} /></Link> : <BeoStatusPill status={beoView.status} />}
    </span>
  ) : beoView ? <T id="proposal-page.glance.no-beo">No BEO yet</T> : "—";
  const beoSubline = !beoAllowed ? null : beoView?.exists
    ? (beoView.source?.version ? <T id="proposal-page.glance.built-from" values={{ version: beoView.source.version }}>{"built from v{version}"}</T> : null)
    : beoView && p.eventId && <GenerateBeoButton proposal={{ id: p.id, eventId: p.eventId, stage: p.stage }} onNeedsReview={() => setError("Review the current version first: More › Request approval.")} />;

  return (
    <>
      {back}
      <PageHeader pageKey="proposals.detail" title={p.title} titleAside={
        <span className="document-header-badges">
          {/* Status (the stage) as a bubble; choosing one opens its form. */}
          <ProposalStatusControl proposal={p} canWrite={canWrite} run={run} onChanged={reloadAll} />
          {/* the event's Active proposal, or the action to make it so. */}
          {p.active ? <ActiveProposalBadge header /> : <MakeActiveButton header proposal={p} onChanged={reloadAll} />}
          {p.unfinished && <span className="badge proposal-file-unfinished"><T id="event-proposals.proposal-row.unfinished">Unfinished</T></span>}
          {p.approvalStatus && <span className="badge neutral" data-testid="proposal-approval">{p.approvalStatus === "pending" ? <T id="event-proposals.proposal-row.awaiting-approval">Awaiting approval</T> : p.approvalStatus === "approved" ? <T id="event-proposals.proposal-row.approved">Approved</T> : p.approvalStatus}</span>}
        </span>
      }>
        {/* The record header rule: Edit, Documents (the event's, this proposal
            marked when it is the active one) and More; the spinner beside
            More while Print waits for the PDF. */}
        <RecordHeaderActions
          edit={editDocument && <LayoutItem id="proposal-page.edit-document" name="Edit">{editDocument}</LayoutItem>}
          documents={p.eventId && <EventDocsMenu eventId={p.eventId} current={p.active ? "proposal" : undefined} />}
          more={more.items}
          moreExtra={<>{printBusy && <PrintBusy />}{more.extra}</>}
        />
      </PageHeader>
      <ErrorText message={error} />
      <ErrorText message={pdfPrint.error} />
      <ErrorText message={editError} />
      {confirmReplace && (
        <ConfirmationDialog open onClose={() => setConfirmReplace(false)}
          title={<T id="proposal-page.replace.title">Replace the current wording?</T>}
          confirmLabel={<T id="proposal-page.replace.confirm">Save new version</T>}
          onConfirm={async () => { setConfirmReplace(false); await save(true); }}>
          <T id="proposal-page.replace.body">The current version was uploaded or edited by hand. Saving makes a new version from the proposal template, so that wording is kept only in the earlier versions.</T>
        </ConfirmationDialog>
      )}
      {editing && <UnsavedLeaveGuard dirty={dirty} />}
      <RecordEditing source="proposals" editor={editor}>
        <div className={pageLayout.doc ? "document-page-layout" : "document-page-layout document-default-layout"}>
        <PageGrid pageKey="proposals.detail"
          record={{ source: "proposals", id: p.id, row: p as unknown as Record<string, unknown> }}
          columns={proposalColumns}
          blockIds={["at-a-glance", "document", "proposal-facts", "event", "client", "versions", "change-log"]}>
          <Block id="at-a-glance" name="At a glance" h={4}>
            {/* Event, Client, Total, Version; BEO.
                Status only as the header's bubble (an Admin can still add it). */}
            <AtAGlance source="proposals" row={p as unknown as Record<string, unknown>} values={{
              event: e ? <RecordBubble kind="event" id={e.id}>{e.title}</RecordBubble>
                : lead.data ? <RecordBubble kind="lead" id={lead.data.id}>{lead.data.eventName || lead.data.name}</RecordBubble> : "—",
              client: e?.client ? <RecordBubble kind="client" id={e.client.id}>{e.client.name}</RecordBubble> : "—",
              stage: <StatusPill status={p.stage} />,
              total: p.pricing ? formatCents(p.pricing.totalCents) : "—",
              currentVersion: p.currentVersion ? <T id="proposal-page.glance.version" values={{ number: p.currentVersion }}>{"v{number}"}</T> : <T id="event-proposals.proposal-drawer.none-yet">None yet</T>,
              ...(beoTile !== null ? { beo: beoTile } : {}),
            }} sublines={{
              event: e ? formatBusinessDate(e.date) : lead.data?.eventDate ? formatBusinessDate(lead.data.eventDate) : null,
              client: client.client.data ? clientKindText(client.client.data.kind) : null,
              stage: statusDate ? <T id="proposal-page.glance.since" values={{ date: formatBusinessDate(statusDate) }}>{"since {date}"}</T> : null,
              total: (e?.guestCount ?? lead.data?.guestCount) != null ? <T id="proposal-page.glance.guests" values={{ count: (e?.guestCount ?? lead.data?.guestCount)! }}>{"{count} guests"}</T> : null,
              currentVersion: addendum
                ? <T id="proposal-page.glance.addendum-sent" values={{ date: formatBusinessDate(addendum.sentAt) }}>{"Addendum sent {date}"}</T>
                : p.active ? <T id="proposal-page.glance.active">★ Active proposal</T> : null,
              beo: beoSubline,
            }} />
          </Block>
          <Block id="document" name="Document" h={30}>
            {editing && draft ? (
              <div className="proposal-edit-fields">
                {draft.event ? (
                  <EventDetailsEditor draft={draft.event}
                    onChange={(next) => setDraft({ ...draft, event: next })}
                    venues={venues.data ?? []} />
                ) : <LoadingSkeleton />}
                <PricedLinesEditor lines={draft.lines} percentRows={draft.percentRows}
                  onChange={(lines) => setDraft({ ...draft, lines })}
                  onChangePercentRows={(percentRows) => setDraft({ ...draft, percentRows })} />
              </div>
            ) : (
              <DocumentCard openUrl={pdf.pdf?.url ?? null} pages={pages} onSeen={showPdf}>
                {() => currentVersion
                  ? <ProposalPdfView pdf={pdf.pdf} error={pdf.error} loading={pdf.loading} onPages={setPages} />
                  : <p className="muted"><T id="proposal-page.no-pdf-yet">Upload a version to see its PDF here.</T></p>}
              </DocumentCard>
            )}
          </Block>
          <Block id="proposal-facts" name="Proposal details" h={8}>
            <FieldCard cardKey="proposal-facts" source="proposals" row={p as unknown as Record<string, unknown>}
              title={<T id="event-proposals.proposal-drawer.proposal-details">Proposal details</T>}
              fields={["title", "assignedSalesperson", "sentAt", "notes"]} action={factsAction}>
              <Section title={<T id="event-proposals.proposal-drawer.proposal-details">Proposal details</T>} action={factsAction}>
              <div className="info-grid">
                <InfoItem label={<T id="event-proposals.proposal-form.title">Title *</T>} editing={editing} input={inputs.title ?? undefined}>{p.title}</InfoItem>
                <InfoItem label={<T id="event-proposals.proposal-drawer.salesperson">Salesperson</T>} editing={editing}>{p.assignedSalesperson?.name || "—"}</InfoItem>
                <InfoItem label={<T id="proposal-page.details.active">Active proposal</T>} editing={editing}>
                  {p.active ? <T id="proposal-page.details.active-yes">Yes</T> : <T id="proposal-page.details.active-no">No</T>}
                </InfoItem>
                <InfoItem label={<T id="proposal-page.details.sent">Sent</T>} editing={editing}>
                  {p.sentAt ? <T id="proposal-page.details.sent-on" values={{ date: formatBusinessDate(p.sentAt), method: sentMethodLabel(p.sentMethod) }}>{"{date} by {method}"}</T> : "—"}
                </InfoItem>
                <InfoItem label={<T id="proposal-page.details.signed-contract">Signed contract</T>} editing={editing}>
                  {contract ? <T id="proposal-page.details.signed-on" values={{ date: formatBusinessDate(contract.signedAt), signer: contract.clientSigner }}>{"Signed {date} by {signer}"}</T> : "—"}
                </InfoItem>
                <InfoItem wide label={<T id="event-proposals.proposal-drawer.notes">Notes</T>} editing={editing} input={inputs.notes ?? undefined}>{p.notes || "—"}</InfoItem>
              </div>
              {p.stage === "lost" && p.lostReason && (
                <p className="muted"><T id="event-proposals.proposal-drawer.lost" values={{ lostReason: p.lostReason }}>{"Lost: {lostReason}"}</T></p>
              )}
              </Section>
            </FieldCard>
          </Block>
          <Block id="event" name="Event" h={6}><DocumentEventCard event={e} /></Block>
          <Block id="client" name="Client" h={5}><DocumentClientCard event={e} /></Block>
          <Block id="versions" name="Versions" h={8}>
            <Section title={<T id="event-proposals.proposal-drawer.versions">{" Versions"}</T>} action={canWrite && (
                <Button variant="outline" disabled={busy} onClick={() => {
                  if (!mayUpload) return setError(proposalUploadRefusal(p.stage));
                  versionInput.current?.click();
                }}>
                  <Upload size={14} aria-hidden /><T id="proposal-page.versions.upload">Upload</T>
                </Button>
            )}>
            {canWrite && <input ref={versionInput} type="file" multiple hidden aria-label="Upload a new version (.docx or PDF)"
                    accept=".docx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf"
                    onChange={(change) => {
                      const files = [...(change.target.files ?? [])];
                      change.target.value = "";
                      if (files.length) void run(() => uploadProposalVersion(p.id, files));
                    }} />}
            {p.versions.length ? (
              <ul className="proposal-versions" aria-label="Versions">
                {p.versions.map((version) => (
                  <li key={version.id}>
                    <strong>
                      <T id="event-proposals.proposal-drawer.version-3" values={{ number: version.number }}>{"Version {number}"}</T>
                      {version.current && <T id="event-proposals.proposal-drawer.current">{" (current)"}</T>}
                    </strong>
                    {version.docx && <><a href={version.docx.url} target="_blank" rel="noreferrer">{version.docx.fileName}</a>
                    <small>{kilobytes(version.docx.size)}</small></>}
                    {version.pdf && <a href={version.pdf.url} target="_blank" rel="noreferrer">{version.pdf.fileName}</a>}
                    <small>{version.uploadedBy?.name || <T id="event-proposals.proposal-drawer.someone">Someone</T>} · {stamp(version.uploadedAt)}</small>
                    {version.sentAt && <small><T id="event-proposals.proposal-drawer.sent-by" values={{ stamp: stamp(version.sentAt), sentMethod: version.sentMethod }}>{"Sent {stamp} by {sentMethod}"}</T></small>}
                    {/* Word or PDF of this version. */}
                    <ProposalDownloadMenu eventTitle={eventTitle} title={p.title} version={version} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted"><T id="event-proposals.proposal-drawer.no-versions-uploaded-yet">No versions uploaded yet.</T></p>
            )}
            </Section>
          </Block>
          <Block id="change-log" name="Change log" h={8}>
            {/* what the Stage history card showed, with the
                proposal's field changes, in one list. */}
            <ChangeLogCard entries={[
              ...p.history.map((change) => ({
                id: change.id, at: change.at, who: change.actor?.name ?? null,
                text: change.from
                  ? <><T id="proposal-page.change-log.status">{"Status: "}</T><StageText stage={change.from} /> → <StageText stage={change.to} />{change.reason && ` · ${change.reason}`}</>
                  : <T id="event-proposals.proposal-drawer.created-in" values={{ proposalStageLabels: <StageText stage={change.to} /> }}>{"Created in {proposalStageLabels}"}</T>,
              })),
              ...p.changeLog.map((change) => ({
                id: change.id, at: change.at, who: change.actor?.name ?? null,
                text: <><T id="event-proposals.proposal-drawer.version-2">{"Version "}</T>{p.versions.find((version) => version.id === change.versionId)?.number}: {change.path}: {JSON.stringify(change.oldValue)} → {JSON.stringify(change.newValue)}</>,
              })),
            ]} />
          </Block>
        </PageGrid>
        </div>
      </RecordEditing>
    </>
  );
}

const sentMethodLabel = (method: string | null) =>
  method === "google_docs" ? "Google Docs" : method === "email" ? "email" : method || "other";
