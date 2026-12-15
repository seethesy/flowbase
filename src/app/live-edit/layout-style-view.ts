import type { CSSProperties } from "react";
import type { BlockStyle, Sides } from "../../../shared/layout";
import { darker } from "../../../shared/contrast";
import { DARK_SURFACE, darkAccent, darkBand, darkFill, darkText, darkWordsOn } from "../../../shared/dark-colors";
import { buttonRadius, buttonSizePx, readableText } from "../../../shared/card-presets";
import { textLook, type TextKind } from "../../../shared/text-style";

// Four sides as a CSS shorthand. Padding and margin never outgrow a phone
// screen: each side is at most 8% of the viewport width.
const sides = (value: Sides, phoneCap: boolean) =>
  [value.top, value.right, value.bottom, value.left].map((px) => (phoneCap && px > 0 ? `min(${px}px, 8vw)` : `${px}px`)).join(" ");

// CSS custom properties for a styled block or box. `text`: the kind of text
// the element is, so its S/M/L and Advanced look apply.
export function styleVars(style: BlockStyle | undefined, text?: TextKind): CSSProperties | undefined {
  if (!style) return undefined;
  const vars = {
    ...(text ? textLook(text, style).vars : {}),
    ...(style.text ? { "--layout-text": style.text } : {}),
    ...(style.background ? { "--layout-bg": style.background } : {}),
    ...(style.border && style.border !== "none" ? { "--layout-border": style.border } : {}),
    ...(style.accent ? { "--layout-accent": style.accent } : {}),
    // Custom px spacing.
    ...(style.paddingPx ? { "--layout-pad": sides(style.paddingPx, true) } : {}),
    ...(style.margin ? { "--layout-margin": sides(style.margin, true) } : {}),
    ...(style.borderWidth ? { "--layout-border-width": sides(style.borderWidth, false) } : {}),
    ...(style.borderStyle ? { "--layout-border-style": style.borderStyle } : {}),
    ...(style.radiusPx !== undefined ? { "--layout-radius": `${style.radiusPx}px` } : {}),
    // The inner edges of a title band follow the card's padding.
    ...(style.preset === "oreo" ? padEdges(style) : {}),
    ...(style.titleColor ? { "--layout-title": style.titleColor } : {}),
    ...(style.tableHeader ? { "--layout-table-header": style.tableHeader, "--layout-table-header-text": readableText(style.tableHeader) } : {}),
    ...buttonVars(style),
  };
  Object.assign(vars, darkVars(style, vars));
  return Object.keys(vars).length ? (vars as CSSProperties) : undefined;
}

