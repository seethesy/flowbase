import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  APPEARANCE_STORAGE_KEY,
  appearances,
  resolveTheme,
  toAppearance,
  type Appearance,
} from "../../shared/appearance";
import { securityHeaders } from "../../worker/security-headers";

// My settings › Appearance (Light, Dark, Match my device).

describe("mode resolution", () => {
  it("shows Light, Dark, or the device's setting for Match my device", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("defaults to Light when nothing, or nothing known, is stored", () => {
    expect(toAppearance(null)).toBe("light");
    expect(toAppearance(undefined)).toBe("light");
    expect(toAppearance("sepia")).toBe("light");
    for (const appearance of appearances) expect(toAppearance(appearance)).toBe(appearance);
  });
});

// public/theme.js runs before the app, with the browser's storage and device setting.
function runThemeScript(stored: string | null, deviceDark: boolean) {
  const root = { dataset: {} as Record<string, string> };
  const script = readFileSync("public/theme.js", "utf8");
  new Function("document", "localStorage", "matchMedia", script)(
    { documentElement: root },
    { getItem: (key: string) => (key === APPEARANCE_STORAGE_KEY ? stored : null) },
    () => ({ matches: deviceDark }),
  );
  return root.dataset.theme === "dark" ? "dark" : "light";
}

describe("before the first paint", () => {
  it("paints the remembered mode exactly as the app resolves it, with no light flash", () => {
    for (const stored of [...appearances, null, "sepia"])
      for (const deviceDark of [true, false])
        expect(runThemeScript(stored, deviceDark)).toBe(resolveTheme(toAppearance(stored), deviceDark));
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
    const { applyAppearance } = await load(null);
    expect(theme()).toBe("light");
    applyAppearance("dark");
    expect(theme()).toBe("dark");
    expect(window.localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBe("dark");
    applyAppearance("light");
    expect(theme()).toBe("light");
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
    const { useAppearance } = await load(null);
    const { result } = renderHook(() => useAppearance());
    expect(result.current[0]).toBe("light");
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
