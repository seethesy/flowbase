import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeEach, vi } from "vitest";
import type { createApp as CreateApp } from "../worker/app";

// The files of one worker process run one after another in the same page
// (`isolate: false` in vite.config.ts). This file runs again before each of
// them, and leaves the next one a clean start: its own copy of the app's
// modules, and the page as it was.

// The app's modules are loaded again for every file, so none of them keeps a
// mocked import, or state such as an open question, from the file before.
// Packages (React, Testing Library) stay loaded.
vi.resetModules();
const { queryClient } = await import("../src/app/queryClient");

// Every process loads the Worker once. It has no mocked modules: the first file
// loads it here, before its own `vi.mock` calls run.
const kept = globalThis as typeof globalThis & { flowbaseTests?: { createApp: typeof CreateApp } };
kept.flowbaseTests ??= { createApp: (await import("../worker/app")).createApp };
const app = kept.flowbaseTests.createApp({
  resolveActor: async () => ({
    userId: "36000000-0000-4000-8000-000000000003",
    role: "admin",
    employmentType: "full_time",
  }),
});

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverMock;

// Each frame has a timer of its own. jsdom times all of a page's frames, and its
// own focus changes, with one: a test that ends with it on fake timers leaves it
// waiting, and no later file in the process gets a frame.
if (typeof document !== "undefined") {
  globalThis.requestAnimationFrame = (callback) => Number(setTimeout(() => callback(performance.now()), 16));
  globalThis.cancelAnimationFrame = (handle) => clearTimeout(handle);
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) =>
      app.request(`http://localhost${input}`, init),
    ),
  );
});
afterEach(cleanup);
// Each test starts with an empty data cache.
afterEach(() => queryClient.clear());
afterEach(() => vi.unstubAllGlobals());

// Files that run without a page (`@vitest-environment node`) have none to put back.
const page = typeof document === "undefined" ? [] : [document, navigator, Element.prototype, HTMLElement.prototype, HTMLImageElement.prototype, Range.prototype, URL];
// What a test, or a package that marks the page, adds or redefines, as it was
// before this file.
const before = page.map((target) => new Map(Reflect.ownKeys(target).map((key) => [key, Object.getOwnPropertyDescriptor(target, key)!])));
const { getComputedStyle, addEventListener } = globalThis;
// Listeners the app and its packages put on the whole page.
const listening: (() => void)[] = [];
if (page.length) for (const target of [window, document]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    listening.push(() => target.removeEventListener(type, listener, options));
    add(type, listener, options);
  };
}

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  if (!page.length) return;
  for (const stop of listening) stop();
  Object.assign(globalThis, { getComputedStyle, addEventListener });
  // The time field's mark that its listener is on the page.
  Reflect.deleteProperty(globalThis, "__timeInputGuard");
  page.forEach((target, index) => {
    for (const key of Reflect.ownKeys(target)) {
      const was = before[index].get(key);
      if (!was) Reflect.deleteProperty(target, key);
      else if (was.configurable) Object.defineProperty(target, key, was);
    }
  });
  for (const element of [document.documentElement, document.body]) {
    for (const name of element.getAttributeNames()) element.removeAttribute(name);
  }
  document.head.replaceChildren();
  document.body.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
