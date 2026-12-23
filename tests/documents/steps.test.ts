import { describe, expect, it, vi } from "vitest";
import { inSteps, turn } from "../../src/features/documents/export/steps";

// Long work cut into stretches.

function* counting(steps: number, onStep: () => void): Generator<void, string> {
  for (let step = 0; step < steps; step += 1) {
    onStep();
    yield;
  }
  return "done";
}

describe("work in steps", () => {
  it("lets other work in between two stretches", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const order: string[] = [];
    const work = inSteps(counting(6, () => { now += 3; order.push("step"); }), { stretch: 6 });
    // Someone clicks once the first stretch has begun.
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { order.push("click"); port1.close(); };
    port2.postMessage(null);
    await expect(work).resolves.toBe("done");
    vi.restoreAllMocks();
    expect(order.slice(0, 2)).toEqual(["step", "step"]);
    expect(order).toContain("click");
    expect(order.indexOf("click")).toBeLessThan(order.lastIndexOf("step"));
  });

  it("stops between two steps once it is called off", async () => {
    const stop = new AbortController();
    const onStep = vi.fn(() => { if (onStep.mock.calls.length === 3) stop.abort(); });
    await expect(inSteps(counting(100, onStep), { stretch: 0, signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(onStep).toHaveBeenCalledTimes(3);
  });

  it("goes on only while it is wanted", async () => {
    await expect(turn()).resolves.toBeUndefined();
    await expect(turn(AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  });
});
