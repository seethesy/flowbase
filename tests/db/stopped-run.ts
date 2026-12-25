import { vi } from "vitest";

// Work that starts and never answers, as when a run uses up its time or memory.
export function neverAnswers() {
  let started = () => {};
  const work = vi.fn(() => {
    started();
    return new Promise<never>(() => {});
  });
  // Starts a run and leaves it for good once it is at that work.
  const stop = (run: () => Promise<unknown>) =>
    new Promise<void>((resolve, reject) => {
      started = resolve;
      run().then(() => reject(new Error("The run finished without starting the work.")), reject);
    });
  return { work, stop };
}
