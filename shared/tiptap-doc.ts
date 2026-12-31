import type { JSONContent } from "@tiptap/core";
import type {
  DocAlign,
  DocBlock,
  DocCell,
  DocImage,
  DocImageType,
  DocInline,
  DocParagraph,
  DocRun,
  DocTable,
} from "./doc-model";
import { attachmentOf } from "./rich-text";
import type { LineLook } from "./section-flow";
import { isHeadingLook } from "./section-layout";

// The editor's document (TipTap JSON) to and from the shared document
// model, which the .docx reader and writer speak. Lists are flat
// paragraphs with a level in the model and nested lists in the editor. Pictures
// are data URLs in the editor and bytes in the model.

const mimeOf: Record<DocImageType, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", bmp: "image/bmp" };
const typeOf: Record<string, DocImageType> = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif", "image/bmp": "bmp" };

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
};
export const imageSrc = (image: DocImage) => `data:${mimeOf[image.type]};base64,${toBase64(image.data)}`;
export function imageFromSrc(src: string, width: number, height: number, alt?: string): DocImage | null {
  const match = /^data:([^;,]+);base64,(.*)$/.exec(src);
  const type = match ? typeOf[match[1].toLowerCase()] : undefined;
  if (!match || !type) return null;
  const data = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  return { kind: "image", data, type, width: Math.round(width) || 200, height: Math.round(height) || 150, ...(alt && { alt }) };
}

// --- Model → editor -----------------------------------------------------------

function marksOf(run: DocRun): JSONContent["marks"] {
  const marks: NonNullable<JSONContent["marks"]> = [];
  if (run.bold) marks.push({ type: "bold" });
  if (run.italic) marks.push({ type: "italic" });
  if (run.underline) marks.push({ type: "underline" });
  if (run.strike) marks.push({ type: "strike" });
  if (run.size || run.color || run.highlight)
    marks.push({ type: "textStyle", attrs: { fontSize: run.size ? `${run.size}pt` : null, color: run.color ? `#${run.color}` : null, ...(run.highlight && { backgroundColor: `#${run.highlight}` }) } });
  return marks.length ? marks : undefined;
}

function inlineToTiptap(part: DocInline): JSONContent[] {
  if (part.kind === "lineBreak") return [{ type: "hardBreak" }];
  if (part.kind === "image")
    return [{ type: "image", attrs: { src: imageSrc(part), alt: part.alt ?? null, width: part.width, height: part.height } }];
  if (part.kind === "tag") return part.text ? [{ type: "text", text: part.text, marks: [{ type: "bold" }] }] : [];
  if (part.kind === "check") return [{ type: "text", text: part.on ? "[x] " : "[ ] " }];
  // ProseMirror text nodes can't be empty.
  return part.text ? [{ type: "text", text: part.text, marks: marksOf(part) }] : [];
}

function textBlock(block: DocParagraph): JSONContent {
  const content = block.content.flatMap(inlineToTiptap);
  const attrs = { textAlign: block.align ?? null };
  return block.heading
    ? { type: "heading", attrs: { ...attrs, level: block.heading }, content }
    : { type: "paragraph", attrs, content };
}

// Consecutive list paragraphs become nested lists.
function blocksToTiptap(blocks: DocBlock[]): JSONContent[] {
  const out: JSONContent[] = [];
  let at = 0;
  while (at < blocks.length) {
    const block = blocks[at];
    if (block.kind === "paragraph" && block.list) {
      const run: DocParagraph[] = [];
      while (at < blocks.length) {
        const next = blocks[at];
        if (next.kind !== "paragraph" || !next.list) break;
        run.push(next);
        at += 1;
      }
      out.push(...listToTiptap(run, run[0].list!.level));
      continue;
    }
    at += 1;
    if (block.kind === "paragraph") out.push(textBlock(block));
    else if (block.kind === "pageBreak") out.push({ type: "pageBreak" });
    else if (block.kind === "table") out.push(tableToTiptap(block));
  }
  return out;
}

