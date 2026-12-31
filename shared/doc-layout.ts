import {
  FALLBACK_FONT, keepsLines, keepsWithNext, listNumbers, numberLabel, plainText, rowSections,
  type DocBlock, type DocCell, type DocFrame, type DocImage, type DocModel, type DocPage, type DocParagraph, type DocRow, type DocRows, type DocRule, type DocSection, type DocTable,
} from "./doc-model";
import { breakLines, faceOf, LINE, PLAIN_RISE, PT_PER_PX, TAG_GAP, TAG_RISE, tagPad, type Face, type Line, type Metrics, type PlacedTag, type Segment } from "./doc-lines";
import type { TagIcon } from "./restriction-icons";

export { faceOf, fallbackFace, type Face, type FaceFamily, type FaceStyle, type Metrics } from "./doc-lines";

// Page layout of a structured document. The model is laid out once
// into pages of positioned text, boxes, lines and pictures; the PDF draws those
// pages and the client preview shows the very same pages, so what the preview
// shows is what the PDF contains. Pure: the same model and font metrics
// give the same pages. Units are points, y grows downward from the page's top.

export const LETTER = { width: 612, height: 792 } as const;

export type TextItem = {
  kind: "text"; x: number; y: number; text: string; face: Face; size: number; color: string; width: number; link?: string;
  // Space between its letters, and the text it is part of with where in it this starts.
  spacing?: number; src?: string; at?: number; chars?: number; field?: boolean; boxed?: boolean;
};
// `banner`: the band across the top of a page, with the page's side margins. `head`:
// a table heading's.
export type RectItem = { kind: "rect"; x: number; y: number; w: number; h: number; fill: string; banner?: { left: number; right: number }; head?: boolean };
// A line or a picture someone put in a text says where in it it is.
export type LineItem = { kind: "line"; x1: number; y1: number; x2: number; y2: number; color: string; width: number; src?: string; at?: number };
export type ImageItem = { kind: "image"; x: number; y: number; w: number; h: number; image: DocImage; opacity: number; onBanner?: boolean; src?: string; at?: number };
export type ArrowItem = { kind: "arrow"; x: number; y: number; size: number; color: string };
export type DotItem = { kind: "dot"; x: number; y: number; r: number; color: string };
// A filled, outlined box with rounded corners (a tag, a framed table, a timeline's dot).
export type BoxItem = { kind: "box"; x: number; y: number; w: number; h: number; r: number; fill: string; color: string; width: number; dashed?: boolean; tag?: "plain" | "warns"; dot?: boolean };
// A picture drawn in one colour, from its top left corner.
export type IconItem = { kind: "icon"; x: number; y: number; size: number; icon: TagIcon; color: string };
export type LayoutItem = TextItem | RectItem | LineItem | ImageItem | ArrowItem | DotItem | BoxItem | IconItem;
// How the PDF and the preview both draw a box and an icon.
export const BOX_DASH = [4, 3];
// A picture's stroke on its own grid.
export const ICON_STROKE = 2;
export const boxPath = ({ x, y, w, h, r }: BoxItem) => {
  // Corners as curves: 0.5523 of the radius is a quarter circle.
  const k = r * (1 - 0.5523);
  return `M ${x + r} ${y} L ${x + w - r} ${y} C ${x + w - k} ${y} ${x + w} ${y + k} ${x + w} ${y + r} L ${x + w} ${y + h - r} C ${x + w} ${y + h - k} ${x + w - k} ${y + h} ${x + w - r} ${y + h} `
    + `L ${x + r} ${y + h} C ${x + k} ${y + h} ${x} ${y + h - k} ${x} ${y + h - r} L ${x} ${y + r} C ${x} ${y + k} ${x + k} ${y} ${x + r} ${y} Z`;
};
export type LayoutPage = { number: number; items: LayoutItem[] };
// Where a section is on a page, and where a break someone set is: `used` is false
// for one that would leave an empty page, which nothing follows.
export type SectionBox = { id: string; page: number; x: number; y: number; w: number; h: number };
export type BreakMark = { id: string; page: number; x: number; y: number; w: number; used: boolean };
// Where a table someone made is on a page, and the edges of its columns.
export type TableBox = { id: string; page: number; x: number; y: number; w: number; h: number; edges: number[] };
export type Layout = {
  pages: LayoutPage[];
  fonts: { body: DocPage["font"]; heading: DocPage["font"]; fallback: DocPage["font"] };
  // The body as it was placed, for the Word file: which sections are side by side
  // and which moved, columns as they filled, and each page's break.
  flow: DocBlock[];
  sections: SectionBox[];
  breaks: BreakMark[];
  tables: TableBox[];
  // Holds no color (doc-gray.ts).
  gray?: boolean;
};

const DEFAULT_PAGE: DocPage = { margins: { top: 72, right: 72, bottom: 72, left: 72 }, font: "Times New Roman", fontSize: 11 };
const LIST_INDENT = 20;
const CELL_PAD = 4;
// Inside a framed table, and its corners.
const FRAME_PAD = 9;
const FRAME_RADIUS = 5;
const LIGHT_BORDER = "bfbfbf";
// A banded heading: the space at its ends and over and under its text.
const BAND_PAD = { x: 6.8, y: 4.4 };
const BAND_RADIUS = 3.2;
// The clear space before what prints at the right edge of a line.
const END_GAP = 22;
const COLUMN_GAP = 14;
// A timeline: the width its line and dots take, and where they are in it.
const RAIL = { width: 17, x: 4.3, r: 2.6 };

// A place content goes to: a page, a column of it, or a part of a page under
// something else. `whole`: as tall as its page allows, so nothing gains by going on
// to the next one.
type Frame = { page: number; left: number; right: number; top: number; bottom: number; whole: boolean };
// The places content goes on to, one after the other.
type Track = (index: number) => Frame;
type Pending = { id?: string };
type State = {
  track: Track;
  index: number;
  frame: Frame;
  // Where the content of this frame starts, under a continued section's name.
  top: number;
  y: number;
  // Where each frame was left, and what was placed in it.
  left: number[];
  placed: DocBlock[][];
  // The frames that start with the rest of a paragraph or a table.
  running: Set<number>;
  // Tables may split anywhere between rows (columns that fill evenly).
  splits: boolean;
  // Inside a column: a table that runs on is a table of its own in each.
  inner: boolean;
  // A page break waits for something to follow it, and is skipped when the
  // page is still empty: no blank page between two breaks or at the end.
  breakPending: Pending | null;
  // The block just placed keeps with this one (a heading above a table).
  keptAbove: boolean;
  // The section being placed, once something of it is on a page.
  continued: { name: DocParagraph; open: boolean } | null;
};
type End = Pick<State, "index" | "y" | "left" | "placed" | "running">;
type Kit = { metrics: Metrics; settings: DocPage; pages: Track; lines: WeakMap<object, Map<number, Line[]>> };
type PlannedRow = { left: DocSection[]; right: DocSection[] | null; share: number };
type CellLine = { line: Line; block: DocParagraph; indent: number; marker: number | null | false; after: number };
type PlacedCell = { one: DocCell; x: number; w: number; lines: CellLine[]; height: number };
type PlacedRow = { cells: PlacedCell[]; height: number; keep: boolean; joined: boolean; dot?: "open" | "filled" };

// One place without an end, to measure in.
const endless = (width: number): Track => () => ({ page: 0, left: 0, right: width, top: 0, bottom: Infinity, whole: true });

