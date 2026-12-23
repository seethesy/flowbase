// Rebuild reading order from a PDF's text positions, so a signed
// proposal or BEO PDF reads like its Word file: paragraphs, headings and table
// rows (one block per row, cells in column order), each with a stable id, in
// the shape parseProposalDocx returns for a .docx. Pure layout: the browser
// reader (src/features/sales/proposal-pdf.ts) feeds it pdfjs-dist's text items
// and the horizontal rules each page draws. No OCR: a page with no text layer
// gives no blocks.

// `repeated` marks page furniture (keepRepeated below).
export type PdfLayoutBlock = { id: string; kind: "heading" | "paragraph" | "table"; text: string; rows?: string[][]; repeated?: boolean };
export type PdfTextRun = { text: string; x: number; y: number; width: number; size: number };
// A horizontal rule (a drawn line or a box edge): its height on the page and x extent.
export type PdfRule = { y: number; x1: number; x2: number };
export type PdfPageLayout = { width: number; height: number; runs: PdfTextRun[]; rules?: PdfRule[] };

type Segment = { text: string; x: number; right: number; y: number };
type Line = { y: number; size: number; segments: Segment[]; key: string };

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

// Runs on one baseline (within half a font size) make a line, left to right.
// Runs join with a space only across a visible gap; a wide gap starts a new
// segment (a table cell or the other text column).
function pageLines(page: PdfPageLayout): Line[] {
  const runs = page.runs
    .filter((run) => run.text.trim() && Number.isFinite(run.x) && Number.isFinite(run.y))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfTextRun[][] = [];
  for (const run of runs) {
    const group = groups.at(-1);
    if (group && Math.abs(group[0].y - run.y) <= Math.max(group[0].size, run.size) * 0.5) group.push(run);
    else groups.push([run]);
  }
  return groups.map((group) => {
    group.sort((a, b) => a.x - b.x);
    const size = Math.max(...group.map((run) => run.size));
    const segments: Segment[] = [];
    for (const run of group) {
      const last = segments.at(-1);
      const gap = last ? run.x - last.right : Infinity;
      if (last && gap < Math.max(size * 1.6, 9)) {
        const space = gap > size * 0.12 && !last.text.endsWith(" ") && !run.text.startsWith(" ");
        last.text += (space ? " " : "") + run.text;
        last.right = Math.max(last.right, run.x + run.width);
      } else {
        segments.push({ text: run.text, x: run.x, right: run.x + run.width, y: run.y });
      }
    }
    const kept = segments.map((segment) => ({ ...segment, text: clean(segment.text) })).filter((segment) => segment.text);
    const y = Math.round(group[0].y);
    return { y, size, segments: kept, key: `${Math.round(y / 3)}|${kept.map((s) => s.text).join(" ").replace(/\d+/g, "#").toLowerCase()}` };
  }).filter((line) => line.segments.length);
}

// Page furniture: a line that repeats at the same place on every page (an
// envelope id, "Page 2 of 3", the header block), and DocuSign's envelope id.
function furniture(pages: Line[][]): Set<string> {
  const repeated = new Set<string>();
  if (pages.length < 2) return repeated;
  const counts = new Map<string, number>();
  for (const lines of pages) for (const key of new Set(lines.map((line) => line.key))) counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const [key, count] of counts) if (count === pages.length) repeated.add(key);
  return repeated;
}
const envelope = /^docusign envelope id\b/i;

