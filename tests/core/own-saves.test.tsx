import { cleanup, renderHook, screen, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { noteOwnSave, useOwnSavesShown } from "../../src/app/own-saves";
import { markStale } from "../../src/app/queryAreas";
import { queryClient } from "../../src/app/queryClient";
import { useResource } from "../../src/app/useResource";

// A save made in something drawn over the page shows on the page at once.
const load = vi.fn();
beforeEach(() => {
  queryClient.clear();
  load.mockReset();
  load.mockImplementation(async (name: string) => `${name} ${load.mock.calls.filter(([each]) => each === name).length}`);
});
afterEach(cleanup);

function Screen({ name }: { name: string }) {
  return <p>{useResource([name], () => load(name) as Promise<string>).data}</p>;
}
// What the API client does after a save to these areas.
const save = (areas: Parameters<typeof noteOwnSave>[0]) => {
  markStale(queryClient, areas);
  noteOwnSave(areas);
};

it("loads again once what several saves left stale on view, and only that", async () => {
  render(<><Screen name="tasks" /><Screen name="staff" /></>);
  await screen.findByText("tasks 1");
  await screen.findByText("staff 1");
  renderHook(() => useOwnSavesShown());
  save(["tasks"]);
  save(["tasks"]);
  await screen.findByText("tasks 2");
  expect(load.mock.calls.map(([name]) => name)).toEqual(["tasks", "staff", "tasks"]);
});

it("doesn't load what the save already put on screen", async () => {
  render(<Screen name="tasks" />);
  await screen.findByText("tasks 1");
  const over = renderHook(() => useOwnSavesShown());
  save(["tasks"]);
  queryClient.setQueryData(["tasks"], "as saved");
  over.unmount();
  await waitFor(() => expect(screen.getByText("as saved")).toBeInTheDocument());
  expect(load).toHaveBeenCalledTimes(1);
});

it("catches up when it closes, and leaves later saves to their ping", async () => {
  render(<Screen name="tasks" />);
  await screen.findByText("tasks 1");
  const over = renderHook(() => useOwnSavesShown());
  save(["tasks"]);
  over.unmount();
  await screen.findByText("tasks 2");
  save(["tasks"]);
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(load).toHaveBeenCalledTimes(2);
});