class Flow {
  readonly pages: LayoutPage[] = [];
  readonly sections: SectionBox[] = [];
  readonly breaks: BreakMark[] = [];
  readonly tables: TableBox[] = [];
  private readonly strong: LineItem[] = [];
  private readonly numbers = listNumbers();
  private readonly owners = new WeakMap<DocBlock, string>();
  // Where sections that left a full page end: a template's break isn't needed there.
  private movedTo: { index: number; y: number } | null = null;
  private s: State;

  constructor(private readonly kit: Kit) {
    this.s = this.fresh(kit.pages);
    this.enter(0);
  }

  private fresh(track: Track): State {
    return { track, index: 0, frame: track(0), top: 0, y: 0, left: [], placed: [], running: new Set(), splits: false, inner: false, breakPending: null, keptAbove: false, continued: null };
  }
  private get settings() {
    return this.kit.settings;
  }
  private get metrics() {
    return this.kit.metrics;
  }
  get y() {
    return this.s.y;
  }
  get width() {
    return this.s.frame.right - this.s.frame.left;
  }
  get color() {
    return this.settings.color ?? "000000";
  }

  // --- Places -------------------------------------------------------------------

  private enter(index: number) {
    const frame = this.s.track(index);
    while (this.pages.length <= frame.page) this.pages.push({ number: this.pages.length + 1, items: [] });
    Object.assign(this.s, { index, frame, top: frame.top, y: frame.top });
  }
  // Goes on to the next page or column. `rest`: with the rest of what is being
  // placed; `named`: a table's own heading says what goes on.
  private newPage(rest = false, named = false) {
    this.flushStrong();
    this.s.left[this.s.index] = this.s.y;
    this.enter(this.s.index + 1);
    if (rest) this.s.running.add(this.s.index);
    const { continued } = this.s;
    if (!continued?.open || named) return;
    this.s.continued = null;
    this.paragraph(continued.name);
    this.s.continued = continued;
    this.s.top = this.s.y;
  }
  private fits(height: number) {
    return this.s.y + height <= this.s.frame.bottom + 0.01;
  }
  // At the top of a page or column, where nothing needs space above it.
  private get atStart() {
    return this.s.y <= this.s.top + 0.01;
  }
  // Where the next page or column would have no more room than this one.
  private get atTop() {
    return this.atStart && this.s.frame.whole;
  }
  // The height of an empty page.
  private get room() {
    const page = this.kit.pages(this.s.frame.page);
    return page.bottom - page.top;
  }
  private push(item: LayoutItem) {
    this.pages[this.s.frame.page].items.push(item);
  }
  // Black borders are drawn over the grey ones.
  flushStrong() {
    this.pages[this.s.frame.page].items.push(...this.strong.splice(0));
  }

  // Draws in places of its own and comes back to where it was.
  private inTrack(track: Track, draw: () => void, splits = this.s.splits): End {
    const held = this.s;
    this.flushStrong();
    this.s = { ...this.fresh(track), splits, inner: true };
    this.enter(0);
    draw();
    this.flushStrong();
    const { index, y, left, placed, running } = this.s;
    left[index] = y;
    this.s = held;
    return { index, y, left, placed, running };
  }
  // The same document on scratch pages, to try something out.
  private trial() {
    return new Flow(this.kit);
  }
  // The height blocks take in a column of a width, with nothing above them.
  private heightOf(blocks: readonly DocBlock[], width: number) {
    const flow = this.trial();
    return flow.inTrack(endless(width), () => flow.body(blocks), this.s.splits).y - gapAfter(blocks.at(-1));
  }

  // --- What the Word file and the editor are told ---------------------------------

  private placedAt(index: number) {
    return (this.s.placed[index] ??= []);
  }
  private emit(block: DocBlock) {
    this.placedAt(this.s.index).push(block);
    if (this.s.continued) this.s.continued.open = true;
  }
  // Where a section is, from one place to another.
  private boxed(id: string | undefined, from: { index: number; y: number }) {
    if (!id) return;
    for (let index = from.index; index <= this.s.index; index += 1) {
      const frame = this.s.track(index);
      const y = index === from.index ? from.y : frame.top;
      const bottom = index === this.s.index ? this.s.y : this.s.left[index] ?? frame.bottom;
      if (bottom <= y) continue;
      const box = this.sections.find((one) => one.id === id && one.page === frame.page && one.x === frame.left);
      if (box) box.h = Math.max(box.y + box.h, bottom) - box.y;
      else this.sections.push({ id, page: frame.page, x: frame.left, y, w: frame.right - frame.left, h: bottom - y });
    }
  }

  // --- Paragraphs ---------------------------------------------------------------

  private lines(block: DocParagraph, width: number, content = block.content): Line[] {
    const known = this.kit.lines.get(content) ?? new Map<number, Line[]>();
    this.kit.lines.set(content, known);
    if (!known.has(width)) known.set(width, breakLines({ ...block, content }, width, this.kit));
    return known.get(width)!;
  }

  // A paragraph as it prints in a width: moved in, cut into lines, and with what is
  // at its right edge.
  private shape(block: DocParagraph, width: number) {
    const indent = (block.list ? (this.settings.listIndent ?? LIST_INDENT) * (block.list.level + 1) : 0) + (block.indent ?? 0) + (block.band ? BAND_PAD.x : 0);
    const end = block.end?.length ? this.lines(block, Infinity, block.end)[0] : null;
    const inner = Math.max(24, width - indent - (block.band ? BAND_PAD.x : 0) - (end ? end.width + END_GAP : 0));
    const short = block.oneLine ? this.lines(block, inner, block.oneLine) : null;
    const lines = short?.length === 1 ? short : this.lines(block, inner);
    const around = block.band ? BAND_PAD.y : 0;
    return { indent, inner, end, lines, around, short: short?.length === 1, height: lines.reduce((sum, line) => sum + line.height, 0) + 2 * around };
  }

  // Draws lines at (x, y) within width; returns the height used.
  private drawLines(lines: readonly Line[], block: DocParagraph, x: number, width: number, onPage: (line: Line) => { x: number } | void) {
    for (const line of lines) {
      const at = onPage(line)?.x ?? x;
      this.drawLine(line, block, at, width);
      this.s.y += line.height;
    }
  }
  private drawLine(line: Line, block: DocParagraph, x: number, width: number) {
    const offset = block.align === "center" ? (width - line.width) / 2 : block.align === "right" ? width - line.width : 0;
    if (line.image) {
      const { image, w, h } = line.image;
      return this.push({ kind: "image", x: x + offset, y: this.s.y, w, h, image, opacity: 1, ...(image.src !== undefined && { src: image.src, at: image.at }) });
    }
    const baseline = this.s.y + line.ascent;
    let at = x + offset;
    for (const segment of block.align === "justify" && line.full ? spread(line, width) : line.segments) {
      this.segment(segment, at, baseline);
      at += segment.width;
    }
  }
  private segment(segment: Segment, x: number, baseline: number) {
    const { size, color, width } = segment;
    if (segment.tag) return this.tag(segment, segment.tag, x, baseline);
    if (segment.check !== undefined) return this.check(segment, x, baseline);
    if (segment.highlight)
      this.push({ kind: "rect", x, y: baseline - size * this.metrics.ascent - 1, w: width, h: size * (this.metrics.ascent + 0.28) + 1, fill: segment.highlight });
    this.push({
      kind: "text", x, y: baseline, text: segment.text, face: segment.face, size, color, width, ...(segment.link && { link: segment.link }), ...(segment.spacing && { spacing: segment.spacing }), ...(segment.boxed && { boxed: true }),
      ...(segment.src !== undefined && { src: segment.src, at: segment.at, chars: segment.chars, ...(segment.field && { field: true }) }),
    });
    const across = (y: number) => this.push({ kind: "line", x1: x, y1: y, x2: x + width, y2: y, color, width: Math.max(0.5, size / 18) });
    if (segment.underline) across(baseline + size * 0.12);
    if (segment.strike) across(baseline - size * 0.28);
  }