// Two text columns side by side (a BEO's menu left, timeline right): a gutter no
// segment crosses over a run of lines whose two sides mostly don't share an
// exact baseline (a table's cells do). Returns the run (start, end) and the
// gutter, or null.
function twoColumns(lines: Line[], width: number): { start: number; end: number; gutter: number } | null {
  const starts = lines.flatMap((line) => line.segments.map((segment) => segment.x))
    .filter((x) => x > width * 0.3 && x < width * 0.75);
  const candidates = [...new Set(starts.map((x) => Math.round(x / 4) * 4))];
  let best: { start: number; end: number; gutter: number; score: number } | null = null;
  for (const candidate of candidates) {
    const gutter = candidate - 3;
    const crosses = (line: Line) => line.segments.some((segment) => segment.x < gutter - 1 && segment.right > gutter + 1);
    let start = 0;
    while (start < lines.length) {
      if (crosses(lines[start])) { start += 1; continue; }
      let end = start;
      while (end + 1 < lines.length && !crosses(lines[end + 1])) end += 1;
      const band = lines.slice(start, end + 1);
      const leftOnly = band.filter((line) => line.segments.every((segment) => segment.right <= gutter + 1)).length;
      const rightOnly = band.filter((line) => line.segments.every((segment) => segment.x >= gutter - 1)).length;
      const both = band.filter((line) => line.segments.some((segment) => segment.right <= gutter + 1) && line.segments.some((segment) => segment.x >= gutter - 1));
      const aligned = both.filter((line) => {
        const left = line.segments.filter((segment) => segment.right <= gutter + 1).map((segment) => segment.y);
        return line.segments.some((segment) => segment.x >= gutter - 1 && left.some((y) => Math.abs(y - segment.y) <= 1));
      }).length;
      // Lines each side has of its own (alone, or not on the other side's baseline).
      const unaligned = both.length - aligned;
      const score = leftOnly + rightOnly + unaligned;
      if (leftOnly + unaligned >= 2 && rightOnly + unaligned >= 2 && score >= Math.max(3, aligned) && band.length >= 4 && (!best || score > best.score))
        best = { start, end, gutter, score };
      start = end + 1;
    }
  }
  return best && { start: best.start, end: best.end, gutter: best.gutter };
}

// Split a two-column band into its left lines and its right lines, each top to bottom.
function splitColumns(band: Line[], gutter: number): [Line[], Line[]] {
  const side = (keep: (segment: Segment) => boolean) => band
    .map((line) => ({ ...line, segments: line.segments.filter(keep) }))
    .filter((line) => line.segments.length);
  return [side((segment) => segment.right <= gutter + 1), side((segment) => segment.x >= gutter - 1)];
}

const isHeading = (line: Line, body: number) => {
  if (line.segments.length !== 1) return false;
  const text = line.segments[0].text;
  const letters = text.replace(/[^a-z]/gi, "");
  if (letters.length < 3 || text.length > 70) return false;
  // "MAIN POC: Pat 555…" is a labelled value, not a heading.
  if (/:\s*\S/.test(text)) return false;
  return letters === letters.toUpperCase() || line.size >= body * 1.2;
};

