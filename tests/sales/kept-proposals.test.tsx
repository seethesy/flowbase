import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearLoaded, queryClient } from "../../src/app/queryClient";
import { refetchInBackground, resetRefetchCauses } from "../../src/app/refetch-causes";
import { useResource } from "../../src/app/useResource";
import { usePdfActions } from "../../src/components/print/pdf-actions";
import { useMadePdf } from "../../src/features/documents/export/made-pdf";
import { recentPdfs } from "../../src/features/documents/recent-pdfs";
import { keptProposals, proposalKey } from "../../src/features/sales/kept-proposals";
import { lastOpened } from "../../src/features/sales/last-opened";

// The last two proposals opened stay loaded: which ones, what is released, and what
// a page finds when it is opened again.

describe("the last things opened", () => {
  const opened = (order: string) => {
    const gone: string[] = [];
    const kept = lastOpened<string>(2, (_value, key) => gone.push(key));
    for (const key of order) kept.open(key, () => key);
    return { kept: kept.keys().join(""), gone: gone.join("") };
  };
  it("keeps two, and lets the one opened first go", () => {
    expect(opened("AB")).toEqual({ kept: "AB", gone: "" });
    expect(opened("ABC")).toEqual({ kept: "BC", gone: "A" });
  });
  it("doesn't count looking again as opening", () => {
    expect(opened("ABA")).toEqual({ kept: "AB", gone: "" });
    expect(opened("ABAC")).toEqual({ kept: "BC", gone: "A" });
  });
  it("counts one that had gone as opened again", () => {
    expect(opened("ABCA")).toEqual({ kept: "CA", gone: "AB" });
  });
  it("lets everything go at once", () => {
    const gone: string[] = [];
    const kept = lastOpened<string>(2, (_value, key) => gone.push(key));
    kept.open("A", () => "a");
    kept.open("B", () => "b");
    kept.clear();
    expect([kept.keys(), gone]).toEqual([[], ["A", "B"]]);
  });
});

const links = new Set<string>();
let made = 0;
beforeEach(() => {
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    const url = `blob:${(made += 1)}`;
    links.add(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => { links.delete(url); });
});
afterEach(() => {
  clearLoaded();
  resetRefetchCauses();
  links.clear();
  vi.restoreAllMocks();
});
const file = (name: string) => {
  const blob = new Blob([name]);
  return { blob, url: URL.createObjectURL(blob) };
};

describe("kept proposals", () => {
  it("hold two documents after five proposals", () => {
    const files = ["1", "2", "3", "4", "5"].map((id) => {
      keptProposals.open(id);
      const pdf = file(id);
      expect(keptProposals.keep(id, `v${id}`, pdf)).toBe(true);
      return pdf;
    });
    expect(keptProposals.ids()).toEqual(["4", "5"]);
    expect([...links]).toEqual([files[3].url, files[4].url]);
    expect(keptProposals.file("3", "v3")).toBeNull();
    expect(keptProposals.file("5", "v5")).toBe(files[4]);
  });

  it("hold a document for its version only, and one for each proposal", () => {
    keptProposals.open("1");
    keptProposals.keep("1", "old", file("old"));
    expect(keptProposals.file("1", "new")).toBeNull();
    const next = file("new");
    keptProposals.keep("1", "new", next);
    expect(keptProposals.file("1", "old")).toBeNull();
    expect([...links]).toEqual([next.url]);
  });

  it("leave a proposal that isn't open on a page to whoever made it", () => {
    expect(keptProposals.keep("1", "v1", file("1"))).toBe(false);
    expect(keptProposals.file("1", "v1")).toBeNull();
  });

  it("are gone, data and documents, once the person signs out", () => {
    keptProposals.open("1");
    keptProposals.keep("1", "v1", file("1"));
    queryClient.setQueryData(proposalKey("1"), { version: 1 });
    clearLoaded();
    expect(keptProposals.ids()).toEqual([]);
    expect(links.size).toBe(0);
    expect(queryClient.getQueryCache().getAll()).toEqual([]);
  });
});

