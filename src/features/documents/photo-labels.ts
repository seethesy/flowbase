import type { Mark } from "../../../shared/photo-markup";
import type { Size } from "./photo-zoom";

// The colors of a photo's markup, and the text labels in it. A label is drawn on a
// plate of its own so it reads on any photo: white, or dark under white text. The
// inks belong to the drawing and are saved with it; they aren't the app's colors.
export const inks = { red: "#e03131", blue: "#1971c2", green: "#2f9e44", black: "#1e1e1e", white: "#ffffff" } as const;
export type Ink = keyof typeof inks;

// In the units of the drawing (photo-zoom.ts).
const MARGIN = 10;
export const PLATE_RADIUS = 10;

// Of what the drawing library keeps of a text, what its plate needs.
type Label = Size & { id: string; x: number; y: number; angle: number; strokeColor: string; text: string };
const labels = (marks: readonly Mark[]) => marks.filter((mark) => mark.type === "text") as unknown as Label[];

export type Plate = Size & { id: string; x: number; y: number; angle: number; fill: string };
export const labelPlates = (marks: readonly Mark[]): Plate[] =>
  labels(marks).filter(({ text }) => text.trim()).map(({ id, x, y, width, height, angle, strokeColor }) => ({
    id, x: x - MARGIN, y: y - MARGIN / 2, width: width + MARGIN * 2, height: height + MARGIN, angle,
    fill: strokeColor === inks.white ? inks.black : inks.white,
  }));

// What the labels say, for a screen reader.
export const labelTexts = (marks: readonly Mark[]): string[] => labels(marks).map(({ text }) => text.trim().replace(/\s+/g, " ")).filter(Boolean);
