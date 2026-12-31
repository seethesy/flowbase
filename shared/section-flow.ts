import type { DocBlock, DocCell, DocImage, DocInline, DocPageBreak, DocParagraph, DocRow, DocRows, DocRun, DocSection, DocTable } from "./doc-model";
import { fitSpace, inOrder, inPairsOf, isHeadingLook, lineNow, placeOf, shareOf, type DocumentLayout, type LineStyle, type SectionPlace } from "./section-layout";

// A document's sections put where its layout has them: in order, side by side, in
// columns, at the top of a page or whole on one; and its lines in the look someone
// gave them, with the breaks, dividers and pictures put between them.

export type DrawnSection = {
  id: string;
  // The blocks of the section at a width, in points; none: it is left out.
  draw: (width: number) => DocBlock[];
  // A page break of the template, which has no blocks.
  pageBreak?: boolean;
};
export type SectionFlow = {
  sections: DrawnSection[];
  layout: DocumentLayout | null;
  // The width of the page's text and the space between two sections, in points.
  width: number;
  gap: number;
  // What prints before the first section (the title).
  opening: DocBlock[];
  // A page break after sections that are all left out goes with them.
  dropsBreaks: boolean;
  // Each section keeps its name in the model, as the editor needs; otherwise only
  // where its place needs it.
  named: boolean;
  look: LineLook;
};
// The sizes of the looks a line can be given, in points, and a list's step.
export type LineLook = { base: number; heading: number; subheading: number; small: number; indent: number; quiet: string; picture: (attachmentId: string) => DocImage | null };

const COLUMN_GAP = 14;
const strongest = (...all: SectionPlace["newPage"][]) => (all.includes("on") ? "on" : all.includes("soft") ? "soft" : "off");

export function flowSections({ sections, layout, width, gap, opening, dropsBreaks, named, look }: SectionFlow): DocBlock[] {
  // In an order someone made, only what prints stands beside something.
  const list = layout?.order.length ? inOrder(sections.filter((one) => !one.pageBreak), layout.order).filter((one) => one.draw(width).length) : sections;
  const body = [...opening];
  // The rows of sections side by side that the next such row follows.
  let rows: DocRows | null = null;
  let newPage: SectionPlace["newPage"] = "off";
  let printed = false;
  let without = false;
  const drawn = ({ id, draw }: DrawnSection, place: SectionPlace, share: number | null): DocSection | null => {
    const whole = share === null ? width : (width - gap) * share;
    const blocks = draw(place.columns === 2 ? (whole - COLUMN_GAP) / 2 : whole);
    return blocks.length ? sectionOf(id, lined(blocks, id, layout, look, named), place, Boolean(layout?.continued)) : null;
  };
  for (const { left, right } of inPairsOf(list, layout)) {
    if (left.pageBreak) {
      if (!(dropsBreaks && without && !printed)) newPage = strongest(newPage, "on");
      printed = without = false;
      continue;
    }
    const [one, other] = [placeOf(layout, left.id), right && placeOf(layout, right.id)];
    const share = shareOf(one.share);
    const half = one.width === "half";
    let sides = [drawn(left, one, half ? share : null), right && drawn(right, other!, 1 - share)];
    if (!sides[0] && !sides[1]) {
      without = true;
      continue;
    }
    // A section that is left out takes the new page it starts with it.
    newPage = strongest(newPage, sides[0] ? one.newPage : "off", sides[1] ? other!.newPage : "off");
    // One of two alone has the width of both.
    if (right && !(sides[0] && sides[1])) sides = [sides[0] && drawn(left, one, null), sides[1] && drawn(right, other!, null)];
    if (newPage !== "off" && body.length) body.push({ kind: "pageBreak", ...(named && { id: `page:${left.id}` }), ...(newPage === "soft" && { soft: true }) });
    newPage = "off";
    printed = true;
    if (half) {
      const row: DocRow = sides[0] && sides[1] ? { left: sides[0], right: sides[1], share }
        : right ? { left: sides[0] ?? sides[1] ?? null, right: null, share } : { left: sides[0], right: { kind: "section", id: "", blocks: [] }, share };
      if (rows && body.at(-1) === rows) rows.rows.push(row);
      else body.push((rows = { kind: "rows", gap, rows: [row], ...(layout?.leaving.length && { leaving: layout.leaving }) }));
    } else {
      const section = sides[0]!;
      if (named || apart(section)) body.push(section);
      else body.push(...section.blocks);
    }
  }
  return body;
}

