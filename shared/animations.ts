import { z } from "zod";

// Each person's Animations switch (Settings › Animations): on by default.
// Saved on their user (users.animations) so it follows them to every device,
// and kept in the browser (ANIMATIONS_STORAGE_KEY) so a load knows the choice
// before anything is drawn (public/theme.js).
export const DEFAULT_ANIMATIONS = true;
export const ANIMATIONS_STORAGE_KEY = "flowbase.animations";

// GET and PUT /api/auth/animations.
export const animationsSchema = z.object({ animations: z.boolean() });
export type AnimationsSetting = z.infer<typeof animationsSchema>;

// A stored value: "off" turns animations off; anything else (none yet) leaves them on.
export const toAnimations = (value: unknown): boolean => value !== "off";
export const storedAnimations = (on: boolean) => (on ? "on" : "off");
