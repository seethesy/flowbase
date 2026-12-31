import { contrastRatio, MIN_CONTRAST } from "./contrast";
import type { RichDoc, RichNode, TemplateBlock, TemplateContent, TemplateStyle } from "./document-template";
import { insertPictures, MAX_INDENT, type DocumentLayout } from "./section-layout";

// What a rich text may hold: the blocks and the styles the document editors offer,
// each with the values they can have. Anything else someone pastes or sends is
// dropped and its words are kept, so what is saved is what prints.

const HEX = /^#[0-9a-f]{6}$/i;
const PICTURE = /^data:image\/(png|jpe?g|gif|bmp);base64,/i;
// A picture kept in Documents, named by its attachment.
const ATTACHED = /^attachment:([0-9a-f-]{36})$/i;
export const attachedSrc = (attachmentId: string) => `attachment:${attachmentId}`;
export const attachmentOf = (src: unknown) => ATTACHED.exec(String(src ?? ""))?.[1] ?? null;

export const FONT_SIZES = { min: 5, max: 72 } as const;
// "13pt" or "16px", in points.
export function pointsOf(size: unknown): number | null {
  const match = /^(\d{1,3}(?:\.\d{1,2})?)(pt|px)$/.exec(String(size ?? "").trim());
  const points = match ? (match[2] === "px" ? Math.round(Number(match[1]) * 0.75 * 2) / 2 : Number(match[1])) : null;
  return points !== null && points >= FONT_SIZES.min && points <= FONT_SIZES.max ? points : null;
}

type Attrs = Record<string, unknown>;
type Rule = (value: unknown) => unknown;
const oneOf = (...values: string[]): Rule => (value) => (values.includes(value as string) ? value : undefined);
const whole = (min: number, max: number): Rule => (value) => (Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? value : undefined);
const color: Rule = (value) => (HEX.test(String(value)) ? value : undefined);
const words = (max: number): Rule => (value) => (typeof value === "string" && value.length <= max ? value : undefined);
const widths: Rule = (value) => (Array.isArray(value) && value.length <= 20 && value.every((one) => typeof one === "number" && one > 0 && one <= 10_000) ? value : undefined);
// The size of a picture in the text, in pixels.
const pixels: Rule = (value) => (typeof value === "number" && value > 0 && value <= 4000 ? value : undefined);

const line: Record<string, Rule> = {
  textAlign: oneOf("left", "center", "right", "justify", "start"), indent: whole(0, MAX_INDENT), look: oneOf("heading", "subheading", "small"), pageBefore: words(60),
};
const cell: Record<string, Rule> = { colspan: whole(1, 20), rowspan: whole(1, 200), colwidth: widths };
// The blocks and what each may say of itself.
const blocks: Record<string, Record<string, Rule>> = {
  paragraph: line, heading: { ...line, level: whole(1, 6) }, bulletList: {}, orderedList: { start: whole(1, 9999) }, listItem: {},
  table: { borders: (value) => (typeof value === "boolean" ? value : undefined) }, tableRow: { pageBefore: words(60) }, tableHeader: cell, tableCell: cell,
  pageBreak: {}, horizontalRule: {},
};
const inlines: Record<string, Record<string, Rule>> = {
  text: {}, hardBreak: {},
  image: { src: (value) => (typeof value === "string" && (PICTURE.test(value) || ATTACHED.test(value)) ? value : undefined), alt: words(500), title: words(500), width: pixels, height: pixels },
};
const marks: Record<string, Record<string, Rule>> = {
  bold: {}, italic: {}, underline: {}, strike: {},
  textStyle: { fontSize: (value) => (pointsOf(value) === null ? undefined : value), color, backgroundColor: color },
};
// The blocks that hold other blocks, and the ones each may be in.
const holders = new Set(["bulletList", "orderedList", "listItem", "table", "tableRow", "tableHeader", "tableCell"]);

function cleanAttrs(attrs: Attrs | undefined, rules: Record<string, Rule>): { attrs?: Attrs } {
  const kept = Object.entries(attrs ?? {}).flatMap(([key, value]) => {
    const known = rules[key]?.(value);
    return known === undefined ? [] : [[key, known] as const];
  });
  return kept.length ? { attrs: Object.fromEntries(kept) } : {};
}
const isInline = (node: RichNode) => node.type in inlines;
const holdsInline = (node: RichNode) => (node.content ?? []).some(isInline);