function listToTiptap(items: DocParagraph[], level: number): JSONContent[] {
  const lists: JSONContent[] = [];
  let at = 0;
  while (at < items.length) {
    const type = items[at].list!.type === "number" ? "orderedList" : "bulletList";
    const listItems: JSONContent[] = [];
    while (at < items.length && items[at].list!.level <= level && (items[at].list!.type === "number" ? "orderedList" : "bulletList") === type) {
      const item = items[at];
      at += 1;
      // Deeper items that follow belong inside this one.
      const children: DocParagraph[] = [];
      while (at < items.length && items[at].list!.level > level) children.push(items[at++]);
      listItems.push({
        type: "listItem",
        content: [{ ...textBlock({ ...item, heading: undefined }) }, ...(children.length ? listToTiptap(children, level + 1) : [])],
      });
    }
    if (listItems.length) lists.push({ type, content: listItems });
    else at += 1;
  }
  return lists;
}

function tableToTiptap(table: DocTable): JSONContent {
  return {
    type: "table",
    attrs: { borders: table.borders },
    content: table.rows.map((row) => ({
      type: "tableRow",
      content: row.cells.map((cell) => {
        const content = blocksToTiptap(cell.blocks);
        return {
          type: cell.header ? "tableHeader" : "tableCell",
          attrs: { colspan: cell.colSpan ?? 1, rowspan: cell.rowSpan ?? 1, colwidth: null },
          content: content.length ? content : [{ type: "paragraph" }],
        };
      }),
    })),
  };
}

export const modelToTiptap = (blocks: DocBlock[]): JSONContent => {
  const content = blocksToTiptap(blocks);
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
};

// --- Editor → model -----------------------------------------------------------

// What a text is read with, beside its own styles.
export type RichReading = {
  // The sizes of the styles a paragraph can have, and a list's step.
  look?: LineLook;
  // A picture kept in Documents, by its attachment.
  picture?: (attachmentId: string) => DocImage | null;
  // For the editor's pages: what the text is called. Each run then says where in
  // the text it is, counted as the editor does.
  src?: string;
};

// How many places a node takes in the editor's count.
const LEAVES = new Set(["hardBreak", "image", "pageBreak", "horizontalRule"]);
export const nodeSize = (node: JSONContent): number =>
  (node.type === "text" ? (node.text ?? "").length : LEAVES.has(node.type ?? "") ? 1 : 2 + (node.content ?? []).reduce((sum, child) => sum + nodeSize(child), 0));
// Each child of a node with its place.
function placed(nodes: readonly JSONContent[] = [], start: number): [JSONContent, number][] {
  let at = start;
  return nodes.map((node) => {
    const own = at;
    at += nodeSize(node);
    return [node, own];
  });
}

const hexOf = (value: unknown) => /^#?([0-9a-f]{6})$/i.exec(String(value ?? ""))?.[1];

class Reader {
  constructor(private readonly reading: RichReading) {}

  private mark(at: number) {
    return this.reading.src === undefined ? {} : { src: this.reading.src, at };
  }

  private run(node: JSONContent, at: number, style: Partial<DocRun>): DocRun {
    const run: DocRun = { kind: "text", text: node.text ?? "", ...style, ...this.mark(at) };
    for (const mark of node.marks ?? []) {
      if (mark.type === "bold") run.bold = true;
      else if (mark.type === "italic") run.italic = true;
      else if (mark.type === "underline") run.underline = true;
      else if (mark.type === "strike") run.strike = true;
      else if (mark.type === "textStyle") {
        const size = Number.parseFloat(String(mark.attrs?.fontSize ?? ""));
        if (size) run.size = String(mark.attrs?.fontSize).endsWith("px") ? Math.round(size * 0.75 * 2) / 2 : size;
        const color = hexOf(mark.attrs?.color);
        if (color) run.color = color.toUpperCase();
        const highlight = hexOf(mark.attrs?.backgroundColor);
        if (highlight) run.highlight = highlight.toLowerCase();
      }
    }
    return run;
  }

