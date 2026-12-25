import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { request } from "../services/core";
import { optimisticSetting } from "./optimistic";
import { queryClient } from "./queryClient";
import {
  APPEARANCE_STORAGE_KEY,
  appearanceSchema,
  DEFAULT_APPEARANCE,
  rememberedAppearance,
  resolveTheme,
  type Appearance,
} from "../../shared/appearance";

// How Flowbase looks for the person (Settings › Appearance).
// public/theme.js paints the remembered mode before the app loads; this module
// takes over: it keeps data-theme on <html>, follows the device while Match my
// device is on (as it is until the person picks Light or Dark, and in a
// browser that remembers nothing), and after sign-in applies the Appearance
// saved on their user.

export const appearanceApi = {
  get: () => request(appearanceSchema, "/api/auth/appearance"),
  save: (appearance: Appearance) => request(appearanceSchema, "/api/auth/appearance", "PUT", { appearance }),
};

const appearanceKey = ["appearance"];
const deviceDark = () => (typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null);

function remembered(): Appearance {
  try {
    return rememberedAppearance((key) => window.localStorage.getItem(key));
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

let current: Appearance = remembered();
const listeners = new Set<() => void>();

function paint() {
  const root = document.documentElement;
  if (resolveTheme(current, deviceDark()?.matches ?? false) === "dark") root.dataset.theme = "dark";
  else delete root.dataset.theme;
}

// Shows `appearance` now and remembers it in this browser.
export function applyAppearance(appearance: Appearance) {
  current = appearance;
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, appearance);
  } catch {
    // Private browsing without storage: it still applies until the page closes.
  }
  paint();
  for (const listener of listeners) listener();
}

// Called once at start-up (main.tsx). Match my device changes with the device.
export function startAppearance() {
  paint();
  deviceDark()?.addEventListener("change", paint);
}

// After sign-in the Appearance saved on the person's user wins over the one
// this browser remembered, so it follows them to every device.
export function useSavedAppearance() {
  const saved = useQuery({ queryKey: appearanceKey, queryFn: appearanceApi.get, staleTime: Infinity, retry: false }, queryClient);
  const appearance = saved.data?.appearance;
  useEffect(() => {
    if (appearance) applyAppearance(appearance);
  }, [appearance]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// The person's Appearance and a setter that switches at once and saves it.
export function useAppearance(): [Appearance, (appearance: Appearance) => Promise<void>] {
  const appearance = useSyncExternalStore(subscribe, () => current);
  const choose = async (next: Appearance) => {
    const before = current;
    applyAppearance(next);
    try {
      await optimisticSetting(appearanceKey, () => ({ appearance: next }), () => appearanceApi.save(next));
    } catch (error) {
      if (current === next) applyAppearance(before);
      throw error;
    }
  };
  return [appearance, choose];
}