  // A tag's box, its picture level with the middle of its capitals, and its word.
  private tag({ size, color, width }: Segment, { icon, fill, plain, warns, pieces }: PlacedTag, x: number, baseline: number) {
    const middle = baseline - size * 0.34;
    const height = size * 1.3 + 2 * (plain ? PLAIN_RISE : TAG_RISE);
    if (fill) this.push({ kind: "box", x, y: middle - height / 2, w: width, h: height, r: height / 2, fill, color, width: plain ? 0 : 1, tag: warns ? "warns" : "plain" });
    let at = x + (fill ? tagPad({ plain }) : 0);
    if (icon) {
      this.push({ kind: "icon", x: at, y: middle - size / 2, size, icon, color });
      at += size + TAG_GAP;
    }
    for (const piece of pieces) {
      this.push({ kind: "text", x: at, y: baseline, text: piece.text, face: piece.face, size, color, width: piece.width });
      at += piece.width;
    }
  }
  // A box to tick, level with the capitals beside it.
  private check({ size, color, check }: Segment, x: number, baseline: number) {
    const side = size * 0.86;
    const top = baseline - size * 0.34 - side / 2;
    this.push({ kind: "box", x, y: top, w: side, h: side, r: 1.2, fill: "ffffff", color, width: 0.8 });
    if (!check) return;
    const stroke = (x1: number, y1: number, x2: number, y2: number) =>
      this.push({ kind: "line", x1: x + side * x1, y1: top + side * y1, x2: x + side * x2, y2: top + side * y2, color, width: 1.1 });
    stroke(0.2, 0.52, 0.42, 0.76);
    stroke(0.42, 0.76, 0.82, 0.26);
  }

  // The mark before a list item's first line.
  private marker(block: DocParagraph, line: Line, x: number, number: number | null) {
    const step = this.settings.listIndent ?? LIST_INDENT;
    const size = line.segments[0]?.size ?? this.settings.fontSize;
    const middle = this.s.y + line.ascent - size * 0.32;
    const at = x - step + Math.min(4, step * 0.2);
    if (block.list!.type === "arrow") return this.push({ kind: "arrow", x: at, y: middle, size: size * 0.75, color: this.color });
    if (block.list!.type === "bullet") return this.push({ kind: "dot", x: at + 3, y: middle, r: size * 0.14, color: this.color });
    const text = numberLabel(number ?? 1, block.list!.level);
    const width = this.metrics.width(text, faceOf("body"), size);
    this.push({ kind: "text", x: Math.min(at, x - width - 3), y: this.s.y + line.ascent, text, face: faceOf("body"), size, color: this.color, width });
  }

  private paragraph(block: DocParagraph) {
    const { indent, inner, end, lines, around, short } = this.shape(block, this.width);
    const before = spaceAbove(block);
    // A heading stays with the line after it: keep room for two lines.
    const keep = lines[0].height + 2 * around + (block.heading ? this.settings.fontSize * LINE * 2 : 0);
    // No line of a paragraph alone at the foot or the top of a page
    // (Word's widow and orphan control).
    const split = this.splitAt(block, lines, this.atStart ? 0 : before);
    if (!this.atTop) {
      const space = this.atStart ? 0 : before;
      if (!this.fits(space + keep) || split === 0) this.newPage();
      else this.s.y += space;
    }
    const number = this.numbers(block);
    this.emit(short ? { ...block, content: block.oneLine!, oneLine: undefined } : block);
    if (block.band) {
      const height = lines.reduce((sum, line) => sum + line.height, 0) + 2 * around;
      this.push({ kind: "box", x: this.s.frame.left, y: this.s.y, w: this.width, h: height, r: BAND_RADIUS, fill: block.band.fill, color: block.band.fill, width: 0 });
      this.s.y += around;
    }
    // The capitals of a band are in its middle.
    const level = block.band ? lines[0].height / 2 - lines[0].ascent + 0.36 * (lines[0].segments[0]?.size ?? 0) : 0;
    this.s.y += level;
    this.drawLines(lines, block, 0, inner, (line) => {
      const index = lines.indexOf(line);
      if ((index > 0 && index === split) || !this.fits(line.height)) this.newPage(true);
      const x = this.s.frame.left + indent;
      if (index === 0 && block.list) this.marker(block, line, x, number);
      if (index === 0 && end) {
        const edge = this.s.frame.right - (block.band ? BAND_PAD.x : 0);
        const held = this.s.y;
        this.s.y += line.ascent - end.ascent;
        this.drawLine(end, { ...block, align: "left" }, edge - end.width, end.width);
        this.s.y = held;
      }
      return { x };
    });
    this.s.y += around - level + gapAfter(block);
  }

  // How many of a paragraph's lines go on this page before it turns: all of
  // them, or 0 to start on the next page. A paragraph of up to three lines
  // moves whole, as does one whose lines are kept together (a line with its
  // note, keepsLines) unless it is longer than a page; a longer one leaves at
  // least two lines on each page.
  private splitAt(block: DocParagraph, lines: readonly Line[], before: number) {
    if (this.atTop) return lines.length;
    let used = before;
    let fit = 0;
    while (fit < lines.length && this.fits(used + lines[fit].height)) used += lines[fit++].height;
    if (fit === lines.length) return fit;
    if (keepsLines(block) && lines.reduce((sum, line) => sum + line.height, 0) <= this.room) return 0;
    if (lines.length - fit < 2) fit = lines.length - 2;
    return fit < 2 ? 0 : fit;
  }

  // --- Tables -------------------------------------------------------------------