  private image(node: JSONContent, at: number): DocImage | null {
    const attachment = attachmentOf(node.attrs?.src);
    const [width, height] = [Number(node.attrs?.width), Number(node.attrs?.height)];
    const alt = node.attrs?.alt ?? undefined;
    if (!attachment) {
      const image = imageFromSrc(String(node.attrs?.src ?? ""), width, height, alt);
      return image && { ...image, ...this.mark(at) };
    }
    // As wide as it was made here, in its own proportions.
    const kept = this.reading.picture?.(attachment);
    const wide = width || PICTURE_WIDTH;
    return kept ? { ...kept, width: Math.round(wide), height: Math.round((kept.height * wide) / kept.width), ...(alt && { alt }), ...this.mark(at) } : null;
  }

  private inlines(nodes: readonly JSONContent[] | undefined, start: number, style: Partial<DocRun>): DocInline[] {
    const out: DocInline[] = [];
    for (const [node, at] of placed(nodes, start)) {
      if (node.type === "text") out.push(this.run(node, at, style));
      else if (node.type === "hardBreak") out.push({ kind: "lineBreak" }, ...this.empty(at + 1, style));
      else if (node.type === "image") {
        const image = this.image(node, at);
        if (image) out.push(image);
      }
    }
    return out;
  }
  // Where the cursor can stand with no text beside it.
  private empty(at: number, style: Partial<DocRun>): DocRun[] {
    return this.reading.src === undefined ? [] : [{ kind: "text", text: "", ...style, ...this.mark(at) }];
  }

  private paragraph(node: JSONContent, at: number, list?: DocParagraph["list"]): DocParagraph {
    const { look } = this.reading;
    const style: Partial<DocRun> = !look ? {}
      : node.attrs?.look === "heading" ? { size: look.heading, bold: true } : node.attrs?.look === "subheading" ? { size: look.subheading, bold: true }
        : node.attrs?.look === "small" ? { size: look.small, color: look.quiet } : {};
    const content = this.inlines(node.content, at + 1, style);
    const paragraph: DocParagraph = { kind: "paragraph", content: content.length ? content : this.empty(at + 1, style) };
    // A line that looks like a heading stays with what it is over, as a heading does.
    if (look && isHeadingLook(node.attrs?.look)) paragraph.keepWithNext = true;
    if (node.type === "heading") paragraph.heading = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1)) as DocParagraph["heading"];
    const align = alignOf(node);
    if (align) paragraph.align = align;
    if (list) paragraph.list = list;
    const indent = Number(node.attrs?.indent) || 0;
    if (indent > 0) paragraph.indent = indent * (look?.indent ?? 20);
    return paragraph;
  }

  // The page ends before a line that says so.
  private before(node: JSONContent): DocBlock[] {
    const id = node.attrs?.pageBefore;
    return typeof id === "string" && id ? [{ kind: "pageBreak", ...(this.reading.src !== undefined && { id: `${this.reading.src}#${id}` }) }] : [];
  }

  private list(node: JSONContent, at: number, level: number): DocBlock[] {
    const type = node.type === "orderedList" ? "number" : "bullet";
    return placed(node.content, at + 1).flatMap(([item, itemAt]) =>
      placed(item.content, itemAt + 1).flatMap(([child, childAt]): DocBlock[] =>
        child.type === "bulletList" || child.type === "orderedList"
          ? this.list(child, childAt, level + 1)
          : child.type === "paragraph" || child.type === "heading"
            ? [...this.before(child), this.paragraph(child, childAt, { type, level })]
            : []));
  }

  // A table, and the rest of it under its headings again after each row that starts a page.
  private table(node: JSONContent, at: number): DocBlock[] {
    const rows = placed(node.content, at + 1).map(([row, rowAt]) => ({
      before: this.before(row),
      row: {
        cells: placed(row.content, rowAt + 1).map(([cell, cellAt]): DocCell => ({
          // A cell holds paragraphs (and list items); anything else is flattened.
          blocks: this.blocks(cell.content, cellAt + 1).flatMap((block) => (block.kind === "paragraph" ? [inCell(block)] : [])),
          ...(Number(cell.attrs?.colspan) > 1 && { colSpan: Number(cell.attrs?.colspan) }),
          ...(Number(cell.attrs?.rowspan) > 1 && { rowSpan: Number(cell.attrs?.rowspan) }),
          ...(cell.type === "tableHeader" && { header: true }),
        })),
      },
    }));
    const widths = columnWidths(node);
    const table: Omit<DocTable, "rows"> = { kind: "table", borders: node.attrs?.borders !== false, ...(widths && { widths, fixed: true }), ...(this.reading.src !== undefined && { id: `${this.reading.src}@${at}` }) };
    const body = rows.findIndex(({ row }) => !row.cells.every((cell) => cell.header));
    const heads = rows.slice(0, Math.max(0, body)).map(({ row }) => row);
    const out: DocBlock[] = [];
    let part: DocTable = { ...table, rows: [] };
    rows.forEach(({ before, row }, index) => {
      if (before.length && index > 0 && index <= heads.length) out.unshift(...before);
      else if (before.length) {
        if (part.rows.length) out.push(part);
        out.push(...before);
        part = { ...table, rows: index > heads.length ? [...heads] : [] };
      }
      part.rows.push(row);
    });
    return [...out, part];
  }

  blocks(nodes: readonly JSONContent[] | undefined, start: number): DocBlock[] {
    return placed(nodes, start).flatMap(([node, at]): DocBlock[] => {
      switch (node.type) {
        case "paragraph":
        case "heading":
          return [...this.before(node), this.paragraph(node, at)];
        case "bulletList":
        case "orderedList":
          return this.list(node, at, 0);
        case "pageBreak":
          return [{ kind: "pageBreak", ...(this.reading.src !== undefined && { id: `${this.reading.src}@${at}` }) }];
        case "horizontalRule":
          return [{ kind: "rule", color: this.reading.look?.quiet ?? RULE_COLOR, width: 0.75, ...this.mark(at) }];
        case "table":
          return this.table(node, at);
        case "blockquote":
          return this.blocks(node.content, at + 1);
        case "codeBlock":
          return [{ kind: "paragraph", content: [{ kind: "text", text: (node.content ?? []).map((part) => part.text ?? "").join("") }] }];
        case undefined:
        default:
          return [];
      }
    });
  }
}

