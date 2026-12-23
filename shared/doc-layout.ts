import { FALLBACK_FONT, fallbackPieces, keepsLines, keepsWithNext, plainText, type DocBlock, type DocCell, type DocFrame, type DocImage, type DocModel, type DocPage, type DocParagraph, type DocRule, type DocTable, type DocTag } from "./doc-model";
import type { TagIcon } from "./restriction-icons";

// Page layout of a structured document. The model is laid out once
// into pages of positioned text, boxes, lines and pictures; the PDF draws those
// pages and the client preview shows the very same pages, so what the preview
// shows is what the PDF contains. Pure: the same model and font metrics
// give the same pages. Units are points, y grows downward from the page's top.

export const LETTER = { width: 612, height: 792 } as const;

export type FaceStyle = "regular" | "bold" | "italic" | "boldItalic";
// "fallback" is the one face for characters the body or heading
// font lacks or draws poorly (FALLBACK_FONT, the same weight and style).
export type FaceFamily = "body" | "heading" | "fallback";
export type Face = `${FaceFamily}-${FaceStyle}`;
export const faceOf = (family: FaceFamily, bold?: boolean, italic?: boolean): Face =>
  `${family}-${bold ? (italic ? "boldItalic" : "bold") : italic ? "italic" : "regular"}`;
export const fallbackFace = (face: Face): Face => `fallback-${face.split("-")[1] as FaceStyle}`;

export type Metrics = {
  // The width of a text in a face at a size.
  width(text: string, face: Face, size: number): number;
  // Height above the baseline, as a share of the size.
  ascent: number;
  // The text as the font can draw it (characters it lacks replaced).
  clean?(text: string, face: Face): string;
  // Whether a character prints in the fallback face instead.
  fallback?(char: string, face: Face): boolean;
};

export type TextItem = { kind: "text"; x: number; y: number; text: string; face: Face; size: number; color: string; width: number; link?: string };
export type RectItem = { kind: "rect"; x: number; y: number; w: number; h: number; fill: string };
export type LineItem = { kind: "line"; x1: number; y1: number; x2: number; y2: number; color: string; width: number };
export type ImageItem = { kind: "image"; x: number; y: number; w: number; h: number; image: DocImage; opacity: number };
export type ArrowItem = { kind: "arrow"; x: number; y: number; size: number; color: string };
export type DotItem = { kind: "dot"; x: number; y: number; r: number; color: string };
// A filled, outlined box with rounded corners (a tag, a framed table).
export type BoxItem = { kind: "box"; x: number; y: number; w: number; h: number; r: number; fill: string; color: string; width: number; dashed?: boolean };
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
export type Layout = { pages: LayoutPage[]; fonts: { body: DocPage["font"]; heading: DocPage["font"]; fallback: DocPage["font"] } };

const DEFAULT_PAGE: DocPage = { margins: { top: 72, right: 72, bottom: 72, left: 72 }, font: "Times New Roman", fontSize: 11 };
const PT_PER_PX = 0.75;
const LINE = 1.3;
const LIST_INDENT = 20;
const CELL_PAD = 4;
// Inside a framed table, and its corners.
const FRAME_PAD = 9;
const FRAME_RADIUS = 5;
// A tag: the space at its ends, around its line and beside its picture (points).
const TAG_PAD = 7;
const TAG_RISE = 2.5;
const TAG_GAP = 4;
const LIGHT_BORDER = "bfbfbf";
const headingSize = (level: number, base: number) => [20, 14, 12, 11.5, 11, 11][level - 1] ?? base;

type Segment = { text: string; face: Face; size: number; color: string; underline: boolean; highlight?: string; link?: string; width: number; tag?: PlacedTag };
// A tag in a line: its text in the faces that draw it, after its picture (a tag
// longer than the column goes on in another, which has none).
type PlacedTag = { icon: TagIcon | null; fill?: string; pieces: Segment[] };
type Line = { segments: Segment[]; width: number; height: number; ascent: number; image?: { image: DocImage; w: number; h: number } };

