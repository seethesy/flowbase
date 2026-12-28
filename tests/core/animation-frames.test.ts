import { afterEach, expect, it, vi } from "vitest";

// Test files share a page, so a frame one test leaves waiting must not hold up
// the frames of the next (tests/setup.ts).
afterEach(() => { vi.useRealTimers(); });

it("draws the next frame after a test left one waiting on fake timers", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  const left = vi.fn();
  requestAnimationFrame(left);
  vi.useRealTimers();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(left).not.toHaveBeenCalled();
});

it("drops a canceled frame", async () => {
  const canceled = vi.fn();
  cancelAnimationFrame(requestAnimationFrame(canceled));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(canceled).not.toHaveBeenCalled();
});
