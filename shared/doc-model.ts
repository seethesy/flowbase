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
  strike?: boolean;
  size?: number;
  color?: string;
  // Space between its letters, in points (small capitals over a table).
  spacing?: number;
  // A highlighted run (the template's sub-heading pink).
  highlight?: string;
  // Stands in an outlined box where no color tells it apart (a place nobody has yet).
  boxed?: boolean;
  // A web address the PDF opens when the text is pressed.
  link?: string;
  // The text it is part of (a dish's name, a line's note) and where in it the run
  // starts, so the editor knows what someone selects on the page.
  src?: string;
  at?: number;
  // A field's value: it stands for this many characters of the text, all or none.
  field?: number;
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
  src?: string;
  at?: number;
};
// A word in bold beside its picture, never split from it. With a fill it is a
// tag: a rounded label, outlined unless it is plain; without one, a small heading.
// A Word file has the word alone, outlined and shaded.
export type DocTag = { kind: "tag"; text: string; icon?: TagIcon; color: string; fill?: string; size?: number; plain?: boolean; warns?: boolean };
// A box to tick on paper, ticked or not.
export type DocCheck = { kind: "check"; on: boolean };
export type DocInline = DocRun | DocLineBreak | DocImage | DocTag | DocCheck;

export type DocAlign = "left" | "center" | "right" | "justify";
// A heading in a colored band across its column.
export type DocBand = { fill: string; color: string };
export type DocParagraph = {
  kind: "paragraph";
  heading?: 1 | 2 | 3 | 4 | 5 | 6;
  align?: DocAlign;
  // A list item: its kind and nesting level (0 = top).
  // "arrow" is the ➢ bullet of the structured proposal's fields.
  list?: { type: "bullet" | "number" | "arrow"; level: number };
  // Extra space above, in points (a gap between groups), and the space below (3
  // points unless it says otherwise).
  spaceBefore?: number;
  spaceAfter?: number;
  // Moved in from the left, in points, beside what a list moves it.
  indent?: number;
  band?: DocBand;
  // Printed at the right edge of its first line, with clear space before it (a
  // dish's servings).
  end?: DocInline[];
  // Printed in place of its content when it fits on one line: a dish, its note
  // and its tags, where the content has the note on a line of its own.
  oneLine?: DocInline[];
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
// `keep`: never the last row of a page (a band over the rows it names). `dot`: the
// row's mark on a timeline.
export type DocTableRow = { cells: DocCell[]; keep?: boolean; dot?: "open" | "filled" };
// widths: each column's share of the table width; equal otherwise.
// frame: one outline and fill around the whole table, in place of its borders.
export type DocFrame = { color: string; fill: string; dashed?: boolean };
export type DocTable = {
  kind: "table";
  // What the editor calls it.
  id?: string;
  borders: boolean;
  rows: DocTableRow[];
  widths?: number[];
  // Its columns keep those widths in Word too, whatever is in them.
  fixed?: boolean;
  frame?: DocFrame;
  // One thin line under each row, in place of borders.
  line?: string;
  // A line down its left side with each row's dot on it.
  rail?: { line: string; dot: string };
  // The space inside its cells, and above and below the table, in points.
  pad?: { x: number; y: number };
  spaceBefore?: number;
  spaceAfter?: number;
  // Starts where it is and goes on over the page; otherwise a table that fits on
  // a page is never split.
  flows?: boolean;
  // No word of its heading is cut: a column too narrow for one takes from the widest.
  wholeHeads?: boolean;
};
// `id` names a break someone set, so the editor can show it and take it away.
// `soft`: not needed under sections that a full page has just moved here.
export type DocPageBreak = { kind: "pageBreak"; id?: string; soft?: boolean };
// A horizontal line across the text width (the invoice statement's
// accent bar and dividers). Points; space above and below defaults to 6.
export type DocRule = { kind: "rule"; color: string; width: number; spaceBefore?: number; spaceAfter?: number; src?: string; at?: number };
// A part of the document under its own heading, with how it is placed. Its id is
// what the editor calls it.
export type DocSection = {
  kind: "section";
  id: string;
  blocks: DocBlock[];
  // On one page when it fits on one.
  whole?: boolean;
  // What is under its heading, in two columns that fill evenly.
  columns?: 2;
  // Its name again, at the top of each page it goes on to.
  continued?: DocParagraph;
  // More or less space around it, in points.
  space?: number;
};
// Two sections side by side. `share` is the left one's part of the width beside
// the gap. A row with only one side has it at full width; an empty section beside
// it keeps it at its half.
export type DocRow = { left: DocSection | null; right: DocSection | null; share: number };
// Rows one under the other, their columns in line. `leaving`: the sections that
// move to the next page, in this order, when the rows don't all fit.
export type DocRows = { kind: "rows"; gap: number; rows: DocRow[]; leaving?: string[]; spaceBefore?: number };
export type DocBlock = DocParagraph | DocTable | DocPageBreak | DocRule | DocSection | DocRows;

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
  // A line over the footer.
  footerLine?: string;
  // How far a list moves in, in points (20 unless it says otherwise).
  listIndent?: number;
};
// A colored band across the top of every page, edge to edge: the logo and the
// company on the left, the header's paragraphs on the right.
export type DocBanner = { fill: string; color: string; logo?: DocImage | null; name: string };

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
  banner?: DocBanner;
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

// The numbers of numbered items as they come: an item inside another starts at 1,
// and anything that isn't a deeper item ends the list. Null for all other blocks.
export function listNumbers() {
  const counts: number[] = [];
  return (block: DocBlock): number | null => {
    const list = block.kind === "paragraph" ? block.list : undefined;
    if (!list) counts.length = 0;
    else if (list.type !== "number") counts.length = Math.min(counts.length, list.level);
    else {
      counts.length = Math.min(counts.length, list.level + 1);
      while (counts.length <= list.level) counts.push(0);
      return (counts[list.level] += 1);
    }
    return null;
  };
}
const roman = (value: number) => {
  let rest = value;
  return ([[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const)
    .map(([worth, sign]) => { const times = Math.floor(rest / worth); rest %= worth; return sign.repeat(times); }).join("");
};
// "3.", "c." or "iii.", by how deep the item is, as the Word file numbers it.
export const numberLabel = (value: number, level: number) =>
  `${level % 3 === 0 ? value : level % 3 === 1 ? String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.ceil(value / 26)) : roman(value)}.`;

// The sections of rows, in reading order.
export const rowSections = (block: DocRows) => block.rows.flatMap((row) => [row.left, row.right]).filter((one): one is DocSection => one !== null);

const inlineText = (inline: DocInline) =>
  (inline.kind === "text" || inline.kind === "tag" ? inline.text : inline.kind === "lineBreak" ? "\n" : inline.kind === "check" ? (inline.on ? "[x]" : "[ ]") : "");
// The plain text of a block, for tests and summaries.
export const plainText = (blocks: readonly DocBlock[]): string => blocks.map(blockText).join("\n");
function blockText(block: DocBlock): string {
  switch (block.kind) {
    case "paragraph": return [block.content, block.end ?? []].filter((part) => part.length).map((part) => part.map(inlineText).join("")).join(" ");
    case "table": return block.rows.map((row) => row.cells.map((one) => plainText(one.blocks)).join(" | ")).join("\n");
    case "rule": return "";
    case "pageBreak": return "\f";
    case "section": return plainText(block.blocks);
    case "rows": return rowSections(block).map((one) => plainText(one.blocks)).join("\n");
  }
}
