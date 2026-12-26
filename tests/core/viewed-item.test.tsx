import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useViewedItem } from "../../src/features/common/viewed-item";

// The large view of a list that loads a page at a time.
const row = (id: string) => ({ id });
const rows = (...ids: string[]) => ids.map(row);
type Props = { list: { id: string }[]; hasMore: boolean };
function view(first: Props, loadNext: () => Promise<{ id: string }[]> = async () => []) {
  const hook = renderHook(({ list, hasMore }: Props) => useViewedItem({ rows: list, hasMore, loadNext }), { initialProps: first });
  const at = () => hook.result.current.current?.id;
  const step = (by: 1 | -1) => act(async () => hook.result.current.step(by));
  return { hook, at, step, open: (id: string) => act(() => hook.result.current.open(id)) };
}

it("goes round once the list is whole, and stops at its first item before", async () => {
  const { hook, at, step, open } = view({ list: rows("a", "b", "c"), hasMore: true });
  open("a");
  expect(hook.result.current.first).toBe(true);
  await step(-1);
  expect(at()).toBe("a");
  hook.rerender({ list: rows("a", "b", "c"), hasMore: false });
  expect(hook.result.current.first).toBe(false);
  await step(-1);
  expect(at()).toBe("c");
  await step(1);
  expect(at()).toBe("a");
});

it("loads the next page at the last loaded item, once, and stays when the page doesn't load", async () => {
  let answer: (list: { id: string }[]) => void = () => {};
  const loadNext = vi.fn(() => new Promise<{ id: string }[]>((done) => { answer = done; }));
  const { hook, at, step, open } = view({ list: rows("a", "b"), hasMore: true }, loadNext);
  open("b");
  await step(1);
  await step(1);
  expect(loadNext).toHaveBeenCalledTimes(1);
  hook.rerender({ list: rows("a", "b", "c", "d"), hasMore: false });
  await act(async () => answer(rows("a", "b", "c", "d")));
  await waitFor(() => expect(at()).toBe("c"));

  const failing = view({ list: rows("a"), hasMore: true }, async () => { throw new Error("no"); });
  failing.open("a");
  await failing.step(1);
  expect(failing.at()).toBe("a");
});

it("doesn't open the next page's item for someone who has closed the view", async () => {
  let answer: (list: { id: string }[]) => void = () => {};
  const { hook, at, step, open } = view({ list: rows("a"), hasMore: true }, () => new Promise((done) => { answer = done; }));
  open("a");
  await step(1);
  act(() => hook.result.current.close());
  await act(async () => answer(rows("a", "b")));
  expect(at()).toBeUndefined();
});

it("keeps a saved item on view after it left the list, with the steps from its old place", async () => {
  const start = () => {
    const made = view({ list: rows("a", "b", "c"), hasMore: true });
    made.open("b");
    act(() => made.hook.result.current.keep(row("b")));
    made.hook.rerender({ list: rows("a", "c", "d"), hasMore: true });
    expect(made.at()).toBe("b");
    return made;
  };
  const next = start();
  await next.step(1);
  expect(next.at()).toBe("c");
  const back = start();
  await back.step(-1);
  expect(back.at()).toBe("a");
});
