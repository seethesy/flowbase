import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { FilePenLine, Printer } from "lucide-react";
import type { BeoView } from "../../../shared/beo";
import type { FlowEvent } from "../../../shared/core-records";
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
import { proposalsApi } from "../../services/proposals";
import { when } from "../events/event-list";
import { ChangeLogCard, DocumentCard, DocumentClientCard, DocumentEventCard, clientKindText, useClientSummary } from "../sales/document-page";
import { LayoutPages, useDocumentLayout } from "../documents/render/document-preview";
import type { ExportFormat } from "../documents/export/file-names";
import { PrintBusy, usePdfPrint } from "../../components/print/print-document";
import { RecordHeaderActions, type MoreItems } from "../../components/shared/record-header";
import { EventDocsMenu } from "../events/event-docs";
import { beoPdf, downloadBeo, useBeoDocument, useBeoPdfUrl } from "./beo-document";
import { ImportBeoDrawer } from "./import-beo";
import { OfflineCopyButton } from "./offline-copy";
import { uuidPattern } from "../../../shared/app-usage";
import { usageStep } from "../../app/usage";

// The BEO's own page, /events/<event id>/beo/<beo id>, in Option A
// with the Proposal page's layout: the header (Edit for the BEO editor,
// Documents, More), At a glance, the Document (its pages as Print, the PDF and
// Word draw them) and BEO details, and a rail of Event, Client and the Change
// log. The BEO's parts are edited in the BEO editor (/edit), not here. The beo
// id in the address must belong to the event.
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
  const docs = useResource(["event-docs", id], () => eventsApi.docs(id));
  const proposalAllowed = Boolean(docs.data?.proposal.allowed);
  const sourceId = beo.data?.source?.proposalId ?? null;
  const activeId = proposalIdOf(docs.data?.proposal.url);
  const source = useResource(["proposal", sourceId ?? ""], () => proposalsApi.get(sourceId!), { enabled: proposalAllowed && Boolean(sourceId) });
  const active = useResource(["proposal", activeId ?? ""], () => proposalsApi.get(activeId!), { enabled: proposalAllowed && Boolean(activeId) && activeId !== sourceId });
  const client = useClientSummary(event.data?.client?.id);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  // The document is drawn once its card is in view.
  const [seen, setSeen] = useState(false);
  const show = useCallback(() => setSeen(true), []);
  const doc = useBeoDocument(id, exists && seen);
  const { layout, error: layoutError } = useDocumentLayout(doc.model);
  const pdfUrl = useBeoPdfUrl(doc.input);
  // Print opens the print dialog over this page.
  const printer = usePdfPrint();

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
  const guests = data.content.summary.guestCount ?? e.guestCount;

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
  // Import BEO for whoever may edit it.
  const downloadAs = (format: ExportFormat) => {
    setError("");
    void doc.ready().then((input) => downloadBeo(input, format)).catch((cause: Error) => setError(cause.message));
  };
  const print = () => {
    setError("");
    void doc.ready().then(beoPdf).then(printer.print).catch((cause: Error) => setError(cause.message));
  };
  const more: MoreItems = [
    // Print opens the print dialog over this page.
    { id: "print", text: "Print", label: <T id="event-beo.event-beo-section.print">Print</T>, disabled: printer.busy, onSelect: print },
    { id: "pdf", text: "Download PDF", label: <T id="beo-page.more.download-pdf">Download PDF</T>, onSelect: () => downloadAs("pdf") },
    { id: "docx", text: "Download Word", label: <T id="beo-page.more.download-word">Download Word</T>, onSelect: () => downloadAs("docx") },
    data.canEdit && { id: "import", text: "Import BEO", label: <T id="beo.import.button">Import BEO</T>, onSelect: () => setImporting(true) },
  ];

  const tiles: GlanceTile[] = [
    { key: "event", label: <T id="beo-page.glance.event">Event</T>, value: <RecordBubble kind="event" id={e.id}>{e.title}</RecordBubble>, subline: when(e) },
    { key: "client", label: <T id="beo-page.glance.client">Client</T>, value: e.client ? <RecordBubble kind="client" id={e.client.id}>{e.client.name}</RecordBubble> : "—",
      subline: client.client.data ? clientKindText(client.client.data.kind) : null },
    { key: "guests", label: <T id="beo-page.glance.guests">Guests</T>, value: guests ?? "—" },
    ...(proposalTile ? [proposalTile] : []),
  ];

  return (
    <>
      {back}
      <PageHeader pageKey="beo.detail" title={<T id="beo-page.title" values={{ event: e.title }}>{"{event} · BEO"}</T>}>
        {/* The record header rule: Edit (the BEO editor), Documents (the
            event's, this BEO marked) and More. */}
        <RecordHeaderActions
          edit={data.id && <LayoutItem id="beo-page.open-editor" name="Edit">
            <Button variant="outline" asChild><Link to={beoEditorPath(e.id, data.id)} data-usage="beo.edit"><FilePenLine size={14} aria-hidden /><T id="beo-page.header.edit">Edit</T></Link></Button>
          </LayoutItem>}
          documents={<EventDocsMenu eventId={e.id} current="beo" />}
          more={more}
          moreExtra={printer.busy && <PrintBusy />}
        />
      </PageHeader>
      {importing && <ImportBeoDrawer event={e} onImported={() => beo.reload()} onClose={() => setImporting(false)} />}
      <ErrorText message={error} />
      <ErrorText message={printer.error} />
      <div className={pageLayout.doc ? "document-page-layout" : "document-page-layout document-default-layout"}>
      <PageGrid pageKey="beo.detail"
        columns={{ columns: [["document", "beo-facts"], ["event", "client", "change-log"]], above: ["at-a-glance"], weights: [2, 1] }}
        blockIds={["at-a-glance", "document", "beo-facts", "event", "client", "change-log"]}>
        <Block id="at-a-glance" name="At a glance" h={4}><GlanceTiles tiles={tiles} /></Block>
        <Block id="document" name="Document" h={30}>
          <DocumentCard openUrl={pdfUrl} pages={layout?.pages.length ?? 0} onSeen={show} actions={<>
            <Button variant="outline" disabled={printer.busy} aria-busy={printer.busy || undefined} onClick={print}>
              {printer.busy ? <PrintBusy /> : <Printer size={14} aria-hidden />}<T id="event-beo.event-beo-section.print">Print</T>
            </Button>
            <OfflineCopyButton eventId={e.id} beoId={data.id!} onError={setError} />
          </>}>
            {() => doc.error || layoutError
              ? <ErrorText message={doc.error || layoutError} />
              : layout ? <LayoutPages layout={layout} /> : <LoadingSkeleton />}
          </DocumentCard>
        </Block>
        <Block id="beo-facts" name="BEO details" h={8}>
          <Section title={<T id="beo-page.details.title">BEO details</T>}>
            <div className="info-grid">
              <InfoItem label={<T id="beo-page.details.production-lead">Production lead</T>}>{data.content.staff.productionLead ?? "—"}</InfoItem>
              <InfoItem label={<T id="beo-page.details.generated-from">Generated from</T>}>
                {data.source ? <T id="event-beo.event-beo-section.from-proposal" values={{ title: data.source.title, version: data.source.version ?? "–" }}>{"From proposal: {title} v{version}"}</T> : "—"}
              </InfoItem>
              <InfoItem wide label={<T id="beo-page.details.notes">Notes</T>}>{data.content.notes.additionalNotes || "—"}</InfoItem>
            </div>
          </Section>
        </Block>
        {/* only what At a glance doesn't already show. */}
        <Block id="event" name="Event" h={6}><DocumentEventCard event={e} besideGlance /></Block>
        <Block id="client" name="Client" h={5}><DocumentClientCard event={e} besideGlance /></Block>
        <Block id="change-log" name="Change log" h={8}>
          <ChangeLogCard entries={data.changes.map((change) => ({
            id: change.id, at: change.changedAt, who: change.changedBy?.name ?? null,
            text: <><strong>{change.fieldLabel}</strong>: {change.from || <T id="event-beo.event-beo-section.empty">(empty)</T>} → {change.to || <T id="event-beo.event-beo-section.empty">(empty)</T>}</>,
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