class Flow {
  readonly pages: LayoutPage[] = [];
  private page!: LayoutPage;
  y = 0;
  readonly box: { left: number; right: number; top: number; bottom: number };
  private readonly strong: LineItem[] = [];

  // headerOnce: only page 1 keeps room for the header.
  constructor(private readonly metrics: Metrics, private readonly settings: DocPage, private readonly headerHeight: number, private readonly headerOnce = false) {
    const { margins } = settings;
    this.box = {
      left: margins.left,
      right: LETTER.width - margins.right,
      top: margins.top + headerHeight,
      // Room for the page number.
      bottom: LETTER.height - margins.bottom - (settings.pageNumbers ? 14 : 0),
    };
    this.newPage();
  }

  get width() {
    return this.box.right - this.box.left;
  }
  get color() {
    return this.settings.color ?? "000000";
  }

  newPage() {
    this.flushStrong();
    this.page = { number: this.pages.length + 1, items: [] };
    this.pages.push(this.page);
    // Pages 2+ start straight under the margin when the header is page 1's only.
    if (this.headerOnce && this.page.number === 2) this.box.top -= this.headerHeight;
    this.y = this.box.top;
  }
  fits(height: number) {
    return this.y + height <= this.box.bottom + 0.01;
  }
  get atTop() {
    return this.y <= this.box.top + 0.01;
  }
  // The height of an empty page.
  get room() {
    return this.box.bottom - this.box.top;
  }
  // Starts a new page unless this is the top of one.
  ensure(height: number) {
    if (!this.fits(height) && !this.atTop) this.newPage();
  }
  push(item: LayoutItem) {
    this.page.items.push(item);
  }
  // Black borders are drawn over the grey ones.
  strongLine(line: LineItem) {
    this.strong.push(line);
  }
  flushStrong() {
    if (this.page) this.page.items.push(...this.strong.splice(0));
  }

  // --- Paragraphs ---------------------------------------------------------------

