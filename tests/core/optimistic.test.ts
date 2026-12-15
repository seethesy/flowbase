import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { mapRecords, optimistic } from "../../src/app/optimistic";

// The shared optimistic-update helper: apply at once, commit the
// server's answer, roll back on failure, and queue saves for the same line.
type Row = { id: string; done: boolean };
const rows = (): { lines: Row[] } => ({ lines: [{ id: "a", done: false }, { id: "b", done: false }] });
const tick = (data: unknown, id: string, done: boolean) =>
  mapRecords<Row>(data, new Set([id]), (row) => ({ ...row, done }));

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["list"], rows());
  return client;
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const doneOf = (client: QueryClient, id: string) =>
  (client.getQueryData(["list"]) as { lines: Row[] }).lines.find((row) => row.id === id)?.done;

describe("optimistic", () => {
  it("applies the change before the save answers, then keeps the server's answer", async () => {
    const client = setup();
    const save = deferred<Row>();
    const write = optimistic({
      client,
      queries: { queryKey: ["list"] },
      apply: (data) => tick(data, "a", true),
      save: () => save.promise,
      commit: (data, answer) => mapRecords<Row>(data, new Set([answer.id]), () => answer),
    });
    await Promise.resolve();
    expect(doneOf(client, "a")).toBe(true);
    save.resolve({ id: "a", done: true });
    await write;
    expect(doneOf(client, "a")).toBe(true);
    expect(doneOf(client, "b")).toBe(false);
  });

  it("commits the server's answer even when the change shows nothing at once", async () => {
    const client = setup();
    await optimistic({
      client,
      queries: { queryKey: ["list"], exact: true },
      apply: (data) => data,
      save: async () => ({ id: "c", done: true }),
      commit: (data, row) => ({ lines: [...(data as { lines: Row[] }).lines, row] }),
      queue: "row:c",
    });
    expect(doneOf(client, "c")).toBe(true);
  });

  it("puts the old data back and throws when the save fails", async () => {
    const client = setup();
    const before = client.getQueryData(["list"]);
    const write = optimistic({
      client,
      queries: { queryKey: ["list"] },
      apply: (data) => tick(data, "a", true),
      save: () => Promise.reject(new Error("Nope.")),
    });
    await expect(write).rejects.toThrow("Nope.");
    expect(client.getQueryData(["list"])).toStrictEqual(before);
    expect(doneOf(client, "a")).toBe(false);
  });

  it("runs saves for the same line one after another, and the last one decides", async () => {
    const client = setup();
    const order: string[] = [];
    const first = deferred<Row>();
    const second = deferred<Row>();
    const write = (done: boolean, answer: Promise<Row>) => optimistic({
      client,
      queries: { queryKey: ["list"] },
      apply: (data) => tick(data, "a", done),
      save: () => { order.push(done ? "check" : "uncheck"); return answer; },
      commit: (data, row) => mapRecords<Row>(data, new Set([row.id]), () => row),
      queue: "line:a",
    });
    const one = write(true, first.promise);
    const two = write(false, second.promise);
    await Promise.resolve();
    // Both clicks show; only the first save has been sent.
    expect(doneOf(client, "a")).toBe(false);
    expect(order).toEqual(["check"]);
    first.resolve({ id: "a", done: true });
    await one;
    // The first answer doesn't undo the second click while its save is queued.
    expect(doneOf(client, "a")).toBe(false);
    await Promise.resolve();
    expect(order).toEqual(["check", "uncheck"]);
    second.resolve({ id: "a", done: false });
    await two;
    expect(doneOf(client, "a")).toBe(false);
  });

  it("loads the data again instead of rolling back over a newer change", async () => {
    const client = setup();
    let loads = 0;
    client.setQueryDefaults(["list"], { queryFn: async () => { loads += 1; return rows(); } });
    const observer = client.getQueryCache().find({ queryKey: ["list"] });
    expect(observer).toBeDefined();
    const save = deferred<Row>();
    const write = optimistic({
      client,
      queries: { queryKey: ["list"] },
      apply: (data) => tick(data, "a", true),
      save: () => save.promise,
    });
    await Promise.resolve();
    // Something else changes the list meanwhile (another line's answer).
    client.setQueryData(["list"], tick(client.getQueryData(["list"]), "b", true));
    save.reject(new Error("Nope."));
    await expect(write).rejects.toThrow("Nope.");
    // Not put back over line b's change; the query is marked to load again.
    expect(doneOf(client, "b")).toBe(true);
    expect(client.getQueryCache().find({ queryKey: ["list"] })?.state.isInvalidated).toBe(true);
    expect(loads).toBe(0);
  });
});

describe("mapRecords", () => {
  it("changes or removes records by id in any shape, keeping untouched parts", () => {
    const data = {
      pages: [{ rows: [{ id: "a", n: 1 }, { id: "b", n: 2 }], next: null }],
      sections: { overdue: [{ id: "c", n: 3 }], today: [{ id: "a", n: 1 }] },
    };
    const next = mapRecords<{ id: string; n: number }>(data, new Set(["a"]), () => null) as typeof data;
    expect(next.pages[0].rows).toEqual([{ id: "b", n: 2 }]);
    expect(next.sections.today).toEqual([]);
    expect(next.sections.overdue).toBe(data.sections.overdue);
    expect(data.pages[0].rows).toHaveLength(2);
    expect(mapRecords(data, new Set(["z"]), () => null)).toBe(data);
  });
});
