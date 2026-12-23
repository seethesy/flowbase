// Long work in the browser, cut into short stretches: between two of them the
// browser answers clicks, typing and scrolling, however long the whole takes.

// How long one stretch may run, in milliseconds.
const STRETCH = 8;

// Lets everything else that is waiting go first. A message, not a timer: timers
// run once a second in a tab that is in the background, which this one is while a
// new tab waits for its PDF. Rejects once `signal` is aborted.
export function turn(signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      if (signal?.aborted) reject(signal.reason as Error);
      else resolve();
    };
    port2.postMessage(null);
  });
}

// Runs stepped work: a generator that yields wherever it may stop for a moment.
export async function inSteps<Result>(work: Generator<void, Result>, { stretch = STRETCH, signal }: { stretch?: number; signal?: AbortSignal } = {}): Promise<Result> {
  let started = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - started < stretch) continue;
    await turn(signal);
    started = performance.now();
  }
}

// Rejects when `signal` is aborted; for a race with work that can't be stopped.
export const aborted = (signal?: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal?.aborted) reject(signal.reason as Error);
    signal?.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
  });

export const isAbort = (cause: unknown) => cause instanceof DOMException && cause.name === "AbortError";