// A page of proposal 1, whose record says its version, and of the client it names.
const load = vi.fn<() => Promise<{ version: number }>>();
const loadClient = vi.fn(async () => "Juniper & Co.");
function openPage() {
  return renderHook(() => {
    const detail = useResource(proposalKey("1"), load, { skipOutdated: true });
    useResource(["clients", "1"], loadClient);
    return detail;
  });
}
const leave = (page: ReturnType<typeof openPage>) => {
  keptProposals.leave("1");
  page.unmount();
};

describe("a kept proposal's page", () => {
  beforeEach(() => {
    load.mockReset().mockResolvedValue({ version: 1 });
    loadClient.mockClear();
  });

  it("has its data at once however long it was left", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const page = openPage();
    await waitFor(() => expect(page.result.current.data).toEqual({ version: 1 }));
    keptProposals.open("1");
    leave(page);
    vi.advanceTimersByTime(60 * 60_000);
    const back = openPage();
    expect(back.result.current).toMatchObject({ data: { version: 1 }, loading: false });
    expect(queryClient.getQueryData(["clients", "1"])).toBe("Juniper & Co.");
    vi.useRealTimers();
    await act(async () => {});
  });

  it("follows someone else's change while it is away", async () => {
    const page = openPage();
    await waitFor(() => expect(page.result.current.data).toEqual({ version: 1 }));
    keptProposals.open("1");
    leave(page);
    load.mockResolvedValue({ version: 2 });
    refetchInBackground(queryClient, (query) => query.queryKey[0] !== "ui-copy", "ping", ["proposals"]);
    await waitFor(() => expect(queryClient.getQueryData(proposalKey("1"))).toEqual({ version: 2 }));
    // The rest of the page's data waits for the page.
    expect(loadClient).toHaveBeenCalledTimes(1);
    expect(openPage().result.current).toMatchObject({ data: { version: 2 }, loading: false });
  });

  it("shows no copy that is known to be out of date", async () => {
    const page = openPage();
    await waitFor(() => expect(page.result.current.data).toEqual({ version: 1 }));
    keptProposals.open("1");
    leave(page);
    // A save marks the areas it changed stale before it is answered.
    await queryClient.invalidateQueries({ queryKey: proposalKey("1"), refetchType: "none" });
    load.mockResolvedValue({ version: 2 });
    const back = openPage();
    expect(back.result.current).toMatchObject({ data: undefined, loading: true });
    await waitFor(() => expect(back.result.current).toMatchObject({ data: { version: 2 }, loading: false }));
  });

  it("shows the copy it has when it can't load again", async () => {
    const page = openPage();
    await waitFor(() => expect(page.result.current.data).toEqual({ version: 1 }));
    keptProposals.open("1");
    leave(page);
    await queryClient.invalidateQueries({ queryKey: proposalKey("1"), refetchType: "none" });
    load.mockRejectedValue(new Error("No signal"));
    const back = openPage();
    await waitFor(() => expect(back.result.current).toMatchObject({ data: { version: 1 }, loading: false }));
  });
});

describe("a page opened on links that have expired", () => {
  const opened = (load: () => Promise<{ until: string }>) =>
    renderHook(() => useResource(["links"], load, { expiresAt: (data) => data.until }));
  const minutes = (count: number) => new Date(Date.now() + count * 60_000).toISOString();

  it("shows its data at once and says that new links are on their way, once", async () => {
    queryClient.setQueryData(["links"], { until: minutes(-1) });
    const until = minutes(5);
    const page = opened(async () => ({ until }));
    expect(page.result.current).toMatchObject({ data: { until: expect.any(String) }, loading: false, renewing: true });
    await waitFor(() => expect(page.result.current).toMatchObject({ data: { until }, renewing: false }));
    // Links that expire while it is open don't take away what it shows.
    queryClient.setQueryData(["links"], { until: minutes(-1) });
    await waitFor(() => expect(page.result.current.data).toEqual({ until }));
    expect(page.result.current.renewing).toBe(false);
  });

  it("goes on with what there is when they can't be renewed", async () => {
    queryClient.setQueryData(["links"], { until: minutes(-1) });
    const page = opened(async () => { throw new Error("No signal"); });
    await waitFor(() => expect(page.result.current).toMatchObject({ data: { until: expect.any(String) }, renewing: false }));
  });

  it("doesn't wait for links that still work", () => {
    queryClient.setQueryData(["links"], { until: minutes(5) });
    expect(opened(async () => ({ until: minutes(5) })).result.current.renewing).toBe(false);
  });
});

