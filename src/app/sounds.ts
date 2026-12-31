import { useEffect, type ReactNode } from "react";
import { DEFAULT_SOUNDS, type SoundsSetting, type SoundSwitch } from "../../shared/sounds";

// The app's soft sounds, made in the browser with the Web Audio API (no audio
// files). Every sound is played by name through playSound, so a sound can be
// changed here in one place:
//
//   entrance  Whoosh and note, as the dark logo screen starts to fade
//   page      Low whisper, one soft low breath as a page change starts
//   pop       a button or toggle press with no sound of its own
//   save      a record created or a form saved
//   delete    something deleted or removed
//   error     an error message appears
//   message   a message or notification arrives live
//
// One sound per action: a press's own sound wins over Pop, and a second sound
// within DROP_MS of the first is dropped. A press that also changes the page
// plays its Pop, then the Low whisper. The person's Message sounds switch
// governs `message`, their First-load sound switch `entrance` and their Sound
// effects switch every other sound; nothing plays while the live editor is
// open, or on print and offline pages. Until the person presses something the
// browser may keep audio suspended: a sound then waits WAKE_MS at most for it
// to start, and is otherwise skipped, never played late. Only the first-load
// sound waits for the first press instead, and that press's own sound gives
// way to it (first-load-sound.ts).

export type SoundName = "entrance" | "page" | "pop" | "save" | "delete" | "error" | "message";

// A second sound this soon after the first is dropped.
export const DROP_MS = 80;
// The longest a sound waits for the browser to start audio before any press.
export const WAKE_MS = 500;
// The player's fixed level; each recipe's gains are multiplied by it.
export const VOLUME = 0.6;

type Wave = OscillatorType;
type Voice = { stop: (at: number) => void };

// An oscillator at `f`, gliding exponentially to `endF` over `dur` when given;
// its gain rises linearly to `gain` over `attack`, then falls exponentially
// to silence at `dur`.
function tone(ctx: AudioContext, out: AudioNode, at: number, f: number, start: number, dur: number, wave: Wave, gain: number, endF?: number, attack = 0.008): Voice {
  const t = at + start;
  const osc = ctx.createOscillator();
  const level = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(f, t);
  if (endF) osc.frequency.exponentialRampToValueAtTime(endF, t + dur);
  level.gain.setValueAtTime(0, t);
  level.gain.linearRampToValueAtTime(gain, t + attack);
  level.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(level);
  level.connect(out);
  osc.start(t);
  osc.stop(t + dur + 0.02);
  return osc;
}

