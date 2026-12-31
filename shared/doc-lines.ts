import { fallbackPieces, type DocImage, type DocInline, type DocPage, type DocParagraph, type DocTag } from "./doc-model";
import type { TagIcon } from "./restriction-icons";

// A paragraph cut into lines of a width: words with the spaces after them, in the
// faces that draw them. Pure: the same paragraph, width and font metrics give the
// same lines.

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

export const PT_PER_PX = 0.75;
export const LINE = 1.3;
// A tag: the space at its ends, around its line and beside its picture (points).
export const TAG_PAD = 7;
export const TAG_RISE = 2.5;
export const TAG_GAP = 4;
// Around a plain tag, which has no outline.
const PLAIN_PAD = 5;
export const PLAIN_RISE = 1.2;
export const tagPad = (tag: { plain?: boolean }) => (tag.plain ? PLAIN_PAD : TAG_PAD);
export const headingSize = (level: number, base: number) => [20, 14, 12, 11.5, 11, 11][level - 1] ?? base;

type Style = {
  face: Face; size: number; color: string; underline: boolean; strike?: boolean; highlight?: string; boxed?: boolean; link?: string; spacing?: number;
  // The text it is part of, where in it this starts and how many of its characters it is.
  src?: string; at?: number; chars?: number;
  // A field's value, which stands for all of its characters at once.
  field?: boolean;
};
export type Segment = Style & { text: string; width: number; tag?: PlacedTag; check?: boolean };
// A tag in a line: its text in the faces that draw it, after its picture (a tag
// longer than the column goes on in another, which has none).
export type PlacedTag = { icon: TagIcon | null; fill?: string; plain?: boolean; warns?: boolean; pieces: Segment[] };
export type Line = {
  segments: Segment[]; width: number; height: number; ascent: number;
  image?: { image: DocImage; w: number; h: number };
  // Its words fill the width when the paragraph is justified: not the last line, or one ended by hand.
  full?: boolean;
};

export type LineSettings = { metrics: Metrics; settings: DocPage };

