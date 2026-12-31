import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { DROP_MS, keyPressTarget, playSound, popTarget, pressed, recipes, resetSounds, setQuietWhen, setSoundsOn, switchFor, unlockAudio, VOLUME, WAKE_MS } from "../../src/app/sounds";
import { startSoundCues, watchArrivals } from "../../src/app/sound-cues";
import { soundsChangeSchema, storedSound, toSound } from "../../shared/sounds";

// The sound player: one sound per action (a press's own sound wins over Pop,
// a second sound within DROP_MS is dropped), the three sound switches, the quiet
// cases, the autoplay rule before any press and the recipes.

// A stand-in AudioContext that records each oscillator's frequency and each
// noise burst, so a test can tell which recipe played.
type Played = { kind: "tone" | "noise"; at: number; frequency?: number };
// Each noise burst's length, level and band, as the recipe asked for them.
let bursts: { seconds?: number; level?: number; from?: number; to?: number }[] = [];
let played: Played[] = [];
let state: AudioContextState = "running";
// Whether the browser lets audio start with no press.
let allowed = true;
const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
class FakeContext {
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  get state() {
    return state;
  }
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  // Blocked, the promise stays pending, as a browser's does.
  resume = vi.fn(() => allowed
    ? Promise.resolve().then(() => { state = "running"; })
    : new Promise<void>(() => undefined));
  createGain() {
    return { gain: param(), connect: vi.fn() };
  }
  createOscillator() {
    const frequency = param();
    let first = 0;
    frequency.setValueAtTime.mockImplementation((value: number) => {
      first = value;
    });
    return { type: "sine", frequency, connect: vi.fn(), start: (at: number) => played.push({ kind: "tone", at, frequency: first }), stop: vi.fn() };
  }
  createBuffer(_channels: number, length: number) {
    const data = new Float32Array(length);
    bursts.push({ seconds: length / this.sampleRate });
    return { getChannelData: () => data };
  }
  createBufferSource() {
    return { buffer: null, connect: vi.fn(), start: (at: number) => played.push({ kind: "noise", at }), stop: vi.fn() };
  }
  createBiquadFilter() {
    const burst = bursts.at(-1)!;
    const frequency = param();
    frequency.setValueAtTime.mockImplementation((value: number) => { burst.from = value; });
    frequency.exponentialRampToValueAtTime.mockImplementation((value: number) => { burst.to = value; });
    return { type: "", Q: param(), frequency, connect: (level: { gain: { value: number } }) => { burst.level = level.gain.value; } };
  }
}

