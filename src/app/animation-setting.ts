import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { request } from "../services/core";
import { optimisticSetting } from "./optimistic";
import { queryClient } from "./queryClient";
import { deviceReducesMotion, markAnimations, onDeviceMotionChange } from "./motion";
import { ANIMATIONS_STORAGE_KEY, animationsSchema, DEFAULT_ANIMATIONS, storedAnimations, toAnimations } from "../../shared/animations";

// The person's Animations switch (Settings › Animations), kept like Appearance
// and Sounds: remembered in this browser so a load knows it before anything is
// drawn (public/theme.js), and after sign-in the choice saved on their user
// wins, so it follows them to every device. What it stops is in motion.ts.

export const animationsApi = {
  get: () => request(animationsSchema, "/api/auth/animations"),
  save: (animations: boolean) => request(animationsSchema, "/api/auth/animations", "PUT", { animations }),
};

const animationsKey = ["animations"];

function remembered(): boolean {
  try {
    return toAnimations(window.localStorage.getItem(ANIMATIONS_STORAGE_KEY));
  } catch {
    return DEFAULT_ANIMATIONS;
  }
}

let current = typeof window === "undefined" ? DEFAULT_ANIMATIONS : remembered();
const listeners = new Set<() => void>();

// Turns animations on or off now and remembers it in this browser.
export function applyAnimations(on: boolean) {
  current = on;
  markAnimations(on);
  try {
    window.localStorage.setItem(ANIMATIONS_STORAGE_KEY, storedAnimations(on));
  } catch {
    // Private browsing without storage: it still applies until the page closes.
  }
  for (const listener of listeners) listener();
}

// After sign-in the choice saved on the person's user wins (AppShell).
export function useSavedAnimations() {
  const saved = useQuery({ queryKey: animationsKey, queryFn: animationsApi.get, staleTime: Infinity, retry: false }, queryClient);
  const animations = saved.data?.animations;
  useEffect(() => {
    if (animations !== undefined) applyAnimations(animations);
  }, [animations]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Whether the switch is on, and a setter that switches at once and saves it; a
// failed save switches it back.
export function useAnimations(): [boolean, (on: boolean) => Promise<void>] {
  const on = useSyncExternalStore(subscribe, () => current);
  const choose = async (next: boolean) => {
    const before = current;
    applyAnimations(next);
    try {
      await optimisticSetting(animationsKey, () => ({ animations: next }), () => animationsApi.save(next));
    } catch (error) {
      if (current === next) applyAnimations(before);
      throw error;
    }
  };
  return [on, choose];
}

// Whether the device itself asks for reduced motion, which wins over the switch.
export const useDeviceReducesMotion = () => useSyncExternalStore(onDeviceMotionChange, deviceReducesMotion);
