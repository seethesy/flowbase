import type { DocImage } from "./doc-model";
import type { BoxItem, Layout, LayoutItem } from "./doc-layout";

// A finished page layout in black, gray and white, light on ink. Nothing moves, so
// its pages are the color ones: dark bands turn light gray or white, light text on
// them turns dark, and what a color told apart gets an outline.

// Turns a picture gray. One `onBanner` was made for the dark band it stood on. Null
// leaves it out, like a picture that can't be read.
export type GrayPicture = (image: DocImage, onBanner: boolean) => Promise<DocImage | null>;

const INK = "1f1f1f";
const LIGHT = 0xec;
const OUTLINE = "8c8c8c";
const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
const grayOf = (red: number, green: number, blue: number) => Math.round(0.299 * red + 0.587 * green + 0.114 * blue);
const gray = (hex: string) => grayOf(channel(hex, 0), channel(hex, 2), channel(hex, 4));
const hexOf = (value: number) => value.toString(16).padStart(2, "0").repeat(3);
// Text: light text stood on a dark band; the rest is dark enough to read on paper.
const ink = (hex: string) => (gray(hex) > 0x99 ? INK : hexOf(Math.min(gray(hex), 0x66)));
const area = (hex: string) => hexOf(Math.max(gray(hex), LIGHT));
// A line no printer loses.
const stroke = (hex: string) => hexOf(Math.min(gray(hex), 0xc4));

function box(item: BoxItem): BoxItem {
  if (item.tag) return { ...item, fill: "ffffff", ...(item.tag === "warns" ? { color: INK, width: 1.3 } : { color: OUTLINE, width: 0.7 }) };
  if (item.dot) return { ...item, fill: gray(item.fill) > 0xf0 ? "ffffff" : "7d7d7d", color: gray(item.fill) > 0xf0 ? OUTLINE : "7d7d7d" };
  return { ...item, fill: area(item.fill), color: stroke(item.color) };
}

// Around a boxed word: its space at each side, and where it stands on its line.
const BOXED = { pad: 3, above: 0.96, below: 0.3 };

export async function inGray(layout: Layout, picture: GrayPicture): Promise<Layout> {
  // Each picture once, wherever it stands.
  const made = { banner: new Map<Uint8Array, Promise<DocImage | null>>(), page: new Map<Uint8Array, Promise<DocImage | null>>() };
  const pictureOf = (image: DocImage, onBanner: boolean) => {
    const pictures = made[onBanner ? "banner" : "page"];
    if (!pictures.has(image.data)) pictures.set(image.data, picture(image, onBanner));
    return pictures.get(image.data)!;
  };
  const turned = async (item: LayoutItem): Promise<LayoutItem[]> => {
    switch (item.kind) {
      case "rect": {
        const line = (x1: number, x2: number, color: string, width: number): LayoutItem[] => [{ kind: "line", x1, x2, y1: item.y + item.h, y2: item.y + item.h, color, width }];
        if (item.banner) return line(item.banner.left, item.x + item.w - item.banner.right, "b0b0b0", 1);
        return item.head ? line(item.x, item.x + item.w, OUTLINE, 0.9) : [{ ...item, fill: area(item.fill) }];
      }
      case "image": {
        const image = await pictureOf(item.image, Boolean(item.onBanner));
        return image ? [{ ...item, image }] : [];
      }
      case "text": {
        const { pad, above, below } = BOXED;
        const text = { ...item, color: ink(item.color) };
        if (!item.boxed) return [text];
        const outline: BoxItem = { kind: "box", x: item.x, y: item.y - item.size * above, w: item.width + 2 * pad, h: item.size * (above + below), r: 2, fill: "ffffff", color: INK, width: 0.9 };
        return [outline, { ...text, x: item.x + pad, color: INK }];
      }
      case "box": return [box(item)];
      case "line": return [{ ...item, color: stroke(item.color) }];
      case "arrow":
      case "dot":
      case "icon":
      default: return [{ ...item, color: ink(item.color) }];
    }
  };
  // The lines of the bands and heads that lost their fill are over the lighter ones
  // of the rows under them.
  const over = (item: LayoutItem) => item.kind === "rect" && Boolean(item.banner || item.head);
  const pages = await Promise.all(layout.pages.map(async (page) => ({
    ...page, items: (await Promise.all([...page.items.filter((item) => !over(item)), ...page.items.filter(over)].map(turned))).flat(),
  })));
  return { ...layout, pages, gray: true };
}

// Turns the pixels of a picture gray (red, green, blue and alpha, in place). One made
// for a dark band, light on nothing, is turned over to show on white.
export function grayPixels(pixels: Uint8ClampedArray | Uint8Array, onBanner: boolean) {
  let light = 0;
  let dark = 0;
  let clear = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const value = grayOf(pixels[at], pixels[at + 1], pixels[at + 2]);
    pixels.fill(value, at, at + 3);
    if (pixels[at + 3] < 0x80) clear += 1;
    else if (value > 0xa0) light += 1;
    else dark += 1;
  }
  if (!onBanner || light <= dark || clear < pixels.length / 4 / 20) return;
  for (let at = 0; at < pixels.length; at += 4) pixels.fill(255 - pixels[at], at, at + 3);
}
