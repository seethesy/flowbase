import type { TagIcon } from "./restriction-icons";

// The one document model behind every Word export (proposals saved from
// the editor; BEOs). The .docx reader turns a Word file into it, the
// writer turns it back into one, the BEO maps its data into it, and the proposal
// editor converts it to and from its own document. Sizes are in points, colours
// are six-digit hex without "#", image sizes are in CSS pixels.

export type DocRun = {
  kind: "text";
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  size?: number;
  color?: string;
  // A highlighted run (the template's sub-heading pink).
  highlight?: string;
  // A web address the PDF opens when the text is pressed.
  link?: string;
};
export type DocLineBreak = { kind: "lineBreak" };
export type DocImageType = "png" | "jpg" | "gif" | "bmp";
export type DocImage = {
  kind: "image";
  data: Uint8Array;
  type: DocImageType;
  width: number;
  height: number;
  alt?: string;
};
// A word in bold beside its picture, never split from it. With a fill it is a
// tag: a rounded, outlined label; without one, a small heading. A Word file has
// the word alone, outlined and shaded.
export type DocTag = { kind: "tag"; text: string; icon: TagIcon; color: string; fill?: string; size?: number };
export type DocInline = DocRun | DocLineBreak | DocImage | DocTag;

export type DocAlign = "left" | "center" | "right" | "justify";
export type DocParagraph = {
  kind: "paragraph";
  heading?: 1 | 2 | 3 | 4 | 5 | 6;
  align?: DocAlign;
  // A list item: its kind and nesting level (0 = top).
  // "arrow" is the ➢ bullet of the structured proposal's fields.
  list?: { type: "bullet" | "number" | "arrow"; level: number };
  // Extra space above, in points (a gap between groups).
  spaceBefore?: number;
  // Keep-together, as Word's "Keep with next" and "Keep
  // lines together" (keepsWithNext, keepsLines; layout.ts paginates by them):
  // printed on the same page as the block after it (a heading and its first
  // lines, a custom item and its details, a drink package's name and its
  // drinks, the signature lines), and its lines not split across a page
  // break (a line and its note).
  keepWithNext?: boolean;
  keepLines?: boolean;
  content: DocInline[];
};
// Merged cells as in HTML: a cell spans columns and rows, and the cells it covers
// are left out of the rows below and beside it.
// A cell's fill (hex) and black ("strong") borders.
export type DocCell = { blocks: DocParagraph[]; colSpan?: number; rowSpan?: number; header?: boolean; fill?: string; strong?: boolean };
// widths: each column's share of the table width; equal otherwise.
// frame: one outline and fill around the whole table, in place of its borders.
export type DocFrame = { color: string; fill: string; dashed?: boolean };
export type DocTable = { kind: "table"; borders: boolean; rows: { cells: DocCell[] }[]; widths?: number[]; frame?: DocFrame };
export type DocPageBreak = { kind: "pageBreak" };
// A horizontal line across the text width (the invoice statement's
// accent bar and dividers). Points; space above and below defaults to 6.
export type DocRule = { kind: "rule"; color: string; width: number; spaceBefore?: number; spaceAfter?: number };
export type DocBlock = DocParagraph | DocTable | DocPageBreak | DocRule;

// Page settings of a structured document (the template's style).
// Sizes in points. Without it, the writer's defaults (US Letter, one inch).
export type DocPage = {
  margins: { top: number; right: number; bottom: number; left: number };
  font: "Playfair Display" | "Times New Roman" | "Helvetica";
  headingFont?: "Playfair Display" | "Times New Roman" | "Helvetica";
  fontSize: number;
  color?: string;
  // Centered on every page, behind the content.
  watermark?: { image: DocImage; opacity: number } | null;
  // Page number at the bottom left; "of": "Page 1 of 2" at the bottom right.
  pageNumbers?: boolean | "of";
};

// The one font a character prints in when the document's font has
// no glyph for it, or only a poor one ("#" in Playfair Display is a faint
// hairline), in the same weight, style and colour.
export const FALLBACK_FONT = "Times New Roman" as const;
export const POOR_GLYPHS: Partial<Record<DocPage["font"], string>> = { "Playfair Display": "#" };
// A text cut into runs of characters that do or don't print in the fallback font.
export function fallbackPieces(text: string, fallback: (char: string) => boolean) {
  const pieces: { text: string; fallback: boolean }[] = [];
  for (const char of text) {
    const one = fallback(char);
    const last = pieces.at(-1);
    if (last && last.fallback === one) last.text += char;
    else pieces.push({ text: char, fallback: one });
  }
  return pieces;
}

export type DocModel = {
  header: DocParagraph[];
  // The header on page 1 only (BEOs); otherwise on every page.
  headerFirstPageOnly?: boolean;
  footer: DocParagraph[];
  body: DocBlock[];
  page?: DocPage;
};

// The keep-together rules the layout and the Word file share. A
// heading always keeps with what follows it; a paragraph kept with the next
// block also keeps its own lines together, as does one marked keepLines.
export const keepsWithNext = (block: DocBlock | undefined) => block?.kind === "paragraph" && Boolean(block.keepWithNext || block.heading);
export const keepsLines = (block: DocBlock | undefined) => block?.kind === "paragraph" && (Boolean(block.keepLines) || keepsWithNext(block));

export const text =(value: string, style: Omit<DocRun, "kind" | "text"> = {}): DocRun => ({ kind: "text", text: value, ...style });
export const paragraph = (content: DocInline[] | string, options: Omit<DocParagraph, "kind" | "content"> = {}): DocParagraph => ({
  kind: "paragraph",
  ...options,
  content: typeof content === "string" ? (content ? [text(content)] : []) : content,
});
export const rule = (color: string, width = 1, options: Pick<DocRule, "spaceBefore" | "spaceAfter"> = {}): DocRule => ({ kind: "rule", color, width, ...options });
export const heading = (value: string, level: 1 | 2 | 3 = 2) => paragraph(value, { heading: level });
export const cell = (value: string | DocParagraph[], options: Omit<DocCell, "blocks"> = {}): DocCell => ({
  blocks: typeof value === "string" ? value.split("\n").map((line) => paragraph(line)) : value,
  ...options,
});
export const table = (rows: (string | DocCell)[][], options: { header?: boolean; borders?: boolean } = {}): DocTable => ({
  kind: "table",
  borders: options.borders ?? true,
  rows: rows.map((row, index) => ({
    cells: row.map((value) => {
      const made = typeof value === "string" ? cell(value) : value;
      return options.header && index === 0 ? { ...made, header: true } : made;
    }),
  })),
});

// The plain text of a block, for tests and summaries.
export const plainText = (blocks: DocBlock[]): string =>
  blocks
    .map((block) =>
      block.kind === "paragraph"
        ? block.content.map((inline) => (inline.kind === "text" ? inline.text : inline.kind === "lineBreak" ? "\n" : inline.kind === "tag" ? inline.text : "")).join("")
        : block.kind === "table"
          ? block.rows.map((row) => row.cells.map((one) => plainText(one.blocks)).join(" | ")).join("\n")
          : block.kind === "rule"
            ? ""
            : "\f",
    )
    .join("\n");