  // Each row's cells, laid out in their columns, and the row's height. A cell that
  // spans rows is drawn in the first of them, and they stay together.
  private tableRows(block: DocTable): PlacedRow[] {
    const grid = columnsOf(block);
    const columns = Math.max(1, ...grid.map((row) => row.reduce((sum, entry) => Math.max(sum, entry.column + (entry.one.colSpan ?? 1)), 0)));
    const shares = block.widths?.length === columns ? block.widths : Array.from({ length: columns }, () => 1);
    const total = shares.reduce((sum, share) => sum + share, 0);
    const rail = block.rail ? RAIL.width : 0;
    const pad = padOf(block);
    const widths = this.headWidths(block, grid, shares.map((share) => (share / total) * (this.width - rail)), pad.x);
    const least = block.pad ? 0 : this.settings.fontSize * LINE + 2 * CELL_PAD;
    const spans: { from: number; to: number; height: number }[] = [];
    const rows = grid.map((entries, index): PlacedRow => {
      const cells = entries.map(({ one, column }): PlacedCell => {
        const x = rail + widths.slice(0, column).reduce((sum, w) => sum + w, 0);
        const w = widths.slice(column, column + (one.colSpan ?? 1)).reduce((sum, value) => sum + value, 0);
        const lines = this.cellLines(one, w - 2 * pad.x);
        const height = lines.reduce((sum, entry) => sum + entry.line.height + entry.after, 0) + 2 * pad.y;
        if ((one.rowSpan ?? 1) > 1) spans.push({ from: index, to: Math.min(block.rows.length, index + one.rowSpan!) - 1, height });
        return { one, x, w, lines, height };
      });
      const { keep, dot } = block.rows[index];
      const height = Math.max(least, ...cells.filter((cell) => (cell.one.rowSpan ?? 1) === 1).map((cell) => cell.height));
      return { cells, height, keep: Boolean(keep), joined: false, ...(dot && { dot }) };
    });
    for (const { from, to, height } of spans) {
      const have = rows.slice(from, to + 1).reduce((sum, row) => sum + row.height, 0);
      if (height > have) rows[to].height += height - have;
      for (let index = from + 1; index <= to; index += 1) rows[index].joined = true;
    }
    return rows;
  }
  // The columns a table's shares give it, each at least as wide as the longest word
  // of its heading when the table asks for that; the widest column gives the space.
  private headWidths(block: DocTable, grid: ReturnType<typeof columnsOf>, widths: number[], pad: number) {
    if (!block.wholeHeads) return widths;
    const next = [...widths];
    for (const { one, column } of grid.slice(0, headingRows(block)).flat()) {
      if ((one.colSpan ?? 1) > 1) continue;
      const words = one.blocks.flatMap((inside) => {
        const { content, ...rest } = this.cellParagraph(inside, one);
        return content.flatMap((part) => (part.kind === "text" ? part.text.split(/\s+/).filter(Boolean).map((text) => breakLines({ ...rest, content: [{ ...part, text }] }, Infinity, this.kit)[0].width) : []));
      });
      const short = Math.max(0, ...words) + 2 * pad + 0.01 - next[column];
      if (short <= 0) continue;
      const widest = next.indexOf(Math.max(...next));
      next[column] += short;
      next[widest] -= short;
    }
    return next;
  }
  private cellLines(one: DocCell, width: number): CellLine[] {
    const number = listNumbers();
    return one.blocks.flatMap((inside) => {
      const block = this.cellParagraph(inside, one);
      const { indent, lines } = this.shape(block, width);
      const count = number(block);
      return lines.map((line, index) => ({
        line, block, indent, marker: index === 0 && block.list ? count : false as const, after: index === lines.length - 1 ? block.spaceAfter ?? 0 : 0,
      }));
    });
  }
  private readonly headings = new WeakMap<DocParagraph, DocParagraph>();
  // A heading cell's text is bold.
  private cellParagraph(inside: DocParagraph, one: DocCell): DocParagraph {
    if (!one.header) return inside;
    if (!this.headings.has(inside)) this.headings.set(inside, { ...inside, content: inside.content.map((part) => (part.kind === "text" ? { ...part, bold: true } : part)) });
    return this.headings.get(inside)!;
  }

  // A table that fits on a page is not split: it moves to the next
  // page whole. A longer one splits between rows, never leaves its heading
  // rows behind, repeats them at the top of each new page, and keeps its last
  // (total) row with at least one row above it, and a band with the row under it.
  private table(block: DocTable) {
    const rows = this.tableRows(block);
    const heads = headingRows(block);
    const above = block.spaceBefore ?? TABLE_ABOVE;
    if (!this.atTop) {
      const whole = above + rows.reduce((sum, row) => sum + row.height, 0);
      if (!block.flows && !this.s.splits && !this.s.keptAbove && !this.fits(whole) && whole <= this.room) this.newPage();
      else if (!this.fits(tableStart(block, rows))) this.newPage();
    }
    this.s.y += block.spaceBefore === undefined || !this.atStart ? above : 0;
    if (block.frame) this.frame(block.frame, rows.reduce((sum, row) => sum + row.height, 0));
    let from = 0;
    let railFrom = this.s.y;
    // In a column each part of the table is a table of its own.
    const part = (to: number) => {
      if (from === to) return;
      if (this.s.inner) this.emit(from === 0 && to === rows.length ? block : { ...block, rows: [...(from > heads ? block.rows.slice(0, heads) : []), ...block.rows.slice(from, to)] });
      else if (from === 0) this.emit(block);
      if (block.rail) this.rail(block, block.rail, rows.slice(from, to), railFrom);
      from = to;
    };
    const turn = (index: number) => {
      if (!this.s.inner && from === 0 && index > 0) this.emit(block);
      if (this.s.inner || block.rail) part(index);
      from = index;
      this.newPage(true, heads > 0);
      for (const head of rows.slice(0, heads)) this.row(block, head);
      railFrom = this.s.y;
    };
    for (let index = 0; index < rows.length;) {
      const next = together(rows, index);
      const group = rows.slice(index, next);
      const height = group.reduce((sum, row) => sum + row.height, 0);
      const last = next === rows.length - 1 && index >= heads ? rows[next].height : 0;
      if (index >= heads && index > 0 && !this.fits(height + last)) turn(index);
      if (group.length === 1 && index >= heads && !this.fits(height)) this.tallRow(block, group[0], () => turn(index));
      else for (const row of group) this.row(block, row);
      index = next;
    }
    part(rows.length);
    this.flushStrong();
    this.s.y += block.spaceAfter ?? TABLE_BELOW;
  }

  // The outline and fill of a framed table, drawn before its rows.
  private frame({ fill, color, dashed }: DocFrame, height: number) {
    const h = Math.min(height, this.s.frame.bottom - this.s.y);
    this.push({ kind: "box", x: this.s.frame.left, y: this.s.y, w: this.width, h, r: FRAME_RADIUS, fill, color, width: 1.25, dashed });
  }

  private row(block: DocTable, { cells, height }: PlacedRow) {
    const top = this.s.y;
    for (const cell of cells) this.cell(block, cell, top, height, cell.lines);
    if (block.id) this.tabled(block.id, cells, top, height);
    if (block.line) this.push({ kind: "line", x1: this.s.frame.left, y1: top + height, x2: this.s.frame.right, y2: top + height, color: block.line, width: 0.75 });
    this.s.y = top + height;
  }
  // A table's place on this page, a row longer. Its edges are of the row with the most cells.
  private tabled(id: string, cells: readonly PlacedCell[], y: number, height: number) {
    const { page, left, right } = this.s.frame;
    const edges = [...cells.map((cell) => left + cell.x), right];
    const last = this.tables.at(-1);
    if (last?.id !== id || last.page !== page || last.x !== left || Math.abs(last.y + last.h - y) > 0.01) return void this.tables.push({ id, page, x: left, y, w: right - left, h: height, edges });
    last.h += height;
    if (edges.length > last.edges.length) last.edges = edges;
  }
  private cell(block: DocTable, { one, x: offset, w }: PlacedCell, top: number, height: number, lines: readonly CellLine[]) {
    const pad = padOf(block);
    const x = this.s.frame.left + offset;
    if (one.fill) this.push({ kind: "rect", x, y: top, w, h: height, fill: one.fill, ...(one.header && { head: true }) });
    this.s.y = top + pad.y;
    for (const { line, block: inside, indent, marker, after } of lines) {
      if (marker !== false) this.marker(inside, line, x + pad.x + indent, marker);
      this.drawLine(line, inside, x + pad.x + indent, w - 2 * pad.x - indent);
      this.s.y += line.height + after;
    }
    if (!block.borders) return;
    const strong = Boolean(one.strong);
    const edge = (x1: number, y1: number, x2: number, y2: number): LineItem =>
      ({ kind: "line", x1, y1, x2, y2, color: strong ? "000000" : LIGHT_BORDER, width: strong ? 1.5 : 1 });
    const edges = [edge(x, top, x + w, top), edge(x, top + height, x + w, top + height), edge(x, top, x, top + height), edge(x + w, top, x + w, top + height)];
    for (const line of edges) {
      if (strong) this.strong.push(line);
      else this.push(line);
    }
  }
  // A row taller than a page goes on over it, each cell from where it stopped.
  private tallRow(block: DocTable, row: PlacedRow, turn: () => void) {
    const pad = padOf(block);
    const at = row.cells.map(() => 0);
    for (;;) {
      const room = this.s.frame.bottom - this.s.y - 2 * pad.y;
      const parts = row.cells.map((cell, index) => {
        let used = 0;
        let to = at[index];
        while (to < cell.lines.length && (used + cell.lines[to].line.height <= room + 0.01 || (to === at[index] && this.s.y <= this.s.top + 60))) {
          used += cell.lines[to].line.height + cell.lines[to].after;
          to += 1;
        }
        const lines = cell.lines.slice(at[index], to);
        at[index] = to;
        return { cell, lines, used };
      });
      this.row(block, { ...row, height: Math.max(...parts.map((one) => one.used)) + 2 * pad.y, cells: parts.map(({ cell, lines }) => ({ ...cell, lines })) });
      if (row.cells.every((cell, index) => at[index] >= cell.lines.length)) return;
      turn();
    }
  }
  // The line down a timeline and the dot of each of its rows on it.
  private rail(block: DocTable, { line, dot }: { line: string; dot: string }, rows: readonly PlacedRow[], from: number) {
    const x = this.s.frame.left + RAIL.x;
    this.push({ kind: "line", x1: x, y1: from, x2: x, y2: this.s.y, color: line, width: 1.5 });
    let y = from;
    for (const row of rows) {
      const first = row.cells[0]?.lines[0]?.line;
      if (row.dot && first) {
        const middle = y + padOf(block).y + first.ascent - (first.segments[0]?.size ?? this.settings.fontSize) * 0.34;
        this.push({ kind: "box", x: x - RAIL.r, y: middle - RAIL.r, w: 2 * RAIL.r, h: 2 * RAIL.r, r: RAIL.r, fill: row.dot === "filled" ? dot : "ffffff", color: row.dot === "filled" ? dot : line, width: 1.1, dot: true });
      }
      y += row.height;
    }
  }

