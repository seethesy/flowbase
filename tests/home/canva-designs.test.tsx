import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLiveUpdates, type ChangeTransport } from "../../src/app/liveUpdates";
import { clearLoaded, queryClient } from "../../src/app/queryClient";
import { BACKGROUND_FLOOR_MS, resetRefetchCauses } from "../../src/app/refetch-causes";
import { CanvaDesignsCard } from "../../src/features/home/marketing-cards";
import { MarketingTabLinks } from "../../src/features/home/marketing-tab-links";
import { eventsApi } from "../../src/services/core";
import type { Role } from "../../shared/access";
import type { FlowEvent } from "../../shared/core-records";
import { LIST_PAGE } from "../../shared/list-pages";
import { designTabs, type CanvaDesign, type DesignCounts, type DesignTab } from "../../shared/marketing";
import { POLL_FALLBACK_MS, type ChangeArea } from "../../shared/realtime";
import { TestAuth } from "../auth-provider";
import { failure, portionsOf, serve } from "../portions";

// Marketing › Overview's Canva Designs while they arrive in portions, and their
// pictures, each of which is asked for on its own. Made-up designs, and portions
// of 60.
const PORTION = 60;
const at = "2026-11-02T15:00:00.000Z", later = "2026-11-03T15:00:00.000Z";
const id = (n: number) => `a1200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const picture = (name: string) => `data:image/png;base64,${btoa(name)}`;
const design = (n: number, extra: Partial<CanvaDesign> = {}): CanvaDesign => ({
  id: id(n), title: `Design ${String(n).padStart(3, "0")}`, url: `https://canva.link/made-up-${n}`, tab: "overview", eventId: null, eventTitle: null,
  hasPreview: false, updatedAt: at, ...extra,
});
const every = (count: number, make = (n: number) => design(n)) => Array.from({ length: count }, (_, index) => make(index + 1));

// The server: its designs, whole and by tab, their numbers and their pictures.
// `asked` counts the requests for each design's picture.
function server(designs: CanvaDesign[], more: Parameters<typeof serve>[0] = {}) {
  const inTab = (tab: DesignTab) => state.all.rows.filter((row) => row.tab === tab);
  const state = {
    all: portionsOf(designs, PORTION),
    numbers: (): Response | Promise<Response> => Response.json({
      total: state.all.rows.length, tabs: Object.fromEntries(designTabs.map((tab) => [tab, inTab(tab).length])),
    } as DesignCounts),
    // One tab's list, answered once this is done.
    tabReady: Promise.resolve() as Promise<void>,
    lists: [] as URLSearchParams[],
    asked: {} as Record<string, number>,
    pictures: new Map<string, () => Response | Promise<Response>>(),
    saved: [] as unknown[],
  };
  const pictureRoutes = Object.fromEntries(designs.map((row) => [`GET /api/marketing/designs/${row.id}/preview`, () => {
    state.asked[row.title] = (state.asked[row.title] ?? 0) + 1;
    return (state.pictures.get(row.id) ?? (() => Response.json({ preview: picture(row.title) })))();
  }]));
  const changes = Object.fromEntries(designs.map((row) => [`PATCH /api/marketing/designs/${row.id}`, (_url: URL, init?: RequestInit) => {
    state.saved.push(JSON.parse(String(init!.body)));
    return Response.json(state.all.rows.find((each) => each.id === row.id));
  }]));
  serve({
    ...pictureRoutes, ...changes, ...more,
    "GET /api/marketing/designs/counts": () => state.numbers(),
    "GET /api/marketing/designs": async (url) => {
      state.lists.push(url.searchParams);
      const tab = url.searchParams.get("tab") as DesignTab | null;
      if (tab) await state.tabReady;
      return tab ? Response.json(inTab(tab), { headers: { "X-Has-More": "false" } }) : state.all.answer(url);
    },
  });
  return state;
}

