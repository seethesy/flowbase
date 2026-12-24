import { useLayoutEffect, useRef, useState } from "react";
import { formatTick, type Unit } from "./format";

// The arithmetic of a chart's frame: its scale, its marks' shapes and where its
// labels go. Kept apart from the drawing (charts.tsx), which loads on demand.

// Under this a chart is a phone's: fewer labels, its legend below.
export const NARROW = 480;
// Where nothing is laid out (tests), a chart still draws, at this width.
const FALLBACK_WIDTH = 640;
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => setWidth(box.clientWidth || FALLBACK_WIDTH);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// About how wide a label of the charts' 11px text is, never too narrow.
const LETTER = 6.4;
export const textWidth = (text: string) => Math.ceil(text.length * LETTER);
export const cut = (text: string, width: number) => {
  const room = Math.max(3, Math.floor(width / LETTER));
  return text.length > room ? `${text.slice(0, room - 1).trimEnd()}…` : text;
};

// The scale's lines: round numbers from zero (or below, for a loss) past the
// largest value. Zero is always on it, so a bar's length and a line's height
// read true.
export function niceTicks(values: readonly number[], unit: Unit, wanted = 4): number[] {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  // The finest step worth drawing: a dollar, a percent, one record, or a
  // hundredth of a cent of a unit price.
  const finest = unit === "money" ? 100 : unit === "unit_price" ? 0.01 : 1;
  const apart = (high - low || finest * wanted) / wanted;
  const size = 10 ** Math.floor(Math.log10(apart));
  const step = [1, 2, 2.5, 5, 10].map((by) => by * size).find((by) => by >= apart && Number.isInteger(by / finest)) ?? finest;
  const from = Math.floor(low / step);
  const to = Math.max(from + 1, Math.ceil(high / step));
  return Array.from({ length: to - from + 1 }, (_, index) => (from + index) * step);
}
export const ticksWidth = (ticks: readonly number[], unit: Unit) => Math.max(...ticks.map((tick) => textWidth(formatTick(tick, unit)))) + 16;

export type Box = { x: number; y: number; width: number; height: number };
// Which side of a bar its number is at: rounded there, square on the baseline.
export type DataEnd = "top" | "bottom" | "left" | "right" | null;
const RADIUS = 4;
export function barPath({ x, y, width, height }: Box, end: DataEnd): string {
  const across = end === "top" || end === "bottom" ? width : height;
  const along = end === "top" || end === "bottom" ? height : width;
  const r = Math.max(0, Math.min(RADIUS, across / 2, along));
  const at = (...ends: DataEnd[]) => (ends.includes(end) ? r : 0);
  const [tl, tr, br, bl] = [at("top", "left"), at("top", "right"), at("bottom", "right"), at("bottom", "left")];
  const turn = (size: number, dx: number, dy: number) => (size ? `a${size},${size} 0 0 1 ${dx},${dy}` : "");
  return [
    `M${x + tl},${y}`, `H${x + width - tr}`, turn(tr, tr, tr), `V${y + height - br}`, turn(br, -br, br),
    `H${x + bl}`, turn(bl, -bl, -bl), `V${y + tl}`, turn(tl, tl, -tl), "Z",
  ].join("");
}

// Labels down one edge, each at the height of what it names, moved apart where
// they would overlap and kept inside the plot.
export type EdgeLabel = { key: string; text: string; at: number };
const LINE = 15;
export function spread<L extends EdgeLabel>(labels: readonly L[], top: number, bottom: number): L[] {
  const placed = [...labels].sort((a, b) => a.at - b.at).map((label) => ({ ...label }));
  placed.forEach((label, index) => { label.at = Math.max(label.at, index ? placed[index - 1].at + LINE : top); });
  for (let index = placed.length - 1; index >= 0; index -= 1)
    placed[index].at = Math.min(placed[index].at, index === placed.length - 1 ? bottom : placed[index + 1].at - LINE);
  return placed;
}