// The first tone's starting frequency of each recipe that played.
const firstTones = () => played.filter((each) => each.kind === "tone").map((each) => each.frequency);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("AudioContext", FakeContext);
  played = [];
  bursts = [];
  state = "running";
  allowed = true;
  resetSounds();
  setSoundsOn({ soundEffects: true, firstLoadSound: true, messageSounds: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function button(html: string) {
  document.body.innerHTML = html;
  return document.body.querySelector("[data-press]") ?? document.body.firstElementChild!;
}

describe("one sound per action", () => {
  it("a plain button press plays Pop once, after its handlers", () => {
    const target = button("<button type='button'>Filters</button>");
    pressed(target);
    expect(played).toHaveLength(0);
    vi.runAllTimers();
    expect(firstTones()).toEqual([320]);
  });

  it("a sound the press plays itself wins: Pop is dropped", () => {
    const target = button("<button type='button'>Delete</button>");
    pressed(target);
    playSound("delete");
    vi.runAllTimers();
    expect(firstTones()).toEqual([520]);
  });

  it("presses marked as having their own sound, form submits, links in text and disabled buttons make no Pop", () => {
    expect(popTarget(button("<button type='button' data-own-sound>Delete</button>"))).toBeNull();
    expect(popTarget(button("<div data-own-sound><button type='button' data-press>Delete</button></div>"))).toBeNull();
    expect(popTarget(button("<form><button data-press>Save</button></form>"))).toBeNull();
    expect(popTarget(button("<div><form id='f'></form><button form='f' data-press>Save</button></div>"))).toBeNull();
    expect(popTarget(button("<a href='#/events'><span data-press>Events</span></a>"))).toBeNull();
    expect(popTarget(button("<button type='button' disabled>Save</button>"))).toBeNull();
    expect(popTarget(button("<a class='btn' href='#/events' aria-disabled='true'>Events</a>"))).toBeNull();
    expect(popTarget(button("<input type='text' />"))).toBeNull();
    // Toggles, tabs and check boxes are presses.
    expect(popTarget(button("<button type='button' role='tab'><span data-press>Notes</span></button>"))).not.toBeNull();
    expect(popTarget(button("<input type='checkbox' role='switch' />"))).not.toBeNull();
  });

  it("a button with no type outside a form, Cancel in a form and a link drawn as a button make a Pop", () => {
    expect(popTarget(button("<button>Export CSV</button>"))).not.toBeNull();
    expect(popTarget(button("<form><button type='button' data-press>Cancel</button></form>"))).not.toBeNull();
    expect(popTarget(button("<a class='btn btn-outline' href='#/events'><span data-press>Open</span></a>"))).not.toBeNull();
    expect(popTarget(button("<p>See <a class='text-link' href='#/events' data-press>the events</a>.</p>"))).toBeNull();
  });

  it("Enter and Space press the focused button, or the option an open list points at", () => {
    const key = (target: Element, name: string) => {
      const found: { target?: Element | null } = {};
      const read = (event: KeyboardEvent) => { found.target = keyPressTarget(event); };
      document.addEventListener("keydown", read, { once: true });
      target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
      return found.target;
    };
    const plain = button("<button>Filters</button>");
    expect(key(plain, "Enter")).toBe(plain);
    expect(key(plain, " ")).toBe(plain);
    expect(key(plain, "a")).toBeNull();
    const list = button("<div><button data-press aria-activedescendant='o'>Type</button><div role='option' id='o'>Core</div></div>");
    expect(key(list, "Enter")?.id).toBe("o");
    // An option with a sound of its own (Delete) makes no Pop by key either.
    document.getElementById("o")!.setAttribute("data-own-sound", "");
    expect(key(list, "Enter")).toBeNull();
  });

  it("a control that handles Enter itself makes one Pop; one that leaves it to the browser's click makes none twice", () => {
    const stop = startSoundCues(new QueryClient());
    try {
      const target = button("<button>Type</button>") as HTMLButtonElement;
      const enter = () => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      enter();
      vi.runAllTimers();
      expect(played).toHaveLength(0);
      target.addEventListener("keydown", (event) => event.preventDefault());
      enter();
      vi.runAllTimers();
      expect(firstTones()).toEqual([320]);
    } finally {
      stop();
    }
  });

  it("drops a second sound within 80 ms, then plays the next one", () => {
    expect(DROP_MS).toBe(80);
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(1000);
    expect(playSound("save")).toBe(true);
    now.mockReturnValue(1050);
    expect(playSound("error")).toBe(false);
    now.mockReturnValue(1100);
    expect(playSound("message")).toBe(true);
    expect(firstTones()).toEqual([660, 1320, 500, 650]);
  });

  it("a press that changes the page plays its Pop, then Low whisper after it", () => {
    pressed(button("<a class='btn' href='#/events'>Events</a>"));
    playSound("page");
    vi.runAllTimers();
    expect(played.map((each) => each.kind)).toEqual(["tone", "noise"]);
    expect(played[1].at).toBeGreaterThan(played[0].at);
  });

  it("any other sound cuts a Pop short instead of being dropped", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(1000);
    expect(playSound("pop")).toBe(true);
    now.mockReturnValue(1030);
    expect(playSound("save")).toBe(true);
    now.mockReturnValue(1050);
    expect(playSound("pop")).toBe(false);
  });
});

describe("when sounds stay quiet", () => {
  it("Message sounds governs the message sound, First-load sound the first load's and Sound effects every other", () => {
    const names = Object.keys(recipes) as (keyof typeof recipes)[];
    expect(names.filter((name) => switchFor(name) === "messageSounds")).toEqual(["message"]);
    expect(names.filter((name) => switchFor(name) === "firstLoadSound")).toEqual(["entrance"]);
  });

  it("the first-load sound plays with sound effects off, and never with its own switch off", () => {
    setSoundsOn({ soundEffects: false, firstLoadSound: true, messageSounds: false });
    expect(playSound("entrance")).toBe(true);
    setSoundsOn({ soundEffects: true, firstLoadSound: false, messageSounds: true });
    expect(playSound("entrance")).toBe(false);
  });

  it("with only message sounds on, presses, saves and page changes are silent", () => {
    setSoundsOn({ soundEffects: false, firstLoadSound: false, messageSounds: true });
    expect(playSound("save")).toBe(false);
    expect(playSound("page")).toBe(false);
    pressed(button("<button type='button'>Filters</button>"));
    vi.runAllTimers();
    expect(played).toHaveLength(0);
    expect(playSound("message")).toBe(true);
  });

  it("with only sound effects on, a new message is silent and doesn't take a press's Pop", () => {
    setSoundsOn({ soundEffects: true, firstLoadSound: true, messageSounds: false });
    pressed(button("<button type='button'>Filters</button>"));
    expect(playSound("message")).toBe(false);
    vi.runAllTimers();
    expect(firstTones()).toEqual([320]);
  });

  it("plays nothing while the live editor is open or on a print page", () => {
    setQuietWhen(() => true);
    expect(playSound("delete")).toBe(false);
    expect(played).toHaveLength(0);
  });

  it("plays a sound that comes before any press once a browser that allows it has started audio", async () => {
    state = "suspended";
    playSound("message");
    expect(played).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(WAKE_MS);
    expect(firstTones()).toEqual([500, 650]);
  });

  it("skips it in a browser that blocks audio, and never plays it late", async () => {
    state = "suspended";
    allowed = false;
    playSound("message");
    await vi.advanceTimersByTimeAsync(WAKE_MS);
    // The first press starts audio: only its own sound plays.
    allowed = true;
    unlockAudio();
    pressed(button("<button>Filters</button>"));
    await vi.advanceTimersByTimeAsync(WAKE_MS);
    expect(firstTones()).toEqual([320]);
  });

  it("a press while a sound still waits gives it up", async () => {
    state = "suspended";
    playSound("message");
    unlockAudio();
    await vi.advanceTimersByTimeAsync(WAKE_MS);
    expect(played).toHaveLength(0);
    expect(playSound("save")).toBe(true);
  });

  it("the press that starts the first-load sound drops its own Pop, page change and save; the next press has its own", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(1000);
    unlockAudio(true);
    expect(playSound("entrance")).toBe(true);
    pressed(button("<button>Filters</button>"));
    vi.runAllTimers();
    now.mockReturnValue(2000);
    expect(playSound("page")).toBe(false);
    expect(playSound("save")).toBe(false);
    // A message isn't the press's sound.
    expect(playSound("message")).toBe(true);
    now.mockReturnValue(3000);
    unlockAudio();
    pressed(button("<button>Filters</button>"));
    vi.runAllTimers();
    expect(firstTones()).toEqual([523.25, 783.99, 500, 650, 320]);
  });
});

