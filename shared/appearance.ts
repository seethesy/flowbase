import { z } from "zod";

// How Flowbase looks for each person: Light (the default), Dark,
// or Match my device ("system"), which follows the device's light or dark
// setting. Saved on their user (users.appearance) so it follows them to every
// device, and kept in the browser (APPEARANCE_STORAGE_KEY) so public/theme.js
// can paint the right mode before anything loads. public/theme.js repeats
// resolveTheme in plain JavaScript; tests/core/appearance.test.ts keeps them
// in step.
export const appearances = ["light", "dark", "system"] as const;
export type Appearance = (typeof appearances)[number];
export type Theme = "light" | "dark";

export const DEFAULT_APPEARANCE: Appearance = "light";
export const APPEARANCE_STORAGE_KEY = "flowbase.appearance";

// GET and PUT /api/auth/appearance.
export const appearanceSchema = z.object({ appearance: z.enum(appearances) });
export type AppearanceSetting = z.infer<typeof appearanceSchema>;

// A stored value, or Light when there is none or it isn't one of ours.
export function toAppearance(value: unknown): Appearance {
  return appearances.includes(value as Appearance) ? (value as Appearance) : DEFAULT_APPEARANCE;
}

// The mode to show: Match my device follows the device's setting.
export function resolveTheme(appearance: Appearance, deviceDark: boolean): Theme {
  if (appearance === "system") return deviceDark ? "dark" : "light";
  return appearance;
}
