import { z } from "zod";
import type { BlockStyle } from "./layout";

// Only type imports from ./layout, which imports this file's schema: the
// options below are the same as its style schema's.
const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a color such as #327459.").transform((value) => value.toLowerCase());
const cardPresetOptions = ["soft", "outline", "stripe", "oreo"] as const;
const buttonShapeOptions = ["rounded", "pill", "square"] as const;
const buttonVariantOptions = ["filled", "outlined", "text"] as const;
const textSizeOptions = ["small", "normal", "large"] as const;
const textAlignOptions = ["left", "center", "right"] as const;
const TEXT_PX = { min: 8, max: 96 } as const;
const LINE_HEIGHT = { min: 0.8, max: 3 } as const;

// Page defaults: one set of defaults for everything on a page, set
// from the editor's top bar. Each page may keep its own set in its layout
// document (LayoutDoc `defaults`, version 8); every page starts from the app
// defaults, stored with the Admin's saved colors (app.palette).
// A value missing from the page's set comes from the app's; missing from
// both, the page looks as its stylesheet draws it. What resolves a look,
// first set wins: the element's own style, its organizer's own look, the
// page's defaults, the app defaults.
//
// The Page title size is the app's only: every page header stays the same,
// so a page's own set never carries it (pageDefaultsProblems refuses it).

export const spacingSteps = ["tight", "normal", "roomy"] as const;
export type SpacingStep = (typeof spacingSteps)[number];
export const spacingStepNames: Record<SpacingStep, string> = { tight: "Tight", normal: "Normal", roomy: "Roomy" };
// Between organizers: the page grid's gap; inside organizers: their padding.
export const betweenPx: Record<SpacingStep, number> = { tight: 6, normal: 12, roomy: 20 };
export const insidePx: Record<SpacingStep, number> = { tight: 8, normal: 14, roomy: 24 };
export const cornerOptions = [0, 6, 10, 16] as const;

// The kinds of text a page's defaults size, and their sizes before any are set.
export const defaultTextKinds = ["pageTitle", "organizerTitle", "body", "label", "table"] as const;
export type DefaultTextKind = (typeof defaultTextKinds)[number];
export const defaultTextNames: Record<DefaultTextKind, string> = {
  pageTitle: "Page Title",
  organizerTitle: "Organizer Titles",
  body: "Body text",
  label: "Field Labels",
  table: "Table Text",
};
export const BASE_TEXT_PX: Record<DefaultTextKind, number> = { pageTitle: 24, organizerTitle: 13, body: 13, label: 10.5, table: 12 };
// S / M / L for each kind, M being its base size.
export const DEFAULT_TEXT_SIZES: Record<DefaultTextKind, Record<(typeof textSizeOptions)[number], number>> = {
  pageTitle: { small: 20, normal: 24, large: 30 },
  organizerTitle: { small: 12, normal: 13, large: 16 },
  body: { small: 12, normal: 13, large: 15 },
  label: { small: 9.5, normal: 10.5, large: 12 },
  table: { small: 11, normal: 12, large: 14 },
};

// A kind of text's exact look (the Advanced section, moved here from the
// element Style tab): size in px (halves allowed), bold, italic,
// underline, strikethrough, line height, letter case, align and highlight.
const textPx = z.number().finite().min(TEXT_PX.min).max(TEXT_PX.max).refine((value) => Number.isInteger(value * 2), "Use whole or half px.");
export const defaultTextSchema = z
  .object({
    px: textPx.optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    lineHeight: z.number().finite().min(LINE_HEIGHT.min).max(LINE_HEIGHT.max).optional(),
    upper: z.boolean().optional(),
    align: z.enum(textAlignOptions).optional(),
    highlight: hexColorSchema.optional(),
  })
  .strict();
export type DefaultText = z.infer<typeof defaultTextSchema>;