function cleanInline(nodes: readonly RichNode[]): RichNode[] {
  return nodes.flatMap((node): RichNode[] => {
    if (!isInline(node)) return cleanInline(node.content ?? []);
    if (node.type === "text") {
      if (!node.text) return [];
      const kept = (node.marks ?? []).flatMap((mark) => {
        const rules = marks[mark.type];
        if (!rules) return [];
        const { attrs } = cleanAttrs(mark.attrs, rules);
        return mark.type === "textStyle" && !attrs ? [] : [{ type: mark.type, ...(attrs && { attrs }) }];
      });
      return [{ type: "text", text: node.text, ...(kept.length && { marks: kept }) }];
    }
    const { attrs } = cleanAttrs(node.attrs, inlines[node.type]);
    return node.type === "image" && !attrs?.src ? [] : [{ type: node.type, ...(attrs && { attrs }) }];
  });
}

function cleanBlocks(nodes: readonly RichNode[]): RichNode[] {
  return nodes.flatMap((node): RichNode[] => {
    // Words outside a paragraph get one.
    if (isInline(node)) { const content = cleanInline([node]); return content.length ? [{ type: "paragraph", content }] : []; }
    const rules = blocks[node.type];
    if (!rules) return holdsInline(node) ? [{ type: "paragraph", content: cleanInline(node.content ?? []) }] : cleanBlocks(node.content ?? []);
    const attrs = cleanAttrs(node.attrs, rules);
    if (node.type === "pageBreak" || node.type === "horizontalRule") return [{ type: node.type }];
    const content = node.content && (holders.has(node.type) ? cleanBlocks(node.content) : cleanInline(node.content));
    return [{ type: node.type, ...attrs, ...(content && { content }) }];
  });
}
export const cleanRich = <D extends { type: "doc"; content: RichNode[] }>(doc: D): D => ({ ...doc, type: "doc", content: cleanBlocks(doc.content) });

// The pictures in a rich text that are kept in Documents.
export const attachedPictures = (doc: RichDoc): string[] => {
  const of = (node: RichNode): string[] => (node.type === "image" ? [attachmentOf(node.attrs?.src) ?? ""].filter(Boolean) : (node.content ?? []).flatMap(of));
  return doc.content.flatMap(of);
};

// Every picture someone put between a document's lines or in its texts, its template's included.
export const placedPictures = (content: Pick<TemplateContent, "blocks" | "layout">, document?: { layout: DocumentLayout | null; customSections: readonly { content: RichDoc }[] }): string[] => [
  ...insertPictures(document?.layout ?? content.layout),
  ...(document?.customSections ?? []).flatMap((section) => attachedPictures(section.content)),
  ...(content.blocks as readonly TemplateBlock[]).flatMap((block) => (block.kind === "locked" ? attachedPictures(block.content) : [])),
];

// --- Colors ---------------------------------------------------------------------------

export type NamedColor = { name: string; hex: string };
const WHITE = "#ffffff";
const INK = "#202c27";
// Colors that can be read on white paper, and light ones that text can be read on.
const TEXT_COLORS: NamedColor[] = [
  { name: "Black", hex: "#1f1f1f" }, { name: "Gray", hex: "#5b6470" }, { name: "Red", hex: "#b42318" }, { name: "Orange", hex: "#a84b00" },
  { name: "Green", hex: "#1f6b43" }, { name: "Blue", hex: "#1f4e9c" }, { name: "Purple", hex: "#6b3fa0" },
];
const HIGHLIGHTS: NamedColor[] = [
  { name: "Yellow", hex: "#fff2a8" }, { name: "Green", hex: "#d5f0d9" }, { name: "Blue", hex: "#d6e6fb" }, { name: "Pink", hex: "#fbd9e5" },
  { name: "Orange", hex: "#ffe0c2" }, { name: "Gray", hex: "#e6e9ec" },
];
const palette = ({ accent, highlight, categoryFill, totalFill, colors }: TemplateStyle): NamedColor[] => (colors
  ? [{ name: "Template Text", hex: accent }, { name: "Template Band", hex: colors.header }, { name: "Template Heading", hex: colors.heading }, { name: "Template Tint", hex: colors.tint }, { name: "Template Alert", hex: colors.alert }]
  : [{ name: "Template Text", hex: accent }, { name: "Template Highlight", hex: highlight }, { name: "Template Category", hex: categoryFill }, { name: "Template Total", hex: totalFill }]);
const apart = (all: NamedColor[]) => {
  const seen = new Set<string>();
  return all.map((one) => ({ ...one, hex: one.hex.toLowerCase() })).filter(({ hex }) => !seen.has(hex) && seen.add(hex));
};
export const textColorsOf = (style: TemplateStyle) => apart([...palette(style).filter(({ hex }) => contrastRatio(hex, WHITE) >= MIN_CONTRAST), ...TEXT_COLORS]);
export const highlightsOf = (style: TemplateStyle) => apart([...palette(style).filter(({ hex }) => hex.toLowerCase() !== WHITE && contrastRatio(INK, hex) >= 7), ...HIGHLIGHTS]);