  lines(block: DocParagraph, width: number): Line[] {
    const base = this.settings.fontSize;
    const family: FaceFamily = block.heading ? "heading" : "body";
    const lines: Line[] = [];
    let current: Segment[] = [];
    let used = 0;
    const finish = () => {
      // Trailing spaces don't count toward the width.
      while (current.length && !current[current.length - 1].text.trim()) used -= current.pop()!.width;
      const last = current[current.length - 1];
      if (last && !last.tag && last.text !== last.text.trimEnd()) {
        const trimmed = last.text.trimEnd();
        used -= last.width - this.metrics.width(trimmed, last.face, last.size);
        current[current.length - 1] = { ...last, text: trimmed, width: this.metrics.width(trimmed, last.face, last.size) };
      }
      const size = current.reduce((max, segment) => Math.max(max, segment.size), block.heading ? headingSize(block.heading, base) : base);
      // A tag's box, and the space between two rows of them.
      const rise = current.some((segment) => segment.tag?.fill) ? TAG_RISE + 1.5 : 0;
      lines.push({ segments: mergeSegments(current), width: used, height: size * LINE + 2 * rise, ascent: size * this.metrics.ascent + (size * (LINE - 1)) / 2 + rise });
      current = [];
      used = 0;
    };
    // The text in the faces that draw it.
    const piecesOf = (segment: Omit<Segment, "width">): Segment[] => {
      const fallback = this.metrics.fallback;
      const pieces = fallback ? fallbackPieces(segment.text, (char) => fallback(char, segment.face)) : [{ text: segment.text, fallback: false }];
      return pieces.map((piece) => {
        const face = piece.fallback ? fallbackFace(segment.face) : segment.face;
        const cleaned = this.metrics.clean ? this.metrics.clean(piece.text, face) : piece.text;
        return { ...segment, face, text: cleaned, width: this.metrics.width(cleaned, face, segment.size) };
      });
    };
    const push = (segment: Segment) => {
      current.push(segment);
      used += segment.width;
    };
    const add = (segment: Omit<Segment, "width">) => piecesOf(segment).forEach(push);
    const tag = (part: DocTag) => {
      const size = part.size ?? base;
      const style = { face: faceOf(family, true), size, color: part.color, underline: false };
      const ends = part.fill ? 2 * TAG_PAD : 0;
      for (let rest = part.text, icon: TagIcon | null = part.icon; rest; icon = null) {
        const beside = ends + (icon ? size + TAG_GAP : 0);
        const fits = (text: string) => beside + this.metrics.width(text, style.face, size) <= width;
        if (current.length && !(used + beside + this.metrics.width(rest, style.face, size) <= width)) finish();
        let take = rest.length;
        while (take > 1 && !fits(rest.slice(0, take))) take -= 1;
        const pieces = piecesOf({ ...style, text: rest.slice(0, take) });
        push({ ...style, text: rest.slice(0, take), width: beside + pieces.reduce((sum, piece) => sum + piece.width, 0), tag: { icon, fill: part.fill, pieces } });
        rest = rest.slice(take);
      }
    };
    for (const part of block.content) {
      if (part.kind === "lineBreak") {
        finish();
        continue;
      }
      if (part.kind === "tag") {
        tag(part);
        continue;
      }
      if (part.kind === "image") {
        if (current.length) finish();
        const scale = Math.min(1, width / (part.width * PT_PER_PX));
        const w = part.width * PT_PER_PX * scale;
        const h = part.height * PT_PER_PX * scale;
        lines.push({ segments: [], width: w, height: h + 4, ascent: h, image: { image: part, w, h } });
        continue;
      }
      const size = part.size ?? (block.heading ? headingSize(block.heading, base) : base);
      const face = faceOf(family, part.bold ?? (block.heading ? block.heading <= 2 : false), part.italic);
      const style = { face, size, color: part.color ?? this.color, underline: Boolean(part.underline), highlight: part.highlight, ...(part.link && { link: part.link }) };
      // Words with the spaces after them, so a line breaks between words.
      for (const word of part.text.match(/\S+\s*|\s+/g) ?? []) {
        const wordWidth = this.metrics.width(word.trimEnd(), face, size);
        if (used + wordWidth > width && current.some((segment) => segment.text.trim())) finish();
        if (!current.length && !word.trim()) continue;
        if (wordWidth > width) {
          // A word longer than the line is cut where it must.
          let rest = word;
          while (rest) {
            let take = rest.length;
            while (take > 1 && used + this.metrics.width(rest.slice(0, take), face, size) > width) take--;
            add({ ...style, text: rest.slice(0, take) });
            rest = rest.slice(take);
            if (rest) finish();
          }
          continue;
        }
        add({ ...style, text: word });
      }
    }
    if (current.length || !lines.length) finish();
    return lines;
  }

  // Draws lines at (x, y) within width; returns the height used.
  drawLines(lines: Line[], block: DocParagraph, x: number, width: number, onPage: (line: Line) => void) {
    for (const line of lines) {
      onPage(line);
      const offset = block.align === "center" ? (width - line.width) / 2 : block.align === "right" ? width - line.width : 0;
      if (line.image) {
        this.push({ kind: "image", x: x + offset, y: this.y, w: line.image.w, h: line.image.h, image: line.image.image, opacity: 1 });
        this.y += line.height;
        continue;
      }
      let at = x + offset;
      const baseline = this.y + line.ascent;
      for (const segment of line.segments) {
        const size = segment.size;
        if (segment.tag) {
          this.tag(segment, segment.tag, at, baseline);
          at += segment.width;
          continue;
        }
        if (segment.highlight)
          this.push({ kind: "rect", x: at, y: baseline - size * this.metrics.ascent - 1, w: segment.width, h: size * (this.metrics.ascent + 0.28) + 1, fill: segment.highlight });
        this.push({ kind: "text", x: at, y: baseline, text: segment.text, face: segment.face, size, color: segment.color, width: segment.width, ...(segment.link && { link: segment.link }) });
        if (segment.underline)
          this.push({ kind: "line", x1: at, y1: baseline + size * 0.12, x2: at + segment.width, y2: baseline + size * 0.12, color: segment.color, width: Math.max(0.5, size / 18) });
        at += segment.width;
      }
      this.y += line.height;
    }
  }

