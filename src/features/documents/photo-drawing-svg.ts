import { exportToSvg, getCommonBounds, restoreElements } from "@excalidraw/excalidraw";
import type { Mark } from "../../../shared/photo-markup";
import { labelPlates, PLATE_RADIUS } from "./photo-labels";
import type { Size } from "./photo-zoom";

// A photo's saved markup as an image of the photo's shape, transparent where
// nothing is drawn. Loaded only for a photo with markup (photo-viewer.tsx), since
// it brings the drawing library along.

const SVG = "http://www.w3.org/2000/svg";
// Room around the marks for the width of their strokes.
const PADDING = 40;

const element = (name: string, attributes: Record<string, string | number>) => {
  const made = document.createElementNS(SVG, name);
  for (const [attribute, value] of Object.entries(attributes)) made.setAttribute(attribute, String(value));
  return made;
};

// `size` is the drawing's, `pixels` how large the image says it is (the photo's own
// size, so it stays sharp where it is drawn into a copy of the photo).
export async function markupImage(marks: readonly Mark[], size: Size, pixels: Size): Promise<string> {
  const elements = restoreElements(marks as never, null);
  const drawn = await exportToSvg({
    elements,
    appState: { exportBackground: false, viewBackgroundColor: "transparent" },
    files: null,
    exportPadding: PADDING,
    // Labels use a font of the device, so none is fetched.
    skipInliningFonts: true,
  });
  const [left, top] = getCommonBounds(elements);
  drawn.setAttribute("x", String(left - PADDING));
  drawn.setAttribute("y", String(top - PADDING));
  const image = element("svg", { xmlns: SVG, viewBox: `0 0 ${size.width} ${size.height}`, width: pixels.width, height: pixels.height, preserveAspectRatio: "none" });
  for (const { x, y, width, height, angle, fill } of labelPlates(marks))
    image.append(element("rect", {
      x, y, width, height, fill, rx: PLATE_RADIUS,
      transform: `rotate(${(angle * 180) / Math.PI} ${x + width / 2} ${y + height / 2})`,
    }));
  image.append(drawn);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(image))}`;
}
