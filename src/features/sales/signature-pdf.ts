import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PdfPageLayout, PdfTextRun } from "../../../shared/pdf-layout";
import type { SignatureFields } from "../../../shared/signatures";
import { pdfPageLayouts } from "./proposal-pdf";

// A proposal's PDF made ready to sign: where the client's signature and date go.
// They go on the document's own "Client signature ____ Date ____" line, the last
// one it has; a document without one gets a page with that line at its end.

// A line's runs, left to right, as one text whose characters know their place.
function lineText(runs: PdfTextRun[]) {
  const sorted = [...runs].sort((one, other) => one.x - other.x);
  let text = "";
  const starts: { from: number; run: PdfTextRun }[] = [];
  for (const run of sorted) {
    if (text) text += " ";
    starts.push({ from: text.length, run });
    text += run.text;
  }
  const xAt = (index: number) => {
    const { from, run } = starts.findLast((start) => start.from <= index)!;
    return run.x + (run.width * (index - from)) / run.text.length;
  };
  return { text, xAt };
}

const signatureLine = /client signature\s*:?\s*(_[_\s]{3,})date\s*:?\s*(_{4,})/di;
// How far above the line each field starts: DocuSign places a field by its top left corner.
const SIGNATURE_ABOVE = 32;
const DATE_ABOVE = 12;

export function clientSignatureLine(pages: readonly PdfPageLayout[]): SignatureFields | null {
  for (let index = pages.length - 1; index >= 0; index -= 1) {
    const { runs, height } = pages[index];
    const lines: PdfTextRun[][] = [];
    for (const run of runs) {
      const line = lines.find(([first]) => Math.abs(first.y - run.y) < 2);
      if (line) line.push(run);
      else lines.push([run]);
    }
    for (const line of lines.sort((one, other) => one[0].y - other[0].y)) {
      const { text, xAt } = lineText(line);
      const match = signatureLine.exec(text);
      if (!match) continue;
      const spot = (group: number, above: number) => ({
        page: index + 1,
        x: Math.max(0, Math.round(xAt(match.indices?.[group]?.[0] ?? match.index))),
        y: Math.max(0, Math.round(height - line[0].y - above)),
      });
      return { signature: spot(1, SIGNATURE_ABOVE), date: spot(2, DATE_ABOVE) };
    }
  }
  return null;
}

// The document with a last page that has only the client's signature line. What
// made the document stays in its metadata.
async function withSignaturePage(file: Blob): Promise<Blob> {
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  const last = pdf.getPageCount() ? pdf.getPage(pdf.getPageCount() - 1).getSize() : { width: 612, height: 792 };
  const page = pdf.addPage([last.width, last.height]);
  page.drawText(`Client signature ${"_".repeat(32)}   Date ${"_".repeat(14)}`, {
    x: 54, y: last.height - 120, size: 10, font: await pdf.embedFont(StandardFonts.Helvetica), color: rgb(0, 0, 0),
  });
  return new Blob([Uint8Array.from(await pdf.save())], { type: "application/pdf" });
}

type Pdfjs = Parameters<typeof pdfPageLayouts>[1];
const fieldsOf = async (file: Blob, pdfjs?: Pdfjs) =>
  clientSignatureLine(await pdfPageLayouts(new Uint8Array(await file.arrayBuffer()), pdfjs));

export async function readyToSign(file: Blob, pdfjs?: Pdfjs): Promise<{ file: Blob; fields: SignatureFields }> {
  try {
    const own = await fieldsOf(file, pdfjs);
    if (own) return { file, fields: own };
    const added = await withSignaturePage(file);
    return { file: added, fields: (await fieldsOf(added, pdfjs))! };
  } catch {
    throw new Error("This version's PDF can't be read, so it can't be sent for signature. It may be protected or damaged.");
  }
}
