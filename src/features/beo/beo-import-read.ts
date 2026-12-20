import { beoImportKind, type BeoImportBlock } from "../../../shared/beo-import";
import { DocxTooLargeError, parseProposalDocx } from "../sales/proposal-docx";
import { parseProposalPdf } from "../sales/proposal-pdf";

// Reads a BEO file in the browser into blocks for extractBeo: a Word
// file as proposal intake reads it (paragraphs and table rows), a PDF through
// the shared PDF layout reader (lines, table rows and two-column
// pages in reading order; text PDFs only, a scan has no text to read).
export async function readBeoFile(file: File): Promise<BeoImportBlock[]> {
  const kind = beoImportKind(file);
  if (!kind) throw new Error("Choose a Word (.docx) or PDF file.");
  try {
    const blocks = kind === "docx" ? await parseProposalDocx(file) : await parseProposalPdf(file);
    if (!blocks.length) throw new Error("empty");
    return blocks;
  } catch (error) {
    if (error instanceof DocxTooLargeError) throw error;
    throw new Error(kind === "pdf"
      ? "This PDF couldn't be read. Only PDFs with text (not scans) can be imported."
      : "This Word file couldn't be read. Check that it's a .docx file and try again.", { cause: error });
  }
}