  // A tag's box, its picture level with the middle of its capitals, and its word.
  private tag({ size, color, width }: Segment, { icon, fill, pieces }: PlacedTag, x: number, baseline: number) {
    const middle = baseline - size * 0.34;
    const height = size * 1.3 + 2 * TAG_RISE;
    if (fill) this.push({ kind: "box", x, y: middle - height / 2, w: width, h: height, r: height / 2, fill, color, width: 1 });
    let at = x + (fill ? TAG_PAD : 0);
    if (icon) {
      this.push({ kind: "icon", x: at, y: middle - size / 2, size, icon, color });
      at += size + TAG_GAP;
    }
    for (const piece of pieces) {
      this.push({ kind: "text", x: at, y: baseline, text: piece.text, face: piece.face, size, color, width: piece.width });
      at += piece.width;
    }
  }

  // The outline and fill of a framed table, drawn before its rows.
  private frame({ fill, color, dashed }: DocFrame, height: number) {
    const h = Math.min(height, this.box.bottom - this.y);
    this.push({ kind: "box", x: this.box.left, y: this.y, w: this.width, h, r: FRAME_RADIUS, fill, color, width: 1.25, dashed });
  }

  private linesOf(block: DocParagraph) {
    const indent = block.list ? LIST_INDENT * (block.list.level + 1) : 0;
    return { indent, width: this.width - indent, lines: this.lines(block, this.width - indent) };
  }

  paragraph(block: DocParagraph) {
    const { indent, width, lines } = this.linesOf(block);
    const before = spaceAbove(block);
    // A heading stays with the line after it: keep room for two lines.
    const keep = lines[0].height + (block.heading ? this.settings.fontSize * LINE * 2 : 0);
    // No line of a paragraph alone at the foot or the top of a page
    // (Word's widow and orphan control).
    const split = this.splitAt(block, lines, before);
    if (!this.atTop) {
      if (!this.fits(before + keep) || split === 0) this.newPage();
      else this.y += before;
    }
    let first = true;
    let index = 0;
    this.drawLines(lines, block, this.box.left + indent, width, (line) => {
      if ((index > 0 && index === split) || !this.fits(line.height)) this.newPage();
      index += 1;
      if (first && block.list) {
        const size = line.segments[0]?.size ?? this.settings.fontSize;
        const middle = this.y + line.ascent - size * 0.32;
        const markerX = this.box.left + indent - LIST_INDENT + 4;
        if (block.list.type === "arrow") this.push({ kind: "arrow", x: markerX, y: middle, size: size * 0.75, color: this.color });
        else if (block.list.type === "bullet") this.push({ kind: "dot", x: markerX + 3, y: middle, r: size * 0.14, color: this.color });
        else this.push({ kind: "text", x: markerX, y: this.y + line.ascent, text: "•", face: faceOf("body"), size, color: this.color, width: this.metrics.width("•", faceOf("body"), size) });
      }
      first = false;
    });
    this.y += 3;
  }

