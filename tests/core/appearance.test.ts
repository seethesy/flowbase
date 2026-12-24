import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  APPEARANCE_STORAGE_KEY,
  appearances,
  DEFAULT_APPEARANCE,
  EARLIER_APPEARANCE_STORAGE_KEY,
  rememberedAppearance,
  resolveTheme,
  toAppearance,
  type Appearance,
} from "../../shared/appearance";
import { securityHeaders } from "../../worker/security-headers";

// Settings › Appearance (Light, Dark, Match my device, where everyone starts).

describe("mode resolution", () => {
  it("shows Light, Dark, or the device's setting for Match my device", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("starts on Match my device when nothing, or nothing known, is stored", () => {
    expect(DEFAULT_APPEARANCE).toBe("system");
    expect(toAppearance(null)).toBe("system");
    expect(toAppearance(undefined)).toBe("system");
    expect(toAppearance("sepia")).toBe("system");
    for (const appearance of appearances) expect(toAppearance(appearance)).toBe(appearance);
  });

  it("follows the device with no choice made: dark on a dark device, light on a light one", () => {
    expect(resolveTheme(rememberedAppearance(() => null), true)).toBe("dark");
    expect(resolveTheme(rememberedAppearance(() => null), false)).toBe("light");
  });
});

// What a browser holds: the person's last Appearance under the key, and maybe
// a value under the earlier key, from when Light was where everyone started.
const storage = (stored: string | null, earlier: string | null) => (key: string) =>
  key === APPEARANCE_STORAGE_KEY ? stored : key === EARLIER_APPEARANCE_STORAGE_KEY ? earlier : null;

describe("what the browser remembers", () => {
  it("is the person's last Appearance here, whatever the earlier key holds", () => {
    for (const stored of appearances)
      for (const earlier of [...appearances, null]) expect(rememberedAppearance(storage(stored, earlier))).toBe(stored);
  });

  it("doesn't take the earlier key's Light for a choice, so that browser follows the device", () => {
    expect(rememberedAppearance(storage(null, "light"))).toBe("system");
    expect(rememberedAppearance(storage(null, "system"))).toBe("system");
    expect(rememberedAppearance(storage(null, null))).toBe("system");
    expect(resolveTheme(rememberedAppearance(storage(null, "light")), true)).toBe("dark");
  });

  it("keeps the earlier key's Dark, which was always a choice", () => {
    expect(rememberedAppearance(storage(null, "dark"))).toBe("dark");
    expect(resolveTheme(rememberedAppearance(storage(null, "dark")), false)).toBe("dark");
  });
});

// public/theme.js runs before the app, with the browser's storage and device
// setting. `stored` "blocked" is a browser that refuses storage.
function runThemeScript(stored: string | null, deviceDark: boolean, earlier: string | null = null) {
  const root = { dataset: {} as Record<string, string> };
  const script = readFileSync("public/theme.js", "utf8");
  const read = storage(stored, earlier);
  new Function("document", "localStorage", "matchMedia", script)(
    { documentElement: root },
    { getItem: (key: string) => {
      if (stored === "blocked") throw new Error("No storage");
      return read(key);
    } },
    () => ({ matches: deviceDark }),
  );
  return root.dataset.theme === "dark" ? "dark" : "light";
}

describe("before the first paint", () => {
  it("paints the remembered mode exactly as the app resolves it, with no flash of the other mode", () => {
    for (const stored of [...appearances, null, "sepia"])
      for (const earlier of [...appearances, null, "sepia"])
        for (const deviceDark of [true, false])
          expect(runThemeScript(stored, deviceDark, earlier), `${stored}, earlier ${earlier}, device ${deviceDark ? "dark" : "light"}`)
            .toBe(resolveTheme(rememberedAppearance(storage(stored, earlier)), deviceDark));
  });

  it("follows the device when the browser remembers nothing, as on a first visit to the sign-in page", () => {
    expect(runThemeScript(null, true)).toBe("dark");
    expect(runThemeScript(null, false)).toBe("light");
    // A browser that refuses storage remembers nothing either.
    expect(runThemeScript("blocked", true)).toBe("dark");
    expect(runThemeScript("blocked", false)).toBe("light");
  });

  it("keeps a remembered Light or Dark whatever the device is set to", () => {
    expect(runThemeScript("light", true)).toBe("light");
    expect(runThemeScript("dark", false)).toBe("dark");
  });

  it("loads theme.js from the page's head, before the app, as a file the security policy allows", () => {
    const html = readFileSync("index.html", "utf8");
    const theme = html.indexOf('<script src="/theme.js"></script>');
    expect(theme).toBeGreaterThan(-1);
    expect(theme).toBeLessThan(html.indexOf("</head>"));
    expect(theme).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
    const policy = securityHeaders(new URL("https://acecrm.cloud/")).get("Content-Security-Policy") ?? "";
    expect(policy).toMatch(/script-src 'self'(;|$)/);
  });
});

describe("in the app", () => {
  let deviceDark = false;
  const changeListeners = new Set<() => void>();

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    changeListeners.clear();
  });

  async function load(stored: Appearance | null) {
    if (stored) window.localStorage.setItem(APPEARANCE_STORAGE_KEY, stored);
    vi.stubGlobal("matchMedia", () => ({
      get matches() {
        return deviceDark;
      },
      addEventListener: (_: string, listener: () => void) => changeListeners.add(listener),
    }));
    const module = await import("../../src/app/appearance");
    module.startAppearance();
    return module;
  }
  const theme = () => document.documentElement.dataset.theme ?? "light";
  const deviceSwitches = (dark: boolean) => {
    deviceDark = dark;
    for (const listener of changeListeners) listener();
  };

  it("switches at once when the person picks Dark, and remembers it in this browser", async () => {
    deviceDark = false;
    const { applyAppearance } = await load(null);
    expect(theme()).toBe("light");
    applyAppearance("dark");
    expect(theme()).toBe("dark");
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe("dark");
    applyAppearance("light");
    expect(theme()).toBe("light");
  });

  it("follows the device, live, in a browser with no choice remembered", async () => {
    deviceDark = true;
    const { useAppearance } = await load(null);
    expect(theme()).toBe("dark");
    const { result } = renderHook(() => useAppearance());
    expect(result.current[0]).toBe("system");
    deviceSwitches(false);
    expect(theme()).toBe("light");
    deviceSwitches(true);
    expect(theme()).toBe("dark");
  });

  it("keeps Light once the person picks it, on a dark device and over the earlier key", async () => {
    deviceDark = true;
    window.localStorage.setItem(EARLIER_APPEARANCE_STORAGE_KEY, "dark");
    const { applyAppearance } = await load(null);
    expect(theme()).toBe("dark");
    applyAppearance("light");
    expect(theme()).toBe("light");
    deviceSwitches(true);
    expect(theme()).toBe("light");
    // The next load paints Light first, as the app then shows it.
    expect(runThemeScript(window.localStorage.getItem(APPEARANCE_STORAGE_KEY), true, "dark")).toBe("light");
  });

  it("follows the device live while Match my device is on, and only then", async () => {
    deviceDark = false;
    const { applyAppearance } = await load("system");
    expect(theme()).toBe("light");
    deviceSwitches(true);
    expect(theme()).toBe("dark");
    deviceSwitches(false);
    expect(theme()).toBe("light");
    applyAppearance("light");
    deviceSwitches(true);
    expect(theme()).toBe("light");
  });

  it("saves the choice on the person's user, and goes back if the save fails", async () => {
    const request = vi.fn(async (_schema: unknown, _path: string, _method?: string, body?: { appearance: Appearance }) => body!);
    vi.doMock("../../src/services/core", () => ({ request }));
    deviceDark = false;
    const { useAppearance } = await load(null);
    const { result } = renderHook(() => useAppearance());
    expect(result.current[0]).toBe("system");
    await act(() => result.current[1]("dark"));
    expect(request).toHaveBeenCalledWith(expect.anything(), "/api/auth/appearance", "PUT", { appearance: "dark" });
    expect(result.current[0]).toBe("dark");
    expect(theme()).toBe("dark");
    request.mockRejectedValueOnce(new Error("Offline"));
    await act(() => expect(result.current[1]("light")).rejects.toThrow("Offline"));
    expect(result.current[0]).toBe("dark");
    expect(theme()).toBe("dark");
    vi.doUnmock("../../src/services/core");
  });
});