// Lines of one reading-order run into blocks. Lines with 2+ segments are table
// rows, their cells placed in the columns of the table they belong to; a line
// under a row with no rule between them, aligned to one of its columns, is that
// cell wrapping onto a second line.
function blocksOf(lines: Line[], rules: PdfRule[], body: number, out: Omit<PdfLayoutBlock, "id">[]) {
  let columns: number[] = [];
  let row: { cells: string[]; y: number; size: number } | null = null;
  const tolerance = (size: number) => Math.max(size * 0.8, 6);
  const column = (x: number) => {
    let index = columns.findIndex((start) => Math.abs(start - x) <= tolerance(body));
    if (index >= 0) return index;
    // Between columns: the column it sits in.
    index = columns.findIndex((start, at) => x > start && (at === columns.length - 1 || x < columns[at + 1]));
    return index;
  };
  const ruleBetween = (top: number, bottom: number) => rules.some((rule) => rule.y < top - 1 && rule.y > bottom + 1);
  const flush = () => {
    if (row) out.push({ kind: "table", rows: [row.cells], text: row.cells.join(" | ") });
    row = null;
  };
  for (const line of lines) {
    if (line.segments.length >= 2) {
      const starts = line.segments.map((segment) => segment.x);
      const aligned = columns.length > 0 && starts.every((x) => columns.some((start) => Math.abs(start - x) <= tolerance(body)));
      const close = row !== null && row.y - line.y <= line.size * 3.2;
      // A wrapped row: aligned to the table, no rule since the row, and it fills
      // fewer cells than the table has.
      if (row && aligned && close && rules.length && !ruleBetween(row.y, line.y)) {
        for (const segment of line.segments) {
          const at = column(segment.x);
          row.cells[at] = row.cells[at] ? `${row.cells[at]}\n${segment.text}` : segment.text;
        }
        row.y = line.y;
        continue;
      }
      flush();
      if (!aligned || !close) columns = starts;
      else for (const x of starts) if (!columns.some((start) => Math.abs(start - x) <= tolerance(body))) columns = [...columns, x].sort((a, b) => a - b);
      const cells = columns.map(() => "");
      for (const segment of line.segments) {
        const at = column(segment.x);
        cells[at] = cells[at] ? `${cells[at]} ${segment.text}` : segment.text;
      }
      row = { cells, y: line.y, size: line.size };
      continue;
    }
    const segment = line.segments[0];
    if (row && columns.length) {
      const at = column(segment.x);
      const close = row.y - line.y <= line.size * 1.6;
      const wraps = at >= 0 && Math.abs(columns[at] - segment.x) <= tolerance(body) &&
        (rules.length ? !ruleBetween(row.y, line.y) && row.y - line.y <= line.size * 3.2 : close && at > 0);
      if (wraps) {
        row.cells[at] = row.cells[at] ? `${row.cells[at]}\n${segment.text}` : segment.text;
        row.y = line.y;
        continue;
      }
    }
    flush();
    columns = [];
    out.push({ kind: isHeading(line, body) ? "heading" : "paragraph", text: segment.text });
  }
  flush();
}

// The blocks of every page, a page at a time: each `yield` is a place where a
// caller may let the browser answer (inSteps in documents/export/steps.ts). Page
// furniture is left out; with `keepRepeated` each different repeated line is
// kept once, marked, at the top or the bottom of its page.
export function* pdfLayoutSteps(pages: PdfPageLayout[], { keepRepeated = false } = {}): Generator<void, PdfLayoutBlock[]> {
  const lines: Line[][] = [];
  for (const page of pages) {
    lines.push(pageLines(page));
    yield;
  }
  const repeated = furniture(lines);
  const isFurniture = (line: Line) => repeated.has(line.key) || envelope.test(line.segments[0].text);
  const kept = new Set<string>();
  const blocks: Omit<PdfLayoutBlock, "id">[] = [];
  const keep = (found: Line[]) => {
    for (const line of found) {
      const text = line.segments.map((segment) => segment.text).join(" ");
      if (!keepRepeated || kept.has(text)) continue;
      kept.add(text);
      blocks.push({ kind: "paragraph", text, repeated: true });
    }
  };
  for (const [index, page] of pages.entries()) {
    const content = lines[index].filter((line) => !isFurniture(line));
    const around = lines[index].filter(isFurniture);
    keep(around.filter((line) => line.y >= page.height / 2));
    pageBlocks(content, page, blocks);
    keep(around.filter((line) => line.y < page.height / 2));
    yield;
  }
  return blocks.map((block, index) => ({ id: `block-${index}`, ...block }));
}

function pageBlocks(content: Line[], page: PdfPageLayout, blocks: Omit<PdfLayoutBlock, "id">[]) {
  if (!content.length) return;
  const body = median(content.flatMap((line) => line.segments.map(() => line.size)));
  const rules = page.rules ?? [];
  const split = twoColumns(content, page.width);
  // A block never spans pages: each page's rows and paragraphs end with it.
  if (!split) return blocksOf(content, rules, body, blocks);
  blocksOf(content.slice(0, split.start), rules, body, blocks);
  const band = content.slice(split.start, split.end + 1);
  const [left, right] = splitColumns(band, split.gutter);
  blocksOf(left, rules, body, blocks);
  blocksOf(right, rules, body, blocks);
  blocksOf(content.slice(split.end + 1), rules, body, blocks);
}

export function pdfLayoutBlocks(pages: PdfPageLayout[]): PdfLayoutBlock[] {
  const steps = pdfLayoutSteps(pages);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
