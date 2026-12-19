import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { DROP_MS, playSound, popTarget, pressed, recipes, resetSounds, setQuietWhen, setSoundsOn, VOLUME } from "../../src/app/sounds";
import { watchArrivals } from "../../src/app/sound-cues";
import { toSounds, storedSounds } from "../../shared/sounds";

// The sound player: one sound per action (a press's own sound wins over Pop,
// a second sound within DROP_MS is dropped), the Sounds switch, the quiet
// cases, the autoplay rule for the first-load sound and the recipes.

// A stand-in AudioContext that records each oscillator's frequency and each
// noise burst, so a test can tell which recipe played.
type Played = { kind: "tone" | "noise"; at: number; frequency?: number };
let played: Played[] = [];
let state: AudioContextState = "running";
const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
class FakeContext {
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  get state() {
    return state;
  }
  resume = vi.fn(async () => {
    state = "running";
  });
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
    return { getChannelData: () => data };
  }
  createBufferSource() {
    return { buffer: null, connect: vi.fn(), start: (at: number) => played.push({ kind: "noise", at }), stop: vi.fn() };
  }
  createBiquadFilter() {
    return { type: "", Q: param(), frequency: param(), connect: vi.fn() };
  }
}

// The first tone's starting frequency of each recipe that played.
const firstTones = () => played.filter((each) => each.kind === "tone").map((each) => each.frequency);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("AudioContext", FakeContext);
  played = [];
  state = "running";
  resetSounds();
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

  it("presses marked as having their own sound, submits, links and disabled buttons make no Pop", () => {
    expect(popTarget(button("<button type='button' data-own-sound>Delete</button>"))).toBeNull();
    expect(popTarget(button("<div data-own-sound><button type='button' data-press>Delete</button></div>"))).toBeNull();
    expect(popTarget(button("<form><button data-press>Save</button></form>"))).toBeNull();
    expect(popTarget(button("<button type='submit'>Save</button>"))).toBeNull();
    expect(popTarget(button("<a href='#/events'><span data-press>Events</span></a>"))).toBeNull();
    expect(popTarget(button("<button type='button' disabled>Save</button>"))).toBeNull();
    expect(popTarget(button("<input type='text' />"))).toBeNull();
    // Toggles, tabs and check boxes are presses.
    expect(popTarget(button("<button type='button' role='tab'><span data-press>Notes</span></button>"))).not.toBeNull();
    expect(popTarget(button("<input type='checkbox' role='switch' />"))).not.toBeNull();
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

  it("any other sound cuts a Pop short instead of being dropped", () => {
    const now = vi.spyOn(performance, "now");
    now.mockReturnValue(1000);
    expect(playSound("pop")).toBe(true);
    now.mockReturnValue(1030);
    expect(playSound("page")).toBe(true);
    now.mockReturnValue(1050);
    expect(playSound("pop")).toBe(false);
  });
});

describe("when sounds stay quiet", () => {
  it("plays nothing with the Sounds switch off, Pop included", () => {
    setSoundsOn(false);
    expect(playSound("save")).toBe(false);
    pressed(button("<button type='button'>Filters</button>"));
    vi.runAllTimers();
    expect(played).toHaveLength(0);
    setSoundsOn(true);
    expect(playSound("save")).toBe(true);
  });

  it("plays nothing while the live editor is open or on a print page", () => {
    setQuietWhen(() => true);
    expect(playSound("delete")).toBe(false);
    expect(played).toHaveLength(0);
  });

  it("skips the first-load sound while the browser keeps audio suspended, but other sounds wake it", () => {
    state = "suspended";
    expect(playSound("entrance")).toBe(false);
    expect(played).toHaveLength(0);
    expect(playSound("save")).toBe(true);
  });
});

describe("the recipes", () => {
  it("Whoosh and note is a noise sweep, then C5 and G5", () => {
    playSound("entrance");
    expect(played.map((each) => each.kind)).toEqual(["noise", "tone", "tone"]);
    expect(firstTones()).toEqual([523.25, 783.99]);
    expect(played[1].at).toBeCloseTo(0.55);
  });

  it("each moment has its own sound, at the prototype's level", () => {
    expect(Object.keys(recipes).sort()).toEqual(["delete", "entrance", "error", "message", "page", "pop", "save"]);
    expect(VOLUME).toBe(0.6);
  });
});

describe("the Sounds switch's stored value", () => {
  it("is on unless it was turned off", () => {
    expect(toSounds(null)).toBe(true);
    expect(toSounds("on")).toBe(true);
    expect(toSounds("off")).toBe(false);
    expect(storedSounds(false)).toBe("off");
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
