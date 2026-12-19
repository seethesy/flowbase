import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { request } from "../services/core";
import { queryClient } from "./queryClient";
import { setSoundsOn } from "./sounds";
import { DEFAULT_SOUNDS, SOUNDS_STORAGE_KEY, soundsSchema, storedSounds, toSounds } from "../../shared/sounds";

// The person's Sounds switch (profile menu, My settings › Sounds), kept like
// Appearance: remembered in this browser so the first-load sound knows it
// before anything is fetched, and after sign-in the choice saved on their user
// wins, so it follows them to every device.

export const soundsApi = {
  get: () => request(soundsSchema, "/api/auth/sounds"),
  save: (sounds: boolean) => request(soundsSchema, "/api/auth/sounds", "PUT", { sounds }),
};

const soundsKey = ["sounds"];

function remembered(): boolean {
  try {
    return toSounds(window.localStorage.getItem(SOUNDS_STORAGE_KEY));
  } catch {
    return DEFAULT_SOUNDS;
  }
}

let current = typeof window === "undefined" ? DEFAULT_SOUNDS : remembered();
setSoundsOn(current);
const listeners = new Set<() => void>();

// Turns sounds on or off now and remembers it in this browser.
export function applySounds(on: boolean) {
  current = on;
  setSoundsOn(on);
  try {
    window.localStorage.setItem(SOUNDS_STORAGE_KEY, storedSounds(on));
  } catch {
    // Private browsing without storage: it still applies until the page closes.
  }
  for (const listener of listeners) listener();
}

// After sign-in the choice saved on the person's user wins (AppShell).
export function useSavedSounds() {
  const saved = useQuery({ queryKey: soundsKey, queryFn: soundsApi.get, staleTime: Infinity, retry: false }, queryClient);
  const sounds = saved.data?.sounds;
  useEffect(() => {
    if (sounds !== undefined) applySounds(sounds);
  }, [sounds]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Whether sounds are on, and a setter that switches at once and saves it.
export function useSounds(): [boolean, (on: boolean) => Promise<void>] {
  const on = useSyncExternalStore(subscribe, () => current);
  const choose = async (next: boolean) => {
    const before = current;
    applySounds(next);
    try {
      queryClient.setQueryData(soundsKey, await soundsApi.save(next));
    } catch (error) {
      applySounds(before);
      throw error;
    }
  };
  return [on, choose];
}
