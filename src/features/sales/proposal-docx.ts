import { unzipSync, strFromU8 } from "fflate";
import { MAX_DOCUMENT_BYTES } from "../../../shared/attachments";

export type ProposalBlock = {
  id: string;
  kind: "heading" | "paragraph" | "table";
  text: string;
  rows?: string[][];
};

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const children = (node: Element, name: string) =>
  Array.from(node.children).filter((child) => child.localName === name && child.namespaceURI === WORD);
const descendants = (node: Element, name: string) =>
  Array.from(node.getElementsByTagNameNS(WORD, name));
const paragraphText = (node: Element) =>
  descendants(node, "t").map((part) => part.textContent ?? "").join("").trim();

// A .docx is at most what Documents accepts, and its text (word/document.xml,
// without pictures, fonts or other parts) at most 10 MB.
export const MAX_DOCX_BYTES = MAX_DOCUMENT_BYTES;
export const MAX_DOCUMENT_XML_BYTES = 10 * 1024 * 1024;
const DOCUMENT_XML = "word/document.xml";

// Too large to read, with a message to show as it is.
export class DocxTooLargeError extends Error {}
const megabytes = (bytes: number) => `${bytes / (1024 * 1024)} MB`;
const fileTooLarge = () => new DocxTooLargeError(`This Word file is too large to read: it is over ${megabytes(MAX_DOCX_BYTES)}.`);
const textTooLarge = () => new DocxTooLargeError(`This Word file is too large to read: its text is over ${megabytes(MAX_DOCUMENT_XML_BYTES)}.`);

// Only word/document.xml is inflated; pictures and other parts are skipped
// unread. The entry is inflated into a buffer of the size its header states,
// so a header that understates the size can't make it grow past the limit: the
// text comes out cut short and fails to parse.
function documentXmlOf(bytes: Uint8Array): Uint8Array | undefined {
  const entries = unzipSync(bytes, {
    filter: (entry) => {
      if (entry.name !== DOCUMENT_XML) return false;
      if (entry.originalSize > MAX_DOCUMENT_XML_BYTES) throw textTooLarge();
      // A stored (uncompressed) entry is copied at its compressed size, and no
      // deflated one is more than a few bytes per kilobyte larger than its text:
      // a larger compressed size means the header understates the text.
      const most = entry.compression === 0 ? MAX_DOCUMENT_XML_BYTES : entry.originalSize + (entry.originalSize >> 10) + 64;
      if (entry.size > most) throw textTooLarge();
      return true;
    },
  });
  return entries[DOCUMENT_XML];
}

// Parse the Word document in the browser. The original order and stable block
// indexes let the review screen point each entry back to the source text.
export async function parseProposalDocx(file: Blob): Promise<ProposalBlock[]> {
  if (file.size > MAX_DOCX_BYTES) throw fileTooLarge();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_DOCX_BYTES) throw fileTooLarge();
  const documentXml = documentXmlOf(bytes);
  if (!documentXml) throw new Error("This Word file has no document body.");
  const xml = new DOMParser().parseFromString(strFromU8(documentXml), "application/xml");
  if (xml.querySelector("parsererror")) throw new Error("The Word document could not be read.");
  const body = xml.getElementsByTagNameNS(WORD, "body")[0];
  if (!body) throw new Error("This Word file has no document body.");
  const blocks: ProposalBlock[] = [];
  for (const node of Array.from(body.children)) {
    if (node.localName === "p") {
      const text = paragraphText(node);
      if (!text) continue;
      const style = descendants(node, "pStyle")[0]?.getAttributeNS(WORD, "val") ?? "";
      blocks.push({ id: `block-${blocks.length}`, kind: /^heading|^title/i.test(style) ? "heading" : "paragraph", text });
    } else if (node.localName === "tbl") {
      const rows = children(node, "tr").map((row) =>
        children(row, "tc").map((cell) => children(cell, "p").map(paragraphText).filter(Boolean).join("\n")),
      );
      for (const row of rows) {
        if (row.every((cell) => !cell.trim())) continue;
        blocks.push({ id: `block-${blocks.length}`, kind: "table", rows: [row], text: row.join(" | ") });
      }
    }
  }
  return blocks;
}
