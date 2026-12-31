import { strFromU8, unzipSync } from "fflate";
import type { DocBlock, DocCell, DocImageType, DocInline, DocModel, DocParagraph, DocRun, DocTable } from "../../../../shared/doc-model";

// Reads a Word file into the document model in the browser, for the
// proposal editor. Supported: headings, paragraphs, bold/italic/underline/strike, font
// size and colour, alignment, bulleted and numbered lists, tables (merged cells,
// borders), images, page breaks and the default header and footer. Anything else
// is simplified and named in `warnings` (A: the editor opens with a warning;
// the source version is never overwritten).

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const PACKAGE_RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const EMU_PER_PX = 9525;

export type DocxReadResult = { model: DocModel; warnings: string[] };

const kids = (node: Element, name?: string, ns = W) =>
  Array.from(node.children).filter((child) => child.namespaceURI === ns && (!name || child.localName === name));
const kid = (node: Element | undefined, name: string, ns = W) => (node ? kids(node, name, ns)[0] : undefined);
const val = (node: Element | undefined) => node?.getAttributeNS(W, "val") ?? node?.getAttribute("w:val") ?? null;
const on = (node: Element | undefined) => {
  if (!node) return false;
  const value = val(node);
  return value === null || !["0", "false", "off", "none"].includes(value);
};

const imageTypes: Record<string, DocImageType> = { png: "png", jpg: "jpg", jpeg: "jpg", gif: "gif", bmp: "bmp" };

class Reader {
  warnings = new Set<string>();
  private styles = new Map<string, string>();
  private numbering = new Map<string, Map<number, "bullet" | "number">>();

  constructor(private entries: Record<string, Uint8Array>) {
    this.readStyles();
    this.readNumbering();
  }

