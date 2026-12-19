import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { FilePenLine } from "lucide-react";
import type { BeoStatus, BeoView } from "../../../shared/beo";
import type { FlowEvent } from "../../../shared/core-records";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { TrailBackLink } from "../../app/navigation-trail";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { usePageLayout } from "../../app/live-edit/layout-state";
import { GlanceTiles, type GlanceTile } from "../../app/live-edit/glance";
import { Button, ErrorText, InfoItem, LoadingSkeleton, PageHeader, Section, RecordBubble } from "../../components/shared";
import { cachedBeo, isNetworkError } from "../../offline/db";
import { beoApi } from "../../services/beo";
import { eventsApi } from "../../services/core";
import { documentsApi } from "../../services/documents";
import { proposalsApi } from "../../services/proposals";
import { when } from "../events/event-list";
import { ChangeLogCard, DocumentCard, DocumentClientCard, DocumentEventCard, clientKindText, useClientSummary } from "../sales/document-page";
import { ProposalPdfView, type ProposalPdf } from "../sales/proposal-pdf-view";
import { BeoPrintDocument, useBeoPrint } from "./beo-print";
import { PrintBusy } from "../../components/print/print-document";
import { RecordHeaderActions, type MoreItems } from "../../components/shared/record-header";
import { EventDocsMenu } from "../events/event-docs";
import { useBeoDownload } from "./beo-download";
import { BeoStatusPill, BeoStatusSelect } from "./beo-status";
import { ImportBeoDrawer } from "./import-beo";
import { uuidPattern } from "../../../shared/app-usage";
import { usageStep } from "../../app/usage";

// The BEO's own page, /events/<event id>/beo/<beo id>, in Option A
// with the Proposal page's layout: the header (Status bubble, Edit
// for the BEO editor, Documents, More), At a glance, the Document preview and BEO details,
// and a rail of Event, Client, Versions and the Change log. The BEO's parts
// are edited in the BEO editor (/edit), not here. The beo id in the
// address must belong to the event.
export const beoEditorPath = (eventId: string, beoId: string) => `/events/${eventId}/beo/${beoId}/edit`;

