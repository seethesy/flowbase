import type { BrowserContext, Page } from "@playwright/test";
import { expect } from "./auth-fixture";
import { caughtUp } from "./settled";
import { DROP_MS } from "../../src/app/sounds";
import { browserDb } from "./database";
import { saveSounds } from "../../worker/records/settings/users";
import type { SoundsChange } from "../../shared/sounds";
import type { Role } from "../../shared/access";

// Hearing the app's soft sounds in a spec: each recipe is told by its first
// oscillator's pitch or its noise sweep's starting band, so the checks read the
// sounds, not audio.

export type Sound = "entrance" | "page" | "pop" | "save" | "delete" | "error" | "message";

const TONES: Record<number, Sound> = { 320: "pop", 660: "save", 520: "delete", 160: "error", 500: "message" };
const BANDS: Record<number, Sound> = { 300: "entrance", 1500: "page" };

// A stand-in AudioContext that records what plays. Like a browser that blocks
// sound until a press, a new context starts suspended until someone has pressed
// something in the tab, and resume() stays pending until then.
export async function recordSounds(target: Page | BrowserContext) {
  await target.addInitScript(({ tones, bands }) => {
    const heard: string[] = [];
    (window as unknown as { heardSounds: string[] }).heardSounds = heard;
    const hear = (name: string) => {
      heard.push(name);
      (window as unknown as { heardAt: number }).heardAt = performance.now();
    };
    const ACTIVE = "flowbase.test.pressed";
    for (const press of ["pointerdown", "keydown"]) document.addEventListener(press, () => sessionStorage.setItem(ACTIVE, "1"), true);
    const param = (onFirst?: (value: number) => void) => {
      let first = true;
      return {
        value: 0,
        setValueAtTime(value: number) {
          if (first && onFirst) onFirst(value);
          first = false;
        },
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
      };
    };
    const node = () => ({ connect() {}, disconnect() {} });
    class RecordingContext extends EventTarget {
      currentTime = 0;
      sampleRate = 8000;
      destination = node();
      state: AudioContextState = sessionStorage.getItem(ACTIVE) ? "running" : "suspended";
      private blocked: (() => void)[] = [];
      resume() {
        if (!sessionStorage.getItem(ACTIVE)) return new Promise<void>((resolve) => this.blocked.push(resolve));
        this.state = "running";
        this.dispatchEvent(new Event("statechange"));
        this.blocked.splice(0).forEach((resolve) => resolve());
        return Promise.resolve();
      }
      createGain() {
        return { ...node(), gain: param() };
      }
      createOscillator() {
        return { ...node(), type: "sine", frequency: param((value) => { if (tones[value]) hear(tones[value]); }), start() {}, stop() {} };
      }
      createBuffer(_channels: number, length: number) {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      }
      createBufferSource() {
        return { ...node(), buffer: null, start() {}, stop() {} };
      }
      createBiquadFilter() {
        return { ...node(), type: "", Q: param(), frequency: param((value) => { if (bands[value]) hear(bands[value]); }) };
      }
    }
    Object.defineProperty(window, "AudioContext", { value: RecordingContext, configurable: true, writable: true });
  }, { tones: TONES, bands: BANDS });
}

// Records what plays on the browser's own AudioContext, whose autoplay rule
// then decides. Only sounds started while it runs count.
export async function recordRealSounds(target: Page | BrowserContext) {
  await target.addInitScript(({ tones, bands }) => {
    const heard: string[] = [];
    (window as unknown as { heardSounds: string[] }).heardSounds = heard;
    const watch = (context: BaseAudioContext, param: AudioParam, names: Record<number, string>) => {
      const set = param.setValueAtTime.bind(param);
      let first = true;
      param.setValueAtTime = (value, at) => {
        if (first && names[value]) heard.push(context.state === "running" ? names[value] : `${names[value]} (not running)`);
        first = false;
        return set(value, at);
      };
    };
    const oscillator = BaseAudioContext.prototype.createOscillator;
    BaseAudioContext.prototype.createOscillator = function (this: BaseAudioContext) {
      const node = oscillator.call(this);
      watch(this, node.frequency, tones);
      return node;
    };
    const filter = BaseAudioContext.prototype.createBiquadFilter;
    BaseAudioContext.prototype.createBiquadFilter = function (this: BaseAudioContext) {
      const node = filter.call(this);
      watch(this, node.frequency, bands);
      return node;
    };
  }, { tones: TONES, bands: BANDS });
}

// Sets a person's sound switches before their page loads.
export const setSounds = (user: { id: string; role: Role }, change: SoundsChange) =>
  browserDb((db) => saveSounds(db, { userId: user.id, role: user.role }, change));

export const heard = (page: Page) => page.evaluate(() => [...(window as unknown as { heardSounds: string[] }).heardSounds]);
// Forgets what was heard, once the last press's Pop (played just after its
// handlers) has played and the app would play a sound again: it drops one
// that follows another within DROP_MS.
export async function forget(page: Page) {
  await caughtUp(page);
  await page.waitForFunction((drop) => performance.now() - ((window as unknown as { heardAt?: number }).heardAt ?? -drop) >= drop, DROP_MS);
  await page.evaluate(() => { (window as unknown as { heardSounds: string[] }).heardSounds.length = 0; });
}
// Exactly `sounds` were heard, and nothing more once the page has caught up:
// a second sound comes from the same press or answer as the first.
export async function expectHeard(page: Page, sounds: Sound[]) {
  await expect.poll(() => heard(page)).toEqual(sounds);
  await caughtUp(page);
  expect(await heard(page)).toEqual(sounds);
}
