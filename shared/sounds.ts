import { z } from "zod";

// Each person's Sounds switch (profile menu and My settings › Sounds): on
// by default. Saved on their user (users.sounds) so it follows them to every
// device, and kept in the browser (SOUNDS_STORAGE_KEY) so the first-load sound
// knows the choice before anything is fetched.
export const DEFAULT_SOUNDS = true;
export const SOUNDS_STORAGE_KEY = "flowbase.sounds";

// GET and PUT /api/auth/sounds.
export const soundsSchema = z.object({ sounds: z.boolean() });
export type SoundsSetting = z.infer<typeof soundsSchema>;

// A stored value: "off" turns sounds off; anything else (none yet) leaves them on.
export const toSounds = (value: unknown): boolean => value !== "off";
export const storedSounds = (on: boolean) => (on ? "on" : "off");