// The proposal-side document this BEO links to: the one it was
// built from, else the event's Active proposal.
const proposalIdOf = (url: string | null | undefined) => url?.match(/^\/proposals\/([^/?#]+)/)?.[1] ?? null;

export function BeoPage() {
  const { id = "", beoId = "" } = useParams();
  // The BEO opened: the BEO workflow starts (App usage analytics).
  useEffect(() => {
    if (uuidPattern.test(beoId)) usageStep("beo.opened", { kind: "beo", id: beoId });
  }, [beoId]);
  const pageLayout = usePageLayout("beo.detail", [], null);
  const event = useResource(["beo-page-event", id], async () => {
    try {
      return await eventsApi.get(id);
    } catch (error) {
      // With no signal, the event saved with the offline BEO.
      const saved = isNetworkError(error) ? await cachedBeo(id) : undefined;
      if (!saved) throw error;
      return saved.event;
    }
  });
  const beo = useResource(["event-beo", id], () => beoApi.get(id));
  const exists = Boolean(beo.data?.exists);
  // Saved PDFs of the BEO are its document in Documents (id = the event's id).
  const versions = useResource(["beo-versions", id], () => documentsApi.get(id).then((doc) => doc.versions).catch(() => []), { enabled: exists });
  const docs = useResource(["event-docs", id], () => eventsApi.docs(id));
  const proposalAllowed = Boolean(docs.data?.proposal.allowed);
  const sourceId = beo.data?.source?.proposalId ?? null;
  const activeId = proposalIdOf(docs.data?.proposal.url);
  const source = useResource(["proposal", sourceId ?? ""], () => proposalsApi.get(sourceId!), { enabled: proposalAllowed && Boolean(sourceId) });
  const active = useResource(["proposal", activeId ?? ""], () => proposalsApi.get(activeId!), { enabled: proposalAllowed && Boolean(activeId) && activeId !== sourceId });
  const client = useClientSummary(event.data?.client?.id);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [pages, setPages] = useState(0);
  const [wantPdf, setWantPdf] = useState(false);
  const showPdf = useCallback(() => setWantPdf(true), []);
  const savedPdf = useSavedPdf(wantPdf ? beo.data?.savedPdf?.url ?? null : null, event.data?.title ?? "BEO");
  const download = useBeoDownload(beo.data ?? placeholderView);
  // Print opens the print dialog over this page.
  const printer = useBeoPrint(beo.data);

  const back = (
    <TrailBackLink to={`/events/${id}`}>
      <T id="event-beo.event-beo-page.back-to-event">← Back to event</T>
    </TrailBackLink>
  );
  if (event.error || beo.error)
    return <>{back}<ErrorText message={(event.error ?? beo.error)!} /></>;
  if (!event.data || !beo.data) return <LoadingSkeleton />;
  if (beo.data.id !== beoId.toLowerCase())
    return <>{back}<ErrorText message="BEO not found." /></>;
  const e: FlowEvent = event.data;
  const data: BeoView = beo.data;
  const status: BeoStatus = data.status ?? "working_on";
  const run = async (action: () => Promise<BeoView>) => {
    setError("");
    try {
      beo.replace(await action());
      versions.reload();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  // Waiting for approval asks for approval; Approved approves (the approval
  // rules: who may approve, and what approval marks).
  const choices: BeoStatus[] = [
    ...(data.exists && data.canRequestApproval && status === "working_on" ? ["pending_approval" as const] : []),
    ...(data.exists && data.canApprove && status !== "approved" ? ["approved" as const] : []),
  ];
  const changeStatus = (next: BeoStatus) => {
    if (next === "pending_approval") void run(() => beoApi.requestApproval(id));
    if (next === "approved") void run(() => beoApi.approve(id));
  };
  const marked = data.changes.filter((change) => change.marked);
  const guestsAtApproval = [...marked].sort((a, b) => Date.parse(a.changedAt) - Date.parse(b.changedAt)).find((change) => change.fieldKey === "guest_count")?.from;
  const guests = data.content.summary.guestCount ?? e.guestCount;
  const saved = [...(versions.data ?? [])].sort((a, b) => b.number - a.number);
  const latest = saved[0];
  // Classic BEOs save a PDF only when approved; a structured BEO's approved
  // version is the last one saved before its approval.
  const approvedVersion = data.approvedAt
    ? (data.structured ? saved.find((version) => Date.parse(version.createdAt) <= Date.parse(data.approvedAt!)) : latest)?.id
    : undefined;
  const isApproved = (versionId: string) => data.structured ? versionId === approvedVersion : Boolean(data.approvedAt);
  const openUrl = data.structured ? data.savedPdf?.url ?? null : latest?.url ?? null;

  // The proposal it was built from; when that isn't the active one
  // any more, or there's none, the active proposal too. Said plainly,
  // "From proposal: Holiday party (v1, active)".
  const sourceProposal = source.data;
  const activeProposal = activeId === sourceId ? sourceProposal : active.data;
  const builtFrom = data.source?.version ?? sourceProposal?.currentVersion ?? null;
  const proposalTile: GlanceTile | null = !proposalAllowed ? null : {
    key: "proposal",
    label: <T id="beo-page.glance.proposal">Proposal</T>,
    value: sourceProposal
      ? <span className="glance-other-document">
          <T id="beo-page.glance.from-proposal" values={{ proposal: <RecordBubble kind="proposal" id={sourceProposal.id}>{sourceProposal.title}</RecordBubble> }}>{"From proposal: {proposal}"}</T>
          {" "}<ProposalVersionNote version={builtFrom} active={sourceProposal.active} />
        </span>
      : activeProposal
      ? <span className="glance-other-document">
          <T id="beo-page.glance.active-proposal" values={{ proposal: <RecordBubble kind="proposal" id={activeProposal.id}>{activeProposal.title}</RecordBubble> }}>{"Active proposal: {proposal}"}</T>
          {" "}<ProposalVersionNote version={activeProposal.currentVersion} active />
        </span>
      : <T id="beo-page.glance.no-proposal">No proposal</T>,
    subline: sourceProposal
      ? (sourceProposal.active ? null : <>
          <T id="beo-page.glance.not-active">No longer the active proposal.</T>
          {activeProposal && <> <Link to={`/proposals/${activeProposal.id}`}><T id="beo-page.glance.open-active">Open the active proposal</T></Link></>}
        </>)
      : activeProposal ? <T id="beo-page.glance.not-built-from">This BEO wasn't built from it.</T> : null,
  };

  // More, by the record header rule: Print, Download PDF, Download Word, then
  // Generate BEO (before there is one) and Import BEO for whoever may edit it.
  const downloadAs = (format: "pdf" | "docx") => void download.download(format).catch((cause: Error) => setError(cause.message));
  const more: MoreItems = [
    // Print opens the print dialog over this page.
    { id: "print", text: "Print", label: <T id="event-beo.event-beo-section.print">Print</T>, disabled: printer.busy, onSelect: printer.print },
    { id: "pdf", text: "Download PDF", label: <T id="beo-page.more.download-pdf">Download PDF</T>, onSelect: () => downloadAs("pdf") },
    { id: "docx", text: "Download Word", label: <T id="beo-page.more.download-word">Download Word</T>, onSelect: () => downloadAs("docx") },
    !data.exists && data.canEdit && { id: "generate", text: "Generate BEO", label: <T id="event-beo.event-beo-section.generate-beo">Generate BEO</T>,
      onSelect: () => void run(() => beoApi.generate(id)) },
    data.canEdit && { id: "import", text: "Import BEO", label: <T id="beo.import.button">Import BEO</T>, onSelect: () => setImporting(true) },
  ];

  const tiles: GlanceTile[] = [
    { key: "event", label: <T id="beo-page.glance.event">Event</T>, value: <RecordBubble kind="event" id={e.id}>{e.title}</RecordBubble>, subline: when(e) },
    { key: "client", label: <T id="beo-page.glance.client">Client</T>, value: e.client ? <RecordBubble kind="client" id={e.client.id}>{e.client.name}</RecordBubble> : "—",
      subline: client.client.data ? clientKindText(client.client.data.kind) : null },
    { key: "status", label: <T id="beo-page.glance.status">Status</T>, value: <BeoStatusPill status={status} />,
      subline: data.approvedAt ? <T id="beo-page.glance.changes-since-approval" values={{ count: marked.length }}>{"{count} changes since approval"}</T> : null },
    { key: "guests", label: <T id="beo-page.glance.guests">Guests</T>, value: guests ?? "—",
      subline: guestsAtApproval !== undefined && guestsAtApproval !== String(guests ?? "") ? <T id="beo-page.glance.was-at-approval" values={{ count: guestsAtApproval || "—" }}>{"was {count} at approval"}</T> : null },
    { key: "version", label: <T id="beo-page.glance.version">Version</T>,
      value: latest ? <T id="beo-page.glance.version-number" values={{ number: latest.number }}>{"v{number}"}</T> : <T id="beo-page.glance.not-saved">Not saved yet</T>,
      subline: latest ? <T id="beo-page.glance.saved" values={{ date: formatBusinessDate(latest.createdAt) }}>{"saved {date}"}</T> : null },
    ...(proposalTile ? [proposalTile] : []),
  ];

  return (
    <>
      {back}
      <PageHeader pageKey="beo.detail" title={<T id="beo-page.title" values={{ event: e.title }}>{"{event} · BEO"}</T>} titleAside={
        <span className="document-header-badges">
          {choices.length ? <BeoStatusSelect value={status} choices={choices} onChange={changeStatus} /> : <BeoStatusPill status={status} data-testid="beo-status" />}
        </span>
      }>
        {/* The record header rule: Edit (the BEO editor), Documents (the
            event's, this BEO marked) and More. */}
        <RecordHeaderActions
          edit={data.id && <LayoutItem id="beo-page.open-editor" name="Edit">
            <Button variant="outline" asChild><Link to={beoEditorPath(e.id, data.id)}><FilePenLine size={14} aria-hidden /><T id="beo-page.header.edit">Edit</T></Link></Button>
          </LayoutItem>}
          documents={<EventDocsMenu eventId={e.id} current="beo" />}
          more={more}
          moreExtra={printer.busy && <PrintBusy />}
        />
      </PageHeader>
      {download.drawer}
      {printer.printout}
      {importing && <ImportBeoDrawer event={e} onImported={() => beo.reload()} onClose={() => setImporting(false)} />}
      <ErrorText message={error} />
      <ErrorText message={printer.error} />
      <div className={pageLayout.doc ? "document-page-layout" : "document-page-layout document-default-layout"}>
      <PageGrid pageKey="beo.detail"
        columns={{ columns: [["document", "beo-facts"], ["event", "client", "versions", "change-log"]], above: ["at-a-glance"], weights: [2, 1] }}
        blockIds={["at-a-glance", "document", "beo-facts", "event", "client", "versions", "change-log"]}>
        <Block id="at-a-glance" name="At a glance" h={4}><GlanceTiles tiles={tiles} /></Block>
        <Block id="document" name="Document" h={30}>
          <DocumentCard openUrl={openUrl} pages={data.structured ? pages : 0} onSeen={showPdf}>
            {() => !data.exists
              ? <p className="muted"><T id="event-beo.event-beo-section.this-is-a-preview-generate">This is a preview. Generate the BEO to start working on it.</T></p>
              : data.structured
              ? (data.savedPdf
                ? <ProposalPdfView label="BEO PDF" pdf={savedPdf.pdf} error={savedPdf.error} loading={savedPdf.loading} onPages={setPages}
                    loadingLabel={<T id="beo-page.document.loading">Loading BEO…</T>} />
                : <p className="muted"><T id="event-beo.structured.no-pdf">Not saved as a PDF yet. Open the BEO editor and save it.</T></p>)
              // The printout itself, drawn with Print's code.
              : <div className="document-beo-preview theme-light"><BeoPrintDocument view={data} printedAt={formatBusinessDateTime(new Date())} /></div>}
          </DocumentCard>
        </Block>
        <Block id="beo-facts" name="BEO details" h={8}>
          <Section title={<T id="beo-page.details.title">BEO details</T>}>
            <div className="info-grid">
              <InfoItem label={<T id="beo-page.details.status">Status</T>}><BeoStatusPill status={status} /></InfoItem>
              <InfoItem label={<T id="beo-page.details.production-lead">Production lead</T>}>{data.content.staff.productionLead ?? "—"}</InfoItem>
              <InfoItem label={<T id="beo-page.details.generated-from">Generated from</T>}>
                {data.source ? <T id="event-beo.event-beo-section.from-proposal" values={{ title: data.source.title, version: data.source.version ?? "–" }}>{"From proposal: {title} v{version}"}</T> : "—"}
              </InfoItem>
              <InfoItem label={<T id="beo-page.details.last-approved">Last approved</T>}>
                {data.approvedAt ? <>{formatBusinessDateTime(data.approvedAt)}{data.approvedBy && <T id="event-beo.event-beo-section.by" values={{ name: data.approvedBy.name }}>{" by {name}"}</T>}</> : "—"}
              </InfoItem>
              <InfoItem wide label={<T id="beo-page.details.notes">Notes</T>}>{data.content.notes.additionalNotes || "—"}</InfoItem>
            </div>
          </Section>
        </Block>
        {/* only what At a glance doesn't already show. */}
        <Block id="event" name="Event" h={6}><DocumentEventCard event={e} besideGlance /></Block>
        <Block id="client" name="Client" h={5}><DocumentClientCard event={e} besideGlance /></Block>
        <Block id="versions" name="Versions" h={8}>
          <Section title={<T id="beo-page.versions.title">Versions</T>}>
            {saved.length ? (
              <ul className="proposal-versions" aria-label="Versions">
                {saved.map((version) => (
                  <li key={version.id} data-approved={isApproved(version.id) || undefined}>
                    <strong>
                      <T id="beo-page.versions.version" values={{ number: version.number }}>{"Version {number}"}</T>
                      {isApproved(version.id) && <> <span className="badge success"><T id="beo-page.versions.approved">Approved</T></span></>}
                    </strong>
                    {version.url ? <a href={version.url} target="_blank" rel="noreferrer">{version.fileName}</a> : <span>{version.fileName}</span>}
                    <small>{version.uploaderName || <T id="document-page.change-log.someone">Someone</T>} · {formatBusinessDateTime(version.createdAt)}</small>
                  </li>
                ))}
              </ul>
            ) : <p className="muted"><T id="beo-page.versions.none">No saved versions yet.</T></p>}
          </Section>
        </Block>
        <Block id="change-log" name="Change log" h={8}>
          <ChangeLogCard entries={data.changes.map((change) => ({
            id: change.id, at: change.changedAt, who: change.changedBy?.name ?? null,
            text: <><strong>{change.fieldLabel}</strong>: {change.from || <T id="event-beo.event-beo-section.empty">(empty)</T>} → {change.to || <T id="event-beo.event-beo-section.empty">(empty)</T>}</>,
            tag: change.marked ? <T id="beo-page.change-log.after-approval">after approval</T> : undefined,
          }))} />
        </Block>
      </PageGrid>
      </div>
    </>
  );
}

// "(v1, active)", "(v2)" or "(active)": which version, and whether it is the
// event's Active proposal.
function ProposalVersionNote({ version, active }: { version: number | null; active: boolean }): ReactNode {
  if (version && active) return <T id="beo-page.glance.version-active" values={{ version }}>{"(v{version}, active)"}</T>;
  if (version) return <T id="beo-page.glance.version-only" values={{ version }}>{"(v{version})"}</T>;
  return active ? <T id="beo-page.glance.active-only">(active)</T> : null;
}

// A structured BEO's saved PDF as a blob, for the preview.
function useSavedPdf(url: string | null, title: string) {
  const [state, setState] = useState<{ url: string; pdf?: ProposalPdf; error?: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    let objectUrl = "";
    setState({ url });
    fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error("The BEO PDF could not be downloaded.");
        return response.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (live) setState({ url, pdf: { blob, url: objectUrl, fileName: `${title} BEO.pdf` } });
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => { if (live) setState({ url, error: "The BEO PDF couldn't be shown. Open it instead." }); });
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // The signed link changes on reload; the file doesn't.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(url), title]);
  const mine = state && url ? state : null;
  return { pdf: mine?.pdf ?? null, error: mine?.error ?? "", loading: Boolean(url) && !mine?.pdf && !mine?.error };
}

// useBeoDownload needs a view before the BEO has loaded; nothing is drawn
// until a download is asked for.
const placeholderView = { content: { event: { title: "" } } } as unknown as BeoView;
