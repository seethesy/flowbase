import type { BlockStyle, FontStyle } from "./layout";

// Every kind of text has quick S/M/L sizes, in px per kind. M is the
// kind's usual size; an exact px (the Advanced section) wins over S/M/L.
export const textKinds = ["heading", "subheading", "body", "label"] as const;
export type TextKind = (typeof textKinds)[number];
export const TEXT_SIZES: Record<TextKind, { small: number; normal: number; large: number }> = {
  heading: { small: 16, normal: 20, large: 26 },
  subheading: { small: 14, normal: 16, large: 19 },
  body: { small: 13, normal: 15, large: 17 },
  label: { small: 12, normal: 13, large: 14 },
};
export const textKindNames: Record<TextKind, string> = { heading: "Heading", subheading: "Subheading", body: "Body", label: "Label" };

// The size a text renders at, in px, or undefined for the element's own size.
// A heading's S/M/L saved in the older form (titleSize) still counts.
export function textSizePx(kind: TextKind, style: BlockStyle | undefined): number | undefined {
  const font = style?.font;
  if (font?.px) return font.px;
  const size = font?.size ?? (kind === "heading" ? style?.titleSize : undefined);
  return size ? TEXT_SIZES[kind][size] : undefined;
}

// The CSS custom properties and classes that draw a text's look; empty when
// it has none. The classes apply each property only when it is set.
export function textLook(kind: TextKind, style: BlockStyle | undefined): { vars: Record<string, string>; classes: string[] } {
  const font: FontStyle = style?.font ?? {};
  const vars: Record<string, string> = {};
  const classes: string[] = [];
  const px = textSizePx(kind, style);
  if (px) {
    vars["--font-size"] = `${px}px`;
    classes.push("layout-font-size");
  }
  if (font.bold) classes.push("layout-font-bold");
  if (font.italic) classes.push("layout-font-italic");
  const lines = [font.underline && "underline", font.strike && "line-through"].filter(Boolean);
  if (lines.length) {
    vars["--font-decor"] = lines.join(" ");
    classes.push("layout-font-decor");
  }
  if (font.highlight) {
    vars["--font-highlight"] = font.highlight;
    classes.push("layout-font-highlight");
  }
  if (font.align) {
    vars["--font-align"] = font.align;
    classes.push("layout-font-align");
  }
  if (font.lineHeight) {
    vars["--font-line"] = String(font.lineHeight);
    classes.push("layout-font-line");
  }
  if (font.upper) classes.push("layout-font-upper");
  return { vars, classes };
}

// The style with a new text look; an empty look removes `font` (Default), and
// S/M/L replaces a heading's older titleSize.
export function withFont(style: BlockStyle | undefined, font: FontStyle | undefined): BlockStyle | undefined {
  const clean = font ? (Object.fromEntries(Object.entries(font).filter(([, value]) => value !== undefined && value !== false)) as FontStyle) : undefined;
  const next: BlockStyle = { ...style, titleSize: undefined, font: clean && Object.keys(clean).length ? clean : undefined };
  const kept = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)) as BlockStyle;
  return Object.keys(kept).length ? kept : undefined;
}
