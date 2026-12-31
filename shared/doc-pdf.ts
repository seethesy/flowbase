import { LineCapStyle, PDFDocument, PDFString, StandardFonts, grayscale, rgb, setCharacterSpacing, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { FALLBACK_FONT, fallbackPieces, POOR_GLYPHS, type DocImage, type DocModel, type DocPage } from "./doc-model";
import { BOX_DASH, boxPath, fallbackFace, ICON_STROKE, LETTER, layoutDocument, type Face, type FaceFamily, type FaceStyle, type Layout, type Metrics } from "./doc-layout";
import { inGray, type GrayPicture } from "./doc-gray";
import { TAG_ICON_SIZE, tagIconPaths } from "./restriction-icons";

// The PDF of a structured document, drawn from its page layout with
// real text (a text layer) in the template's font: Playfair Display is
// embedded from the app's own font files; Times and Helvetica are PDF standard
// fonts. The preview measures with the same fonts, so its pages are the PDF's.

export type FontLoader = (family: "Playfair Display", style: FaceStyle) => Promise<Uint8Array>;

const standard: Record<"Times New Roman" | "Helvetica", Record<FaceStyle, StandardFonts>> = {
  "Times New Roman": { regular: StandardFonts.TimesRoman, bold: StandardFonts.TimesRomanBold, italic: StandardFonts.TimesRomanItalic, boldItalic: StandardFonts.TimesRomanBoldItalic },
  Helvetica: { regular: StandardFonts.Helvetica, bold: StandardFonts.HelveticaBold, italic: StandardFonts.HelveticaOblique, boldItalic: StandardFonts.HelveticaBoldOblique },
};
const styles: FaceStyle[] = ["regular", "bold", "italic", "boldItalic"];

// Characters a font lacks, written as the nearest plain ones.
const fallbacks: Record<string, string> = { "➢": ">", "’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "—": "-", "·": "-", "•": "-", "…": "...", " ": " " };

export type Fonts = { faces: Record<Face, PDFFont>; metrics: Metrics };

export async function embedFonts(pdf: PDFDocument, families: Layout["fonts"], load: FontLoader): Promise<Fonts> {
  const cache = new Map<string, PDFFont>();
  const embed = async (family: DocPage["font"], style: FaceStyle) => {
    const key = `${family}/${style}`;
    if (!cache.has(key)) {
      if (family === "Playfair Display") {
        const { default: fontkit } = await import("@pdf-lib/fontkit");
        pdf.registerFontkit(fontkit);
        cache.set(key, await pdf.embedFont(await load(family, style), { subset: true }));
      } else cache.set(key, await pdf.embedFont(standard[family][style]));
    }
    return cache.get(key)!;
  };
  const faces = {} as Record<Face, PDFFont>;
  for (const family of ["body", "heading", "fallback"] as FaceFamily[])
    for (const style of styles) faces[`${family}-${style}`] = await embed(families[family], style);
  const supported = new Map<PDFFont, Set<number>>();
  const charset = (font: PDFFont) => {
    if (!supported.has(font)) supported.set(font, new Set(font.getCharacterSet()));
    return supported.get(font)!;
  };
  const clean = (text: string, face: Face) => {
    const set = charset(faces[face]);
    return Array.from(text, (char) => (set.has(char.codePointAt(0)!) ? char : (fallbacks[char] ?? (char.trim() ? "?" : " ")))).join("");
  };
  // A character the face lacks, or draws poorly, prints in the
  // fallback face when that has it.
  const fallback = (char: string, face: Face) => {
    const family = face.split("-")[0] as FaceFamily;
    if (family === "fallback") return false;
    if (POOR_GLYPHS[families[family]]?.includes(char)) return true;
    const code = char.codePointAt(0)!;
    return !charset(faces[face]).has(code) && charset(faces[fallbackFace(face)]).has(code);
  };
  const body = faces["body-regular"];
  const metrics: Metrics = {
    width: (text, face, size) => fallbackPieces(text, (char) => fallback(char, face))
      .reduce((sum, piece) => {
        const used = piece.fallback ? fallbackFace(face) : face;
        return sum + faces[used].widthOfTextAtSize(clean(piece.text, used), size);
      }, 0),
    ascent: body.heightAtSize(1, { descender: false }),
    clean,
    fallback,
  };
  return { faces, metrics };
}

const share = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;
const inColor = (hex: string) => rgb(share(hex, 0), share(hex, 2), share(hex, 4));
// Black ink alone, so a color printer mixes no color into it.
const inBlack = (hex: string) => grayscale(share(hex, 0));

async function embedImage(pdf: PDFDocument, image: DocImage, cache: Map<DocImage, PDFImage | null>) {
  if (!cache.has(image)) {
    try {
      cache.set(image, image.type === "png" ? await pdf.embedPng(image.data) : image.type === "jpg" ? await pdf.embedJpg(image.data) : null);
    } catch {
      cache.set(image, null);
    }
  }
  return cache.get(image) ?? null;
}

// Makes a box of the page (from its bottom left) open a web address.
function linkTo(pdf: PDFDocument, page: PDFPage, url: string, [left, bottom, right, top]: [number, number, number, number]) {
  page.node.addAnnot(pdf.context.register(pdf.context.obj({
    Type: "Annot", Subtype: "Link", Rect: [left, bottom, right, top], Border: [0, 0, 0],
    A: { Type: "Action", S: "URI", URI: PDFString.of(url) },
  })));
}

export async function drawLayout(pdf: PDFDocument, layout: Layout, fonts: Fonts) {
  const images = new Map<DocImage, PDFImage | null>();
  const flip = (y: number) => LETTER.height - y;
  const color = layout.gray ? inBlack : inColor;
  for (const laid of layout.pages) {
    const page = pdf.addPage([LETTER.width, LETTER.height]);
    for (const item of laid.items) {
      switch (item.kind) {
        case "text":
          if (item.spacing) page.pushOperators(setCharacterSpacing(item.spacing));
          page.drawText(fonts.metrics.clean?.(item.text, item.face) ?? item.text, { x: item.x, y: flip(item.y), size: item.size, font: fonts.faces[item.face], color: color(item.color) });
          if (item.spacing) page.pushOperators(setCharacterSpacing(0));
          if (item.link) linkTo(pdf, page, item.link, [item.x, flip(item.y) - item.size * 0.25, item.x + item.width, flip(item.y) + item.size]);
          break;
        case "rect":
          page.drawRectangle({ x: item.x, y: flip(item.y + item.h), width: item.w, height: item.h, color: color(item.fill) });
          break;
        case "line":
          page.drawLine({ start: { x: item.x1, y: flip(item.y1) }, end: { x: item.x2, y: flip(item.y2) }, thickness: item.width, color: color(item.color) });
          break;
        case "dot":
          page.drawCircle({ x: item.x, y: flip(item.y), size: item.r, color: color(item.color) });
          break;
        case "box":
          page.drawSvgPath(boxPath(item), {
            x: 0, y: LETTER.height, color: color(item.fill), ...(item.width > 0 && { borderColor: color(item.color), borderWidth: item.width }), ...(item.dashed && { borderDashArray: BOX_DASH }),
          });
          break;
        case "icon":
          for (const path of tagIconPaths[item.icon])
            page.drawSvgPath(path, {
              x: item.x, y: flip(item.y), scale: item.size / TAG_ICON_SIZE, borderColor: color(item.color), borderWidth: ICON_STROKE, borderLineCap: LineCapStyle.Round,
            });
          break;
        case "arrow": {
          const s = item.size;
          page.drawSvgPath(`M 0 ${-s / 2} L ${s} 0 L 0 ${s / 2} L ${s * 0.3} 0 Z`, { x: item.x, y: flip(item.y), color: color(item.color) });
          break;
        }
        case "image": {
          const embedded = await embedImage(pdf, item.image, images);
          if (embedded) page.drawImage(embedded, { x: item.x, y: flip(item.y + item.h), width: item.w, height: item.h, opacity: item.opacity });
          break;
        }
      }
    }
  }
}

// The model laid out with these fonts (a new PDF document holds them).
export async function prepare(model: DocModel, load: FontLoader) {
  const pdf = await PDFDocument.create();
  const fonts = await embedFonts(pdf, familiesOf(model), load);
  return { pdf, fonts, layout: layoutDocument(model, fonts.metrics) };
}
// The fonts a model is written in, and what measures text in them.
export const familiesOf = ({ page }: DocModel): Layout["fonts"] => ({ body: page?.font ?? "Times New Roman", heading: page?.headingFont ?? page?.font ?? "Times New Roman", fallback: FALLBACK_FONT });
export const metricsOf = async (families: Layout["fonts"], load: FontLoader): Promise<Metrics> => (await embedFonts(await PDFDocument.create(), families, load)).metrics;

// The model a Word file is written from. Sections side by side stand as the pages
// have them, so the file and the PDF move the same ones to the next page.
export async function forWord(model: DocModel, load: FontLoader): Promise<DocModel> {
  return model.body.some((block) => block.kind === "rows" || block.kind === "section") ? { ...model, body: (await prepare(model, load)).layout.flow } : model;
}

// `crmName` is what made the file, in its metadata; the company's name is on its
// pages. With `gray`, which turns its pictures gray, it is in black and white.
export async function renderPdf(model: DocModel, load: FontLoader, crmName: string, title = "Proposal", gray?: GrayPicture) {
  const { pdf, fonts, layout: laid } = await prepare(model, load);
  const layout = gray ? await inGray(laid, gray) : laid;
  pdf.setTitle(title);
  pdf.setCreator(crmName);
  pdf.setProducer(crmName);
  // Fixed dates, so the same input gives the same file.
  pdf.setCreationDate(new Date(0));
  pdf.setModificationDate(new Date(0));
  await drawLayout(pdf, layout, fonts);
  return { bytes: await pdf.save(), layout };
}
