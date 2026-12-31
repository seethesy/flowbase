import type { DocBlock, DocModel, DocParagraph, DocRun, DocSection } from "../../../../shared/doc-model";
import type { Layout, LayoutItem } from "../../../../shared/doc-layout";
import type { PlaceBox } from "../../../../shared/page-places";
import { lineKeys } from "../../../../shared/section-flow";
import type { TextAlign, TextLook } from "../../../../shared/section-layout";
import type { ListKind } from "./text-editing";

// What the pages hold, for choosing on them: each line with where it is and what it
// says, the section it is in, and how it looks now.

const isText = (part: DocParagraph["content"][number]): part is DocRun => part.kind === "text";

function sectionsOf(blocks: readonly DocBlock[]): DocSection[] {
  return blocks.flatMap((block) => (block.kind === "section" ? [block] : block.kind === "rows" ? block.rows.flatMap((row) => [row.left, row.right].filter((one): one is DocSection => Boolean(one?.id))) : []));
}
// The names of a section's lines in the order they print.
export const linesOfSections = (model: DocModel) => new Map(sectionsOf(model.body).map((one) => [one.id, lineKeys(one.blocks)]));

type Line = { run: DocRun; paragraph: DocParagraph };
function eachLine(blocks: readonly DocBlock[], see: (line: Line) => void) {
  for (const block of blocks) {
    if (block.kind === "paragraph") for (const run of [...block.content, ...(block.end ?? [])]) { if (isText(run) && run.src !== undefined) see({ run, paragraph: block }); }
    else if (block.kind === "table") for (const row of block.rows) for (const cell of row.cells) eachLine(cell.blocks, see);
    else if (block.kind === "section") eachLine(block.blocks, see);
    else if (block.kind === "rows") for (const { left, right } of block.rows) eachLine([left, right].filter((one): one is DocSection => Boolean(one)), see);
  }
}
// Every text of the model, by its name.
export function runsByLine(model: DocModel) {
  const found = new Map<string, Line[]>();
  const see = (line: Line) => { const own = found.get(line.run.src!); if (own) own.push(line); else found.set(line.run.src!, [line]); };
  eachLine(model.header ?? [], see);
  eachLine(model.body, see);
  return found;
}

export type LineState = {
  look: TextLook; size: number | null; bold: boolean; italic: boolean; underline: boolean; strike: boolean;
  color: string | null; highlight: string | null; align: TextAlign; list: ListKind | null;
};
const same = <Value,>(values: readonly Value[]): Value | null => (values.every((one) => one === values[0]) ? values[0] ?? null : null);
// How the chosen lines look: what they all have.
export function stateOfLines(lines: readonly Line[], base: number): Omit<LineState, "look"> {
  const runs = lines.map(({ run }) => run).filter((run) => run.text.trim());
  const all = (key: "bold" | "italic" | "underline" | "strike") => runs.length > 0 && runs.every((run) => run[key]);
  const color = same(runs.map((run) => run.color ?? null));
  const highlight = same(runs.map((run) => run.highlight ?? null));
  return {
    size: same(runs.map((run) => run.size ?? base)), bold: all("bold"), italic: all("italic"), underline: all("underline"), strike: all("strike"),
    color: color && `#${color.toLowerCase()}`, highlight: highlight && `#${highlight.toLowerCase()}`,
    align: same(lines.map(({ paragraph }) => paragraph.align ?? "left")) ?? "left", list: same(lines.map(({ paragraph }) => (paragraph.list ? (paragraph.list.type === "number" ? "number" as const : "bullet" as const) : null))),
  };
}

// --- On the pages -----------------------------------------------------------------------

export type PageLine = { src: string; kind: "text" | "image" | "divider"; words: string; box: PlaceBox };
const joined = (a: PlaceBox, b: PlaceBox): PlaceBox => {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return { page: a.page, x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
// What is drawn on one row, from left to right: a count is drawn before the dish it is of.
function acrossRows(items: readonly LayoutItem[]) {
  const rows: { y: number | null; items: LayoutItem[] }[] = [];
  for (const item of items) {
    const y = item.kind === "text" ? item.y : null;
    const last = rows.at(-1);
    if (last && y !== null && last.y !== null && Math.abs(last.y - y) < 1) last.items.push(item);
    else rows.push({ y, items: [item] });
  }
  return rows.flatMap((row) => (row.y === null ? row.items : row.items.sort((a, b) => (a.kind === "text" && b.kind === "text" ? a.x - b.x : 0))));
}
// Each page's lines in reading order. A line that goes on to the next page is on both.
export function pageLines(layout: Layout): PageLine[][] {
  return layout.pages.map(({ items }, page) => {
    const found = new Map<string, PageLine>();
    for (const item of acrossRows(items)) {
      if ((item.kind !== "text" && item.kind !== "image" && item.kind !== "line") || item.src === undefined) continue;
      if (item.kind !== "text" && item.src.startsWith("text:")) continue;
      const box: PlaceBox = item.kind === "text" ? { page, x: item.x, y: item.y - item.size * 0.92, w: Math.max(2, item.width), h: item.size * 1.2 }
        : item.kind === "image" ? { page, x: item.x, y: item.y, w: item.w, h: item.h } : { page, x: item.x1, y: item.y1 - 3, w: item.x2 - item.x1, h: 6 };
      const own = found.get(item.src);
      if (!own) found.set(item.src, { src: item.src, kind: item.kind === "line" ? "divider" : item.kind, words: item.kind === "text" ? item.text : "", box });
      else found.set(item.src, { ...own, words: item.kind === "text" ? `${own.words}${/\s$/.test(own.words) || /^\s/.test(item.text) ? "" : " "}${item.text}` : own.words, box: joined(own.box, box) });
    }
    return [...found.values()].filter((one) => one.kind !== "text" || one.words.trim() || one.src.startsWith("text:"));
  });
}