  private rule(block: DocRule) {
    const before = spaceAbove(block);
    if (!this.atTop) {
      if (!this.fits((this.atStart ? 0 : before) + block.width)) this.newPage();
      else if (!this.atStart) this.s.y += before;
    }
    this.emit(block);
    const y = this.s.y + block.width / 2;
    this.push({ kind: "line", x1: this.s.frame.left, y1: y, x2: this.s.frame.right, y2: y, color: block.color, width: block.width, ...(block.src !== undefined && { src: block.src, at: block.at }) });
    this.s.y += block.width + gapAfter(block);
  }

  private block(block: DocBlock) {
    switch (block.kind) {
      case "table": return this.table(block);
      case "rule": return this.rule(block);
      case "section": return this.section(block);
      case "rows": return this.rows(block);
      case "paragraph": return this.paragraph(block);
      case "pageBreak": return this.newPage();
    }
  }

  // --- The body, with page breaks and blocks kept together

  // A section with nothing to say about how it is placed is its blocks.
  private flat(blocks: readonly DocBlock[], owner?: string): DocBlock[] {
    return blocks.flatMap((block): DocBlock[] => {
      if (block.kind === "section" && !placedApart(block)) return this.flat(block.blocks, block.id || owner);
      if (owner) this.owners.set(block, owner);
      return [block];
    });
  }

  body(list: readonly DocBlock[]) {
    const blocks = this.flat(list);
    for (let at = 0; at < blocks.length;) {
      const block = blocks[at];
      if (block.kind === "pageBreak") {
        const moved = block.soft && this.movedTo?.index === this.s.index && this.movedTo.y === this.s.y && !this.s.inner;
        if (this.atTop || this.s.breakPending || moved) this.markBreak(block, false);
        else this.s.breakPending = block;
        at += 1;
        continue;
      }
      if (this.s.breakPending) {
        this.markBreak(this.s.breakPending, true);
        this.s.breakPending = null;
        this.newPage();
      }
      const run = keptRun(blocks, at);
      this.run(run);
      at += run.length;
    }
    if (this.s.breakPending) this.markBreak(this.s.breakPending, false);
    this.s.breakPending = null;
  }
  private markBreak({ id }: Pending, used: boolean) {
    if (id) this.breaks.push({ id, page: this.s.frame.page, x: this.s.frame.left, y: this.s.y, w: this.width, used });
  }

  // A run: blocks each kept with the next one (keepsWithNext: a heading, a
  // custom item's name, a drink package's name and each of its drinks but the
  // last, the Contract's last paragraph and the signature lines) and the
  // block they keep with. Of that last block the run holds only its start (a
  // paragraph's first two lines, or all of a short one or one whose lines are
  // kept together; a table's heading rows and first row), or all of a table
  // that fits on a page with the run, as that moves whole anyway. The run
  // prints where it is when it fits, else on a new page when it fits on one.
  // A run longer than a page splits between its blocks: its headings, the
  // block after them and two more before the first break (a package's name
  // and two drinks), and at least two blocks on each side of every break.
  private run(members: readonly DocBlock[]) {
    const place = (from: number, to: number) => {
      for (let at = from; at < to; at += 1) {
        this.s.keptAbove = at > 0;
        const start = { index: this.s.index, y: this.s.y };
        this.block(members[at]);
        const owner = this.owners.get(members[at]);
        // A block that moved to the next page has nothing where it was.
        if (owner) this.boxed(owner, this.s.left[start.index] === start.y && this.s.index > start.index ? { index: start.index + 1, y: this.s.track(start.index + 1).top } : start);
      }
      this.s.keptAbove = false;
    };
    const count = members.length;
    if (count === 1) return place(0, 1);
    const last = count - 1;
    const ends = !keepsWithNext(members[last]);
    // Each block's height after another block, and the space above it that
    // it doesn't take at the top of a page.
    const heights = members.map((member, index) => this.measure(member, ends && index === last));
    const above = members.map(spaceAbove);
    const gaps = members.map((member, index) => gapAfter(member, ends && index === last));
    const tail = members[last];
    if (ends && tail.kind === "table" && !tail.flows && !this.s.splits) {
      const whole = this.measure(tail);
      if (heights.slice(0, last).reduce((sum, height) => sum + height, 0) - above[0] + whole - gapAfter(tail) <= this.room) {
        heights[last] = whole;
        gaps[last] = gapAfter(tail);
      }
    }
    // The height of members from..to-1 printed from here (or from the top of a page).
    const height = (from: number, to: number, atStart = this.atStart) =>
      heights.slice(from, to).reduce((sum, one) => sum + one, 0) - (atStart ? above[from] : 0) - gaps[to - 1];
    if (this.fits(height(0, count))) return place(0, count);
    if (!this.atTop && height(0, count, true) <= this.room) {
      this.newPage();
      return place(0, count);
    }
    const lead = Math.max(0, members.findIndex((member) => !(member.kind === "paragraph" && member.heading)));
    for (let start = 0; start < count;) {
      // How many fit on this page from here.
      let fit = 0;
      while (start + fit < count && this.fits(height(start, start + fit + 1))) fit += 1;
      if (start + fit >= count) return place(start, count);
      const least = start === 0 ? lead + 3 : 2;
      if (fit < least && !this.atTop) {
        this.newPage();
        continue;
      }
      const take = Math.max(Math.min(fit, count - start - 2), Math.min(least, fit), 1);
      place(start, start + take);
      start += take;
    }
  }