const apart = (section: DocSection) => Boolean(section.whole || section.columns || section.continued || section.space);
const isName = (block: DocBlock | undefined): block is DocParagraph => block?.kind === "paragraph" && Boolean(block.heading && block.heading <= 2);

function sectionOf(id: string, blocks: DocBlock[], place: SectionPlace, repeats: boolean): DocSection | null {
  const name = isName(blocks[0]) ? blocks[0] : null;
  const shown = place.hideHeading && name ? blocks.slice(1) : blocks;
  if (!shown.length) return null;
  return {
    kind: "section", id, blocks: shown,
    ...(!place.split && { whole: true }), ...(place.columns === 2 && { columns: 2 as const }), ...(place.fit !== "fit" && { space: fitSpace[place.fit] }),
    ...(repeats && name && !place.hideHeading && { continued: continuedName(name) }),
  };
}
function continuedName(name: DocParagraph): DocParagraph {
  const at = name.content.reduce((last, part, index) => (part.kind === "text" ? index : last), -1);
  const caps = (value: string) => value === value.toUpperCase() && value !== value.toLowerCase();
  return {
    ...name, spaceBefore: 0,
    content: name.content.map((part, index) => (index === at && part.kind === "text" ? { ...part, text: `${part.text} ${caps(part.text) ? "(CONTINUED)" : "(Continued)"}` } : part)),
  };
}

// --- Lines ------------------------------------------------------------------------------

const isText = (part: DocInline): part is DocRun => part.kind === "text";
// The key of a paragraph: its first text's.
const keyOf = (block: DocParagraph) => block.content.find((part): part is DocRun => isText(part) && part.src !== undefined)?.src;

// Every text of a section with a key: its own, that of the text it is beside, or its
// place in the section.
function keyed(blocks: readonly DocBlock[], section: string): DocBlock[] {
  const name = (block: DocParagraph, place: string): DocParagraph => {
    // The next text's name, else the one before's, on its own row where there is one.
    const nameNear = (parts: DocInline[], index: number) => [...parts.slice(index), ...parts.slice(0, index).reverse()].find((part): part is DocRun => isText(part) && part.src !== undefined)?.src;
    const beside = (parts: DocInline[], index: number) => {
      const start = parts.slice(0, index).map((part) => part.kind).lastIndexOf("lineBreak") + 1;
      const end = parts.findIndex((part, at) => at > index && part.kind === "lineBreak");
      return nameNear(parts.slice(start, end < 0 ? undefined : end), index - start) ?? nameNear(parts, index);
    };
    const mark = (parts: DocInline[]) => parts.map((part, index) => (isText(part) && part.src === undefined ? { ...part, src: beside(parts, index) ?? place, at: 0 } : part));
    return { ...block, content: mark(block.content), ...(block.oneLine && { oneLine: mark(block.oneLine) }), ...(block.end && { end: mark(block.end) }) };
  };
  return blocks.map((block, index) => {
    const place = `${section}~${index}`;
    if (block.kind === "paragraph") return name(block, isName(block) && !index ? `heading:${section}` : place);
    if (block.kind === "table")
      return { ...block, rows: block.rows.map((row, at) => ({ ...row, cells: row.cells.map((one, cell) => ({ ...one, blocks: one.blocks.map((inside, line) => name(inside, `${place}.${at}.${cell}.${line}`)) })) })) };
    return block;
  });
}

