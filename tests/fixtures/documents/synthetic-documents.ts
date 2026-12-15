import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

// Synthetic documents written both as a Word file and as a text
// PDF from one description, so a test can feed the same content to the .docx
// reader and the PDF layout reader. Invented names and numbers only; the real
// signed proposals and BEOs stay out of the repo (ADR-27).
//
// A heading is written in capitals and larger; a table has its cells boxed
// (ruled) and a cell's "\n" wraps it onto a second line; `columns` puts two
// runs of content side by side (a two-column BEO page) and reads as the left
// run then the right in Word; `furniture` repeats a line at the top of every
// PDF page (an envelope id); `pageBreak` starts a new PDF page.
export type DocumentPart =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "table"; rows: string[][]; widths?: number[] }
  | { kind: "columns"; left: DocumentPart[]; right: DocumentPart[] }
  | { kind: "pageBreak" };

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const wp = (value: string, style = "") =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${esc(value)}</w:t></w:r></w:p>`;
function wordParts(parts: DocumentPart[]): string[] {
  return parts.flatMap((part): string[] => {
    if (part.kind === "heading") return [wp(part.text, "Heading1")];
    if (part.kind === "paragraph") return [wp(part.text)];
    if (part.kind === "table")
      return [`<w:tbl>${part.rows.map((row) => `<w:tr>${row.map((cell) => `<w:tc>${(cell ? cell.split("\n") : [""]).map((line) => wp(line)).join("")}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`];
    if (part.kind === "columns") return [...wordParts(part.left), ...wordParts(part.right)];
    return [];
  });
}
export function syntheticDocx(parts: DocumentPart[]): Uint8Array {
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${wordParts(parts).join("")}</w:body></w:document>`;
  return zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "word/document.xml": strToU8(document),
  });
}

const PAGE = { width: 612, height: 792, margin: 54 };
type Cursor = { page: PDFPage; y: number };
type Fonts = { body: PDFFont; bold: PDFFont };

// Writes parts into a column [x, x + width) from the cursor down; returns the
// cursor. `leading` spaces lines, so two columns can use different spacing
// (their lines then don't share baselines, as on a real two-column page).
function drawParts(pdf: PDFDocument, fonts: Fonts, parts: DocumentPart[], cursor: Cursor, x: number, width: number, leading: number, furniture?: string): Cursor {
  const newPage = (): Cursor => {
    const page = pdf.addPage([PAGE.width, PAGE.height]);
    if (furniture) page.drawText(furniture, { x: PAGE.margin, y: PAGE.height - 30, size: 8, font: fonts.body });
    return { page, y: PAGE.height - PAGE.margin - 10 };
  };
  let at = cursor;
  const room = (needed: number) => { if (at.y - needed < PAGE.margin) at = newPage(); };
  for (const part of parts) {
    if (part.kind === "pageBreak") { at = newPage(); continue; }
    if (part.kind === "heading") {
      room(leading * 2);
      at.y -= leading * 0.6;
      at.page.drawText(part.text.toUpperCase(), { x, y: at.y, size: 13, font: fonts.bold });
      at.y -= leading * 1.3;
    } else if (part.kind === "paragraph") {
      room(leading);
      at.page.drawText(part.text, { x, y: at.y, size: 10, font: fonts.body });
      at.y -= leading;
    } else if (part.kind === "table") {
      const count = Math.max(...part.rows.map((row) => row.length));
      const widths = part.widths ?? Array.from({ length: count }, () => width / count);
      for (const row of part.rows) {
        const lines = Math.max(...row.map((cell) => (cell ? cell.split("\n").length : 1)));
        const height = lines * 13 + 8;
        room(height + 4);
        let left = x;
        row.forEach((cell, index) => {
          at.page.drawRectangle({ x: left, y: at.y - height + 10, width: widths[index], height, borderWidth: 0.75, borderColor: rgb(0.4, 0.4, 0.4) });
          (cell ? cell.split("\n") : []).forEach((line, number) =>
            at.page.drawText(line, { x: left + 4, y: at.y - number * 13, size: 10, font: fonts.body }));
          left += widths[index];
        });
        at.y -= height;
      }
      at.y -= leading * 0.6;
    } else if (part.kind === "columns") {
      const half = (width - 24) / 2;
      const start = { ...at };
      const left = drawParts(pdf, fonts, part.left, { ...start }, x, half, leading, furniture);
      const right = drawParts(pdf, fonts, part.right, { ...start }, x + half + 24, half, leading * 1.25, furniture);
      at = left.y < right.y ? left : right;
    }
  }
  return at;
}

export async function syntheticPdf(parts: DocumentPart[], options: { furniture?: string } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts = { body: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const page = pdf.addPage([PAGE.width, PAGE.height]);
  if (options.furniture) page.drawText(options.furniture, { x: PAGE.margin, y: PAGE.height - 30, size: 8, font: fonts.body });
  drawParts(pdf, fonts, parts, { page, y: PAGE.height - PAGE.margin - 10 }, PAGE.margin, PAGE.width - PAGE.margin * 2, 16, options.furniture);
  return pdf.save();
}

// A PDF page with no text layer (a scan): just a drawn box.
export async function syntheticScanPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.addPage([PAGE.width, PAGE.height]).drawRectangle({ x: 100, y: 100, width: 300, height: 400, color: rgb(0.9, 0.9, 0.9) });
  return pdf.save();
}

export const blobOf = (bytes: Uint8Array) =>
  ({ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) as Blob;
