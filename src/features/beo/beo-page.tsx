import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { FilePenLine } from "lucide-react";
import type { BeoView } from "../../../shared/beo";
import type { FlowEvent } from "../../../shared/core-records";
import { deletePermission } from "../../../shared/deletions";
import { T, useLiveEdit } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { TrailBackLink } from "../../app/navigation-trail";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { GlanceTiles, type GlanceTile } from "../../app/live-edit/glance";
import { Button, ErrorText, LoadingSkeleton, PageHeader, RecordBubble } from "../../components/shared";
import { cachedBeo, isNetworkError } from "../../offline/db";
import { beoApi } from "../../services/beo";
import { eventsApi } from "../../services/core";
import { proposalsApi } from "../../services/proposals";
import { ChangeLogCard, DocumentCard, DocumentFailed, DocumentLoading } from "../sales/document-page";
import { notSet, useRecordFacts, type RecordFact } from "../common/record-facts";
import { LayoutPages, useDocumentLayout } from "../documents/render/document-preview";
import { RecordHeaderActions, type MoreItems } from "../../components/shared/record-header";
import { usePhone } from "../../components/shared/use-phone";
import { DownloadMenu } from "../documents/export/download-menu";
import { EventDocsMenu } from "../events/event-docs";
import { downloadBeo, useBeoDocument, useBeoPdf } from "./beo-document";
import { BeoPrintMenu } from "./beo-print-menu";
import { DeleteBeoDialog } from "./delete-beo";
import { BeoDetails } from "./details/beo-details";
import { PhoneViewBar, usePhoneView } from "./details/phone-view";
import { useEventChecks } from "./details/pull-checks";
import { ImportBeoDrawer } from "./import-beo";
import { OfflineCopyButton } from "./offline-copy";
import { uuidPattern } from "../../../shared/app-usage";
import { usageStep } from "../../app/usage";

// The BEO's own page, /events/<event id>/beo/<beo id>, laid out like the Proposal
// page: the header (Documents, More), At a glance, the Document with its buttons
// and the Change log, one under another. On a phone it opens in Details (details/),
// with a switch to that. The BEO's parts are edited in the BEO editor (/edit), not
// here. The beo id in the address must belong to the event.
export const beoEditorPath = (eventId: string, beoId: string) => `/events/${eventId}/beo/${beoId}/edit`;

