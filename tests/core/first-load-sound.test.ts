import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The first-load sound: once for each first-load animation, at the first press
// where the browser blocks sound, in one tab only, never after the sign-in
// page's own and never for someone who switched it off.
const app = vi.hoisted(() => ({
  fade: (() => {}) as (screen: "shell" | "sign-in") => void,
  applied: () => {},
  start: null as (() => void) | null,
  allowed: true,
  on: true,
  remembered: true,
  playSound: vi.fn(),
}));
vi.mock("../../src/app/entrance", () => ({
  onEntranceFade: (listener: typeof app.fade) => { app.fade = listener; return () => {}; },
}));
vi.mock("../../src/app/sound-setting", () => ({
  soundRemembered: () => app.remembered,
  onSoundsApplied: (listener: () => void) => { app.applied = listener; return () => {}; },
}));
vi.mock("../../src/app/sounds", () => ({
  maySound: () => app.on,
  playSound: app.playSound,
  whenAudioRuns: (run: () => void) => {
    if (app.allowed) run();
    else app.start = run;
    return () => { app.start = null; };
  },
}));

import { startFirstLoadSound } from "../../src/app/first-load-sound";
import { FIRST_LOAD_PLAYED_KEY } from "../../shared/sounds";

const played = () => app.playSound.mock.calls.map(([name]) => name as string);
// One page load. A press starts audio in a browser that blocked it.
let load: ReturnType<typeof startFirstLoadSound> | undefined;
function open() {
  load?.stop();
  vi.spyOn(performance, "timeOrigin", "get").mockReturnValue(Date.now());
  load = startFirstLoadSound();
  return {
    press: () => {
      const taken = load!.takesPress();
      app.start?.();
      return taken;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  Object.assign(app, { start: null, allowed: true, on: true, remembered: true });
  app.playSound.mockClear();
});
afterEach(() => {
  load?.stop();
  load = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

describe("one sound for each first-load animation", () => {
  it("plays as the dark screen fades, once, and a press afterwards keeps its own sound", () => {
    const page = open();
    expect(played()).toEqual([]);
    app.fade("shell");
    expect(played()).toEqual(["entrance"]);
    expect(page.press()).toBe(false);
    app.applied();
    expect(played()).toEqual(["entrance"]);
  });

  it("plays again on a refresh", () => {
    open();
    app.fade("shell");
    vi.advanceTimersByTime(1000);
    open();
    app.fade("shell");
    expect(played()).toEqual(["entrance", "entrance"]);
  });

  it("where the browser blocks sound, plays once at the first press, which gives up its own", () => {
    app.allowed = false;
    const page = open();
    app.fade("shell");
    expect(played()).toEqual([]);
    expect(page.press()).toBe(true);
    expect(played()).toEqual(["entrance"]);
    expect(page.press()).toBe(false);
    expect(played()).toEqual(["entrance"]);
  });

  it("a press before the dark screen fades takes nothing", () => {
    const page = open();
    expect(page.press()).toBe(false);
    app.fade("shell");
    expect(played()).toEqual(["entrance"]);
  });

  it("leaving the page before a press gives it up", () => {
    app.allowed = false;
    const page = open();
    app.fade("shell");
    window.dispatchEvent(new Event("pagehide"));
    expect(page.press()).toBe(false);
    expect(played()).toEqual([]);
  });
});

describe("the First-Load Sound switch", () => {
  it("never plays with the switch off, and a press keeps its own sound", () => {
    app.on = false;
    const page = open();
    app.fade("shell");
    expect(page.press()).toBe(false);
    expect(played()).toEqual([]);
  });

  it("in a browser that doesn't know the choice, waits for the saved one", () => {
    app.remembered = false;
    open();
    app.fade("shell");
    expect(played()).toEqual([]);
    app.remembered = true;
    app.applied();
    expect(played()).toEqual(["entrance"]);

    app.remembered = false;
    open();
    app.fade("shell");
    Object.assign(app, { remembered: true, on: false });
    app.applied();
    expect(played()).toEqual(["entrance"]);
  });
});

describe("the sign-in page and the first page after it", () => {
  it("the page after signing in doesn't play it again; a later refresh does", () => {
    open();
    app.fade("sign-in");
    expect(played()).toEqual(["entrance"]);
    vi.advanceTimersByTime(30_000);
    const page = open();
    app.fade("shell");
    expect(page.press()).toBe(false);
    expect(played()).toEqual(["entrance"]);
    open();
    app.fade("shell");
    expect(played()).toEqual(["entrance", "entrance"]);
  });

  it("someone signed in without another load hears it on their next refresh", () => {
    open();
    app.fade("sign-in");
    app.applied();
    vi.advanceTimersByTime(30_000);
    open();
    app.fade("shell");
    expect(played()).toEqual(["entrance", "entrance"]);
  });

  it("the page after signing in plays it when the sign-in page didn't", () => {
    app.allowed = false;
    open();
    app.fade("sign-in");
    app.allowed = true;
    open();
    app.fade("shell");
    expect(played()).toEqual(["entrance"]);
  });
});

describe("several tabs", () => {
  it("a tab still waiting for a press gives it up once another tab has played it", () => {
    app.allowed = false;
    const page = open();
    app.fade("shell");
    localStorage.setItem(FIRST_LOAD_PLAYED_KEY, String(Date.now() + 5000));
    expect(page.press()).toBe(false);
    expect(played()).toEqual([]);
  });

  it("two tabs fading at the same moment: the one without the lock stays silent", async () => {
    let held = false;
    const request = vi.fn(async (_name: string, _options: object, run: (lock: object | null) => Promise<void>) => {
      if (held) return run(null);
      held = true;
      await run({});
      held = false;
    });
    vi.stubGlobal("navigator", { locks: { request } });
    open();
    app.fade("shell");
    // The second tab hasn't seen the first one's note yet.
    localStorage.clear();
    open();
    app.fade("shell");
    expect(request).toHaveBeenCalledTimes(2);
    expect(played()).toEqual(["entrance"]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(held).toBe(false);
  });
});
