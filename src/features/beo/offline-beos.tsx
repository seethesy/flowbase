import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ExternalLink } from "lucide-react";
import { buildProposalModel, type RenderInput } from "../../../shared/proposal-model";
import { formatBusinessDate, formatBusinessDateTime } from "../../../shared/time";
import { TrailBackLink } from "../../app/navigation-trail";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { usePhone } from "../../components/shared/use-phone";
import { pictureKey, savedPdfKey, type SavedBeo } from "../../offline/copies";
import { cachedBeo, cachedBeos, cachedFile, markRestrictionsSeen } from "../../offline/db";
import { LayoutPages, useDocumentLayout } from "../documents/render/document-preview";
import { beoRenderInputWith } from "./beo-document";
import { BeoDetails } from "./details/beo-details";
import { PhoneViewBar, usePhoneView } from "./details/phone-view";
import { useCopyChecks } from "./details/pull-checks";
import { olderCopyInput } from "./older-copy";
import "./offline-beos.css";

// What Flowbase shows with no signal (ADR-18): the BEOs kept on this device,
// read-only but for the checks on their pull lists. These screens sit outside the
// app shell, which needs the network. They open straight from the saved copy.

// The event's guest restrictions changed since the person last opened the copy.
const UpdatedMark = () => <span className="status-pill status-pill--info" title="The guest restrictions changed since you last opened this copy.">Updated</span>;

export function OfflineBeoList() {
  const saved = useResource(["offline-beos"], cachedBeos, { skipOutdated: true });
  const count = saved.data?.length ?? 0;
  // The app's own type, spacing and cards, with a Reload button for
  // when the signal comes back.
  return (
    <main className="offline-page">
      <div className="page-heading offline-heading">
        <div>
          <h1>BEOs available offline</h1>
          <p className="muted">You're working offline. These BEOs are read-only copies saved on this device.</p>
        </div>
        <Button variant="outline" onClick={() => window.location.reload()}>Reload</Button>
      </div>
      <section className="panel">
        {!saved.data ? (
          <LoadingSkeleton />
        ) : count === 0 ? (
          <p>
            No BEOs are saved on this device. With a connection, open a BEO and choose Make available offline.
          </p>
        ) : (
          <>
            <h2>{count === 1 ? "1 BEO saved on this device" : `${count} BEOs saved on this device`}</h2>
            <ul className="offline-beo-list">
              {saved.data.map((row) => (
                <li key={row.eventId}>
                  <Link to={`/offline/events/${row.eventId}`}>{row.event.title}</Link>
                  {row.restrictionsUpdated && <UpdatedMark />}
                  <small className="muted">
                    {formatBusinessDate(row.event.date)} · saved {formatBusinessDateTime(row.syncedAt)}
                  </small>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </main>
  );
}

// What the copy's pages are drawn from, with the pictures kept beside it.
async function savedInput(copy: SavedBeo): Promise<RenderInput | null> {
  if (!copy.document) return olderCopyInput(copy);
  const pictures = new Map<string, Blob>();
  for (const id of Object.keys(copy.document.context.pictures)) {
    const file = await cachedFile(pictureKey(id));
    if (file) pictures.set(id, file.blob);
  }
  return beoRenderInputWith(copy.document, pictures);
}

export function OfflineBeoPage() {
  const { id = "" } = useParams();
  const saved = useResource(["offline-beo", id, "pages"], async () => {
    const copy = await cachedBeo(id);
    return copy ? { copy, input: await savedInput(copy), pdf: await cachedFile(savedPdfKey(id)) } : null;
  }, { skipOutdated: true });
  const copy = saved.data?.copy;
  // The mark stays while the page is open, and is gone the next time.
  const updated = Boolean(copy?.restrictionsUpdated);
  useEffect(() => {
    if (!updated) return;
    void markRestrictionsSeen(id).then(() => Promise.all([["offline-beo", id], ["offline-beos"]].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey, refetchType: "none" }))));
  }, [id, updated]);
  const input = saved.data?.input;
  const onPhone = usePhone();
  const [view, setView] = usePhoneView();
  const inDetails = onPhone && view === "details" && Boolean(input);
  const checks = useCopyChecks(copy);
  const model = useMemo(() => (input && !inDetails ? buildProposalModel(input) : null), [input, inDetails]);
  const { layout, error } = useDocumentLayout(model);
  const pdf = useObjectUrl(saved.data?.pdf?.blob);
  if (!saved.data && saved.loading) return <LoadingSkeleton />;
  const openPdf = pdf && (
    <Button variant="outline" asChild>
      <a href={pdf} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden />Open PDF</a>
    </Button>
  );
  return (
    <main className="offline-page">
      <TrailBackLink to="/offline">
        ← BEOs available offline
      </TrailBackLink>
      {copy ? (
        <>
          <div className="page-heading offline-heading">
            <div>
              <h1>{copy.event.title}</h1>
              <p className="muted" data-testid="offline-saved">{formatBusinessDate(copy.event.date)} · saved {formatBusinessDateTime(copy.syncedAt)}</p>
              {updated && <p className="offline-updated"><UpdatedMark /> The guest restrictions changed since you last opened this copy.</p>}
            </div>
            {!(onPhone && input) && openPdf}
          </div>
          {onPhone && input && <PhoneViewBar view={view} onChange={setView}>{openPdf}</PhoneViewBar>}
          <ErrorText message={error} />
          {inDetails ? <BeoDetails input={input!} checks={checks} /> : <section className="panel" aria-label="Banquet event order">
            {layout ? <LayoutPages layout={layout} />
              : input && !error ? <LoadingSkeleton />
              : !input && (pdf ? <p>This BEO is saved as a PDF. Choose Open PDF to read it.</p> : <p role="alert">This BEO's PDF isn't on this device.</p>)}
          </section>}
        </>
      ) : (
        <p role="alert">This BEO isn't saved on this device.</p>
      )}
    </main>
  );
}

function useObjectUrl(blob: Blob | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return;
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => { URL.revokeObjectURL(made); setUrl(null); };
  }, [blob]);
  return url;
}
