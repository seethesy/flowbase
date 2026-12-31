import { decodePDFRawStream, PDFDocument, PDFName, PDFNumber, PDFRawStream, type PDFArray } from "pdf-lib";

// What colors a PDF: the operators its pages set one with (only g and G in black and
// white), its pictures, and how many of their pixels have a color.
export async function colorsIn(bytes: Uint8Array) {
  const pdf = await PDFDocument.load(bytes);
  const operators = new Set<string>();
  let pictures = 0;
  let colored = 0;
  for (const page of pdf.getPages()) {
    const contents = page.node.Contents() as PDFArray;
    for (let at = 0; at < contents.size(); at += 1) {
      const drawn = new TextDecoder("latin1").decode(decodePDFRawStream(contents.lookup(at) as PDFRawStream).decode());
      for (const [, name] of drawn.matchAll(/(?:^|\s)(rg|RG|g|G|k|K|cs|CS|sc|SC|scn|SCN)(?=\s|$)/g)) operators.add(name);
    }
  }
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.dict.get(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
    const data = decodePDFRawStream(object).decode();
    const size = (name: string) => (object.dict.get(PDFName.of(name)) as PDFNumber).asNumber();
    // One number a pixel is gray already (a picture's transparency).
    if (data.length !== size("Width") * size("Height") * 3) continue;
    pictures += 1;
    for (let at = 0; at < data.length; at += 3) if (data[at] !== data[at + 1] || data[at] !== data[at + 2]) colored += 1;
  }
  return { operators: [...operators].sort(), pictures, colored };
}
