import { useState } from "react";
import { useParams } from "react-router-dom";
import { ErrorText, LoadingSkeleton } from "../../components/shared";
import { usePdfPrint } from "../../components/print/print-document";
import { DownloadMenu } from "../documents/export/download-menu";
import { LayoutPages, useDocumentLayout } from "../documents/render/document-preview";
import { beoPdf, downloadBeo, useBeoDocument } from "./beo-document";
import { BeoPrintMenu, type BeoInk } from "./beo-print-menu";
import "./offline-beos.css";

// /print/events/<event id>/beo: the event's BEO on its own, without the app
// around it, as whoever is signed in may see it (ADR-17).
export function BeoPrint() {
  const { id = "" } = useParams();
  const doc = useBeoDocument(id);
  const { layout, error: layoutError } = useDocumentLayout(doc.model);
  const printer = usePdfPrint();
  const [error, setError] = useState("");
  const problem = doc.error || layoutError || error || printer.error;
  const print = (ink: BeoInk) => {
    if (printer.busy) return;
    setError("");
    void doc.ready().then((input) => beoPdf(input, ink)).then(printer.print).catch((cause: Error) => setError(cause.message));
  };
  return (
    <main className="offline-page">
      <div className="page-heading offline-heading">
        <h1>{doc.input?.title}</h1>
        <span className="page-actions">
          <BeoPrintMenu busy={printer.busy} disabled={!doc.input} onPrint={print} />
          <DownloadMenu label={`BEO ${doc.input?.title ?? ""}`} onDownload={async (format) => downloadBeo(await doc.ready(), format)} />
        </span>
      </div>
      {problem && <ErrorText message={problem} />}
      {layout ? <LayoutPages layout={layout} /> : !problem && <LoadingSkeleton />}
    </main>
  );
}
