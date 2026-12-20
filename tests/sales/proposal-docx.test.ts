// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, zipSync, type Zippable } from "fflate";
import { DocxTooLargeError, MAX_DOCUMENT_XML_BYTES, MAX_DOCX_BYTES, parseProposalDocx } from "../../src/features/sales/proposal-docx";

// Reading a .docx: only word/document.xml is inflated, within size limits.
const WORD = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const documentXml = (body: string) => strToU8(`<?xml version="1.0"?><w:document ${WORD}><w:body>${body}</w:body></w:document>`);
const body = '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Menu</w:t></w:r></w:p><w:p><w:r><w:t>Synthetic short rib</w:t></w:r></w:p>';
const blob = (bytes: Uint8Array) => ({ size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) as Blob;
// Invented picture bytes that don't compress.
const noise = (size: number) => {
  const bytes = new Uint8Array(size);
  let seed = 7;
  for (let at = 0; at < size; at++) bytes[at] = (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
  return bytes;
};

// Rewrites an entry's central directory record, which the reader trusts.
function patchEntry(zip: Uint8Array, name: string, change: { compression?: number; originalSize?: number }) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  let at = view.getUint32(end + 16, true);
  for (let entry = 0; entry < view.getUint16(end + 10, true); entry++) {
    const nameLength = view.getUint16(at + 28, true);
    if (strFromU8(zip.subarray(at + 46, at + 46 + nameLength)) === name) {
      if (change.compression !== undefined) view.setUint16(at + 10, change.compression, true);
      if (change.originalSize !== undefined) view.setUint32(at + 24, change.originalSize, true);
      return zip;
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  throw new Error(`${name} is not in the archive`);
}
const compressedSize = (zip: Uint8Array, name: string) => {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  let at = view.getUint32(end + 16, true);
  for (;;) {
    const nameLength = view.getUint16(at + 28, true);
    if (strFromU8(zip.subarray(at + 46, at + 46 + nameLength)) === name) return view.getUint32(at + 20, true);
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
};
// A document whose text is just over the limit.
const largeBody = () => {
  const line = "<w:p><w:r><w:t>Synthetic line of text</w:t></w:r></w:p>";
  return line.repeat(Math.ceil(MAX_DOCUMENT_XML_BYTES / line.length) + 1);
};

describe("reading a .docx", () => {
  it("skips multi-megabyte pictures without inflating them and reads the same blocks", async () => {
    const plain = await parseProposalDocx(blob(zipSync({ "word/document.xml": documentXml(body) })));
    const files: Zippable = {
      "word/document.xml": documentXml(body),
      "word/media/image1.jpeg": [noise(6 * 1024 * 1024), { level: 6 }],
      "word/media/image2.png": [noise(3 * 1024 * 1024), { level: 6 }],
      "docProps/thumbnail.jpeg": [noise(256 * 1024), { level: 6 }],
    };
    // A compression method nothing can inflate: reading fails if a picture is inflated.
    const zip = patchEntry(patchEntry(zipSync(files), "word/media/image1.jpeg", { compression: 99 }), "word/media/image2.png", { compression: 99 });
    expect(zip.length).toBeGreaterThan(9 * 1024 * 1024);
    const blocks = await parseProposalDocx(blob(zip));
    expect(blocks).toEqual(plain);
    expect(blocks.map((block) => block.text)).toEqual(["Menu", "Synthetic short rib"]);
  });

  it("refuses text over the limit", async () => {
    const read = parseProposalDocx(blob(zipSync({ "word/document.xml": documentXml(largeBody()) })));
    await expect(read).rejects.toBeInstanceOf(DocxTooLargeError);
    await expect(read).rejects.toThrow("This Word file is too large to read: its text is over 10 MB.");
  });

  it("refuses text over the limit when the archive understates its size", async () => {
    // Below the compressed size, which no deflated entry is.
    const understated = patchEntry(zipSync({ "word/document.xml": documentXml(largeBody()) }), "word/document.xml", { originalSize: 100 });
    await expect(parseProposalDocx(blob(understated))).rejects.toThrow("This Word file is too large to read: its text is over 10 MB.");
    // Stored uncompressed: copied at its full size, whatever the header says.
    const stored = patchEntry(zipSync({ "word/document.xml": [documentXml(largeBody()), { level: 0 }] }), "word/document.xml", { originalSize: 100 });
    await expect(parseProposalDocx(blob(stored))).rejects.toThrow("This Word file is too large to read: its text is over 10 MB.");
  });

  it("inflates no more than the stated size when the archive understates it plausibly", async () => {
    const zip = zipSync({ "word/document.xml": documentXml(largeBody()) });
    const stated = compressedSize(zip, "word/document.xml") * 2;
    expect(stated).toBeLessThan(MAX_DOCUMENT_XML_BYTES / 10);
    // The text is cut off at the stated size, so it can't be parsed.
    await expect(parseProposalDocx(blob(patchEntry(zip, "word/document.xml", { originalSize: stated })))).rejects.toThrow("The Word document could not be read.");
  });

  it("refuses a file over the size Documents accepts before reading it", async () => {
    const huge = { size: MAX_DOCX_BYTES + 1, arrayBuffer: async () => { throw new Error("read"); } } as unknown as Blob;
    await expect(parseProposalDocx(huge)).rejects.toThrow("This Word file is too large to read: it is over 25 MB.");
  });

  it("still says what is wrong with a file that is not a Word document", async () => {
    await expect(parseProposalDocx(blob(strToU8("not a zip")))).rejects.toThrow();
    await expect(parseProposalDocx(blob(zipSync({ "word/styles.xml": strToU8("<w:styles/>") })))).rejects.toThrow("This Word file has no document body.");
    await expect(parseProposalDocx(blob(zipSync({ "word/document.xml": strToU8("<w:document") })))).rejects.toThrow("The Word document could not be read.");
  });
});
