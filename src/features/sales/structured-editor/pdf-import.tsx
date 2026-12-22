import { FileText } from "lucide-react";
import { formatCents } from "../../../../shared/proposal-pricing";
import type { ProposalVersion } from "../../../../shared/proposals";
import type { StructuredContext, StructuredDocument } from "../../../../shared/structured-document";
import { Plural, T } from "../../../app/copy";
import { Button } from "../../../components/shared";
import { proposalsApi } from "../../../services/proposals";
import { fetchFile } from "../../documents/export/download";
import { inSteps, readProposalPdfLines } from "../proposal-pdf";
import { ProposalPdfView, useProposalPdf } from "../proposal-pdf-view";
import { proposalFromPdf, type PdfConversion } from "./proposal-from-pdf";
import "../proposal-page.css";
import "./pdf-import.css";

// The first Edit of a proposal whose version is a PDF: the browser reads the
// PDF into the editor's document (proposal-from-pdf.ts), and the editor says
// what it read, with the original beside it when asked. Nothing is saved until
// Save as new version; the PDF stays the version it was imported as.

// The document to edit, and what was read; null when the PDF has no text (a
// scan) or can't be opened, and the document is a new one.
export async function openPdfImport(proposalId: string, url: string): Promise<{ context: StructuredContext; read: PdfConversion | null }> {
  const [context, file, catalog] = await Promise.all([
    proposalsApi.newStructured(proposalId),
    fetchFile(url),
    // Without it, dishes and rentals keep their names and aren't linked.
    proposalsApi.structuredCatalog(proposalId).catch(() => null),
  ]);
  const lines = await readProposalPdfLines(file).catch((cause: unknown) => {
    // pdf.js names its own errors: a damaged file, or one with a password.
    if (cause instanceof Error && /Exception$|^FormatError$/.test(cause.name)) return [];
    throw cause;
  });
  if (!lines.length) return { context, read: null };
  const read = await inSteps(proposalFromPdf(lines, context, catalog));
  return { context: { ...context, document: read.document }, read };
}

// Every price of the document, to tell when someone changes one.
const prices = (document: StructuredDocument) => JSON.stringify([
  document.catering.perGuestCents, document.catering.customItems.map((item) => item.priceCents), document.drinks.map((pack) => pack.pricing?.priceCents ?? pack.priceCents),
  document.staffing.map((line) => line.hourlyRateCents), document.rentals.map((line) => line.unitPriceCents), document.fees.map((line) => line.amountCents),
  document.customSections.map((section) => section.lines.map((line) => line.amountCents)), document.adjustments?.map((row) => [row.mode, row.amount]),
]);
// Once someone changes a price, the PDF's total has nothing more to say.
export const withoutStalePdfTotal = (next: StructuredDocument, before: StructuredDocument): StructuredDocument =>
  next.pdfTotalCents !== null && prices(next) !== prices(before) ? { ...next, pdfTotalCents: null } : next;

export function PdfImportNotice({ fileName, read, beside, onBeside }: { fileName: string; read: PdfConversion | null; beside: boolean; onBeside: (open: boolean) => void }) {
  return (
    <div role="status" className="info pdf-import-notice">
      <p>
        {!read
          ? <T id="structured-editor.pdf.nothing-read" values={{ file: fileName }}>{"Nothing could be read from {file}, so this proposal starts empty."}</T>
          : (
            <>
              <T id="structured-editor.pdf.imported" values={{ file: fileName }}>{"Imported from {file}."}</T>{" "}
              <Plural id="structured-editor.pdf.placed" count={read.placed} one="{count} line was placed in the sections below." other="{count} lines were placed in the sections below." />{" "}
              {read.unplaced > 0 && <><Plural id="structured-editor.pdf.unplaced" count={read.unplaced} one="{count} paragraph could not be placed and is in Imported Content." other="{count} paragraphs could not be placed and are in Imported Content." />{" "}</>}
              <T id="structured-editor.pdf.check">Check the prices before you send it.</T>
            </>
          )}
      </p>
      <Button variant="outline" aria-expanded={beside} onClick={() => onBeside(!beside)}>
        <FileText size={14} aria-hidden />
        {beside ? <T id="structured-editor.pdf.hide">Hide original</T> : <T id="structured-editor.pdf.view">View original</T>}
      </Button>
    </div>
  );
}

// The PDF's printed total against the document's, until someone changes a
// price or dismisses it (StructuredDocument.pdfTotalCents).
export function PdfTotalNotice({ pdfCents, cents, editable, onDismiss }: { pdfCents: number; cents: number; editable: boolean; onDismiss: () => void }) {
  return (
    <div role="status" className="warning-message pdf-import-notice">
      <p>
        <T id="structured-editor.pdf.total-differs" values={{ pdf: formatCents(pdfCents), total: formatCents(cents) }}>
          {"The PDF's total is {pdf}, and this proposal comes to {total}. Check the prices against the PDF."}
        </T>
      </p>
      <Button variant="outline" disabled={!editable} onClick={onDismiss}><T id="structured-editor.pdf.dismiss">Dismiss</T></Button>
    </div>
  );
}

export function PdfBeside({ eventTitle, version }: { eventTitle: string; version: ProposalVersion }) {
  const { pdf, error, loading } = useProposalPdf(eventTitle, version);
  return (
    <aside className="pdf-import-original" aria-label="Original PDF">
      <h3><T id="structured-editor.pdf.original">Original PDF</T></h3>
      <ProposalPdfView label="Original PDF pages" pdf={pdf} error={error} loading={loading} />
    </aside>
  );
}