const show = (path = "/marketing/overview", role: Role = "admin") => render(
  <TestAuth role={role}><QueryClientProvider client={queryClient}><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/marketing/overview" element={<CanvaDesignsCard />} />
      <Route path="/marketing/orders" element={<MarketingTabLinks tab="orders" />} />
    </Routes>
  </MemoryRouter></QueryClientProvider></TestAuth>,
);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const tiles = () => within(screen.getByRole("list", { name: "Canva Designs" })).getAllByRole("listitem");
const tile = (title: string) => tiles().find((item) => item.textContent?.includes(title))!;
const shown = (title: string) => tile(title).querySelector("img")?.getAttribute("src") ?? null;
const chips = () => within(screen.getByRole("group", { name: "Designs By Tab" })).getAllByRole("button").map((chip) => chip.textContent);
const none = () => screen.queryByText("No Canva designs yet");

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetRefetchCauses();
  act(() => clearLoaded());
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("while the designs arrive in portions", () => {
  // The Orders designs are the oldest: they come with the last portion.
  const designs = [...every(120), design(121, { tab: "orders" }), design(122, { tab: "orders" })];

  it("names every tab with designs and shows the first tiles, Loading… under them, then the rest", async () => {
    const { all, lists } = server(designs);
    const release = all.hold(3);
    show();
    await waitFor(() => expect(tiles()).toHaveLength(120));
    expect(chips()).toEqual(["All", "Overview", "Orders"]);
    expect(screen.getByRole("button", { name: "Loading…" })).toBeDisabled();
    expect(lists[0].get("limit")).toBe(String(LIST_PAGE.canvaDesigns));

    await release();
    await waitFor(() => expect(tiles()).toHaveLength(122));
    expect(screen.queryByRole("button", { name: /Loading…|Load More/ })).toBeNull();
    expect(all.asked).toEqual([1, 2, 3]);
  });

  it("opens a tab's designs from its header's link without waiting for the others", async () => {
    const { all, lists } = server(designs);
    all.hold(1);
    show("/marketing/orders");
    const link = await screen.findByRole("link", { name: "Designs (2)" });
    expect(lists).toEqual([]);
    const saidNone: boolean[] = [];
    const watch = new MutationObserver(() => saidNone.push(Boolean(none())));
    watch.observe(document.body, { childList: true, subtree: true });
    fireEvent.click(link);
    await waitFor(() => expect(screen.queryByRole("list", { name: "Canva Designs" })).not.toBeNull());
    watch.disconnect();
    expect(tiles().map((item) => item.querySelector(".canva-design__title")?.textContent)).toEqual(["Design 121", "Design 122"]);
    expect(saidNone.length).toBeGreaterThan(0);
    expect(saidNone).not.toContain(true);
    expect(screen.getByRole("button", { name: "Orders" })).toHaveAttribute("aria-pressed", "true");
    expect(lists.map((asked) => asked.get("tab"))).toEqual(["orders"]);
  });

  it("never says there are none while the numbers already name a tab's first design", async () => {
    const state = server([design(1)]);
    show("/marketing/overview?designs=orders");
    expect(await screen.findByText("No Canva designs yet")).toBeInTheDocument();
    let release = () => {};
    state.tabReady = new Promise((resolve) => { release = resolve; });
    state.all.rows = [design(2, { tab: "orders" }), design(1)];
    act(() => { void queryClient.invalidateQueries({ queryKey: ["marketing", "designs"] }); });
    await waitFor(() => expect(none()).toBeNull());
    await act(async () => release());
    await waitFor(() => expect(tile("Design 002")).toBeDefined());
  });

  it("keeps the tiles with the error when a later portion fails, and asks again only for Load More", async () => {
    const { all } = server(designs);
    all.answers.set(2, async () => failure(500, "The server is busy."));
    show();
    expect(await screen.findByText(/The server is busy\./)).toBeInTheDocument();
    await wait(60_000);
    expect(all.asked).toEqual([1, 2]);
    expect(tiles()).toHaveLength(60);

    all.answers.delete(2);
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));
    await waitFor(() => expect(tiles()).toHaveLength(122));
    expect(all.asked).toEqual([1, 2, 2, 3]);
    expect(screen.queryByText(/The server is busy\./)).toBeNull();
  });
});

