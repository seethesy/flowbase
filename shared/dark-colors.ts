import { contrastRatio, MIN_CONTRAST, readableText } from "./contrast";

// Dark mode for the colours an Admin picks in the live editor: a
// card's background, text, border, accent (Stripe's edge, Oreo's band), title,
// table header, button colours and text highlight. Each keeps its hue: a pale
// fill becomes a dark fill of the same hue, a strong colour stays as it is,
// text gets lighter until it reads, and words on a fill are whichever of light
// or dark text reads. Nothing to set: styleVars (layout-style-view.ts) adds the
// Dark twin of each colour and globals.css swaps them in when Dark is on.

// Dark's card and text colours (--surface and --text in tokens.css).
export const DARK_SURFACE = "#18211c";
export const DARK_TEXT = "#e2eae5";

type Hsl = { h: number; s: number; l: number };

function toHsl(hex: string): Hsl {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}

function toHex({ h, s, l }: Hsl): string {
  const a = s * Math.min(l, 1 - l);
  const f = (k: number) => {
    const at = (k + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(at - 3, 9 - at, 1))));
  };
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

// Pale colours (light enough for dark text) turn dark; `base` is how dark the
// palest one gets, and the less pale it was, the lighter it stays.
const PALE = 0.7;
function deepen(hex: string, base: number): string {
  const color = toHsl(hex);
  if (color.l < PALE) return hex;
  return toHex({ h: color.h, s: Math.min(color.s, 0.5), l: base + (1 - color.l) * 0.5 });
}

// A background, table header, button fill or highlight. White, the default
// card colour, becomes Dark's card colour.
export function darkFill(hex: string): string {
  const color = toHsl(hex);
  if (color.l > 0.95 && color.s < 0.2) return DARK_SURFACE;
  return deepen(hex, 0.14);
}

// An accent (Stripe's edge, Outline's frame, Oreo's band) or a border: a pale
// one turns darker but stays visible against Dark's cards.
export function darkAccent(hex: string): string {
  return deepen(hex, 0.24);
}

// An accent that also carries words (Oreo's title band): as darkAccent, then
// a little darker while neither light nor dark words would read on it.
export function darkBand(hex: string): string {
  let band = darkAccent(hex);
  const color = toHsl(band);
  for (let l = color.l; contrastRatio(readableText(band), band) < MIN_CONTRAST && l > 0.05; ) {
    l -= 0.02;
    band = toHex({ ...color, l });
  }
  return band;
}

// Text the Admin coloured: the same hue, lighter until it reads on `on`
// (Dark's card colour unless the text sits on a fill of its own).
export function darkText(hex: string, on: string = DARK_SURFACE): string {
  if (contrastRatio(hex, on) >= MIN_CONTRAST) return hex;
  const color = toHsl(hex);
  const lighter = contrastRatio(DARK_TEXT, on) >= contrastRatio("#202c27", on);
  for (let step = 1; step <= 50; step++) {
    const l = Math.min(1, Math.max(0, color.l + (lighter ? 0.02 : -0.02) * step));
    const next = toHex({ ...color, l });
    if (contrastRatio(next, on) >= MIN_CONTRAST + 0.1) return next;
  }
  return readableText(on);
}

// Words on a fill in Dark: the Admin's words colour while it still reads,
// else whichever of light or dark text reads.
export function darkWordsOn(fill: string, words?: string): string {
  if (words && contrastRatio(words, fill) >= MIN_CONTRAST) return words;
  return readableText(fill);
}