export const pageDefaultsSchema = z
  .object({
    // Organizer look: the four presets.
    preset: z.enum(cardPresetOptions).optional(),
    // Colors.
    accent: hexColorSchema.optional(),
    titleColor: hexColorSchema.optional(),
    text: hexColorSchema.optional(),
    labelColor: hexColorSchema.optional(),
    // Spacing and corners.
    between: z.enum(spacingSteps).optional(),
    inside: z.enum(spacingSteps).optional(),
    corners: z.union(cornerOptions.map((value) => z.literal(value)) as unknown as [z.ZodLiteral<0>, z.ZodLiteral<6>, ...z.ZodLiteral<number>[]]).optional(),
    // Text: each kind's look (its size is `px`).
    texts: z.object(Object.fromEntries(defaultTextKinds.map((kind) => [kind, defaultTextSchema.optional()])) as Record<DefaultTextKind, z.ZodOptional<typeof defaultTextSchema>>).strict().optional(),
    // Field labels: small caps (the default) or plain.
    labels: z.enum(["caps", "plain"]).optional(),
    // Tables.
    tableHeader: hexColorSchema.optional(),
    tableStripes: z.boolean().optional(),
    tableRows: z.enum(["compact", "normal"]).optional(),
    // Buttons.
    buttonShape: z.enum(buttonShapeOptions).optional(),
    buttonSize: z.enum(textSizeOptions).optional(),
    buttonVariant: z.enum(buttonVariantOptions).optional(),
  })
  .strict();
export type PageDefaults = z.infer<typeof pageDefaultsSchema>;

// Why a page's own set can't be saved: the header's size is the app's only.
export function pageDefaultsProblems(defaults: PageDefaults | undefined): string[] {
  return defaults?.texts?.pageTitle?.px !== undefined ? ["The Page Title size is set for all pages, in the app defaults."] : [];
}

// A set with nothing in it is no set.
export function cleanDefaults(defaults: PageDefaults | undefined): PageDefaults | undefined {
  if (!defaults) return undefined;
  const texts = Object.fromEntries(
    Object.entries(defaults.texts ?? {}).flatMap(([kind, look]) => {
      const kept = Object.fromEntries(Object.entries(look ?? {}).filter(([, value]) => value !== undefined && value !== false));
      return Object.keys(kept).length ? [[kind, kept]] : [];
    }),
  );
  const next = Object.fromEntries(
    Object.entries({ ...defaults, texts: Object.keys(texts).length ? texts : undefined }).filter(([, value]) => value !== undefined),
  ) as PageDefaults;
  return Object.keys(next).length ? next : undefined;
}

// The page's set over the app's: what the page draws with. The Page title's
// size always comes from the app.
export function resolveDefaults(page: PageDefaults | undefined, app: PageDefaults | undefined): PageDefaults {
  const texts: NonNullable<PageDefaults["texts"]> = {};
  for (const kind of defaultTextKinds) {
    const look = { ...app?.texts?.[kind], ...page?.texts?.[kind] };
    if (kind === "pageTitle") {
      if (app?.texts?.pageTitle?.px !== undefined) look.px = app.texts.pageTitle.px;
      else delete look.px;
    }
    if (Object.keys(look).length) texts[kind] = look;
  }
  return cleanDefaults({ ...app, ...page, texts }) ?? {};
}

// ---- Organizers' look ------------------------------------------------------------

// The style keys that make an organizer's look its own: one with any of them
// keeps it when the page's look changes.
export const lookKeys = [
  "preset",
  "accent",
  "titleColor",
  "background",
  "border",
  "borderWidth",
  "borderStyle",
  "radius",
  "radiusPx",
  "shadow",
  "tableHeader",
  "tableStripes",
] as const satisfies readonly (keyof BlockStyle)[];
export const ownsLook = (style: BlockStyle | undefined) => lookKeys.some((key) => style?.[key] !== undefined);
// The style At a glance keeps: it sits straight on the page, so no card look,
// title color or padding reaches it.
export function glanceStyle(style: BlockStyle | undefined): BlockStyle | undefined {
  if (!style) return style;
  const none = new Set<string>([...lookKeys, "padding", "paddingPx"]);
  return Object.fromEntries(Object.entries(style).filter(([key]) => !none.has(key))) as BlockStyle;
}
const buttonKeys = ["buttonShape", "buttonSize", "buttonVariant", "buttonFill", "buttonText", "buttonBorder"] as const satisfies readonly (keyof BlockStyle)[];