const proposalIdOf = (url: string | null | undefined) => url?.match(/^\/proposals\/([^/?#]+)/)?.[1] ?? null;

const factLabels: Record<RecordFact, ReactNode> = {
  event: <T id="beo-page.glance.event">Event</T>,
  client: <T id="beo-page.glance.client">Client</T>,
  date: <T id="beo-page.glance.date">Date</T>,
  venue: <T id="beo-page.glance.venue">Venue</T>,
  guests: <T id="beo-page.glance.guests">Guests</T>,
};

export function BeoPage() {
  const { id = "", beoId = "" } = useParams();
  const navigate = useNavigate();
  const { can } = usePermissions();
  // The BEO opened: the BEO workflow starts (App usage analytics).
  useEffect(() => {
    if (uuidPattern.test(beoId)) usageStep("beo.opened", { kind: "beo", id: beoId });
  }, [beoId]);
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
  // The lead's Active proposal.
  const docs = useResource(["event-docs", id], () => eventsApi.docs(id));
  const proposalId = proposalIdOf(docs.data?.proposal.url);
  const proposal = useResource(["proposal", proposalId ?? ""], () => proposalsApi.get(proposalId!), { enabled: Boolean(proposalId) });
  const facts = useRecordFacts({ event: event.data });
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // The document is drawn once its card is in view.
  const [seen, setSeen] = useState(false);
  const show = useCallback(() => setSeen(true), []);
  // The live editor arranges the page itself, so it shows that on a phone too.
  const { editing } = useLiveEdit();
  const onPhone = usePhone() && !editing;
  const [view, setView] = usePhoneView();
  const inDetails = onPhone && view === "details";
  const doc = useBeoDocument(id, exists && (seen || inDetails));
  const { layout, error: layoutError } = useDocumentLayout(inDetails ? null : doc.model);
  const pdf = useBeoPdf(doc);

  const back = (
    <TrailBackLink to={`/events/${id}`}>
      <T id="event-beo.event-beo-page.back-to-event">← Back to Event</T>
    </TrailBackLink>
  );
  if (event.error || beo.error)
    return <>{back}<ErrorText message={(event.error ?? beo.error)!} /></>;
  if (!event.data || !beo.data) return <LoadingSkeleton />;
  if (beo.data.id !== beoId.toLowerCase())
    return <>{back}<ErrorText message="BEO not found." /></>;
  const e: FlowEvent = event.data;
  const data: BeoView = beo.data;

  const activeProposal = () => {
    if (proposalId && !proposal.data && !proposal.error) return "—";
    return proposal.data?.active
      ? <RecordBubble kind="proposal" id={proposal.data.id}>{proposal.data.title}</RecordBubble>
      : <T id="beo-page.glance.no-proposal">None</T>;
  };
  // The BEO's own guest count, where it has one.
  const guests = data.content.summary.guestCount ?? e.guestCount ?? notSet;
  const tiles: GlanceTile[] = [
    ...(["event", "client", "date", "venue", "guests"] as const).map((key) => ({
      key, label: factLabels[key], value: key === "guests" ? guests : facts[key].value, subline: facts[key].subline,
    })),
    // Left out for whoever may not see proposals.
    ...(docs.data?.proposal.allowed ? [{ key: "proposal", label: <T id="beo-page.glance.proposal">Proposal</T>, value: activeProposal() }] : []),
  ];
  const more: MoreItems = [
    data.canEdit && { id: "import", text: "Import BEO", label: <T id="beo.import.button">Import BEO</T>, onSelect: () => setImporting(true) },
    data.id && can(deletePermission.beo) && { id: "delete", text: "Delete", kind: "destructive", label: <T id="beo-page.more.delete">Delete</T>, onSelect: () => setDeleting(true) },
  ];
  const problem = doc.error || layoutError;
  const edit = data.id && data.canEdit && <LayoutItem id="beo-page.open-editor" name="Edit">
    <Button shortcut="edit-record" variant="outline" asChild><Link to={beoEditorPath(e.id, data.id)} data-usage="beo.edit"><FilePenLine size={14} aria-hidden /><T id="beo-page.document.edit">Edit</T></Link></Button>
  </LayoutItem>;
  const offline = <LayoutItem id="beo-page.offline" name="Make Available Offline"><OfflineCopyButton eventId={e.id} beoId={data.id!} onError={setError} /></LayoutItem>;

  return (
    <>
      {back}
      <PageHeader pageKey="beo.detail" title={<T id="beo-page.title" values={{ event: e.title }}>{"{event} · BEO"}</T>}>
        {/* The record header rule, with Edit in the Document card. */}
        <RecordHeaderActions documents={<EventDocsMenu eventId={e.id} current="beo" />} more={more} />
      </PageHeader>
      {importing && <ImportBeoDrawer event={e} onImported={() => beo.reload()} onClose={() => setImporting(false)} />}
      {deleting && <DeleteBeoDialog beoId={data.id!} eventTitle={e.title} onClose={() => setDeleting(false)}
        onDeleted={() => navigate(`/events/${e.id}`, { replace: true })} />}
      <ErrorText message={error} />
      {onPhone && <PhoneViewBar view={view} onChange={setView}><DownloadMenu label={`${e.title} BEO`} onDownload={async (format) => downloadBeo(await doc.ready(), format)} /></PhoneViewBar>}
      {inDetails ? <PhoneDetails eventId={e.id} doc={doc} actions={<>{edit}{offline}</>} /> : <PageGrid pageKey="beo.detail" columns={{ above: ["at-a-glance"], columns: [["document"]], below: ["change-log"] }}
        blockIds={["at-a-glance", "document", "change-log"]}>
        <Block id="at-a-glance" name="At a Glance" h={4}><GlanceTiles tiles={tiles} /></Block>
        <Block id="document" name="Document" h={30}>
          <DocumentCard file={pdf} pages={layout?.pages.length ?? 0} onSeen={show}
            printMenu={({ busy, print }) => <BeoPrintMenu busy={busy} onPrint={(ink) => print(ink === "color" ? undefined : pdf.blackAndWhite)} />}
            edit={edit} actions={offline}>
            {problem ? <DocumentFailed message={problem} onRetry={doc.reload} />
              : layout ? <LayoutPages layout={layout} /> : <DocumentLoading />}
          </DocumentCard>
        </Block>
        <Block id="change-log" name="Change Log" h={8}>
          <ChangeLogCard entries={data.changes.map((change) => ({
            id: change.id, at: change.changedAt, who: change.changedBy?.name ?? null,
            text: <><strong>{change.fieldLabel}</strong>: {change.from || <T id="event-beo.event-beo-section.empty">(empty)</T>} → {change.to || <T id="event-beo.event-beo-section.empty">(empty)</T>}</>,
          }))} />
        </Block>
      </PageGrid>}
    </>
  );
}

function PhoneDetails({ eventId, doc, actions }: { eventId: string; doc: ReturnType<typeof useBeoDocument>; actions: ReactNode }) {
  const checks = useEventChecks(eventId);
  if (doc.error) return <DocumentFailed message={doc.error} onRetry={doc.reload} />;
  if (!doc.input) return <LoadingSkeleton />;
  return <><BeoDetails input={doc.input} checks={checks} /><div className="beo-details__actions">{actions}</div></>;
}
