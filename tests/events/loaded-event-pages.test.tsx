import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import type { EventHub } from "../../shared/event-hub";
import { fallbackSettings } from "../../shared/settings";
import { clearLoaded, queryClient, reloadAll } from "../../src/app/queryClient";
import { TopLoadingBar } from "../../src/components/shared/loading";
import { EventDetail } from "../../src/features/events/event-detail";
import { EventOperationsPage } from "../../src/features/events/event-operations";
import { KEEP_AWAY_MS, LoadedEventPages } from "../../src/features/events/loaded-event-pages";
import { TestAuth } from "../auth-provider";

// An event's two pages load together and stay loaded. Requests are counted at
// the fetch. Invented data only.
const ids = { gala: "e0000000-0000-4000-8000-0000000000a1", picnic: "e0000000-0000-4000-8000-0000000000b2" };
const eventOf = (id: string): FlowEvent => ({
  id, title: id === ids.gala ? "Fall gala" : "Park picnic", date: "2026-11-14", startTime: "18:00", endTime: null, startsAt: "2026-11-14T23:00:00.000Z", endsAt: null,
  client: null, pocContactId: null, venue: null, address: "", areas: [], eventType: "", serviceType: "", foodServiceStyle: "", guestCount: 40, servingsCount: null,
  assignedSalespersonId: null, productionLeadId: null, assistantLeadIds: [], dressCode: "", arrivalTime: null, eventNotes: null, status: "preparation",
  bookedAt: null, planningStaleAt: null, archivedAt: null, createdAt: "2026-10-22T09:00:00.000Z", updatedAt: "2026-10-22T09:00:00.000Z",
}) as unknown as FlowEvent;
const none = { allowed: false, url: null, external: false };
const empty = { count: 0, more: false, notes: [] };

let asked: string[];
// A path to answer with an error, and the ones to answer only once released.
let failing: RegExp | null;
let posterShown = false;
const posterId = "a0000000-0000-4000-8000-0000000000a1";
let held: { path: RegExp; until: Promise<void> }[];
function hold(path: RegExp) {
  let release = () => {};
  held.push({ path, until: new Promise((resolve) => { release = resolve; }) });
  return { release: () => release() };
}

beforeEach(() => {
  asked = [];
  failing = null;
  held = [];
  posterShown = false;
  vi.mocked(fetch).mockImplementation(async (input) => {
    const path = String(input);
    asked.push(path);
    await held.find((each) => each.path.test(path))?.until;
    if (failing?.test(path)) return Response.json({ error: { message: "Out of order" } }, { status: 500 });
    const id = Object.values(ids).find((each) => path.includes(each)) ?? ids.gala;
    if (path.endsWith("/hub")) {
      const hub: EventHub = { event: { ...eventOf(id), posterAttachmentId: posterShown ? posterId : null }, client: null, sections: ["details", "staff", "tasks", "timeline", "files", "pull_list"], canEdit: false, canChangeStatus: false };
      return Response.json(hub);
    }
    if (path.endsWith("/cards")) return Response.json({ choices: {}, hidden: posterShown ? ["influencers"] : ["poster", "influencers"], tabs: [], canEdit: false });
    if (path === `/api/attachments/${posterId}`) return Response.json({ id: posterId, recordType: "event", recordId: id, group: "", fileName: "poster.pdf", caption: "",
      kind: "document", urls: { original: "https://files.example/poster.pdf" }, urlsExpireAt: null, createdAt: "2026-11-01T12:00:00.000Z" });
    if (path.endsWith("/docs")) return Response.json({ proposal: none, contract: none, payment: none, beo: none, invoice: none });
    if (path.endsWith("/pull-list")) return Response.json({ eventId: id, exists: false, scheduledAt: null, scheduledDate: null, scheduledTime: null, missingSchedule: false, tbdCount: 0, generatedAt: null, lists: [],
      can: { manage: false, edit: false, add: false, check: true } });
    if (path.endsWith("/roster")) return Response.json({ eventId: id, productionLead: null, assistantLeads: [], shifts: [], breakdown: [], openSlots: 0, canEdit: false, canNameLeads: false });
    if (path.endsWith("/timeline")) return Response.json({ eventId: id, days: [], suggestions: [], areas: [], canEdit: false });
    if (path.startsWith("/api/content/events/")) return Response.json({ items: [], next: null, moreMedia: false, mayAddFiles: false, mayAddMedia: false });
    if (path.startsWith("/api/notes/places")) return Response.json({ company: empty, personal: empty, canAdd: false, readsCompany: true });
    if (path.startsWith("/api/layout")) return Response.json(path.includes("palette") ? { palette: null } : null);
    if (path.startsWith("/api/tasks/suggestions")) return Response.json({ eventId: id, count: 0, templates: 0, groups: [], alreadyOn: [] });
    if (path.startsWith("/api/settings")) return Response.json(fallbackSettings);
    return Response.json([]);
  });
});
afterEach(() => { vi.useRealTimers(); clearLoaded(); });