  // The height a block takes after another block, with the gap after it, or
  // with start only what must stay with the block above it: a paragraph's
  // first two lines (all of a short one, or of one whose lines are kept
  // together), a table's heading rows and first row.
  private measure(block: DocBlock, start = false): number {
    switch (block.kind) {
      case "pageBreak": return 0;
      case "rule": return spaceAbove(block) + block.width + gapAfter(block);
      case "table": {
        const rows = this.tableRows(block);
        return start ? tableStart(block, rows) : (block.spaceBefore ?? TABLE_ABOVE) + rows.reduce((sum, row) => sum + row.height, 0) + gapAfter(block);
      }
      case "section": {
        const whole = spaceAbove(block) + this.heightOf([block], this.width);
        return !start || (block.whole && whole <= this.room) ? whole : spaceAbove(block) + this.startOf(block.blocks, this.width);
      }
      case "rows": return spaceAbove(block) + (start ? this.rowStart(plan(block)[0], block.gap) : this.heightOf([block], this.width));
      case "paragraph": {
        const { lines, around } = this.shape(block, this.width);
        const shown = start && lines.length > 3 && !keepsLines(block) ? lines.slice(0, 2) : lines;
        return spaceAbove(block) + shown.reduce((sum, line) => sum + line.height, 0) + 2 * around + gapAfter(block);
      }
    }
  }
  // What the first blocks of a column need to start in it.
  private startOf(blocks: readonly DocBlock[], width: number) {
    const flow = this.trial();
    let height = 0;
    flow.inTrack(endless(width), () => {
      const run = keptRun(flow.flat(blocks), 0);
      if (!run.length) return;
      height = run.reduce((sum, member, index) => sum + flow.measure(member, index === run.length - 1 && !keepsWithNext(member)), 0) - spaceAbove(run[0]) - gapAfter(run.at(-1), true);
    }, this.s.splits);
    return height;
  }

  // --- Sections -------------------------------------------------------------------

  private section(block: DocSection) {
    const start = this.startOf(block.blocks, this.width);
    const above = spaceAbove(block);
    if (!this.atTop) {
      const space = this.atStart ? 0 : above;
      const whole = block.whole ? this.heightOf([{ ...block, whole: false }], this.width) : Infinity;
      if (!this.fits(space + start) || (whole <= this.room && !this.fits(space + whole))) this.newPage();
      // Its first block has its own space above it.
      else if (!this.atStart) this.s.y += block.space ?? 0;
    }
    const from = { index: this.s.index, y: this.s.y };
    const held = this.s.continued;
    this.s.continued = block.continued ? { name: block.continued, open: false } : null;
    if (block.columns) this.inColumns(block.blocks);
    else this.body(block.blocks);
    this.s.continued = held;
    this.boxed(block.id, from);
    if (block.space && block.space > 0) this.s.y += block.space;
  }

  // Its headings across, and what is under them in two columns.
  private inColumns(blocks: readonly DocBlock[]) {
    const flat = this.flat(blocks);
    const heads = flat.findIndex((block) => !(block.kind === "paragraph" && block.heading && block.heading <= 2));
    if (heads < 0) return this.body(flat);
    for (const head of flat.slice(0, heads)) this.paragraph(head as DocParagraph);
    let rest: DocBlock[] = [];
    // A break in it ends the page, not the column.
    for (const block of flat.slice(heads)) {
      if (block.kind !== "pageBreak") {
        rest.push(block);
        continue;
      }
      if (rest.length) this.columns(rest);
      this.markBreak(block, rest.length > 0);
      if (rest.length) this.newPage();
      rest = [];
    }
    if (rest.length) this.columns(rest);
  }

  // Two columns of the same height, as low as what is in them allows. Longer than
  // the page, they fill it and go on over the next one.
  private columns(blocks: readonly DocBlock[]) {
    const { track: outer, index: from, y } = this.s;
    const track = (last: number, height: number): Track => (index) => {
      const step = Math.floor(index / 2);
      const frame = outer(from + step);
      const top = step === 0 ? y : frame.top + named;
      const width = (frame.right - frame.left - COLUMN_GAP) / 2;
      const left = frame.left + (index % 2) * (width + COLUMN_GAP);
      const bottom = step === last ? Math.min(frame.bottom, top + height) : frame.bottom;
      return { page: frame.page, left, right: left + width, top, bottom, whole: frame.whole && (step > 0 || y <= this.s.top + 0.01) && bottom >= frame.bottom - 0.01 };
    };
    const name = this.s.continued?.name;
    const named = name ? this.measure(name) : 0;
    const run = (flow: Flow, places: Track) => flow.inTrack(places, () => flow.body(blocks), true);
    const last = Math.floor(run(this.trial(), track(-1, 0)).index / 2);
    let low = 0;
    let high = outer(from + last).bottom - (last === 0 ? y : outer(from + last).top + named);
    for (let tries = 0; tries < 12; tries += 1) {
      const height = (low + high) / 2;
      if (run(this.trial(), track(last, height)).index <= 2 * last + 1) high = height;
      else low = height;
    }
    const end = run(this, track(last, high));
    for (let step = 0; step <= Math.floor(end.index / 2); step += 1) {
      if (step && name) this.placedAt(from + step).push(...this.inTrack((index) => outer(from + step + index), () => this.paragraph(name)).placed[0]);
      const sides = [end.placed[2 * step] ?? [], end.placed[2 * step + 1] ?? []].map((one): DocSection => ({ kind: "section", id: "", blocks: one }));
      this.placedAt(from + step).push({ kind: "rows", gap: COLUMN_GAP, rows: [{ left: sides[0], right: sides[1], share: 0.5 }] });
    }
    this.comeTo(from, Math.floor(end.index / 2), (step) => Math.max(end.left[2 * step] ?? 0, end.left[2 * step + 1] ?? 0));
  }

  // On from the lowest end of what was drawn side by side.
  private comeTo(from: number, steps: number, bottom: (step: number) => number) {
    for (let step = 0; step < steps; step += 1) this.s.left[from + step] = bottom(step);
    this.enter(from + steps);
    this.s.y = Math.max(this.s.top, bottom(steps));
  }

  // --- Sections side by side ------------------------------------------------------

  // Rows as they are placed when they all fit. When they don't, the sections that
  // may leave the page do, one after the other in their order, until the rest fits;
  // when none of that helps, or nothing may leave, each column goes on over the page.
  private rows(block: DocRows) {
    const plans = plan(block);
    const start = this.rowStart(plans[0], block.gap);
    if (!this.atTop && !this.fits((this.atStart ? 0 : spaceAbove(block)) + start)) this.newPage();
    const fitting = plans.length > 1 ? plans.findIndex((one) => this.rowsFit(one, block)) : 0;
    const step = fitting < 0 ? plans.length - 1 : fitting;
    for (const row of plans[step]) this.pair(row, block.gap, block.spaceBefore);
    if (!step) return;
    const moved = movedSections(block, step);
    if (fitting >= 0) this.newPage();
    for (const row of moved) this.pair(row, block.gap, block.spaceBefore);
    this.movedTo = { index: this.s.index, y: this.s.y };
  }

  private widthsOf(row: PlannedRow, gap: number) {
    const width = this.width;
    return row.right ? [(width - gap) * row.share, (width - gap) * (1 - row.share)] : [width];
  }
  private rowStart(rows: readonly PlannedRow[], gap: number) {
    const [row] = rows;
    if (!row) return 0;
    const widths = this.widthsOf(row, gap);
    return Math.max(...[row.left, row.right ?? []].map((column, index) => (column.length ? this.startOf(column, widths[index] ?? this.width) : 0)));
  }
  private rowsFit(rows: readonly PlannedRow[], block: DocRows) {
    let y = this.s.y;
    rows.forEach((row, index) => {
      const widths = this.widthsOf(row, block.gap);
      if (index || !this.atStart) y += rowSpace(row, block.spaceBefore);
      y += Math.max(...[row.left, row.right ?? []].map((column, side) => (column.length ? this.heightOf(column, widths[side] ?? this.width) : 0)));
    });
    return y <= this.s.frame.bottom + 0.01;
  }