export function breakLines(block: Pick<DocParagraph, "heading" | "band" | "content">, width: number, { metrics, settings }: LineSettings): Line[] {
  const base = settings.fontSize;
  // A name in a band is as large as it says, not as a heading.
  const own = block.heading && !block.band ? headingSize(block.heading, base) : base;
  const family: FaceFamily = block.heading ? "heading" : "body";
  const lines: Line[] = [];
  let current: Segment[] = [];
  let used = 0;
  const finish = (full = false) => {
    // Trailing spaces don't count toward the width.
    while (current.length && current[current.length - 1].check === undefined && !current[current.length - 1].text.trim() && !isPlace(current[current.length - 1])) used -= current.pop()!.width;
    const last = current[current.length - 1];
    if (last && !last.tag && last.check === undefined && last.text !== last.text.trimEnd()) {
      const trimmed = last.text.trimEnd();
      const trimmedWidth = textWidth(metrics, trimmed, last);
      used -= last.width - trimmedWidth;
      current[current.length - 1] = { ...last, text: trimmed, width: trimmedWidth, ...(last.chars !== undefined && !last.field && { chars: last.chars - (last.text.length - trimmed.length) }) };
    }
    const size = current.reduce((max, segment) => Math.max(max, segment.size), own);
    // A tag's box, and the space between two rows of them.
    const rise = current.reduce((most, { tag }) => Math.max(most, tag?.fill ? (tag.plain ? PLAIN_RISE : TAG_RISE + 1.5) : 0), 0);
    const line = { height: size * LINE + 2 * rise, ascent: size * metrics.ascent + (size * (LINE - 1)) / 2 + rise };
    lines.push({ segments: mergeSegments(current), width: used, ...line, ...(full && { full }) });
    current = [];
    used = 0;
  };
  // The text in the faces that draw it.
  const piecesOf = (segment: Omit<Segment, "width">): Segment[] => {
    const fallback = metrics.fallback;
    const pieces = fallback ? fallbackPieces(segment.text, (char) => fallback(char, segment.face)) : [{ text: segment.text, fallback: false }];
    let at = segment.at ?? 0;
    return pieces.map((piece) => {
      const face = piece.fallback ? fallbackFace(segment.face) : segment.face;
      const cleaned = metrics.clean ? metrics.clean(piece.text, face) : piece.text;
      const from = at;
      at += piece.text.length;
      return { ...segment, face, text: cleaned, width: textWidth(metrics, cleaned, { ...segment, face }), ...(segment.src !== undefined && (segment.field ? { at: segment.at, chars: segment.chars } : { at: from, chars: piece.text.length })) };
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
    const ends = part.fill ? 2 * tagPad(part) : 0;
    for (let rest = part.text, icon: TagIcon | null = part.icon ?? null; rest; icon = null) {
      const beside = ends + (icon ? size + TAG_GAP : 0);
      const fits = (text: string) => beside + metrics.width(text, style.face, size) <= width;
      if (current.length && !(used + beside + metrics.width(rest, style.face, size) <= width)) finish();
      let take = rest.length;
      while (take > 1 && !fits(rest.slice(0, take))) take -= 1;
      const pieces = piecesOf({ ...style, text: rest.slice(0, take) });
      push({ ...style, text: rest.slice(0, take), width: beside + pieces.reduce((sum, piece) => sum + piece.width, 0), tag: { icon, fill: part.fill, ...(part.plain && { plain: true }), ...(part.warns && { warns: true }), pieces } });
      rest = rest.slice(take);
    }
  };
  const run = (part: Extract<DocInline, { kind: "text" }>) => {
    const size = part.size ?? own;
    const face = faceOf(family, part.bold ?? (block.heading ? block.heading <= 2 : false), part.italic);
    const style: Style = {
      face, size, color: part.color ?? settings.color ?? "000000", underline: Boolean(part.underline), highlight: part.highlight,
      ...(part.strike && { strike: true }), ...(part.boxed && { boxed: true }), ...(part.link && { link: part.link }), ...(part.spacing && { spacing: part.spacing }), ...(part.src !== undefined && { src: part.src }),
      ...(part.field !== undefined && { field: true, chars: part.field }),
    };
    if (!part.text && part.src !== undefined) return push({ ...style, text: "", width: 0, at: part.at ?? 0, chars: part.field ?? 0 });
    // Words with the spaces after them, so a line breaks between words.
    let at = part.at ?? 0;
    for (const word of part.text.match(/\S+\s*|\s+/g) ?? []) {
      const from = at;
      if (part.field === undefined) at += word.length;
      const wordWidth = textWidth(metrics, word.trimEnd(), style);
      if (used + wordWidth > width && current.some((segment) => segment.check !== undefined || segment.text.trim())) finish(true);
      if (!current.length && !word.trim()) continue;
      if (wordWidth > width) {
        // A word longer than the line is cut where it must.
        let rest = word;
        while (rest) {
          let take = rest.length;
          while (take > 1 && used + textWidth(metrics, rest.slice(0, take), style) > width) take--;
          add({ ...style, text: rest.slice(0, take), at: part.field === undefined ? from + word.length - rest.length : from });
          rest = rest.slice(take);
          if (rest) finish();
        }
        continue;
      }
      add({ ...style, text: word, at: from });
    }
  };
  for (const part of block.content) {
    if (part.kind === "lineBreak") finish();
    else if (part.kind === "tag") tag(part);
    else if (part.kind === "check") push({ face: faceOf(family), size: base, color: settings.color ?? "000000", underline: false, text: "", width: base, check: part.on });
    else if (part.kind === "image") {
      if (current.length) finish();
      const scale = Math.min(1, width / (part.width * PT_PER_PX));
      const w = part.width * PT_PER_PX * scale;
      const h = part.height * PT_PER_PX * scale;
      lines.push({ segments: [], width: w, height: h + 4, ascent: h, image: { image: part, w, h } });
    } else run(part);
  }
  if (current.length || !lines.length) finish();
  return lines;
}

const textWidth = (metrics: Metrics, text: string, { face, size, spacing }: Pick<Style, "face" | "size" | "spacing">) =>
  metrics.width(text, face, size) + (spacing ? spacing * Array.from(text).length : 0);

// A place for the cursor with no text of its own (an empty line).
const isPlace = (segment: Segment) => segment.src !== undefined && segment.text === "";

const sameStyle = (a: Segment, b: Segment) =>
  a.face === b.face && a.size === b.size && a.color === b.color && a.underline === b.underline && Boolean(a.strike) === Boolean(b.strike) && a.highlight === b.highlight && a.boxed === b.boxed
  && a.link === b.link && a.spacing === b.spacing && a.src === b.src && Boolean(a.field) === Boolean(b.field) && (a.src === undefined || (a.field ? a.at === b.at : (a.at ?? 0) + (a.chars ?? 0) === b.at));
// Neighbouring words in the same style become one text run.
function mergeSegments(segments: Segment[]) {
  const merged: Segment[] = [];
  for (const segment of segments) {
    const last = merged[merged.length - 1];
    if (last && !last.tag && !segment.tag && last.check === undefined && segment.check === undefined && sameStyle(last, segment))
      merged[merged.length - 1] = { ...last, text: last.text + segment.text, width: last.width + segment.width, ...(last.chars !== undefined && !last.field && { chars: last.chars + (segment.chars ?? 0) }) };
    else merged.push(segment);
  }
  return merged;
}