function styledRun(run: DocRun, style: LineStyle, look: LineLook): DocRun {
  const hex = (color: string) => color.replace(/^#/, "").toLowerCase();
  return {
    ...run,
    ...(style.look === "heading" && { size: look.heading, bold: true }), ...(style.look === "subheading" && { size: look.subheading, bold: true }),
    ...(style.look === "small" && { size: look.small, color: look.quiet }), ...(style.look === "body" && { size: look.base }),
    ...(style.size && { size: style.size }), ...(style.bold !== undefined && { bold: style.bold }), ...(style.italic !== undefined && { italic: style.italic }),
    ...(style.underline !== undefined && { underline: style.underline }), ...(style.strike !== undefined && { strike: style.strike }),
    ...(style.color && { color: hex(style.color) }), ...(style.highlight && { highlight: hex(style.highlight) }),
  };
}
function styledParagraph(block: DocParagraph, lines: DocumentLayout["lines"], look: LineLook): DocParagraph {
  const style = (parts: DocInline[]) => parts.map((part) => { const own = isText(part) && part.src !== undefined ? lines[part.src] : undefined; return own && isText(part) ? styledRun(part, own, look) : part; });
  const own = lines[keyOf(block) ?? ""];
  return {
    ...block, content: style(block.content), ...(block.oneLine && { oneLine: style(block.oneLine) }), ...(block.end && { end: style(block.end) }),
    ...(own?.align && { align: own.align }), ...(own?.indent && { indent: (block.indent ?? 0) + own.indent * look.indent }), ...(own?.list && { list: own.list === "none" ? undefined : { type: own.list, level: block.list?.level ?? 0 } }),
  };
}
const inCells = (table: DocTable, change: (block: DocParagraph) => DocParagraph): DocTable =>
  ({ ...table, rows: table.rows.map((row) => ({ ...row, cells: row.cells.map((one) => ({ ...one, blocks: one.blocks.map(change) })) })) });

// Whether a layout has anything to say about single lines.
export const marksLines = (layout: DocumentLayout | null) => Boolean(layout && (Object.keys(layout.lines).length || layout.breaks.length || layout.inserts.length));

// What the editor calls a divider or a picture put after a line.
export const insertKey = (id: string) => `insert:${id}`;

const keysOf = (block: DocBlock): string[] => {
  if (block.kind === "paragraph") return [keyOf(block) ?? ""].filter(Boolean);
  return block.kind === "table" ? block.rows.flatMap((row) => rowKeys(row.cells)) : [];
};
const rowKeys = (cells: readonly DocCell[]) => cells.flatMap((one) => one.blocks.flatMap((inside) => keyOf(inside) ?? []));
// The keys of a section's lines in the order they print, for what comes after one.
export const lineKeys = (blocks: readonly DocBlock[]): string[] => [...new Set(blocks.flatMap((block): string[] =>
  (block.kind === "section" ? lineKeys(block.blocks) : block.kind === "rows" ? block.rows.flatMap((row) => [...(row.left ? lineKeys(row.left.blocks) : []), ...(row.right ? lineKeys(row.right.blocks) : [])]) : keysOf(block))))];

function lined(blocks: readonly DocBlock[], section: string, layout: DocumentLayout | null, look: LineLook, named: boolean): DocBlock[] {
  if (!named && !marksLines(layout)) return [...blocks];
  let next = keyed(blocks, section);
  if (!layout) return next;
  const keys = new Set(next.flatMap(keysOf));
  if (Object.keys(layout.lines).length) {
    const style = (block: DocParagraph) => styledParagraph(block, layout.lines, look);
    const headed = (block: DocParagraph) => ({ ...style(block), ...(isHeadingLook(layout.lines[keyOf(block) ?? ""]?.look) && { keepWithNext: true }) });
    next = next.map((block) => (block.kind === "paragraph" ? headed(block) : block.kind === "table" ? inCells(block, style) : block));
  }
  for (const one of layout.breaks) {
    const key = lineNow(one, keys);
    if (key) next = before(next, key, { kind: "pageBreak", id: one.id });
  }
  for (const one of layout.inserts) {
    const key = lineNow(one, keys);
    if (!key) continue;
    const image = one.kind === "image" && one.attachmentId ? look.picture(one.attachmentId) : null;
    const place = { src: insertKey(one.id), at: 0 };
    const block: DocBlock | null = one.kind === "divider" ? { kind: "rule", color: look.quiet, width: 0.75, ...place }
      : image && { kind: "paragraph", content: [{ ...image, width: one.width, height: Math.round((image.height * one.width) / image.width), ...place }] };
    if (block) next = next.flatMap((each) => (keysOf(each).includes(key) ? [each, block] : [each]));
  }
  return next;
}
// The blocks with a page break before the line of a key. In a table it goes between
// two rows, and what follows is a table with the same head.
function before(blocks: readonly DocBlock[], key: string, page: DocPageBreak): DocBlock[] {
  let done = false;
  return blocks.flatMap((block): DocBlock[] => {
    if (done || !keysOf(block).includes(key)) return [block];
    done = true;
    if (block.kind !== "table") return [page, block];
    const heads = Math.max(0, block.rows.findIndex((row) => !row.cells.every((one) => one.header)));
    const at = block.rows.findIndex((row) => rowKeys(row.cells).includes(key));
    if (at <= heads) return [page, block];
    return [{ ...block, rows: block.rows.slice(0, at) }, page, { ...block, rows: [...block.rows.slice(0, heads), ...block.rows.slice(at)] }];
  });
}