  private pair(row: PlannedRow, gap: number, spaceBefore?: number) {
    if (!row.right) return this.body(row.left);
    const space = rowSpace(row, spaceBefore);
    if (!this.atTop) {
      if (!this.fits((this.atStart ? 0 : space) + this.rowStart([row], gap))) this.newPage();
      else if (!this.atStart) this.s.y += space;
    }
    const { track: outer, index: from, y, top } = this.s;
    const [left] = this.widthsOf(row, gap);
    const track = (side: 0 | 1): Track => (index) => {
      const frame = outer(from + index);
      const here = index ? frame : { ...frame, top: y, whole: frame.whole && y <= top + 0.01 };
      return side ? { ...here, left: frame.left + left + gap } : { ...here, right: frame.left + left };
    };
    const ends = [row.left, row.right].map((column, side) => this.inTrack(track(side as 0 | 1), () => this.body(column)));
    const steps = Math.max(...ends.map((end) => end.index));
    for (let step = 0; step <= steps; step += 1) {
      const [one, other] = ends.map((end) => end.placed[step] ?? []);
      if (one.length || other.length || !step)
        this.placedAt(from + step).push({
          kind: "rows", gap, ...(spaceBefore !== undefined && { spaceBefore }),
          rows: [{ left: { kind: "section", id: "", blocks: one }, right: { kind: "section", id: "", blocks: other }, share: row.share }],
        });
    }
    this.comeTo(from, steps, (step) => Math.max(...ends.map((end) => end.left[step] ?? 0)));
  }

  // The body as it was placed, with a break wherever a page ended between blocks.
  get flow(): DocBlock[] {
    return this.s.placed.flatMap((blocks, index) =>
      (blocks?.length && index && !this.s.running.has(index) ? [{ kind: "pageBreak" } as DocBlock, ...blocks] : blocks ?? []));
  }
}

const placedApart = (block: DocSection) => Boolean(block.whole || block.columns || block.continued || block.space);

// The blocks from `start` that each keep with the next one, and the block
// they keep with (not a page break); a block that keeps with none alone.
function keptRun(blocks: readonly DocBlock[], start: number): DocBlock[] {
  const run: DocBlock[] = [];
  for (let at = start; at < blocks.length; at += 1) {
    const block = blocks[at];
    if (block.kind === "pageBreak") break;
    run.push(block);
    if (!keepsWithNext(block)) break;
  }
  return run;
}
const TABLE_ABOVE = 4;
const TABLE_BELOW = 6;
// The space above a block, which it doesn't take at the top of a page, and
// the gap after it (none after a table's start).
function spaceAbove(block: DocBlock | undefined): number {
  switch (block?.kind) {
    case "paragraph": return block.spaceBefore ?? (block.heading ? 6 : 0);
    case "rule": return block.spaceBefore ?? 6;
    case "section": return (block.space ?? 0) + spaceAbove(block.blocks[0]);
    case "rows": return rowSpace(plan(block)[0]?.[0], block.spaceBefore);
    case "table":
    case "pageBreak":
    case undefined:
    default: return 0;
  }
}
const rowSpace = (row: PlannedRow | undefined, space?: number) => space ?? Math.max(0, spaceAbove(row?.left[0]), spaceAbove(row?.right?.[0]));
const gapAfter = (block: DocBlock | undefined, start = false) => {
  switch (block?.kind) {
    case "paragraph": return block.spaceAfter ?? 3;
    case "rule": return block.spaceAfter ?? 6;
    case "table": return start ? 0 : block.spaceAfter ?? TABLE_BELOW;
    case "section": case "rows": case "pageBreak": case undefined: default: return 0;
  }
};
// The table's heading rows (every cell a header cell) at its top.
const headingRows = (block: DocTable) => {
  const body = block.rows.findIndex((row) => !row.cells.every((one) => one.header));
  return body < 0 ? block.rows.length : body;
};
// The row after the ones that stay together from here: those joined by a cell
// that spans them, and a band with the row under it.
function together(rows: readonly PlacedRow[], from: number) {
  let to = from + 1;
  while (to < rows.length && (rows[to].joined || rows[to - 1].keep)) to += 1;
  return to;
}
// What a table needs on its first page: the heading rows and the first row
// under them (with the last row when that is the only other one).
function tableStart(block: DocTable, rows: readonly PlacedRow[]) {
  const heads = headingRows(block);
  const first = together(rows, Math.min(heads, rows.length - 1));
  const to = first === rows.length - 1 ? rows.length : first;
  return (block.spaceBefore ?? TABLE_ABOVE) + rows.slice(0, to).reduce((sum, row) => sum + row.height, 0);
}
// Each row's cells with the column they start in, counting the cells over them.
function columnsOf(block: DocTable) {
  const covered: number[] = [];
  return block.rows.map((row) => {
    let column = 0;
    const entries = row.cells.map((one) => {
      while (covered[column] > 0) covered[column++] -= 1;
      const at = column;
      for (let span = 0; span < (one.colSpan ?? 1); span += 1) covered[column++] = (one.rowSpan ?? 1) - 1;
      return { one, column: at };
    });
    while (column < covered.length) { if (covered[column] > 0) covered[column] -= 1; column += 1; }
    return entries;
  });
}
const padOf = (block: DocTable) => block.pad ?? (block.frame ? { x: FRAME_PAD, y: FRAME_PAD } : { x: CELL_PAD, y: CELL_PAD });

// A line's words with the space left over shared between them.
function spread(line: Line, width: number): Segment[] {
  const words = line.segments.flatMap((segment) => (segment.tag || segment.check !== undefined ? [segment] : wordsOf(segment)));
  const gaps = words.slice(0, -1).filter((word) => /\s$/.test(word.text)).length;
  const more = gaps ? (width - line.width) / gaps : 0;
  return words.map((word, index) => (index < words.length - 1 && /\s$/.test(word.text) ? { ...word, width: word.width + more } : word));
}
function wordsOf(segment: Segment): Segment[] {
  const words = segment.text.match(/\s*\S+\s*|\s+/g) ?? [segment.text];
  let at = segment.at ?? 0;
  if (words.length < 2) return [segment];
  return words.map((text) => {
    const from = at;
    at += text.length;
    return { ...segment, text, width: segment.width * (text.length / segment.text.length), ...(segment.src !== undefined && !segment.field && { at: from, chars: text.length }) };
  });
}

// --- Rows, step by step --------------------------------------------------------------

type Placed = { section: DocSection; side: "left" | "right" };
const placedSections = (block: DocRows): Placed[] => block.rows.flatMap((row) => [
  ...(row.left ? [{ section: row.left, side: "left" } as const] : []), ...(row.right ? [{ section: row.right, side: "right" } as const] : []),
]);
const inPairs = (sections: readonly DocSection[], share: number): PlannedRow[] =>
  Array.from({ length: Math.ceil(sections.length / 2) }, (_, index) => sections.slice(2 * index, 2 * index + 2))
    .map(([one, other]) => ({ left: [one], right: other ? [other] : null, share: Math.max(share, 1 - share) }));
const leavingOf = (block: DocRows) => (block.leaving ?? []).filter((id) => rowSections(block).some((one) => one.id === id && one.blocks.length));

