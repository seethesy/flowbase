import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { optimistic } from "../../src/app/optimistic";
import { queryClient } from "../../src/app/queryClient";
import { useResource } from "../../src/app/useResource";

// What was just saved stays on screen when a load that began before the save
// answers after it, and one new load brings the rest.
type List = { rows: string[] };
const list = (...rows: string[]): List => ({ rows });
const KEY = ["saved-value"];

// Each load waits here until the test answers it.
let loads: { answer: (value: List) => Promise<void> }[];
const load = vi.fn();
beforeEach(() => {
  loads = [];
  load.mockReset().mockImplementation(() => new Promise<List>((resolve) => {
    loads.push({ answer: async (value) => { await act(async () => { resolve(value); await settle(); }); } });
  }));
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

// A screen that has loaded `rows`.
async function open(...rows: string[]) {
  const { result } = renderHook(() => useResource<List>(KEY, load));
  await waitFor(() => expect(loads).toHaveLength(1));
  await loads[0].answer(list(...rows));
  expect(result.current.data).toEqual(list(...rows));
  return result;
}
const shown = (screen: Awaited<ReturnType<typeof open>>) => screen.current.data?.rows;

describe.each([
  ["replace", (screen: Awaited<ReturnType<typeof open>>) => screen.current.replace(list("saved"))],
  ["update", (screen: Awaited<ReturnType<typeof open>>) => screen.current.update(() => list("saved"))],
])("a save shown with %s while a load runs", (_name, save) => {
  it("stays when the load answers late, and one new load brings the rest", async () => {
    const screen = await open("old");
    act(() => screen.current.reload());
    await waitFor(() => expect(loads).toHaveLength(2));
    act(() => save(screen));
    await waitFor(() => expect(shown(screen)).toEqual(["saved"]));
    await loads[1].answer(list("old"));
    expect(shown(screen)).toEqual(["saved"]);
    expect(loads).toHaveLength(3);
    await loads[2].answer(list("saved", "by someone else"));
    expect(shown(screen)).toEqual(["saved", "by someone else"]);
    expect(loads).toHaveLength(3);
  });

  it("sends no request when nothing is loading", async () => {
    const screen = await open("old");
    act(() => save(screen));
    await act(settle);
    expect(shown(screen)).toEqual(["saved"]);
    expect(loads).toHaveLength(1);
  });
});

it("starts the first load again when a save comes before it has answered", async () => {
  const { result } = renderHook(() => useResource<List>(KEY, load));
  await waitFor(() => expect(loads).toHaveLength(1));
  act(() => result.current.update((now) => list(...now.rows, "saved")));
  await waitFor(() => expect(loads).toHaveLength(2));
  await loads[0].answer(list("old"));
  expect(result.current.data).toBeUndefined();
  await loads[1].answer(list("old", "saved"));
  expect(shown(result)).toEqual(["old", "saved"]);
});

it("answers a caller waiting for a reload with the new load, not an error", async () => {
  const screen = await open("old");
  let asked!: Promise<List | undefined>;
  act(() => { asked = screen.current.refresh(); });
  await waitFor(() => expect(loads).toHaveLength(2));
  act(() => screen.current.replace(list("saved")));
  await waitFor(() => expect(loads).toHaveLength(3));
  await loads[1].answer(list("old"));
  await loads[2].answer(list("saved", "newer"));
  await expect(asked).resolves.toEqual(list("saved", "newer"));
});

describe("a value shown before its save", () => {
  const save = () => {
    let land!: () => void;
    const saving = new Promise<void>((resolve) => { land = resolve; });
    let done!: Promise<void>;
    act(() => { done = optimistic({ queries: { queryKey: KEY }, apply: () => list("saved"), save: () => saving }); });
    return async () => { await act(async () => { land(); await done; await settle(); }); };
  };

  it("stays when a load that began during the save answers after it", async () => {
    const screen = await open("old");
    const landed = save();
    act(() => screen.current.reload());
    await waitFor(() => expect(loads).toHaveLength(2));
    await landed();
    await loads[1].answer(list("old"));
    expect(shown(screen)).toEqual(["saved"]);
    expect(loads).toHaveLength(3);
    await loads[2].answer(list("saved", "newer"));
    expect(shown(screen)).toEqual(["saved", "newer"]);
  });

  it("starts the new load once, after the last of several saves has landed", async () => {
    const screen = await open("old");
    act(() => screen.current.reload());
    await waitFor(() => expect(loads).toHaveLength(2));
    const [first, second] = [save(), save()];
    await first();
    expect(loads).toHaveLength(2);
    await second();
    expect(loads).toHaveLength(3);
    expect(shown(screen)).toEqual(["saved"]);
  });

  it("loads again what a screen opened during the save", async () => {
    const landed = save();
    const { result } = renderHook(() => useResource<List>(KEY, load));
    await waitFor(() => expect(loads).toHaveLength(1));
    await landed();
    await waitFor(() => expect(loads).toHaveLength(2));
    await loads[0].answer(list("old"));
    await loads[1].answer(list("saved"));
    expect(shown(result)).toEqual(["saved"]);
    expect(queryClient.getQueryState(KEY)?.fetchStatus).toBe("idle");
  });
});
