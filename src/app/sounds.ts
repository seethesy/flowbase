import { useEffect, type ReactNode } from "react";

// The app's soft sounds, made in the browser with the Web Audio API (no audio
// files). Every sound is played by name through playSound, so a sound can be
// changed here in one place:
//
//   entrance  Whoosh and note, as the dark logo screen starts to fade
//   page      Whisper, as a page change starts
//   pop       a button or toggle press with no sound of its own
//   save      a record created or a form saved
//   delete    something deleted or removed
//   error     an error message appears
//   message   a message or notification arrives live
//
// One sound per action: a press's own sound wins over Pop, and a second sound
// within DROP_MS of the first is dropped. No sound plays while the person's
// Sounds switch is off, while the live editor is open, or on print and offline
// pages. Before the person has interacted with the page the browser keeps
// audio suspended; the first-load sound is then skipped, never queued.

export type SoundName = "entrance" | "page" | "pop" | "save" | "delete" | "error" | "message";

// A second sound this soon after the first is dropped.
export const DROP_MS = 80;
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

// The recipes. Each returns its voices so a sound can be cut short.
type Recipe = (ctx: AudioContext, out: AudioNode, at: number) => Voice[];
export const recipes: Record<SoundName, Recipe> = {
  entrance: (ctx, out, at) => [
    noise(ctx, out, at, 0, 0.7, 0.09, 300, 2200),
    tone(ctx, out, at, 523.25, 0.55, 1.3, "sine", 0.14, undefined, 0.02),
    tone(ctx, out, at, 783.99, 0.55, 1.1, "sine", 0.05, undefined, 0.02),
  ],
  page: (ctx, out, at) => [noise(ctx, out, at, 0, 0.13, 0.08, 3200, 1200)],
  pop: (ctx, out, at) => [tone(ctx, out, at, 320, 0, 0.045, "sine", 0.12, 640)],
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

let soundsOn = true;
// The person's Sounds switch (sound-setting.ts keeps it).
export function setSoundsOn(on: boolean) {
  soundsOn = on;
  if (!on) cancelPop();
}

// Other reasons to stay quiet: the live editor is open, or a print or
// offline page is showing (sound-cues.ts sets it).
let quiet: () => boolean = () => false;
export function setQuietWhen(check: () => boolean) {
  quiet = check;
}

const mayPlay = () => soundsOn && !quiet();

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

// A press or key lets the browser start audio: make or wake the context
// then, so the press's own sound plays.
export function unlockAudio() {
  if (!soundsOn) return;
  const context = audio();
  if (context?.state === "suspended") void context.resume().catch(() => undefined);
}

let last: { name: SoundName; at: number; voices: Voice[] } | null = null;

// Plays `name` now. Returns whether it played. Dropped when sounds are off or
// quiet, within DROP_MS of the last sound (unless that was Pop, which any
// other sound cuts short), and, for the first-load sound, while the browser
// still has audio suspended.
export function playSound(name: SoundName): boolean {
  if (name !== "pop") cancelPop();
  if (!mayPlay()) return false;
  const now = performance.now();
  if (last && now - last.at < DROP_MS && !(last.name === "pop" && name !== "pop")) return false;
  const context = audio();
  if (!context || !master || context.state === "closed") return false;
  if (context.state !== "running") {
    if (name === "entrance") return false;
    void context.resume().catch(() => undefined);
  }
  if (last?.name === "pop" && name !== "pop") for (const voice of last.voices) voice.stop(context.currentTime);
  try {
    last = { name, at: now, voices: recipes[name](context, master, context.currentTime) };
  } catch {
    return false;
  }
  return true;
}

// ---- Pop: the press with no sound of its own --------------------------------

// What counts as a press: buttons, toggles, tabs, menu items, options,
// check boxes and radios. Links change the page (its own sound); text fields
// never sound.
const PRESSABLE = [
  "button", "summary", "input[type='checkbox']", "input[type='radio']",
  "[role='button']", "[role='switch']", "[role='tab']", "[role='radio']", "[role='checkbox']",
  "[role='menuitem']", "[role='menuitemcheckbox']", "[role='menuitemradio']", "[role='option']",
].join(", ");
// Marks a press, or everything inside an element, as having its own sound
// (a Delete, a Save): Button's `ownSound`, or the attribute itself.
export const OWN_SOUND = "data-own-sound";

// The element a click presses, or null when the click makes no Pop: not a
// press, a link, disabled, a form's submit (a save sounds its own result), or
// marked as having its own sound.
export function popTarget(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  const pressed = target.closest(PRESSABLE);
  if (!pressed || pressed.closest("a[href]")) return null;
  if (pressed.closest(`[${OWN_SOUND}]`)) return null;
  if (pressed.matches(":disabled, [aria-disabled='true']")) return null;
  if ((pressed instanceof HTMLButtonElement || pressed instanceof HTMLInputElement) && pressed.type === "submit") return null;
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
  if (!popTarget(target) || !mayPlay()) return;
  cancelPop();
  pendingPop = setTimeout(() => {
    pendingPop = undefined;
    playSound("pop");
  }, 0);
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
  soundsOn = true;
  quiet = () => false;
}