// How the rows are placed at each step: as they are, then without the first section
// to leave, then without the second. What is left of a column fills it; on one side
// alone, each section gets a column and the first keeps the wider one.
function plan(block: DocRows): PlannedRow[][] {
  const asPlaced = block.rows.map((row: DocRow): PlannedRow =>
    (row.left && row.right ? { left: [row.left], right: [row.right], share: row.share } : { left: [(row.left ?? row.right)!], right: null, share: 1 }));
  const share = block.rows.find((row) => row.left && row.right)?.share ?? 0.5;
  const leaving = leavingOf(block);
  return [asPlaced, ...leaving.map((_, index) => {
    const gone = new Set(leaving.slice(0, index + 1));
    const stay = placedSections(block).filter(({ section }) => !gone.has(section.id));
    const [left, right] = (["left", "right"] as const).map((side) => stay.filter((one) => one.side === side).map((one) => one.section));
    return left.length && right.length ? [{ left, right, share }] : inPairs([...left, ...right], share);
  })];
}
// What moved, in the order it had on the page: two side by side, one alone across
// the page with its rows in two halves.
function movedSections(block: DocRows, step: number): PlannedRow[] {
  const gone = new Set(leavingOf(block).slice(0, step));
  const share = block.rows.find((row) => row.left && row.right)?.share ?? 0.5;
  return inPairs(placedSections(block).map((one) => one.section).filter((one) => gone.has(one.id)), share)
    .map((row) => (row.right ? row : { ...row, left: row.left.map((one) => (isListing(one) ? { ...one, columns: 2 } : one)) }));
}
// Whether a section is a list or a table under its heading.
const isListing = (section: DocSection) => {
  const under = section.blocks.filter((block) => !(block.kind === "paragraph" && block.heading));
  return under.some((block) => (block.kind === "table" && block.rows.length > headingRows(block) + 1) || (block.kind === "paragraph" && block.list))
    && under.every((block) => block.kind === "table" || block.kind === "paragraph");
};

// --- The document ----------------------------------------------------------------------

// The header's paragraphs alone on a page, or in the part of the band they have.
function headerFlow(kit: Kit, frame: Frame, blocks: readonly DocParagraph[]) {
  const flow = new Flow({ ...kit, pages: () => frame });
  flow.body(blocks);
  return flow;
}
const BANNER = { pad: 11, logo: 27, name: 9.5, gap: 12 };

export function layoutDocument(model: DocModel, metrics: Metrics): Layout {
  const settings = model.page ?? DEFAULT_PAGE;
  const { margins } = settings;
  const left = margins.left;
  const right = LETTER.width - margins.right;
  const width = right - left;
  const lines: Kit["lines"] = new WeakMap();
  const kit = (pages: Track): Kit => ({ metrics, settings, pages, lines });
  const banner = model.banner;
  const headerFrame: Frame = { page: 0, left: banner ? left + width * 0.4 : left, right, top: banner ? 0 : margins.top, bottom: Infinity, whole: true };
  // The header's height, from a trial layout on a scratch page.
  const headerAt = (top: number) => headerFlow(kit(() => headerFrame), { ...headerFrame, top }, banner ? model.header.map((one) => onBand(one, banner.color)) : model.header);
  const headerHeight = model.header.length ? headerAt(headerFrame.top).y - headerFrame.top + (banner ? 0 : 6) : 0;
  const bannerHeight = banner ? Math.max(headerHeight, BANNER.logo) + 2 * BANNER.pad : 0;
  const top = banner ? bannerHeight + BANNER.gap : margins.top + headerHeight;

  const flow = new Flow(kit((index) => ({
    page: index, left, right, whole: true,
    // Pages 2+ start straight under the margin when the header is page 1's only.
    top: index && model.headerFirstPageOnly && !banner ? margins.top : top,
    // Room for the page number, and the line over it.
    bottom: LETTER.height - margins.bottom - (settings.footerLine ? 18 : settings.pageNumbers ? 14 : 0),
  })));
  flow.body(model.body);
  flow.flushStrong();

  // Header, watermark and page number on every page (the header on page 1
  // only when the model says so).
  for (const page of flow.pages) {
    const extra: LayoutItem[] = [];
    const watermark = settings.watermark;
    if (watermark) {
      const w0 = watermark.image.width * PT_PER_PX;
      const h0 = watermark.image.height * PT_PER_PX;
      const scale = Math.min(1, (width * 0.8) / w0, ((LETTER.height - margins.top - margins.bottom) * 0.8) / h0);
      const w = w0 * scale;
      const h = h0 * scale;
      extra.push({ kind: "image", x: (LETTER.width - w) / 2, y: (LETTER.height - h) / 2, w, h, image: watermark.image, opacity: watermark.opacity });
    }
    if (banner) extra.push(...bannerItems(banner, bannerHeight, margins, metrics));
    if (page.number === 1 || !model.headerFirstPageOnly) extra.push(...headerAt(banner ? (bannerHeight - headerHeight) / 2 : headerFrame.top).pages[0].items);
    page.items.unshift(...extra);
    page.items.push(...footerItems(model, settings, metrics, page.number, flow.pages.length));
  }
  return {
    pages: flow.pages, fonts: { body: settings.font, heading: settings.headingFont ?? settings.font, fallback: FALLBACK_FONT },
    flow: flow.flow, sections: flow.sections, breaks: flow.breaks, tables: flow.tables,
  };
}

const onBand = (one: DocParagraph, color: string): DocParagraph => ({ ...one, spaceAfter: 0, content: one.content.map((part) => (part.kind === "text" ? { ...part, color } : part)) });
// The band, with the logo and the company's name beside it.
function bannerItems({ fill, color, logo, name }: NonNullable<DocModel["banner"]>, height: number, { left, right }: DocPage["margins"], metrics: Metrics): LayoutItem[] {
  const items: LayoutItem[] = [{ kind: "rect", x: 0, y: 0, w: LETTER.width, h: height, fill, banner: { left, right } }];
  let x = left;
  if (logo) {
    const h = Math.min(BANNER.logo, (logo.height / logo.width) * 130);
    const w = (logo.width / logo.height) * h;
    items.push({ kind: "image", x, y: (height - h) / 2, w, h, image: logo, opacity: 1, onBanner: true });
    x += w + 8;
  }
  const face = faceOf("heading", true);
  if (name.trim()) items.push({ kind: "text", x, y: height / 2 + BANNER.name * 0.34, text: name.trim(), face, size: BANNER.name, color, width: metrics.width(name.trim(), face, BANNER.name) });
  return items;
}
function footerItems(model: DocModel, settings: DocPage, metrics: Metrics, number: number, count: number): LayoutItem[] {
  if (!settings.pageNumbers) return [];
  const { left, right, bottom } = settings.margins;
  const items: LayoutItem[] = [];
  const line = settings.footerLine;
  const size = line ? 7 : 9;
  const y = LETTER.height - bottom;
  if (line) items.push({ kind: "line", x1: left, y1: y - 12, x2: LETTER.width - right, y2: y - 12, color: line, width: 0.75 });
  const of = settings.pageNumbers === "of";
  const label = of ? `Page ${number} of ${count}` : String(number);
  const labelWidth = metrics.width(label, faceOf("body"), size);
  const grey = "8a8f98";
  const noteColor = line ? "6b7280" : settings.color ?? "000000";
  items.push({ kind: "text", x: of ? LETTER.width - right - labelWidth : left, y, text: label, face: faceOf("body"), size, color: line ? noteColor : of ? grey : settings.color ?? "000000", width: labelWidth });
  // The footer's text on the same line, at the other side.
  const note = plainText(model.footer);
  if (note) {
    const noteWidth = metrics.width(note, faceOf("body"), size);
    items.push({ kind: "text", x: of ? left : LETTER.width - right - noteWidth, y, text: note, face: faceOf("body"), size, color: noteColor, width: noteWidth });
  }
  return items;
}

// The text of each page in reading order (tests compare it with the PDF's text).
export const layoutText = (layout: Pick<Layout, "pages">) =>
  layout.pages.map((page) => page.items.filter((item): item is TextItem => item.kind === "text").map((item) => item.text));