const isHex = (value: string | undefined): value is string => Boolean(value && /^#[0-9a-f]{6}$/i.test(value));

// Dark mode: the Dark twin of each colour the Admin picked, named
// <variable>-dark. globals.css swaps each in while Dark is on; Light and paper
// use the colours as picked.
function darkVars(style: BlockStyle, vars: Record<string, string | undefined>): Record<string, string> {
  const dark: Record<string, string> = {};
  const bg = style.background ? darkFill(style.background) : undefined;
  const page = bg ?? DARK_SURFACE;
  if (bg) dark["--layout-bg-dark"] = bg;
  if (style.text) dark["--layout-text-dark"] = darkText(style.text, page);
  if (isHex(style.border)) dark["--layout-border-dark"] = darkAccent(style.border);
  const accent = style.accent ? darkBand(style.accent) : undefined;
  if (accent && style.accent) Object.assign(dark, { "--layout-accent-dark": accent, "--layout-accent-text-dark": darkWordsOn(accent) });
  // An Oreo title sits on the band; any other title on the card.
  if (style.titleColor) dark["--layout-title-dark"] = darkText(style.titleColor, style.preset === "oreo" && accent ? accent : page);
  if (style.tableHeader) {
    const header = darkFill(style.tableHeader);
    Object.assign(dark, { "--layout-table-header-dark": header, "--layout-table-header-text-dark": darkWordsOn(header) });
  }
  if (isHex(vars["--font-highlight"])) dark["--font-highlight-dark"] = darkFill(vars["--font-highlight"]);
  if (style.buttonFill) dark["--button-color-dark"] = darkText(style.buttonFill, page);
  const fill = vars["--button-fill"];
  if (isHex(fill)) {
    const darkButton = darkFill(fill);
    Object.assign(dark, { "--button-fill-dark": darkButton, "--button-fill-hover-dark": darker(darkButton), "--button-text-dark": darkWordsOn(darkButton, style.buttonText) });
  } else if (isHex(vars["--button-text"])) dark["--button-text-dark"] = darkText(vars["--button-text"], page);
  if (isHex(vars["--button-border"])) dark["--button-border-dark"] = darkAccent(vars["--button-border"]);
  return dark;
}
// The card's padding per edge, so an Oreo title band reaches the edges.
function padEdges(style: BlockStyle) {
  const px = style.paddingPx ?? (style.padding ? { compact: 8, normal: 16, roomy: 28 }[style.padding] : undefined);
  if (px === undefined) return {};
  const side = (value: number) => `min(${value}px, 8vw)`;
  const edges = typeof px === "number" ? { top: px, right: px, left: px } : px;
  return { "--layout-pad-top": side(edges.top), "--layout-pad-right": side(edges.right), "--layout-pad-left": side(edges.left) };
}

// A button's look (colors; shape, size and style). On an
// organizer these are the defaults for the buttons inside it; a button's own
// values win, since the nearest custom property does. Filled: the color is the
// fill and the words get a readable color unless set; Outlined: the color is
// the border and words; Text: the words only. Hover on a fill is about 10% darker.
const ownColor = "var(--button-color, var(--primary))";
function buttonVars(style: BlockStyle): Record<string, string> {
  const fill = style.buttonFill;
  const vars: Record<string, string> = {};
  if (fill) vars["--button-color"] = fill;
  const variant = style.buttonVariant ?? (fill ? "filled" : undefined);
  if (variant === "filled" && fill) {
    Object.assign(vars, { "--button-fill": fill, "--button-fill-hover": darker(fill), "--button-text": style.buttonText ?? readableText(fill) });
    if (style.buttonBorder) vars["--button-border"] = style.buttonBorder;
    else if (style.buttonVariant) vars["--button-border"] = fill;
  } else if (variant === "outlined" || variant === "text") {
    const color = fill ?? ownColor;
    Object.assign(vars, {
      "--button-fill": "transparent",
      "--button-fill-hover": `color-mix(in srgb, ${color} 10%, transparent)`,
      "--button-text": style.buttonText ?? color,
      "--button-border": variant === "text" ? "transparent" : (style.buttonBorder ?? color),
    });
  } else {
    if (style.buttonText) vars["--button-text"] = style.buttonText;
    if (style.buttonBorder) vars["--button-border"] = style.buttonBorder;
  }
  if (style.buttonShape) vars["--button-radius"] = buttonRadius[style.buttonShape];
  if (style.buttonSize) {
    const size = buttonSizePx[style.buttonSize];
    Object.assign(vars, { "--button-h": `${size.height}px`, "--button-pad-x": `${size.padX}px`, "--button-font": `${size.font}px` });
  }
  return vars;
}
const unfilled = (style: BlockStyle | undefined) => style?.buttonVariant === "outlined" || style?.buttonVariant === "text";

// A custom border is drawn from its widths, style and color.
const customBorder = (style: BlockStyle | undefined) => Boolean(style?.borderWidth || style?.borderStyle);
export const styleClass = (style: BlockStyle | undefined, text?: TextKind) =>
  [
    ...(text ? textLook(text, style).classes : []),
    style?.text && "layout-styled-text",
    style?.background && "layout-styled-bg",
    customBorder(style)
      ? "layout-custom-border"
      : style?.border === "none" ? "layout-border-none" : style?.border && "layout-styled-border",
    style?.radiusPx !== undefined ? "layout-custom-radius" : style?.radius && `layout-radius-${style.radius}`,
    style?.paddingPx ? "layout-custom-padding" : style?.padding && `layout-padding-${style.padding}`,
    style?.margin && "layout-custom-margin",
    style?.titleHidden && "layout-title-hidden",
    // A text's S/M/L is its own size; a card's is its title's.
    !text && style?.titleSize && `layout-title-${style.titleSize}`,
    // With a preset, the accent is the preset's color, not a stripe.
    style?.accent && !style.preset && "layout-styled-accent",
    style?.preset && `layout-preset-${style.preset}`,
    style?.titleColor && "layout-styled-title",
    style?.tableHeader && "layout-table-header",
    style?.tableStripes && "layout-table-stripes",
    // A saved None also turns the card's default shadow off.
    style?.shadow && `layout-shadow-${style.shadow}`,
    (style?.buttonFill || unfilled(style)) && "layout-button-fill",
    (style?.buttonText || style?.buttonFill || unfilled(style)) && "layout-button-text",
    (style?.buttonBorder || (style?.buttonVariant && (style.buttonFill || unfilled(style)))) && "layout-button-border",
    style?.buttonShape && "layout-button-shape",
    style?.buttonSize && "layout-button-size",
  ]
    .filter(Boolean)
    .join(" ");