// White noise shaped by sin(π·p) over `dur`, through a bandpass (Q 1.2) whose
// frequency glides exponentially from `f1` to `f2`.
function noise(ctx: AudioContext, out: AudioNode, at: number, start: number, dur: number, gain: number, f1: number, f2?: number): Voice {
  const t = at + start;
  const length = Math.max(1, Math.round(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / length);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = 1.2;
  band.frequency.setValueAtTime(f1, t);
  if (f2) band.frequency.exponentialRampToValueAtTime(f2, t + dur);
  const level = ctx.createGain();
  level.gain.value = gain;
  source.connect(band);
  band.connect(level);
  level.connect(out);
  source.start(t);
  return source;
}

// How long Pop lasts, in seconds.
const POP_LENGTH = 0.045;

// The recipes. Each returns its voices so a sound can be cut short.
type Recipe = (ctx: AudioContext, out: AudioNode, at: number) => Voice[];
export const recipes: Record<SoundName, Recipe> = {
  entrance: (ctx, out, at) => [
    noise(ctx, out, at, 0, 0.7, 0.09, 300, 2200),
    tone(ctx, out, at, 523.25, 0.55, 1.3, "sine", 0.14, undefined, 0.02),
    tone(ctx, out, at, 783.99, 0.55, 1.1, "sine", 0.05, undefined, 0.02),
  ],
  page: (ctx, out, at) => [noise(ctx, out, at, 0, 0.17, 0.09, 1500, 650)],
  pop: (ctx, out, at) => [tone(ctx, out, at, 320, 0, POP_LENGTH, "sine", 0.12, 640)],
  save: (ctx, out, at) => [
    tone(ctx, out, at, 660, 0, 0.12, "sine", 0.14, 990),
    tone(ctx, out, at, 1320, 0.09, 0.18, "sine", 0.06),
  ],
  delete: (ctx, out, at) => [tone(ctx, out, at, 520, 0, 0.22, "sine", 0.13, 300)],
  error: (ctx, out, at) => [tone(ctx, out, at, 160, 0, 0.28, "sine", 0.22, 85)],
  message: (ctx, out, at) => [
    tone(ctx, out, at, 500, 0, 0.09, "sine", 0.12, 1100),
    tone(ctx, out, at, 650, 0.11, 0.1, "sine", 0.1, 1400),
  ],
};

// ---- When sounds may play ---------------------------------------------------

// Which of the person's switches governs a sound.
export const switchFor = (name: SoundName): SoundSwitch =>
  name === "message" ? "messageSounds" : name === "entrance" ? "firstLoadSound" : "soundEffects";

let switches: SoundsSetting = DEFAULT_SOUNDS;
// The person's sound switches (sound-setting.ts keeps them).
export function setSoundsOn(next: SoundsSetting) {
  switches = next;
  if (!next.soundEffects) cancelPop();
}

// Other reasons to stay quiet: the live editor is open, or a print or
// offline page is showing (sound-cues.ts sets it).
let quiet: () => boolean = () => false;
export function setQuietWhen(check: () => boolean) {
  quiet = check;
}

export const maySound = (name: SoundName) => switches[switchFor(name)] && !quiet();

// ---- The player -------------------------------------------------------------

type AudioContextClass = typeof AudioContext;
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
function audio(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === "undefined") return null;
  const Context = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextClass }).webkitAudioContext) as AudioContextClass | undefined;
  if (!Context) return null;
  try {
    ctx = new Context();
  } catch {
    return null;
  }
  master = ctx.createGain();
  master.gain.value = VOLUME;
  master.connect(ctx.destination);
  return ctx;
}

// Whether the person has pressed anything since the page loaded.
let interacted = false;
let stopWaiting = () => {};
// The last press started the first-load sound, so its own sounds (Pop, a page
// change, the save it asked for) are dropped until the next press.
let pressTaken = false;

// A press or key lets the browser start audio: make or wake the context
// then, so the press's own sound plays. A sound still waiting for the browser
// is given up, so it never plays because of the press. `taken`: the press
// starts the first-load sound, which plays instead of the press's own.
export function unlockAudio(taken = false) {
  interacted = true;
  pressTaken = taken;
  stopWaiting();
  if (!Object.values(switches).some(Boolean)) return;
  const context = audio();
  if (context?.state === "suspended") void context.resume().catch(() => undefined);
}

// Calls `run` once, as soon as the browser runs audio: now, or when a press
// lets it. A new context starts suspended even where sound is allowed, and runs
// a moment later. Returns a way to give up.
export function whenAudioRuns(run: () => void): () => void {
  const context = audio();
  if (!context || context.state === "closed") return () => {};
  let waiting = true;
  const stop = () => {
    waiting = false;
    context.removeEventListener("statechange", started);
  };
  const started = () => {
    if (!waiting || context.state !== "running") return;
    stop();
    run();
  };
  context.addEventListener("statechange", started);
  if (context.state === "running") started();
  else void context.resume().then(started).catch(() => undefined);
  return stop;
}

// Plays `name` as soon as the browser starts audio, unless that takes longer
// than WAKE_MS or the person presses something first.
function playOnceAwake(name: SoundName) {
  stopWaiting();
  const timer = setTimeout(() => stopWaiting(), WAKE_MS);
  const stop = whenAudioRuns(() => {
    clearTimeout(timer);
    playSound(name);
  });
  stopWaiting = () => {
    clearTimeout(timer);
    stop();
  };
}

let last: { name: SoundName; at: number; voices: Voice[] } | null = null;