describe("the numbers per tab", () => {
  it("say whether there is any design: none is told to who can add one, and shows nothing to others", async () => {
    server([]);
    const { unmount } = show();
    expect(await screen.findByText("No Canva designs yet")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Designs By Tab" })).toBeNull();
    unmount();
    const { container } = show("/marketing/overview", "staff");
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("keep the chosen tab's chip when it has no design", async () => {
    server([design(1)]);
    show("/marketing/overview?designs=seo");
    expect(await screen.findByText("No Canva designs yet")).toBeInTheDocument();
    expect(chips()).toEqual(["All", "Overview", "SEO"]);
  });

  it("show their error in the card, and no link in a tab's header, when they can't be read", async () => {
    const state = server([design(1, { tab: "orders" })]);
    state.numbers = () => failure(500, "The numbers are away.");
    const { unmount } = show();
    expect(await screen.findByText(/The numbers are away\./)).toBeInTheDocument();
    unmount();
    queryClient.clear();
    const { container } = show("/marketing/orders");
    await wait(1_000);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("a design's picture", () => {
  it("is asked for once its tile is near view, and never for a design without one", async () => {
    // Stands in for the browser, which says what is in or near view.
    const watched = new Map<Element, () => void>();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private tell: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(element: Element) { watched.set(element, () => this.tell([{ isIntersecting: true }])); }
      disconnect() {}
    });
    const { asked } = server([design(1, { hasPreview: true }), design(2), design(3, { hasPreview: true })]);
    show();
    await waitFor(() => expect(tiles()).toHaveLength(3));
    await wait(1_000);
    expect(asked).toEqual({});
    act(() => { for (const title of ["Design 001", "Design 002"]) watched.get(tile(title))!(); });
    await waitFor(() => expect(shown("Design 001")).toBe(picture("Design 001")));
    expect(asked).toEqual({ "Design 001": 1 });
    // The Canva icon where there is no picture, or none yet.
    for (const title of ["Design 002", "Design 003"]) expect(tile(title).querySelector(".canva-design__placeholder")).not.toBeNull();
  });

  it("stays through minutes away, refreshes, a change to the settings and a reconnect, and leaves at sign-out", async () => {
    let ping: (areas?: ChangeArea[] | null) => void = () => {}, connect: (connected: boolean) => void = () => {};
    const transport: ChangeTransport = ({ onPing, onConnected }) => { ping = onPing; connect = onConnected; return () => {}; };
    const stop = startLiveUpdates(transport);
    const state = server([design(1, { hasPreview: true }), design(2, { hasPreview: true })]);
    const once = { "Design 001": 1, "Design 002": 1 };
    // How often the list was loaded since the last call: the refresh did happen.
    let seen = 0;
    const loads = () => { const count = state.lists.length - seen; seen = state.lists.length; return count; };
    const first = show();
    act(() => connect(true));
    await waitFor(() => expect(shown("Design 002")).toBe(picture("Design 002")));
    expect(state.asked).toEqual(once);
    loads();

    first.unmount();
    await wait(6 * 60_000);
    show();
    await waitFor(() => expect(loads()).toBe(1));
    expect(shown("Design 001")).toBe(picture("Design 001"));
    for (const refresh of [() => ping(), () => ping(["settings"]), () => { connect(false); connect(true); }]) {
      await wait(BACKGROUND_FLOOR_MS);
      loads();
      act(refresh);
      await wait(2_000);
      expect(loads()).toBeGreaterThan(0);
    }
    // Live updates down: everything on screen loads again every 30 seconds.
    act(() => connect(false));
    await wait(3 * POLL_FALLBACK_MS);
    expect(loads()).toBeGreaterThan(1);
    expect(shown("Design 001")).toBe(picture("Design 001"));
    expect(state.asked).toEqual(once);
    stop();

    act(() => clearLoaded());
    await waitFor(() => expect(state.asked).toEqual({ "Design 001": 2, "Design 002": 2 }));
  });

  it("is asked for anew when its own design changed, and no other's is", async () => {
    const state = server([design(1, { hasPreview: true }), design(2, { hasPreview: true })]);
    show();
    await waitFor(() => expect(shown("Design 002")).toBe(picture("Design 002")));
    // Replaced in another browser.
    state.pictures.set(id(1), () => Response.json({ preview: picture("Another") }));
    state.all.rows = [design(1, { hasPreview: true, updatedAt: later }), state.all.rows[1]];
    await act(() => queryClient.invalidateQueries({ queryKey: ["marketing", "designs"] }));
    await waitFor(() => expect(shown("Design 001")).toBe(picture("Another")));
    expect(state.asked).toEqual({ "Design 001": 2, "Design 002": 1 });
  });

  it("leaves the Canva icon when it can't be read, and is asked for again where the design shows next", async () => {
    const state = server([design(1, { hasPreview: true })]);
    state.pictures.set(id(1), () => failure(500, "The picture is away."));
    const { unmount } = show();
    await waitFor(() => expect(state.asked).toEqual({ "Design 001": 1 }));
    await wait(60_000);
    expect(state.asked).toEqual({ "Design 001": 1 });
    expect(tile("Design 001").querySelector(".canva-design__placeholder")).not.toBeNull();
    expect(screen.queryByText(/The picture is away\./)).toBeNull();
    unmount();
    state.pictures.clear();
    show();
    await waitFor(() => expect(shown("Design 001")).toBe(picture("Design 001")));
    expect(state.asked).toEqual({ "Design 001": 2 });
  });
});

describe("Edit Design", () => {
  const open = async (title: string) => {
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${title}` }));
    return within(await screen.findByRole("dialog", { name: "Edit Design" }));
  };
  const save = async (dialog: Awaited<ReturnType<typeof open>>) => {
    fireEvent.click(dialog.getByRole("button", { name: "Save Design" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  };

  it("offers Remove Preview before the picture is here and when it can't be read, and sends only what was touched", async () => {
    const state = server([design(1, { hasPreview: true }), design(2, { hasPreview: true }), design(3)]);
    let arrive = () => {};
    state.pictures.set(id(1), () => new Promise((resolve) => { arrive = () => resolve(Response.json({ preview: picture("Design 001") })); }));
    state.pictures.set(id(2), () => failure(500, "The picture is away."));
    show();
    let dialog = await open("Design 001");
    const preview = () => document.querySelector(".canva-design-form__preview");
    expect(dialog.getByRole("button", { name: "Remove Preview" })).toBeInTheDocument();
    expect(preview()!.querySelector("img")).toBeNull();
    await act(async () => arrive());
    await waitFor(() => expect(preview()!.querySelector("img")).toHaveAttribute("src", picture("Design 001")));
    fireEvent.change(dialog.getByRole("textbox", { name: "Title" }), { target: { value: "New name" } });
    await save(dialog);
    expect(state.saved).toEqual([{ title: "New name", url: "https://canva.link/made-up-1", tab: "overview" }]);

    dialog = await open("Design 002");
    fireEvent.click(dialog.getByRole("button", { name: "Remove Preview" }));
    expect(preview()).toBeNull();
    await save(dialog);
    expect(state.saved[1]).toEqual({ title: "Design 002", url: "https://canva.link/made-up-2", tab: "overview", preview: null });

    dialog = await open("Design 003");
    expect(dialog.queryByRole("button", { name: "Remove Preview" })).toBeNull();
  });

  describe("with an event", () => {
    const night = { id: id(900), title: "Movie night" };
    const tagged = design(1, { eventId: night.id, eventTitle: night.title });
    const answers = {
      "while the event is on its way": () => new Promise<Response>(() => {}),
      "when the event couldn't be loaded": async () => failure(500, "The server is busy."),
    };
    const field = (dialog: Awaited<ReturnType<typeof open>>) => dialog.queryByRole("combobox", { name: "Event" });
    const party = { id: id(901), title: "Garden party", date: "2026-11-21" } as FlowEvent;

    it.each(Object.entries(answers))("leaves it on the design when saved %s", async (_when, answer) => {
      const state = server([tagged], { [`GET /api/events/${night.id}`]: answer });
      show();
      const dialog = await open("Design 001");
      await wait(500);
      expect(dialog.queryByText("No event")).toBeNull();
      await save(dialog);
      expect(state.saved).toEqual([{ title: "Design 001", url: tagged.url, tab: "overview" }]);
    });

    it.each(Object.entries(answers))("tags that event from Add Design on its page %s", async (_when, answer) => {
      const added: unknown[] = [];
      server([tagged], {
        [`GET /api/events/${night.id}`]: answer,
        "POST /api/marketing/designs": (_url, init) => {
          added.push(JSON.parse(String(init!.body)));
          return Response.json(tagged, { status: 201 });
        },
      });
      render(<TestAuth><QueryClientProvider client={queryClient}><MemoryRouter><CanvaDesignsCard event={night} /></MemoryRouter></QueryClientProvider></TestAuth>);
      fireEvent.click(await screen.findByRole("button", { name: "Add Design" }));
      const dialog = within(await screen.findByRole("dialog", { name: "Add Design" }));
      await wait(500);
      expect(dialog.queryByText("No event")).toBeNull();
      fireEvent.change(dialog.getByRole("textbox", { name: "Title" }), { target: { value: "Poster" } });
      fireEvent.change(dialog.getByRole("textbox", { name: "Canva Link" }), { target: { value: "https://canva.link/made-up" } });
      fireEvent.click(dialog.getByRole("button", { name: "Save Design" }));
      await waitFor(() => expect(added).toEqual([expect.objectContaining({ title: "Poster", tab: "events", eventId: night.id })]));
    });

    it.each([["Garden party · Nov 21, 2026", party.id], ["No event", null]])("reads An event you can't open to who can't, who may pick %s", async (choice, saved) => {
      const state = server([design(1, { eventId: night.id })], {
        [`GET /api/events/${night.id}`]: () => failure(404, "Event not found."),
      });
      vi.spyOn(eventsApi, "list").mockResolvedValue({ rows: [party], next: null });
      show();
      const dialog = await open("Design 001");
      await waitFor(() => expect(field(dialog)).toHaveTextContent("An event you can't open"));
      fireEvent.click(field(dialog)!);
      fireEvent.click(await dialog.findByRole("option", { name: choice }));
      expect(field(dialog)).toHaveTextContent(choice);
      await save(dialog);
      expect(state.saved).toEqual([expect.objectContaining({ eventId: saved })]);
    });
  });
});
