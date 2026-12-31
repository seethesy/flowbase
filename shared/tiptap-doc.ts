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
  if (run.size || run.color)
    marks.push({ type: "textStyle", attrs: { fontSize: run.size ? `${run.size}pt` : null, color: run.color ? `#${run.color}` : null } });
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

function runOf(node: JSONContent): DocRun {
  const run: DocRun = { kind: "text", text: node.text ?? "" };
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") run.bold = true;
    else if (mark.type === "italic") run.italic = true;
    else if (mark.type === "underline") run.underline = true;
    else if (mark.type === "textStyle") {
      const size = Number.parseFloat(String(mark.attrs?.fontSize ?? ""));
      if (size) run.size = String(mark.attrs?.fontSize).endsWith("px") ? Math.round(size * 0.75 * 2) / 2 : size;
      const color = /^#?([0-9a-f]{6})$/i.exec(String(mark.attrs?.color ?? ""));
      if (color) run.color = color[1].toUpperCase();
    }
  }
  return run;
}

function inlinesOf(nodes: JSONContent[] = []): DocInline[] {
  const out: DocInline[] = [];
  for (const node of nodes) {
    if (node.type === "text") out.push(runOf(node));
    else if (node.type === "hardBreak") out.push({ kind: "lineBreak" });
    else if (node.type === "image") {
      const image = imageFromSrc(String(node.attrs?.src ?? ""), Number(node.attrs?.width), Number(node.attrs?.height), node.attrs?.alt ?? undefined);
      if (image) out.push(image);
    }
  }
  return out;
}

const alignOf = (node: JSONContent): DocAlign | undefined => {
  const value = node.attrs?.textAlign;
  return value === "center" || value === "right" || value === "justify" ? value : undefined;
};

function paragraphOf(node: JSONContent, list?: DocParagraph["list"]): DocParagraph {
  const paragraph: DocParagraph = { kind: "paragraph", content: inlinesOf(node.content) };
  if (node.type === "heading") paragraph.heading = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1)) as DocParagraph["heading"];
  const align = alignOf(node);
  if (align) paragraph.align = align;
  if (list) paragraph.list = list;
  return paragraph;
}

function listOf(node: JSONContent, level: number): DocParagraph[] {
  const type = node.type === "orderedList" ? "number" : "bullet";
  return (node.content ?? []).flatMap((item) =>
    (item.content ?? []).flatMap((child) =>
      child.type === "bulletList" || child.type === "orderedList"
        ? listOf(child, level + 1)
        : child.type === "paragraph" || child.type === "heading"
          ? [paragraphOf(child, { type, level })]
          : []),
  );
}

function blocksOf(nodes: JSONContent[] = []): DocBlock[] {
  return nodes.flatMap((node): DocBlock[] => {
    switch (node.type) {
      case "paragraph":
      case "heading":
        return [paragraphOf(node)];
      case "bulletList":
      case "orderedList":
        return listOf(node, 0);
      case "pageBreak":
        return [{ kind: "pageBreak" }];
      case "table":
        return [{
          kind: "table",
          borders: node.attrs?.borders !== false,
          rows: (node.content ?? []).map((row) => ({
            cells: (row.content ?? []).map((cell): DocCell => ({
              // A cell holds paragraphs (and list items); anything else is flattened.
              blocks: blocksOf(cell.content).filter((block): block is DocParagraph => block.kind === "paragraph"),
              ...(Number(cell.attrs?.colspan) > 1 && { colSpan: Number(cell.attrs?.colspan) }),
              ...(Number(cell.attrs?.rowspan) > 1 && { rowSpan: Number(cell.attrs?.rowspan) }),
              ...(cell.type === "tableHeader" && { header: true }),
            })),
          })),
        }];
      case "blockquote":
        return blocksOf(node.content);
      case "codeBlock":
        return [{ kind: "paragraph", content: [{ kind: "text", text: (node.content ?? []).map((part) => part.text ?? "").join("") }] }];
      case undefined:
      default:
        return [];
    }
  });
}

export const tiptapToModel = (doc: JSONContent): DocBlock[] => blocksOf(doc.content);
// Headers and footers hold paragraphs only.
export const tiptapToParagraphs = (doc: JSONContent): DocParagraph[] =>
  tiptapToModel(doc).filter((block): block is DocParagraph => block.kind === "paragraph");