  // How many of a paragraph's lines go on this page before it turns: all of
  // them, or 0 to start on the next page. A paragraph of up to three lines
  // moves whole, as does one whose lines are kept together (a line with its
  // note, keepsLines) unless it is longer than a page; a longer one leaves at
  // least two lines on each page.
  private splitAt(block: DocParagraph, lines: Line[], before: number) {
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

  // Each row's cells, laid out in their columns, and the row's height.
  tableRows(block: DocTable) {
    const columns = Math.max(1, ...block.rows.map((row) => row.cells.reduce((sum, one) => sum + (one.colSpan ?? 1), 0)));
    const shares = block.widths?.length === columns ? block.widths : Array.from({ length: columns }, () => 1);
    const total = shares.reduce((sum, share) => sum + share, 0);
    const widths = shares.map((share) => (share / total) * this.width);
    const pad = padOf(block);
    return block.rows.map((row) => {
      let column = 0;
      const placed = row.cells.map((one) => {
        const span = one.colSpan ?? 1;
        const x = this.box.left + widths.slice(0, column).reduce((sum, w) => sum + w, 0);
        const w = widths.slice(column, column + span).reduce((sum, value) => sum + value, 0);
        column += span;
        const inner = w - 2 * pad;
        const paragraphs = one.blocks.map((inside) => ({ block: inside, lines: this.lines(cellParagraph(inside, one), inner) }));
        const height = paragraphs.reduce((sum, entry) => sum + entry.lines.reduce((lineSum, line) => lineSum + line.height, 0), 0) + 2 * pad;
        return { one, x, w, paragraphs, height };
      });
      return { placed, height: Math.max(this.settings.fontSize * LINE + 2 * CELL_PAD, ...placed.map((entry) => entry.height)) };
    });
  }

  // A table that fits on a page is not split: it moves to the next
  // page whole. A longer one splits between rows, never leaves its heading
  // rows behind, repeats them at the top of each new page, and keeps its last
  // (total) row with at least one row above it.
  table(block: DocTable) {
    const rows = this.tableRows(block);
    const heights = rows.map((row) => row.height);
    const heads = headingRows(block);
    if (!this.atTop) {
      const whole = 4 + heights.reduce((sum, height) => sum + height, 0);
      if (!this.keptAbove && !this.fits(whole) && whole <= this.room) this.newPage();
      else if (!this.fits(tableStart(heights, heads))) this.newPage();
    }
    this.y += 4;
    if (block.frame) this.frame(block.frame, heights.reduce((sum, height) => sum + height, 0));
    rows.forEach((row, index) => {
      const withLast = index === rows.length - 2 && index >= heads ? heights[index + 1] : 0;
      if (index >= heads && !this.fits(row.height + withLast)) {
        this.newPage();
        for (const head of rows.slice(0, heads)) this.row(block, head);
      }
      this.row(block, row);
    });
    this.flushStrong();
    this.y += 6;
  }

  private row(block: DocTable, { placed, height }: ReturnType<Flow["tableRows"]>[number]) {
    const top = this.y;
    const pad = padOf(block);
    for (const { one, x, w, paragraphs } of placed) {
      if (one.fill) this.push({ kind: "rect", x, y: top, w, h: height, fill: one.fill });
      this.y = top + pad;
      for (const { block: inside, lines } of paragraphs) this.drawLines(lines, cellParagraph(inside, one), x + pad, w - 2 * pad, () => undefined);
      if (block.borders) {
        const strong = Boolean(one.strong);
        const edge = (x1: number, y1: number, x2: number, y2: number): LineItem =>
          ({ kind: "line", x1, y1, x2, y2, color: strong ? "000000" : LIGHT_BORDER, width: strong ? 1.5 : 1 });
        const edges = [edge(x, top, x + w, top), edge(x, top + height, x + w, top + height), edge(x, top, x, top + height), edge(x + w, top, x + w, top + height)];
        for (const line of edges) {
          if (strong) this.strongLine(line);
          else this.push(line);
        }
      }
    }
    this.y = top + height;
  }

  rule(block: DocRule) {
    const before = block.spaceBefore ?? 6;
    const after = block.spaceAfter ?? 6;
    if (!this.atTop) {
      if (!this.fits(before + block.width)) this.newPage();
      else this.y += before;
    }
    const y = this.y + block.width / 2;
    this.push({ kind: "line", x1: this.box.left, y1: y, x2: this.box.right, y2: y, color: block.color, width: block.width });
    this.y += block.width + after;
  }

  block(block: DocBlock) {
    if (block.kind === "pageBreak") this.newPage();
    else if (block.kind === "table") this.table(block);
    else if (block.kind === "rule") this.rule(block);
    else this.paragraph(block);
  }

  // --- The body, with page breaks and blocks kept together

  // A page break waits for something to follow it, and is skipped when the
  // page is still empty: no blank page between two breaks or at the end.
  private breakPending = false;
  // The block just placed keeps with this one (a heading above a table).
  private keptAbove = false;

  body(blocks: readonly DocBlock[]) {
    for (let at = 0; at < blocks.length;) {
      const block = blocks[at];
      if (block.kind === "pageBreak") {
        if (!this.atTop) this.breakPending = true;
        at += 1;
        continue;
      }
      if (this.breakPending) {
        this.breakPending = false;
        this.newPage();
      }
      const run = keptRun(blocks, at);
      this.run(run);
      at += run.length;
    }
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
        this.keptAbove = at > 0;
        this.block(members[at]);
      }
      this.keptAbove = false;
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
    if (ends && tail.kind === "table") {
      const whole = this.measure(tail);
      if (heights.slice(0, last).reduce((sum, height) => sum + height, 0) - above[0] + whole - gapAfter(tail) <= this.room) {
        heights[last] = whole;
        gaps[last] = gapAfter(tail);
      }
    }
    // The height of members from..to-1 printed from here (or from the top of a page).
    const height = (from: number, to: number, atTop = this.atTop) =>
      heights.slice(from, to).reduce((sum, one) => sum + one, 0) - (atTop ? above[from] : 0) - gaps[to - 1];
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
  measure(block: DocBlock, start = false): number {
    if (block.kind === "pageBreak") return 0;
    if (block.kind === "rule") return spaceAbove(block) + block.width + gapAfter(block);
    if (block.kind === "table") {
      const heights = this.tableRows(block).map((row) => row.height);
      return start ? tableStart(heights, headingRows(block)) : 4 + heights.reduce((sum, height) => sum + height, 0) + gapAfter(block);
    }
    const { lines } = this.linesOf(block);
    const shown = start && lines.length > 3 && !keepsLines(block) ? lines.slice(0, 2) : lines;
    return spaceAbove(block) + shown.reduce((sum, line) => sum + line.height, 0) + gapAfter(block);
  }
}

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
// The space above a block, which it doesn't take at the top of a page, and
// the gap after it (none after a table's start).
const spaceAbove = (block: DocBlock) =>
  block.kind === "paragraph" ? block.spaceBefore ?? (block.heading ? 6 : 0) : block.kind === "rule" ? block.spaceBefore ?? 6 : 0;
const gapAfter = (block: DocBlock, start = false) =>
  block.kind === "paragraph" ? 3 : block.kind === "rule" ? block.spaceAfter ?? 6 : block.kind === "table" && !start ? 6 : 0;
// The table's heading rows (every cell a header cell) at its top.
const headingRows = (block: DocTable) => {
  const body = block.rows.findIndex((row) => !row.cells.every((one) => one.header));
  return body < 0 ? block.rows.length : body;
};
// What a table needs on its first page: the heading rows and the first row
// under them (with the last row when that is the only other one).
const tableStart = (heights: number[], heads: number) =>
  4 + heights.slice(0, heads + 1).reduce((sum, height) => sum + height, 0) + (heads === heights.length - 2 ? heights[heights.length - 1] : 0);

const padOf = (block: DocTable) => (block.frame ? FRAME_PAD : CELL_PAD);
const cellParagraph = (inside: DocParagraph, one: DocCell): DocParagraph =>
  one.header ? { ...inside, content: inside.content.map((part) => (part.kind === "text" ? { ...part, bold: true } : part)) } : inside;

// Neighbouring words in the same style become one text run.
function mergeSegments(segments: Segment[]) {
  const merged: Segment[] = [];
  for (const segment of segments) {
    const last = merged[merged.length - 1];
    if (last && !last.tag && !segment.tag && last.face === segment.face && last.size === segment.size && last.color === segment.color && last.underline === segment.underline && last.highlight === segment.highlight && last.link === segment.link)
      merged[merged.length - 1] = { ...last, text: last.text + segment.text, width: last.width + segment.width };
    else merged.push(segment);
  }
  return merged;
}

export function layoutDocument(model: DocModel, metrics: Metrics): Layout {
  const settings = model.page ?? DEFAULT_PAGE;
  // The header's height, from a trial layout on a scratch page.
  const scratch = new Flow(metrics, { ...settings, pageNumbers: false }, 0);
  for (const one of model.header) scratch.paragraph(one);
  const headerHeight = model.header.length ? scratch.y - scratch.box.top + 6 : 0;

  const flow = new Flow(metrics, settings, headerHeight, Boolean(model.headerFirstPageOnly));
  flow.body(model.body);
  flow.flushStrong();

  // Header, watermark and page number on every page (the header on page 1
  // only when the model says so).
  const width = LETTER.width - settings.margins.left - settings.margins.right;
  for (const page of flow.pages) {
    const extra: LayoutItem[] = [];
    const watermark = settings.watermark;
    if (watermark) {
      const w0 = watermark.image.width * PT_PER_PX;
      const h0 = watermark.image.height * PT_PER_PX;
      const scale = Math.min(1, (width * 0.8) / w0, ((LETTER.height - settings.margins.top - settings.margins.bottom) * 0.8) / h0);
      const w = w0 * scale;
      const h = h0 * scale;
      extra.push({ kind: "image", x: (LETTER.width - w) / 2, y: (LETTER.height - h) / 2, w, h, image: watermark.image, opacity: watermark.opacity });
    }
    if (page.number === 1 || !model.headerFirstPageOnly) {
      const header = new Flow(metrics, { ...settings, pageNumbers: false }, 0);
      for (const one of model.header) header.paragraph(one);
      extra.push(...header.pages[0].items);
    }
    page.items.unshift(...extra);
    if (settings.pageNumbers) {
      const size = 9;
      const of = settings.pageNumbers === "of";
      const label = of ? `Page ${page.number} of ${flow.pages.length}` : String(page.number);
      const labelWidth = metrics.width(label, faceOf("body"), size);
      page.items.push({ kind: "text", x: of ? LETTER.width - settings.margins.right - labelWidth : settings.margins.left, y: LETTER.height - settings.margins.bottom, text: label, face: faceOf("body"), size, color: of ? "8a8f98" : settings.color ?? "000000", width: labelWidth });
      // The footer's text on the same line, at the other side.
      const note = plainText(model.footer);
      if (note) {
        const noteWidth = metrics.width(note, faceOf("body"), size);
        page.items.push({ kind: "text", x: of ? settings.margins.left : LETTER.width - settings.margins.right - noteWidth, y: LETTER.height - settings.margins.bottom, text: note, face: faceOf("body"), size, color: settings.color ?? "000000", width: noteWidth });
      }
    }
  }
  return { pages: flow.pages, fonts: { body: settings.font, heading: settings.headingFont ?? settings.font, fallback: FALLBACK_FONT } };
}

// The text of each page in reading order (tests compare it with the PDF's text).
export const layoutText = (layout: Layout) =>
  layout.pages.map((page) => page.items.filter((item): item is TextItem => item.kind === "text").map((item) => item.text));