const preload = vi.fn();
function open(path: string) {
  const router = createMemoryRouter([{
    element: <><TopLoadingBar /><Outlet /><LoadedEventPages preload={preload} /></>,
    children: [
      { path: "/events/:id", element: <EventDetail /> },
      { path: "/events/:id/operations", element: <EventOperationsPage /> },
      { path: "/tasks", element: <p>Elsewhere</p> },
    ],
  }], { initialEntries: [path] });
  render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
  return router;
}
const pause = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const settled = async () => {
  await waitFor(() => expect(asked.some((path) => /\/events\/[^/]+\/timeline$/.test(path)) && asked.some((path) => /\/cards$/.test(path))).toBe(true));
  // Two quiet looks in a row: a load can start another.
  for (let quiet = 0; quiet < 2;) {
    await pause(60);
    quiet = queryClient.isFetching() ? 0 : quiet + 1;
  }
};
const heading = (name: string) => screen.findByRole("heading", { name, level: 1 });

it.each([
  ["the event page", "", "/operations", "Timeline"],
  ["the Operations page", "/operations", "", "Staffing"],
])("opening %s loads the other too, which then opens with no request and nothing loading", async (_name, from, to, card) => {
  const router = open(`/events/${ids.gala}${from}`);
  await heading("Fall gala");
  await settled();
  asked = [];
  // The page's first drawing already has its cards.
  await act(() => router.navigate(`/events/${ids.gala}${to}`));
  expect(screen.getByRole("heading", { name: card })).toBeInTheDocument();
  expect(document.querySelector(".skeleton, [data-loading], [aria-busy='true']")).toBeNull();
  await pause(150);
  expect(asked).toEqual([]);
});

it("loads the poster and the names of the event's files with the event page, and never every file with its links", async () => {
  posterShown = true;
  const router = open(`/events/${ids.gala}/operations`);
  await heading("Fall gala");
  await settled();
  expect(asked.filter((path) => path.startsWith("/api/attachments")).sort()).toEqual([
    `/api/attachments/${posterId}`, `/api/attachments/names?recordType=event&recordId=${ids.gala}`,
  ]);
  asked = [];
  await act(() => router.navigate(`/events/${ids.gala}`));
  expect(screen.getByRole("link", { name: "poster.pdf" })).toBeInTheDocument();
  await pause(150);
  expect(asked).toEqual([]);
});

it("loads the other page only once the opened one has its data, without the loading bar", async () => {
  const roster = hold(/\/roster$/);
  const timeline = hold(/events\/[^/]+\/timeline$/);
  open(`/events/${ids.gala}`);
  await heading("Fall gala");
  await pause(200);
  expect(asked.some((path) => /timeline|communications|content/.test(path))).toBe(false);
  roster.release();
  await waitFor(() => expect(asked.some((path) => /events\/[^/]+\/timeline$/.test(path))).toBe(true));
  // Longer than a loading bar waits before it shows.
  await pause(400);
  expect(document.querySelector("[data-loading-bar]")).toBeNull();
  timeline.release();
});

it("keeps the pair while the person is on other pages, and puts another event in its place", async () => {
  const router = open(`/events/${ids.gala}`);
  await heading("Fall gala");
  await settled();
  const watching = (id: string) => queryClient.getQueryCache().findAll({ type: "active", predicate: (query) => query.queryKey.includes(id) }).length;
  await act(() => router.navigate("/tasks"));
  expect(watching(ids.gala)).toBeGreaterThan(4);
  asked = [];
  await act(() => router.navigate(`/events/${ids.picnic}`));
  await heading("Park picnic");
  await settled();
  expect(watching(ids.gala)).toBe(0);
  await act(() => router.navigate(`/events/${ids.picnic}/operations`));
  expect(screen.getByRole("heading", { name: "Park picnic", level: 1 })).toBeInTheDocument();
  expect(asked.filter((path) => path.includes(ids.gala))).toEqual([]);
});

it("lets go of the event after the person has been elsewhere for a while", async () => {
  const router = open(`/events/${ids.gala}`);
  await heading("Fall gala");
  await settled();
  vi.useFakeTimers();
  act(() => { void router.navigate("/tasks"); });
  await act(() => vi.advanceTimersByTimeAsync(KEEP_AWAY_MS - 1000));
  expect(queryClient.getQueryCache().findAll({ type: "active", queryKey: ["event-hub", ids.gala] })).toHaveLength(1);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(queryClient.getQueryCache().findAll({ type: "active", queryKey: ["event-hub", ids.gala] })).toHaveLength(0);
});

it("says nothing when the other page's data fails, and asks again when it opens", async () => {
  failing = /events\/[^/]+\/timeline$/;
  const router = open(`/events/${ids.gala}`);
  await heading("Fall gala");
  await settled();
  expect(screen.queryByText("Out of order")).toBeNull();
  failing = null;
  asked = [];
  await act(() => router.navigate(`/events/${ids.gala}/operations`));
  expect(await screen.findByRole("heading", { name: "Timeline" })).toBeInTheDocument();
  await waitFor(() => expect(asked.filter((path) => /events\/[^/]+\/timeline$/.test(path))).toHaveLength(1));
  expect(screen.queryByText("Out of order")).toBeNull();
});

it("starts over when what the person may see changes", async () => {
  open(`/events/${ids.gala}`);
  await heading("Fall gala");
  await settled();
  asked = [];
  act(() => reloadAll());
  await settled();
  // Both pages' data again, none of it from before.
  for (const part of [/\/hub$/, /\/cards$/, /\/events\/[^/]+\/timeline$/]) expect(asked.filter((path) => part.test(path)).length).toBeGreaterThan(0);
});
