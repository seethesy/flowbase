import { z } from "zod";
import { pageDefaultsSchema, type PageDefaults } from "./page-defaults";

// The live-edit color palette: the Flowbase colors every color
// control offers, in this order, then the Admin's saved colors ("Your colors"),
// shared by all Admins. The saved colors are one document stored with the page
// layouts under a reserved key (no table of their own, like app.navigation),
// read by everyone signed in and saved with the live-edit Save (layout.edit).

export const PALETTE_KEY = "app.palette";
export const PALETTE_VERSION = 1;
export const MAX_CUSTOM_COLORS = 24;

// The app's red: delete buttons, error text, live-edit trash icons.
export const APP_RED = "#a91e34";
export const APP_RED_HOVER = "#8a1829";

export type PaletteColor = { name: string; hex: string };

export const flowbaseColors: readonly PaletteColor[] = [
  { name: "White", hex: "#ffffff" },
  { name: "Flowbase green", hex: "#327459" },
  { name: "Dark green", hex: "#20543f" },
  { name: "Sidebar", hex: "#202c27" },
  { name: "Soft green", hex: "#edf3ee" },
  { name: "Background", hex: "#f7faf6" },
  { name: "Muted", hex: "#64746b" },
  { name: "Blue", hex: "#1d4ed8" },
  { name: "Amber", hex: "#92400e" },
  { name: "Red", hex: APP_RED },
  // Pipeline status backgrounds.
  { name: "Inquiry", hex: "#e8e7e7" },
  { name: "Pitching", hex: "#f8d5cc" },
  { name: "P Creation", hex: "#c9d9df" },
  { name: "P Sent", hex: "#d9d3fb" },
  { name: "Negotiation", hex: "#fbe4a7" },
  { name: "Closing", hex: "#f7d0c9" },
  { name: "Closed", hex: "#a1261d" },
  { name: "Lost", hex: "#3f3f3f" },
  // Task table pastels. No swatch name may contain a Style
  // popover button's name ("Done", "Default"), or tests and screen readers
  // searching by name find both.
  { name: "Overdue pastel", hex: "#fde4e1" },
  { name: "Due today pastel", hex: "#fdf3c8" },
  { name: "Complete pastel", hex: "#e0f2e4" },
];

// The picker shows the Flowbase colors in
// these named groups, in this order. Same colors and values as above; each is
// in exactly one group (tests/settings/layout-palette.test.ts).
export type PaletteGroup = { name: string; colors: readonly PaletteColor[] };
const colorsNamed = (...names: string[]) =>
  names.map((name) => {
    const color = flowbaseColors.find((entry) => entry.name === name);
    if (!color) throw new Error(`No Flowbase color named ${name}.`);
    return color;
  });
export const flowbaseColorGroups: readonly PaletteGroup[] = [
  { name: "Brand", colors: colorsNamed("Flowbase green", "Dark green", "Sidebar", "Soft green", "Background") },
  { name: "Neutrals and text", colors: colorsNamed("White", "Muted", "Lost", "Inquiry") },
  { name: "Accents", colors: colorsNamed("Blue", "Amber", "Red") },
  { name: "Status backgrounds", colors: colorsNamed("Pitching", "P Creation", "P Sent", "Negotiation", "Closing", "Closed") },
  { name: "Pastels", colors: colorsNamed("Overdue pastel", "Due today pastel", "Complete pastel") },
];

const hexPattern = /^#[0-9a-fA-F]{6}$/;
export const isHexColor = (value: string) => hexPattern.test(value);

// The app defaults every page's Page defaults start from, kept
// beside the saved colors.
export type PaletteDoc = { version: typeof PALETTE_VERSION; colors: string[]; pageDefaults?: PageDefaults };
export const emptyPalette = (): PaletteDoc => ({ version: PALETTE_VERSION, colors: [] });

// What GET/PUT /api/layout-palette carry. Colors are lowercase 6-digit hex,
// each once, at most 24.
export const paletteSchema: z.ZodType<PaletteDoc> = z
  .object({
    version: z.literal(PALETTE_VERSION),
    colors: z
      .array(z.string().regex(hexPattern, "Use a color such as #327459.").transform((value) => value.toLowerCase()))
      .max(MAX_CUSTOM_COLORS, `Keep at most ${MAX_CUSTOM_COLORS} of your colors.`)
      .refine((colors) => new Set(colors).size === colors.length, "Each color is saved once."),
    pageDefaults: pageDefaultsSchema.optional(),
  })
  .strict() as unknown as z.ZodType<PaletteDoc>;

// A swatch's name for its tooltip and aria-label: "Flowbase green #327459".
export const swatchLabel = (color: PaletteColor) => `${color.name} ${color.hex}`;

// Adds a color to Your colors: refused when it isn't hex, is already offered
// (a Flowbase color or a saved one), or the list is full. Returns the new list
// or the reason.
export function addCustomColor(colors: readonly string[], value: string): { colors: string[] } | { error: string } {
  const hex = value.trim().toLowerCase();
  const withHash = hex.startsWith("#") ? hex : `#${hex}`;
  if (!isHexColor(withHash)) return { error: "Use a color such as #0f766e." };
  if (flowbaseColors.some((color) => color.hex === withHash)) return { error: "That's already a Flowbase color." };
  if (colors.includes(withHash)) return { error: "That color is already in Your colors." };
  if (colors.length >= MAX_CUSTOM_COLORS) return { error: `Your colors holds up to ${MAX_CUSTOM_COLORS} colors.` };
  return { colors: [...colors, withHash] };
}