// An organizer's style as the page draws it: its own values, and the page's
// defaults for what it leaves unset. An organizer with a look of its own
// keeps that look whole; spacing, text color and buttons fill in one by one.
export function organizerStyle(style: BlockStyle | undefined, defaults: PageDefaults): BlockStyle | undefined {
  if (!Object.keys(defaults).length) return style;
  const next: BlockStyle = { ...style };
  if (!ownsLook(style)) {
    if (defaults.preset) next.preset = defaults.preset;
    if (defaults.accent) next.accent = defaults.accent;
    if (defaults.titleColor) next.titleColor = defaults.titleColor;
    if (defaults.corners !== undefined) next.radiusPx = defaults.corners;
    if (defaults.tableHeader) next.tableHeader = defaults.tableHeader;
    if (defaults.tableStripes) next.tableStripes = true;
    // An accent alone draws as the default Soft look in it, not as a stripe.
    if (next.accent && !next.preset) next.preset = "soft";
  }
  if (defaults.inside && next.padding === undefined && next.paddingPx === undefined) next.paddingPx = evenPx(insidePx[defaults.inside]);
  if (defaults.text && next.text === undefined) next.text = defaults.text;
  if (!buttonKeys.some((key) => style?.[key] !== undefined)) {
    if (defaults.buttonShape) next.buttonShape = defaults.buttonShape;
    if (defaults.buttonSize) next.buttonSize = defaults.buttonSize;
    if (defaults.buttonVariant) next.buttonVariant = defaults.buttonVariant;
  }
  return Object.keys(next).length ? next : undefined;
}
const evenPx = (px: number) => ({ top: px, right: px, bottom: px, left: px });

// "Reset them to the page defaults": an organizer's style without its own look.
export function withoutOwnLook(style: BlockStyle | undefined): BlockStyle | undefined {
  if (!style) return undefined;
  const next = Object.fromEntries(Object.entries(style).filter(([key]) => !(lookKeys as readonly string[]).includes(key))) as BlockStyle;
  return Object.keys(next).length ? next : undefined;
}

// ---- Text ------------------------------------------------------------------------

// Where each kind of text is on a page (selectors inside the page grid), and
// the page header's title. Kept low in specificity (:where) so an element's
// own look (element own > page defaults) still wins.
const textTargets: Record<Exclude<DefaultTextKind, "pageTitle">, string> = {
  organizerTitle: ":is(.panel, .layout-card) > .section-heading :is(h2, h3)",
  body: ":is(.layout-box-text, .layout-box-note, .layout-box-input, .layout-text-input--text, .layout-box--text p, .panel p)",
  // Every field label on the page (field boxes, Edit mode, forms, key-value lists).
  label: ":is(.layout-box > small, .layout-box-input > small, .form-field > span, dl > dt, dl > div > dt, .field-label)",
  // Every table on the page, its cells (the header keeps its own size).
  table: "td",
};
const declarations = (look: DefaultText | undefined, color?: string) => {
  const out: string[] = [];
  if (!look && !color) return out;
  if (look?.px !== undefined) out.push(`font-size: ${look.px}px`);
  if (look?.bold) out.push("font-weight: 700");
  if (look?.italic) out.push("font-style: italic");
  const lines = [look?.underline && "underline", look?.strike && "line-through"].filter(Boolean);
  if (lines.length) out.push(`text-decoration: ${lines.join(" ")}`);
  if (look?.lineHeight) out.push(`line-height: ${look.lineHeight}`);
  if (look?.upper) out.push("text-transform: uppercase");
  if (look?.align) out.push(`text-align: ${look.align}`);
  if (look?.highlight) out.push(`background: ${look.highlight}`);
  if (color) out.push(`color: ${color}`);
  return out;
};
const safeKey = (key: string) => key.replace(/[^a-z0-9._-]/gi, "");

// The CSS one page's defaults add, scoped to its grid ([data-page-defaults]).
// Empty when the set has no text, label or table defaults.
export function pageDefaultsCss(pageKey: string, defaults: PageDefaults): string {
  const scope = `:where(.page-grid[data-page-defaults="${safeKey(pageKey)}"])`;
  const rules: string[] = [];
  for (const kind of ["organizerTitle", "body", "label", "table"] as const) {
    const look = declarations(defaults.texts?.[kind], kind === "label" ? defaults.labelColor : undefined);
    if (kind === "label" && defaults.labels === "plain") look.push("text-transform: none", "letter-spacing: normal", "font-variant: normal");
    if (kind === "label" && defaults.labels === "caps") look.push("text-transform: uppercase", "letter-spacing: 0.6px");
    if (look.length) rules.push(`${scope} ${textTargets[kind]} { ${look.join("; ")}; }`);
  }
  if (defaults.tableRows === "compact") rules.push(`${scope} :is(td, th) { padding-top: 4px; padding-bottom: 4px; }`);
  return rules.join("\n");
}
// The page heading's title, from the app defaults only (every header the same).
export function pageTitleCss(app: PageDefaults | undefined): string {
  const look = declarations(app?.texts?.pageTitle);
  return look.length ? `:where(.page-heading) h1 { ${look.join("; ")}; }` : "";
}
