import { z } from "zod";

// Each person's three sound switches (Settings):
//   soundEffects    presses, saves, deletes, errors and page changes; off to
//                   start
//   firstLoadSound  the first-load animation; on to start
//   messageSounds   a new message or notification; on to start
// Saved on their user (users.sound_effects, users.first_load_sound,
// users.message_sounds) so they follow them to every device, and kept in the
// browser (SOUND_STORAGE_KEYS) so the first-load sound knows the choice before
// anything is fetched.
export type SoundSwitch = "soundEffects" | "firstLoadSound" | "messageSounds";
export const DEFAULT_SOUNDS: SoundsSetting = { soundEffects: false, firstLoadSound: true, messageSounds: true };
export const SOUND_STORAGE_KEYS: Record<SoundSwitch, string> = {
  soundEffects: "flowbase.sound-effects",
  firstLoadSound: "flowbase.first-load-sound",
  messageSounds: "flowbase.message-sounds",
};
// When a tab of this browser last played the first-load sound (local storage),
// and that the sign-in page has just played it (session storage).
export const FIRST_LOAD_PLAYED_KEY = "flowbase.first-load-sound-played";
export const FIRST_LOAD_SIGN_IN_KEY = "flowbase.first-load-sound-at-sign-in";

// GET /api/auth/sounds, and what PUT answers.
export const soundsSchema = z.object({ soundEffects: z.boolean(), firstLoadSound: z.boolean(), messageSounds: z.boolean() });
export type SoundsSetting = z.infer<typeof soundsSchema>;
// PUT /api/auth/sounds: only the switch that changed, so two changes in a row
// never undo each other.
export const soundsChangeSchema = soundsSchema.partial().refine(
  (change) => Object.values(change).some((on) => on !== undefined),
  "Choose a sound setting to change.",
);
export type SoundsChange = z.infer<typeof soundsChangeSchema>;

// A stored value: "on" or "off"; anything else (none yet) is the default.
export const toSound = (which: SoundSwitch, value: unknown): boolean =>
  value === "on" ? true : value === "off" ? false : DEFAULT_SOUNDS[which];
export const storedSound = (on: boolean) => (on ? "on" : "off");
