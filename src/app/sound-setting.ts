import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { request } from "../services/core";
import { optimisticSetting } from "./optimistic";
import { queryClient } from "./queryClient";
import { playSound, setSoundsOn, type SoundName } from "./sounds";
import {
  DEFAULT_SOUNDS, SOUND_STORAGE_KEYS, soundsSchema, storedSound, toSound,
  type SoundsChange, type SoundsSetting, type SoundSwitch,
} from "../../shared/sounds";

// The person's Sound effects, First-load sound and Message sounds switches
// (Settings), kept like Appearance: remembered in this browser so the first-load
// sound knows them before anything is fetched, and after sign-in the choices
// saved on their user win, so they follow them to every device.

export const soundsApi = {
  get: () => request(soundsSchema, "/api/auth/sounds"),
  save: (change: SoundsChange) => request(soundsSchema, "/api/auth/sounds", "PUT", change),
};

const soundsKey = ["sounds"];
const SWITCHES = Object.keys(SOUND_STORAGE_KEYS) as SoundSwitch[];

const stored = (which: SoundSwitch): string | null => {
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEYS[which]);
  } catch {
    return null;
  }
};
// Whether this browser knows the person's choice of a switch, from storage or
// from the ones saved on their user.
let applied = false;
export const soundRemembered = (which: SoundSwitch) => applied || stored(which) !== null;

const remembered = (): SoundsSetting => ({
  soundEffects: toSound("soundEffects", stored("soundEffects")),
  firstLoadSound: toSound("firstLoadSound", stored("firstLoadSound")),
  messageSounds: toSound("messageSounds", stored("messageSounds")),
});

let current = typeof window === "undefined" ? DEFAULT_SOUNDS : remembered();
setSoundsOn(current);
const listeners = new Set<() => void>();

// Applies the switches now and remembers them in this browser.
export function applySounds(next: SoundsSetting) {
  current = next;
  applied = true;
  setSoundsOn(next);
  try {
    for (const which of SWITCHES) window.localStorage.setItem(SOUND_STORAGE_KEYS[which], storedSound(next[which]));
  } catch {
    // Private browsing without storage: it still applies until the page closes.
  }
  for (const listener of listeners) listener();
}

// After sign-in the choices saved on the person's user win (AppShell).
export function useSavedSounds() {
  const { data } = useQuery({ queryKey: soundsKey, queryFn: soundsApi.get, staleTime: Infinity, retry: false }, queryClient);
  useEffect(() => {
    if (data) applySounds(data);
  }, [data]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const onSoundsApplied = subscribe;

// Switches one of them at once and saves it; a failed save switches it back
// and throws. The switches save one after the other, so the last answer holds
// them all. Turning one on plays its own sound, so the person hears what they
// chose.
const OWN_SOUNDS: Record<SoundSwitch, SoundName> = { soundEffects: "pop", firstLoadSound: "entrance", messageSounds: "message" };
export async function chooseSound(which: SoundSwitch, on: boolean): Promise<void> {
  const before = current[which];
  applySounds({ ...current, [which]: on });
  if (on) playSound(OWN_SOUNDS[which]);
  try {
    await optimisticSetting<SoundsSetting>(soundsKey, (now) => ({ ...now, [which]: on }), () => soundsApi.save({ [which]: on }));
  } catch (error) {
    if (current[which] === on) applySounds({ ...current, [which]: before });
    throw error;
  }
}

// The switches as they are now.
export const useSounds = (): SoundsSetting => useSyncExternalStore(subscribe, () => current);