describe("the recipes", () => {
  it("Whoosh and note is a noise sweep, then C5 and G5", () => {
    playSound("entrance");
    expect(played.map((each) => each.kind)).toEqual(["noise", "tone", "tone"]);
    expect(firstTones()).toEqual([523.25, 783.99]);
    expect(played[1].at).toBeCloseTo(0.55);
  });

  it("Low whisper is one 0.17 second noise from 1500 Hz down to 650 Hz at 0.09", () => {
    playSound("page");
    expect(played.map((each) => each.kind)).toEqual(["noise"]);
    expect(bursts).toHaveLength(1);
    expect(bursts[0].seconds).toBeCloseTo(0.17);
    expect(bursts[0]).toMatchObject({ level: 0.09, from: 1500, to: 650 });
  });

  it("the other sounds keep their pitches", () => {
    const now = vi.spyOn(performance, "now");
    const pitches: Record<string, (number | undefined)[]> = {};
    (["entrance", "pop", "save", "delete", "error", "message"] as const).forEach((name, index) => {
      played = [];
      now.mockReturnValue(1000 * (index + 1));
      playSound(name);
      pitches[name] = firstTones();
    });
    expect(pitches).toEqual({ entrance: [523.25, 783.99], pop: [320], save: [660, 1320], delete: [520], error: [160], message: [500, 650] });
    expect(bursts).toEqual([expect.objectContaining({ level: 0.09, from: 300, to: 2200 })]);
  });

  it("each moment has its own sound, at the prototype's level", () => {
    expect(Object.keys(recipes).sort()).toEqual(["delete", "entrance", "error", "message", "page", "pop", "save"]);
    expect(VOLUME).toBe(0.6);
  });
});

describe("the sound switches' stored values", () => {
  it("with nothing stored, sound effects are off, first-load sound and message sounds on", () => {
    expect(toSound("soundEffects", null)).toBe(false);
    expect(toSound("firstLoadSound", null)).toBe(true);
    expect(toSound("messageSounds", null)).toBe(true);
    for (const which of ["soundEffects", "firstLoadSound", "messageSounds"] as const) {
      expect(toSound(which, storedSound(true))).toBe(true);
      expect(toSound(which, storedSound(false))).toBe(false);
    }
  });

  it("a change names at least one switch", () => {
    expect(soundsChangeSchema.safeParse({ messageSounds: false }).success).toBe(true);
    expect(soundsChangeSchema.safeParse({}).success).toBe(false);
  });
});

describe("new messages and notifications", () => {
  it("plays Bubble when an unread count goes up, never for the first count", () => {
    const client = new QueryClient();
    const stop = watchArrivals(client);
    const now = vi.spyOn(performance, "now");
    try {
      now.mockReturnValue(1000);
      client.setQueryData(["messages", "list"], { unreadTotal: 2 });
      expect(played).toHaveLength(0);
      now.mockReturnValue(2000);
      client.setQueryData(["messages", "list"], { unreadTotal: 1 });
      expect(played).toHaveLength(0);
      now.mockReturnValue(3000);
      client.setQueryData(["messages", "list"], { unreadTotal: 3 });
      expect(firstTones()).toEqual([500, 650]);
      now.mockReturnValue(4000);
      client.setQueryData(["notifications", "inbox"], { unreadCount: 0 });
      now.mockReturnValue(5000);
      client.setQueryData(["notifications", "inbox"], { unreadCount: 1 });
      expect(firstTones()).toEqual([500, 650, 500, 650]);
    } finally {
      stop();
    }
  });
});
