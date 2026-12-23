import { readFileSync } from "node:fs";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANIMATIONS_STORAGE_KEY, storedAnimations, toAnimations } from "../../shared/animations";

// Settings › Animations: off is the same as the device asking for reduced
// motion, from the first moment of a load, and either one turns motion off.
let deviceReduces = false;
const changeListeners = new Set<() => void>();
const root = document.documentElement;

beforeEach(() => {
  deviceReduces = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(prefers-reduced-motion: reduce)" && deviceReduces;
    },
    addEventListener: (_: string, listener: () => void) => changeListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => changeListeners.delete(listener),
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("../../src/services/core");
  vi.resetModules();
  window.localStorage.clear();
  delete root.dataset.motion;
  changeListeners.clear();
});

// public/theme.js, with what the browser remembers.
function runFirstScript(stored: string | null) {
  const page = { dataset: {} as Record<string, string> };
  new Function("document", "localStorage", "matchMedia", readFileSync("public/theme.js", "utf8"))(
    { documentElement: page },
    { getItem: (key: string) => (key === ANIMATIONS_STORAGE_KEY ? stored : null) },
    () => ({ matches: false }),
  );
  return page.dataset.motion;
}

describe("before the first paint", () => {
  it("turns motion off only when the remembered choice is off", () => {
    for (const stored of [null, "on", "off", "sideways"])
      expect(runFirstScript(stored), String(stored)).toBe(toAnimations(stored) ? undefined : "off");
    expect(storedAnimations(false)).toBe("off");
    expect(storedAnimations(true)).toBe("on");
  });

  it("stills the opening screen's logo with the same mark", () => {
    expect(readFileSync("index.html", "utf8")).toContain("html[data-motion=off] #splash>*{animation:none}");
  });
});

describe("whether the app moves", () => {
  it("is off with either the switch off or the device's reduce motion", async () => {
    const { markAnimations, reduceMotion, scrollMotion } = await import("../../src/app/motion");
    expect(reduceMotion()).toBe(false);
    expect(scrollMotion()).toBe("smooth");
    markAnimations(false);
    expect(reduceMotion()).toBe(true);
    expect(scrollMotion()).toBe("auto");
    markAnimations(true);
    expect(reduceMotion()).toBe(false);
    deviceReduces = true;
    expect(reduceMotion()).toBe(true);
  });

  it("asks one place: no other code reads the device's setting", async () => {
    const { globSync } = await import("node:fs");
    const readers = globSync("src/**/*.{ts,tsx}").filter((file) => /matchMedia[^\n]*prefers-reduced-motion/.test(readFileSync(file, "utf8")));
    expect(readers).toEqual([]);
  });

  it("stops every animation and transition in CSS, the page crossfade's included", () => {
    expect(readFileSync("src/styles/globals.css", "utf8")).toMatch(/:root\[data-motion="off"\] \*,[^}]*animation: none !important;\s*transition: none !important;/);
    expect(readFileSync("src/app/entrance.css", "utf8")).toMatch(/:root\[data-motion="off"\]::view-transition-new\(\*\) \{\s*animation: none !important;/);
    // A page still loading says so with a still bar.
    expect(readFileSync("src/components/shared/loading.css", "utf8")).toMatch(/:root\[data-motion="off"\] \.top-loading-bar__runner \{ left: 0; width: 100%;/);
  });
});

describe("the switch", () => {
  async function load(stored: string | null) {
    if (stored) window.localStorage.setItem(ANIMATIONS_STORAGE_KEY, stored);
    const request = vi.fn(async (_schema: unknown, _path: string, _method?: string, body?: { animations: boolean }) => body!);
    vi.doMock("../../src/services/core", () => ({ request }));
    return { request, ...(await import("../../src/app/animation-setting")) };
  }

  it("applies at once, saves for the person, and goes back if the save fails", async () => {
    const { request, useAnimations } = await load(null);
    const { result } = renderHook(() => useAnimations());
    expect(result.current[0]).toBe(true);
    await act(() => result.current[1](false));
    expect(request).toHaveBeenCalledWith(expect.anything(), "/api/auth/animations", "PUT", { animations: false });
    expect(result.current[0]).toBe(false);
    expect(root.dataset.motion).toBe("off");
    expect(window.localStorage.getItem(ANIMATIONS_STORAGE_KEY)).toBe("off");
    request.mockRejectedValueOnce(new Error("Offline"));
    await act(() => expect(result.current[1](true)).rejects.toThrow("Offline"));
    expect(result.current[0]).toBe(false);
    expect(root.dataset.motion).toBe("off");
  });

  it("takes the choice saved on the person's user after sign-in", async () => {
    const { request, useSavedAnimations, useAnimations } = await load("on");
    request.mockResolvedValueOnce({ animations: false });
    const { result } = renderHook(() => {
      useSavedAnimations();
      return useAnimations()[0];
    });
    await vi.waitFor(() => expect(result.current).toBe(false));
    expect(root.dataset.motion).toBe("off");
  });

  it("follows the device's setting while the card is open", async () => {
    const { useDeviceReducesMotion } = await load(null);
    const { result } = renderHook(() => useDeviceReducesMotion());
    expect(result.current).toBe(false);
    act(() => {
      deviceReduces = true;
      for (const listener of changeListeners) listener();
    });
    expect(result.current).toBe(true);
  });
});