describe("Open PDF", () => {
  it("says so when the browser doesn't open the new tab", async () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    const { result } = renderHook(() => usePdfActions(async () => file("BEO")));
    await act(() => result.current.open());
    expect(result.current).toMatchObject({ opening: false, error: "Your browser blocked the new tab. Press Open PDF again." });
  });
});

describe("the documents' PDFs", () => {
  it("stay for the last two files opened, and one made again takes its place", () => {
    const [first, second, third, again] = ["1", "2", "3", "3"].map(file);
    expect([recentPdfs.keep("v1", first), recentPdfs.keep("v2", second), recentPdfs.keep("v3", third), recentPdfs.keep("v3", again)]).toEqual([true, true, true, true]);
    expect([recentPdfs.file("v1"), recentPdfs.file("v2"), recentPdfs.file("v3")]).toEqual([null, second, again]);
    expect([...links]).toEqual([second.url, again.url]);
    clearLoaded();
    expect(links.size).toBe(0);
  });
});

// Shows a document's state, with Try again.
function Shown({ id, make, keep = true }: { id: string; make: (signal: AbortSignal) => Promise<Blob>; keep?: boolean }) {
  const { pdf, error, loading, retry } = useMadePdf(id, make, keep ? { file: (key) => keptProposals.file("1", key), keep: (key, pdf) => keptProposals.keep("1", key, pdf) } : undefined);
  return <button onClick={retry}>{pdf?.url ?? (error || (loading ? "loading" : "nothing"))}</button>;
}
const shows = () => screen.getByRole("button").textContent;

describe("a document made for a page", () => {
  it("isn't made again for a kept proposal, and shows from the first moment", async () => {
    const make = vi.fn(async () => new Blob(["%PDF"]));
    keptProposals.open("1");
    const page = render(<Shown id="v1" make={make} />);
    expect(shows()).toBe("loading");
    await waitFor(() => expect(shows()).toMatch(/^blob:/));
    const url = shows();
    page.unmount();
    expect(links.has(url!)).toBe(true);
    render(<Shown id="v1" make={make} />);
    expect(shows()).toBe(url);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("is made for a new version, and the older one is released", async () => {
    const make = vi.fn(async () => new Blob(["%PDF"]));
    keptProposals.open("1");
    const page = render(<Shown id="v1" make={make} />);
    await waitFor(() => expect(shows()).toMatch(/^blob:/));
    page.rerender(<Shown id="v2" make={make} />);
    expect(shows()).toBe("loading");
    await waitFor(() => expect(shows()).toMatch(/^blob:/));
    expect([...links]).toEqual([shows()]);
  });

  it("stops being made when the page is left", async () => {
    let signal: AbortSignal | undefined;
    const page = render(<Shown id="v1" make={(stop) => { signal = stop; return new Promise(() => {}); }} />);
    expect(signal?.aborted).toBe(false);
    page.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("is released with the page when nothing keeps it", async () => {
    const page = render(<Shown id="v1" keep={false} make={async () => new Blob(["%PDF"])} />);
    await waitFor(() => expect(shows()).toMatch(/^blob:/));
    page.unmount();
    expect(links.size).toBe(0);
  });

  it("says why it couldn't be made, and is made on Try again", async () => {
    const make = vi.fn(async () => new Blob(["%PDF"])).mockRejectedValueOnce(new Error("The file could not be downloaded."));
    render(<Shown id="v1" make={make} />);
    await waitFor(() => expect(shows()).toBe("The file could not be downloaded."));
    await userEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(shows()).toMatch(/^blob:/));
  });

  it("doesn't show an error of the browser's as it is worded", async () => {
    render(<Shown id="v1" make={async () => { throw new TypeError("x is undefined"); }} />);
    await waitFor(() => expect(shows()).toBe("This document couldn't be shown."));
  });
});