// Plays `name` now. Returns whether it played. Dropped when its switch is off
// or the app is quiet, and within DROP_MS of the last sound, unless that was
// Pop: a page change follows it and any other sound cuts it short. Dropped too
// when the last press went to the first-load sound, unless it is a message.
// Before any press, a sound the browser still holds back waits (playOnceAwake).
export function playSound(name: SoundName): boolean {
  if (!maySound(name) || (pressTaken && name !== "entrance" && name !== "message")) return false;
  if (name === "page") playPendingPop();
  else if (name !== "pop") cancelPop();
  const now = performance.now();
  if (last && now - last.at < DROP_MS && !(last.name === "pop" && name !== "pop")) return false;
  const context = audio();
  if (!context || !master || context.state === "closed") return false;
  if (context.state !== "running") {
    if (!interacted) {
      playOnceAwake(name);
      return false;
    }
    void context.resume().catch(() => undefined);
  }
  let delay = 0;
  if (last?.name === "pop" && name === "page") delay = Math.max(0, POP_LENGTH - (now - last.at) / 1000);
  else if (last?.name === "pop" && name !== "pop") for (const voice of last.voices) voice.stop(context.currentTime);
  try {
    last = { name, at: now, voices: recipes[name](context, master, context.currentTime + delay) };
  } catch {
    return false;
  }
  return true;
}

// ---- Pop: the press with no sound of its own --------------------------------

// A link drawn as a button. Any other link makes no Pop: it changes the page,
// which has its own sound.
const BUTTON_LINK = "a.btn, a.social-button, a[role='button']";
// What counts as a press: buttons, links drawn as buttons, toggles, tabs, menu
// items, options, check boxes and radios. Text fields never sound.
const PRESSABLE = [
  BUTTON_LINK,
  "button", "summary", "input[type='checkbox']", "input[type='radio']",
  "[role='button']", "[role='switch']", "[role='tab']", "[role='radio']", "[role='checkbox']",
  "[role='menuitem']", "[role='menuitemcheckbox']", "[role='menuitemradio']", "[role='option']",
].join(", ");
// Marks a press, or everything inside an element, as having its own sound
// (a Delete, a Save): Button's `ownSound`, or the attribute itself.
export const OWN_SOUND = "data-own-sound";

// The element a click presses, or null when the click makes no Pop: not a
// press, a link in text, disabled, a form's submit (a save sounds its own
// result), or marked as having its own sound. A button with no `type` reads as
// "submit" even outside a form, so only one that has a form submits.
export function popTarget(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const pressed = target.closest(PRESSABLE);
  if (!pressed || pressed.closest("a[href]")?.matches(BUTTON_LINK) === false) return null;
  if (pressed.closest(`[${OWN_SOUND}]`)) return null;
  if (pressed.matches(":disabled, [aria-disabled='true']")) return null;
  if ((pressed instanceof HTMLButtonElement || pressed instanceof HTMLInputElement) && pressed.type === "submit" && pressed.form) return null;
  return pressed;
}

let pendingPop: ReturnType<typeof setTimeout> | undefined;
function cancelPop() {
  clearTimeout(pendingPop);
  pendingPop = undefined;
}
// Pop waits until the press's own handlers have run: a sound they play in the
// same press wins and Pop is dropped.
export function pressed(target: EventTarget | null) {
  if (!popTarget(target) || !maySound("pop")) return;
  cancelPop();
  pendingPop = setTimeout(playPendingPop, 0);
}
function playPendingPop() {
  if (pendingPop === undefined) return;
  cancelPop();
  playSound("pop");
}

// The element an Enter or Space presses: the focused one, or the option it
// points at in an open list.
export function keyPressTarget(event: KeyboardEvent): Element | null {
  if ((event.key !== "Enter" && event.key !== " ") || event.repeat || !(event.target instanceof Element)) return null;
  const option = event.target.getAttribute("aria-activedescendant");
  return popTarget((option && document.getElementById(option)) || event.target);
}

// Plays the error sound when `message` appears (an error line, a banner),
// and again when its text changes to another error.
export function useErrorSound(message: ReactNode) {
  const key = typeof message === "string" || typeof message === "number" ? message : Boolean(message);
  useEffect(() => {
    if (key) playSound("error");
  }, [key]);
}

// For tests: forget the last sound and the audio context.
export function resetSounds() {
  cancelPop();
  last = null;
  ctx = null;
  master = null;
  stopWaiting();
  stopWaiting = () => {};
  interacted = false;
  pressTaken = false;
  switches = DEFAULT_SOUNDS;
  quiet = () => false;
}
