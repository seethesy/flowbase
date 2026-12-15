import { fetchFile, saveBlob } from "./download";
import { proposalFileName, type ExportFormat } from "./file-names";
import { docxToPdf } from "./html-pdf";

// A proposal version as Word or PDF. Word is the stored .docx; PDF is
// the stored PDF when the version has one, otherwise the .docx laid out and drawn
// in the browser. The only request is the stored file's signed link.
export type ProposalExportSource = {
  eventTitle: string;
  version: number | null;
  // Null for a PDF-only version, which has no Word download.
  docx: { url: string } | null;
  pdf: { url: string } | null;
};
export const noWordVersion = "This version is a PDF only, so there is no Word file to download.";

export async function proposalExport(source: ProposalExportSource, format: ExportFormat) {
  const fileName = proposalFileName(source.eventTitle, source.version, format);
  if (format === "docx") {
    if (!source.docx) throw new Error(noWordVersion);
    return { blob: await fetchFile(source.docx.url), fileName };
  }
  if (source.pdf) return { blob: await fetchFile(source.pdf.url), fileName };
  if (!source.docx) throw new Error("This version has no file.");
  return { blob: await docxToPdf(await fetchFile(source.docx.url)), fileName };
}

export async function downloadProposal(source: ProposalExportSource, format: ExportFormat) {
  const { blob, fileName } = await proposalExport(source, format);
  saveBlob(blob, fileName);
  return fileName;
}
