import { Printer } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { T } from "../../app/copy";
import { Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { PrintBusy, usePdfPrint } from "../../components/print/print-document";
import { DownloadMenu } from "../documents/export/download-menu";
import { LayoutPages, useDocumentLayout } from "../documents/render/document-preview";
import { beoPdf, downloadBeo, useBeoDocument } from "./beo-document";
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
  const print = () => {
    setError("");
    void doc.ready().then(beoPdf).then(printer.print).catch((cause: Error) => setError(cause.message));
  };
  return (
    <main className="offline-page">
      <div className="page-heading offline-heading">
        <h1>{doc.input?.title}</h1>
        <span className="page-actions">
          <Button disabled={!doc.input || printer.busy} aria-busy={printer.busy || undefined} onClick={print}>
            {printer.busy ? <PrintBusy /> : <Printer size={14} aria-hidden />}
            <T id="event-beo.event-beo-section.print">Print</T>
          </Button>
          <DownloadMenu label={`BEO ${doc.input?.title ?? ""}`} onDownload={async (format) => downloadBeo(await doc.ready(), format)} />
        </span>
      </div>
      {problem && <ErrorText message={problem} />}
      {layout ? <LayoutPages layout={layout} /> : !problem && <LoadingSkeleton />}
    </main>
  );
}
