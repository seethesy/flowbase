import { z } from "zod";

// Each person's two sound switches (profile menu and My settings › Sounds):
//   soundEffects   presses, saves, deletes, errors, page changes and the first
//                  load; off to start
//   messageSounds  a new message or notification; on to start
// Saved on their user (users.sound_effects, users.message_sounds) so they
// follow them to every device, and kept in the browser (SOUND_STORAGE_KEYS) so
// the first-load sound knows the choice before anything is fetched.
export type SoundSwitch = "soundEffects" | "messageSounds";
export const DEFAULT_SOUNDS: SoundsSetting = { soundEffects: false, messageSounds: true };
export const SOUND_STORAGE_KEYS: Record<SoundSwitch, string> = {
  soundEffects: "flowbase.sound-effects",
  messageSounds: "flowbase.message-sounds",
};

// GET /api/auth/sounds, and what PUT answers.
export const soundsSchema = z.object({ soundEffects: z.boolean(), messageSounds: z.boolean() });
export type SoundsSetting = z.infer<typeof soundsSchema>;
// PUT /api/auth/sounds: only the switch that changed, so two changes in a row
// never undo each other.
export const soundsChangeSchema = soundsSchema.partial().refine(
  (change) => change.soundEffects !== undefined || change.messageSounds !== undefined,
  "Choose a sound setting to change.",
);
export type SoundsChange = z.infer<typeof soundsChangeSchema>;

// A stored value: "on" or "off"; anything else (none yet) is the default.
export const toSound = (which: SoundSwitch, value: unknown): boolean =>
  value === "on" ? true : value === "off" ? false : DEFAULT_SOUNDS[which];
export const storedSound = (on: boolean) => (on ? "on" : "off");