// In a cell it is the row that stays whole, not its lines with the next row.
const inCell = (block: DocParagraph): DocParagraph => ({ ...block, keepWithNext: undefined });

const RULE_COLOR = "6b7280";
// How wide a picture is put in a text, in pixels.
export const PICTURE_WIDTH = 300;

// "start" is the left someone chose; "left" was never one, and says nothing.
const alignOf = (node: JSONContent): DocAlign | undefined => {
  const value = node.attrs?.textAlign;
  return value === "start" ? "left" : value === "center" || value === "right" || value === "justify" ? value : undefined;
};

// Each column's share of a table's width, when someone set any: the others have the
// middle one of those.
export function columnWidths(table: JSONContent): number[] | undefined {
  const found: (number | undefined)[] = [];
  let columns = 0;
  const covered: number[] = [];
  for (const row of table.content ?? []) {
    let column = 0;
    for (const cell of row.content ?? []) {
      while (covered[column] > 0) covered[column++] -= 1;
      const span = Number(cell.attrs?.colspan) || 1;
      const own = Array.isArray(cell.attrs?.colwidth) ? cell.attrs.colwidth as unknown[] : [];
      for (let at = 0; at < span; at += 1) {
        if (found[column] === undefined && Number(own[at]) > 0) found[column] = Number(own[at]);
        covered[column++] = (Number(cell.attrs?.rowspan) || 1) - 1;
      }
    }
    columns = Math.max(columns, column);
  }
  const known = found.filter((one): one is number => one !== undefined);
  if (!known.length) return undefined;
  const middle = known.reduce((sum, one) => sum + one, 0) / known.length;
  return Array.from({ length: columns }, (_, column) => found[column] ?? middle);
}

export const tiptapToModel = (doc: JSONContent, reading: RichReading = {}): DocBlock[] => new Reader(reading).blocks(doc.content, 0);
// Headers and footers hold paragraphs only.
export const tiptapToParagraphs = (doc: JSONContent): DocParagraph[] =>
  tiptapToModel(doc).filter((block): block is DocParagraph => block.kind === "paragraph");
