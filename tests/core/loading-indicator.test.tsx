import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOADING_DELAY_MS, LoadingIndicator, TopLoadingBar } from "../../src/components/shared/loading";
import { LoadingSkeleton } from "../../src/components/shared";

// The in-place spinner and the top bar show only after the
// delay, so a fast load doesn't flash, and the status is announced throughout.
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const withQueries = (children: React.ReactNode, client = new QueryClient()) =>
  <QueryClientProvider client={client}>{children}</QueryClientProvider>;

describe("the loading indicator", () => {
  it("announces Loading… at once and shows the spinner only after the delay", () => {
    render(<LoadingIndicator />);
    const status = screen.getByRole("status", { name: "Loading records" });
    expect(status).toHaveTextContent("Loading…");
    expect(status.querySelector(".loading-spinner")).toBeNull();
    expect(status.querySelector(".sr-only")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS - 1); });
    expect(status.querySelector(".loading-spinner")).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(status.querySelector(".loading-spinner")).not.toBeNull();
    expect(status.querySelector(".loading-text")).toHaveTextContent("Loading…");
  });

  it("says what is loading, and LoadingSkeleton is the same indicator", () => {
    render(<LoadingSkeleton label="Loading proposal…" />);
    expect(screen.getByRole("status", { name: "Loading records" })).toHaveTextContent("Loading proposal…");
  });

  it("never shows when the load ends before the delay", () => {
    const { unmount } = render(withQueries(<><TopLoadingBar /><LoadingIndicator /></>));
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS / 2); });
    expect(document.querySelector(".loading-spinner")).toBeNull();
    expect(document.querySelector("[data-loading-bar]")).toBeNull();
    unmount();
  });

  it("runs the top bar while a part is loading, after the delay, and stops when it's done", () => {
    function Page({ loading }: { loading: boolean }) {
      return <><TopLoadingBar />{loading && <LoadingIndicator />}</>;
    }
    const client = new QueryClient();
    const { rerender } = render(withQueries(<Page loading />, client));
    expect(document.querySelector("[data-loading-bar]")).toBeNull();
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS); });
    expect(document.querySelector("[data-loading-bar]")).not.toBeNull();
    rerender(withQueries(<Page loading={false} />, client));
    expect(document.querySelector("[data-loading-bar]")).toBeNull();
  });

  it("runs the top bar for a first load but not for a background refresh", async () => {
    const client = new QueryClient();
    let resolve: (value: string) => void = () => {};
    const first = client.fetchQuery({ queryKey: ["slow"], queryFn: () => new Promise<string>((done) => { resolve = done; }) });
    render(withQueries(<TopLoadingBar />, client));
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS); });
    expect(document.querySelector("[data-loading-bar]")).not.toBeNull();
    await act(async () => { resolve("ready"); await first; });
    // TanStack Query tells observers on its next tick.
    act(() => { vi.advanceTimersByTime(1); });
    expect(document.querySelector("[data-loading-bar]")).toBeNull();
    // A refresh of data already on screen.
    act(() => { void client.refetchQueries({ queryKey: ["slow"] }); });
    act(() => { vi.advanceTimersByTime(LOADING_DELAY_MS * 2); });
    expect(document.querySelector("[data-loading-bar]")).toBeNull();
  });
});
