import type { BlockStyle } from "./layout";
import type { OrganizerKind } from "./organizers";
export { readableText } from "./contrast";

// An organizer's look: four presets, each drawn in the organizer's
// accent color (default brand green), so one preset covers every color.
// - Soft (the default): white, hairline border, soft shadow, 10 px corners.
// - Outline: white, 1.5 px border in the accent color, no shadow.
// - Stripe: white, hairline border, 4 px left edge in the accent color.
// - Oreo: a title band in the accent color with white title text.
// Changing any option below the presets makes the look "Custom" and keeps the
// change; picking a preset again resets those options.
export type CardPreset = NonNullable<BlockStyle["preset"]>;
export const cardPresetNames: Record<CardPreset, string> = { soft: "Soft", outline: "Outline", stripe: "Stripe", oreo: "Oreo" };
export const DEFAULT_ACCENT = "#327459";

// Options a preset keeps: its accent, and what other tabs set (spacing in the
// Layout tab; a text's own look).
const keptKeys = ["accent", "padding", "paddingPx", "margin", "font"] as const satisfies readonly (keyof BlockStyle)[];
const kept = new Set<string>(["preset", ...keptKeys]);

// The style a preset gives, keeping the accent and spacing of `from`.
export function presetStyle(preset: CardPreset, from: BlockStyle | undefined): BlockStyle {
  const next: BlockStyle = { preset };
  for (const key of keptKeys) if (from?.[key] !== undefined) Object.assign(next, { [key]: from[key] });
  return next;
}

// Older saved looks (they still render as they did).
// Standard was { border: "#d6ddd8", radius: "large", padding: "normal" }; its
// padding is spacing, which presets keep.
const legacyStandard: BlockStyle = { border: "#d6ddd8", radius: "large" };
const same = (a: object, b: object) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

// Which preset chip a style shows: a preset with nothing changed below it,
// Soft for the default look and for a card saved as Standard, else "custom"
// (Elevated, Minimal and the other older looks too).
export function presetOf(style: BlockStyle | undefined): CardPreset | "custom" {
  const extra = Object.keys(style ?? {}).filter((key) => !kept.has(key));
  if (style?.preset) return extra.length ? "custom" : style.preset;
  if (!extra.length && !style?.accent) return "soft";
  const rest = Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => key === "accent" || !kept.has(key)));
  return same(rest, legacyStandard) ? "soft" : "custom";
}

// Each organizer kind (shared/organizers.ts) draws the
// four presets in its own way, because each has different parts; the presets
// keep their names everywhere.

// How a preset draws one organizer kind, all in the organizer's accent color.
// - frame: the organizer's border (a hairline, or the accent); Outline drops
//   the card's soft shadow.
// - edge: Stripe's 4 px accent left edge. band: Oreo's accent title band.
// - parts: what happens inside. Card: its title and content as they are.
//   Fields: Soft plain boxes, Outline accent boxes, Stripe boxes with an accent
//   edge, Oreo underlined lines under the band. Table: Soft today's table,
//   Outline framed in the accent, Stripe zebra rows, Oreo the header row as the
//   accent band with white headings. Note: the notes doc as today, with an
//   accent edge on Stripe, open (white with a hairline) under Oreo's band.
export type PresetParts =
  | "content"
  | "boxes" | "boxes-outlined" | "boxes-edged" | "boxes-lines"
  | "table" | "table-framed" | "table-zebra" | "table-band-header"
  | "note" | "note-edged" | "note-open";
export type PresetLook = { frame: "hairline" | "accent"; shadow: boolean; edge: boolean; band: boolean; parts: PresetParts };
const partsByKind: Record<OrganizerKind, Record<CardPreset, PresetParts>> = {
  card: { soft: "content", outline: "content", stripe: "content", oreo: "content" },
  fields: { soft: "boxes", outline: "boxes-outlined", stripe: "boxes-edged", oreo: "boxes-lines" },
  table: { soft: "table", outline: "table-framed", stripe: "table-zebra", oreo: "table-band-header" },
  note: { soft: "note", outline: "note", stripe: "note-edged", oreo: "note-open" },
};
export function presetLook(kind: OrganizerKind, preset: CardPreset): PresetLook {
  return {
    frame: preset === "outline" ? "accent" : "hairline",
    shadow: preset !== "outline",
    edge: preset === "stripe",
    band: preset === "oreo",
    parts: partsByKind[kind][preset],
  };
}

// A button's size: heights 28 / 34 / 40 px.
export const buttonSizePx = {
  small: { height: 28, padX: 10, font: 12 },
  normal: { height: 34, padX: 14, font: 13 },
  large: { height: 40, padX: 18, font: 15 },
} as const;
export const buttonRadius = { rounded: "8px", pill: "999px", square: "0px" } as const;
