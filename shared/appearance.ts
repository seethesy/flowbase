import { z } from "zod";

// How Flowbase looks for each person: Match my device ("system", where
// everyone starts, which follows the device's light or dark setting), Light or
// Dark. Saved on their user (users.appearance) so it follows them to every
// device, and kept in the browser (APPEARANCE_STORAGE_KEY) so public/theme.js
// can paint the right mode before anything loads. public/theme.js repeats
// rememberedAppearance and resolveTheme in plain JavaScript;
// tests/core/appearance.test.ts keeps them in step.
export const appearances = ["light", "dark", "system"] as const;
export type Appearance = (typeof appearances)[number];
export type Theme = "light" | "dark";

export const DEFAULT_APPEARANCE: Appearance = "system";
export const APPEARANCE_STORAGE_KEY = "flowbase.appearance.choice";
// A browser may still hold this earlier key, written while Light was where
// everyone started: its Light may be that start and not a choice, so only its
// Dark counts, and only until the browser remembers a choice under the key
// above.
export const EARLIER_APPEARANCE_STORAGE_KEY = "flowbase.appearance";

// GET and PUT /api/auth/appearance.
export const appearanceSchema = z.object({ appearance: z.enum(appearances) });
export type AppearanceSetting = z.infer<typeof appearanceSchema>;

// A stored value, or Match my device when there is none or it isn't one of ours.
export function toAppearance(value: unknown): Appearance {
  return appearances.includes(value as Appearance) ? (value as Appearance) : DEFAULT_APPEARANCE;
}

// What this browser remembers, read with `read` (its storage): the person's
// last Appearance here, else Match my device.
export function rememberedAppearance(read: (key: string) => string | null): Appearance {
  const stored = read(APPEARANCE_STORAGE_KEY);
  if (stored !== null) return toAppearance(stored);
  return read(EARLIER_APPEARANCE_STORAGE_KEY) === "dark" ? "dark" : DEFAULT_APPEARANCE;
}

// The mode to show: Match my device follows the device's setting.
export function resolveTheme(appearance: Appearance, deviceDark: boolean): Theme {
  if (appearance === "system") return deviceDark ? "dark" : "light";
  return appearance;
}
