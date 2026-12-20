import regular from "@fontsource/playfair-display/files/playfair-display-latin-400-normal.woff?url";
import italic from "@fontsource/playfair-display/files/playfair-display-latin-400-italic.woff?url";
import bold from "@fontsource/playfair-display/files/playfair-display-latin-700-normal.woff?url";
import boldItalic from "@fontsource/playfair-display/files/playfair-display-latin-700-italic.woff?url";
import type { FaceStyle } from "../../../../shared/doc-layout";
import type { FontLoader } from "../../../../shared/doc-pdf";

// Playfair Display (SIL Open Font License, from @fontsource) for the
// structured proposal: the PDF embeds these files and the preview draws with
// the same ones, so both measure text alike. Loaded only when a structured
// document is rendered.
const urls: Record<FaceStyle, string> = { regular, italic, bold, boldItalic };

const loaded = new Map<FaceStyle, Promise<Uint8Array>>();
export const browserFonts: FontLoader = (_family, style) => {
  if (!loaded.has(style))
    loaded.set(style, fetch(urls[style]).then(async (response) => {
      if (!response.ok) throw new Error("The document's font could not be loaded. Check the connection and try again.");
      return new Uint8Array(await response.arrayBuffer());
    }));
  return loaded.get(style)!;
};

// The preview's font family (its own name, so the app's fonts are untouched).
export const PREVIEW_FAMILY = "Flowbase Playfair Display";
export const previewFontFaces = (Object.entries(urls) as [FaceStyle, string][])
  .map(([style, url]) => `@font-face{font-family:"${PREVIEW_FAMILY}";src:url("${url}") format("woff");font-weight:${style.startsWith("bold") ? 700 : 400};font-style:${style.toLowerCase().includes("italic") ? "italic" : "normal"};font-display:block}`)
  .join("\n");