  xml(path: string) {
    const bytes = this.entries[path];
    if (!bytes) return null;
    const doc = new DOMParser().parseFromString(strFromU8(bytes), "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("The Word document could not be read.");
    return doc;
  }

  rels(part: string) {
    const slash = part.lastIndexOf("/");
    const doc = this.xml(`${part.slice(0, slash)}/_rels/${part.slice(slash + 1)}.rels`);
    const map = new Map<string, string>();
    if (!doc) return map;
    for (const rel of Array.from(doc.getElementsByTagNameNS(PACKAGE_RELS, "Relationship"))) {
      const target = rel.getAttribute("Target") ?? "";
      if (rel.getAttribute("TargetMode") === "External") continue;
      // Targets are relative to the part's folder ("media/image1.png") or absolute ("/word/...").
      map.set(rel.getAttribute("Id") ?? "", target.startsWith("/") ? target.slice(1) : `${part.slice(0, slash)}/${target}`);
    }
    return map;
  }

  private readStyles() {
    const doc = this.xml("word/styles.xml");
    if (!doc) return;
    for (const style of Array.from(doc.getElementsByTagNameNS(W, "style"))) {
      const id = style.getAttributeNS(W, "styleId");
      const name = val(kid(style, "name"));
      if (id && name) this.styles.set(id, name.toLowerCase());
    }
  }

  private readNumbering() {
    const doc = this.xml("word/numbering.xml");
    if (!doc) return;
    const abstract = new Map<string, Map<number, "bullet" | "number">>();
    for (const node of Array.from(doc.getElementsByTagNameNS(W, "abstractNum"))) {
      const levels = new Map<number, "bullet" | "number">();
      for (const level of kids(node, "lvl"))
        levels.set(Number(level.getAttributeNS(W, "ilvl") ?? 0), val(kid(level, "numFmt")) === "bullet" ? "bullet" : "number");
      abstract.set(node.getAttributeNS(W, "abstractNumId") ?? "", levels);
    }
    for (const num of Array.from(doc.getElementsByTagNameNS(W, "num")))
      this.numbering.set(num.getAttributeNS(W, "numId") ?? "", abstract.get(val(kid(num, "abstractNumId")) ?? "") ?? new Map());
  }

  private headingOf(pPr: Element | undefined): DocParagraph["heading"] {
    const id = val(kid(pPr, "pStyle"));
    if (!id) return undefined;
    const name = this.styles.get(id) ?? id.toLowerCase();
    if (name === "title") return 1;
    const match = /^heading ?([1-6])$/.exec(name);
    return match ? (Number(match[1]) as DocParagraph["heading"]) : undefined;
  }

  private listOf(pPr: Element | undefined): DocParagraph["list"] {
    const numPr = kid(pPr, "numPr");
    const numId = val(kid(numPr, "numId"));
    if (!numPr || !numId || numId === "0") return undefined;
    const level = Number(val(kid(numPr, "ilvl")) ?? 0);
    return { type: this.numbering.get(numId)?.get(level) ?? "bullet", level };
  }

  private image(drawing: Element, rels: Map<string, string>): DocInline | null {
    if (drawing.getElementsByTagNameNS(WP, "anchor").length) this.warnings.add("Floating images are placed in line with the text.");
    const blip = drawing.getElementsByTagNameNS(A, "blip")[0];
    const target = rels.get(blip?.getAttributeNS(R, "embed") ?? "");
    if (!target) {
      // A shape or chart rather than a picture.
      this.warnings.add("Shapes, charts and drawings other than pictures are left out.");
      return null;
    }
    const data = this.entries[target];
    const type = imageTypes[target.split(".").pop()?.toLowerCase() ?? ""];
    if (!data || !type) {
      this.warnings.add("Images in formats other than PNG, JPEG, GIF or BMP are left out.");
      return null;
    }
    const extent = drawing.getElementsByTagNameNS(WP, "extent")[0];
    const width = Math.round(Number(extent?.getAttribute("cx") ?? 0) / EMU_PER_PX) || 200;
    const height = Math.round(Number(extent?.getAttribute("cy") ?? 0) / EMU_PER_PX) || 150;
    const alt = drawing.getElementsByTagNameNS(WP, "docPr")[0]?.getAttribute("descr") ?? undefined;
    return { kind: "image", data, type, width, height, ...(alt && { alt }) };
  }

  // A paragraph's inline content. A page break inside it splits the paragraph.
  private inlines(node: Element, rels: Map<string, string>, out: (DocInline | "pageBreak")[], extra: DocBlock[]) {
    for (const child of Array.from(node.children)) {
      if (child.namespaceURI === MC && child.localName === "AlternateContent") {
        this.alternate(child, rels, out, extra);
        continue;
      }
      if (child.namespaceURI !== W) continue;
      switch (child.localName) {
        case "r":
          this.run(child, rels, out, extra);
          break;
        case "hyperlink":
          this.warnings.add("Links keep their text but not the link.");
          this.inlines(child, rels, out, extra);
          break;
        case "ins":
        case "smartTag":
        case "customXml":
        case "fldSimple":
          this.inlines(child, rels, out, extra);
          break;
        case "sdt":
          this.inlines(kid(child, "sdtContent") ?? child, rels, out, extra);
          break;
        case "del":
          this.warnings.add("Tracked changes are accepted; deleted text is left out.");
          break;
      }
    }
  }

  // Word's either/or markup: a picture in the Choice is kept; text boxes and
  // shapes come out as text.
  private alternate(node: Element, rels: Map<string, string>, out: (DocInline | "pageBreak")[], extra: DocBlock[]) {
    const choice = kid(node, "Choice", MC);
    const drawing = choice ? kids(choice, "drawing")[0] : undefined;
    const image = drawing && drawing.getElementsByTagNameNS(A, "blip").length ? this.image(drawing, rels) : null;
    if (image) out.push(image);
    else this.textBoxes(node, rels, extra);
  }

  private textBoxes(node: Element, rels: Map<string, string>, extra: DocBlock[]) {
    const boxes = Array.from(node.getElementsByTagNameNS(W, "txbxContent"));
    if (!boxes.length) {
      this.warnings.add("Shapes, charts and drawings other than pictures are left out.");
      return;
    }
    this.warnings.add("Text boxes become ordinary paragraphs.");
    // A text box's paragraphs follow the paragraph it was anchored in.
    for (const box of boxes.slice(0, 1)) extra.push(...this.blocks(box, rels));
  }

  private run(node: Element, rels: Map<string, string>, out: (DocInline | "pageBreak")[], extra: DocBlock[]) {
    const rPr = kid(node, "rPr");
    const style: Omit<DocRun, "kind" | "text"> = {};
    if (on(kid(rPr, "b"))) style.bold = true;
    if (on(kid(rPr, "i"))) style.italic = true;
    const underline = kid(rPr, "u");
    if (underline && val(underline) !== "none") style.underline = true;
    if (on(kid(rPr, "strike"))) style.strike = true;
    const size = Number(val(kid(rPr, "sz")));
    if (size) style.size = size / 2;
    const color = val(kid(rPr, "color"));
    if (color && /^[0-9a-f]{6}$/i.test(color) && color.toLowerCase() !== "000000") style.color = color.toUpperCase();
    const shade = kid(rPr, "shd")?.getAttributeNS(W, "fill");
    if (shade && /^[0-9a-f]{6}$/i.test(shade)) style.highlight = shade.toUpperCase();
    else if (kid(rPr, "highlight")) this.warnings.add("Text highlighting is removed.");
    const push = (text: string) => {
      const last = out[out.length - 1];
      if (last && last !== "pageBreak" && last.kind === "text" && sameStyle(last, style)) last.text += text;
      else out.push({ kind: "text", text, ...style });
    };
    for (const child of Array.from(node.children)) {
      if (child.namespaceURI === MC && child.localName === "AlternateContent") {
        this.alternate(child, rels, out, extra);
        continue;
      }
      if (child.namespaceURI !== W) continue;
      switch (child.localName) {
        case "t":
          push(child.textContent ?? "");
          break;
        case "tab":
          push("\t");
          break;
        case "noBreakHyphen":
          push("-");
          break;
        case "br":
        case "cr":
          if (child.getAttributeNS(W, "type") === "page") out.push("pageBreak");
          else out.push({ kind: "lineBreak" });
          break;
        case "drawing": {
          const image = this.image(child, rels);
          if (image) out.push(image);
          else this.textBoxes(child, rels, extra);
          break;
        }
        case "pict":
          this.textBoxes(child, rels, extra);
          break;
        case "footnoteReference":
        case "endnoteReference":
          this.warnings.add("Footnotes and endnotes are left out.");
          break;
        case "commentReference":
          this.warnings.add("Comments are left out.");
          break;
      }
    }
  }

  private paragraph(node: Element, rels: Map<string, string>): DocBlock[] {
    const pPr = kid(node, "pPr");
    if (kid(pPr, "sectPr")) this.warnings.add("Section breaks are removed; the document becomes one section.");
    const base: Omit<DocParagraph, "content"> = { kind: "paragraph" };
    const heading = this.headingOf(pPr);
    if (heading) base.heading = heading;
    const jc = val(kid(pPr, "jc"));
    if (jc === "center") base.align = "center";
    else if (jc === "right" || jc === "end") base.align = "right";
    else if (jc === "both" || jc === "distribute") base.align = "justify";
    const list = this.listOf(pPr);
    if (list) base.list = list;
    const parts: (DocInline | "pageBreak")[] = [];
    const extra: DocBlock[] = [];
    this.inlines(node, rels, parts, extra);
    const blocks: DocBlock[] = on(kid(pPr, "pageBreakBefore")) ? [{ kind: "pageBreak" }] : [];
    let current: DocInline[] = [];
    const flush = (force: boolean) => {
      if (current.length || force) blocks.push({ ...base, content: current });
      current = [];
    };
    parts.forEach((part) => {
      if (part === "pageBreak") {
        flush(false);
        blocks.push({ kind: "pageBreak" });
      } else current.push(part);
    });
    // An empty paragraph is kept (it is spacing in the source); one that only
    // holds a page break is just the break.
    flush(blocks.length === 0);
    return [...blocks, ...extra];
  }

  private table(node: Element, rels: Map<string, string>): DocTable {
    const tblPr = kid(node, "tblPr");
    const sides = kids(kid(tblPr, "tblBorders") ?? node.ownerDocument.createElementNS(W, "w:x"));
    const styled = /grid/i.test(val(kid(tblPr, "tblStyle")) ?? "");
    const cellBorders = Array.from(node.getElementsByTagNameNS(W, "tcBorders")).some((b) => kids(b).some((side) => !["nil", "none"].includes(val(side) ?? "")));
    const borders = sides.length ? sides.some((side) => !["nil", "none"].includes(val(side) ?? "")) : styled || cellBorders;
    // The cell that opened a vertical merge, by grid column.
    const open = new Map<number, DocCell>();
    const rows: DocTable["rows"] = [];
    for (const tr of kids(node, "tr")) {
      const cells: DocCell[] = [];
      let column = 0;
      const header = on(kid(kid(tr, "trPr"), "tblHeader"));
      for (const tc of kids(tr, "tc")) {
        const tcPr = kid(tc, "tcPr");
        const span = Number(val(kid(tcPr, "gridSpan")) ?? 1) || 1;
        const vMerge = kid(tcPr, "vMerge");
        const merge = vMerge ? (val(vMerge) === "restart" ? "restart" : "continue") : null;
        if (merge === "continue" && open.has(column)) {
          const origin = open.get(column)!;
          origin.rowSpan = (origin.rowSpan ?? 1) + 1;
          column += span;
          continue;
        }
        const blocks: DocParagraph[] = [];
        for (const block of this.blocks(tc, rels)) {
          if (block.kind === "paragraph") blocks.push(block);
          else if (block.kind === "table") {
            this.warnings.add("Tables inside tables become text.");
            for (const row of block.rows) blocks.push({ kind: "paragraph", content: [{ kind: "text", text: row.cells.map((one) => one.blocks.map((p) => p.content.map((part) => (part.kind === "text" ? part.text : "")).join("")).join(" ")).join(" | ") }] });
          }
        }
        const made: DocCell = { blocks, ...(span > 1 && { colSpan: span }), ...(header && { header: true }) };
        for (let at = column; at < column + span; at++) {
          if (merge === "restart") open.set(at, made);
          else open.delete(at);
        }
        cells.push(made);
        column += span;
      }
      rows.push({ cells });
    }
    return { kind: "table", borders, rows };
  }

  blocks(container: Element, rels: Map<string, string>): DocBlock[] {
    const blocks: DocBlock[] = [];
    for (const child of kids(container)) {
      if (child.localName === "p") blocks.push(...this.paragraph(child, rels));
      else if (child.localName === "tbl") blocks.push(this.table(child, rels));
      else if (child.localName === "sdt") blocks.push(...this.blocks(kid(child, "sdtContent") ?? child, rels));
      else if (child.localName === "customXml") blocks.push(...this.blocks(child, rels));
    }
    return blocks;
  }

  part(path: string): DocParagraph[] {
    const doc = this.xml(path);
    if (!doc) return [];
    const blocks = this.blocks(doc.documentElement, this.rels(path));
    if (blocks.some((block) => block.kind === "table")) this.warnings.add("Tables in the header or footer become text.");
    return blocks.flatMap((block): DocParagraph[] =>
      block.kind === "paragraph" ? [block] : block.kind === "table"
        ? block.rows.flatMap((row) => row.cells.flatMap((one) => one.blocks)) : []);
  }
}

function sameStyle(a: Omit<DocRun, "kind" | "text">, b: Omit<DocRun, "kind" | "text">) {
  return !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline && !!a.strike === !!b.strike && a.size === b.size && a.color === b.color && a.highlight === b.highlight;
}

export async function readDocx(file: Blob | Uint8Array): Promise<DocxReadResult> {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error("This file isn't a Word (.docx) document.");
  }
  const reader = new Reader(entries);
  const doc = reader.xml("word/document.xml");
  const body = doc?.getElementsByTagNameNS(W, "body")[0];
  if (!body) throw new Error("This Word file has no document body.");
  const rels = reader.rels("word/document.xml");
  const model: DocModel = { header: [], footer: [], body: reader.blocks(body, rels) };
  // The last section's properties: columns and the header and footer.
  const sectPr = kid(body, "sectPr");
  const columns = Number(kid(sectPr, "cols")?.getAttributeNS(W, "num") ?? 1);
  if (columns > 1) reader.warnings.add("Text in columns becomes a single column.");
  for (const [kind, key] of [["headerReference", "header"], ["footerReference", "footer"]] as const) {
    const references = sectPr ? kids(sectPr, kind) : [];
    if (references.some((ref) => ref.getAttributeNS(W, "type") !== "default"))
      reader.warnings.add("A different first-page or even-page header or footer is replaced by the main one.");
    const main = references.find((ref) => ref.getAttributeNS(W, "type") === "default") ?? references[0];
    const target = main ? rels.get(main.getAttributeNS(R, "id") ?? "") : undefined;
    if (target) model[key] = reader.part(target);
  }
  // Trailing empty paragraphs and page breaks add nothing.
  while (model.body.length > 1) {
    const last = model.body[model.body.length - 1];
    if (last.kind === "pageBreak" || (last.kind === "paragraph" && !last.content.length)) model.body.pop();
    else break;
  }
  return { model, warnings: [...reader.warnings] };
}
