import { TestAuth } from "../auth-provider";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dashboardCatalog } from "../../shared/dashboard-library";
import { emptyNavHidden } from "../../shared/nav-visibility";
import type { SalesRow } from "../../shared/sales";
import type { StaffMember } from "../../shared/staff";
import { startLiveUpdates, type ChangeTransport } from "../../src/app/liveUpdates";
import { queryClient } from "../../src/app/queryClient";
import { resetRefetchCauses } from "../../src/app/refetch-causes";
import { LibraryCard } from "../../src/features/home/library-card";
import { SalesTracker } from "../../src/features/sales/sales";
import { choose, optionTexts } from "../dropdown-helpers";
import { failure, portionsOf, serve } from "../portions";

// The Sales tracker while its rows arrive in portions: the first shows at once,
// the rest by themselves. Made-up answers.
const PORTION = 60;
const casey = { id: "c1720000-0000-4000-8000-000000000001", name: "Casey Example" };
const robin = { id: "c1720000-0000-4000-8000-000000000002", name: "Robin Example" };
const idOf = (index: number) => `c1720000-0000-4000-8000-${String(1000 + index).padStart(12, "0")}`;
// Higher numbers changed longer ago, so the table shows them in this order.
const row = (index: number, extra: Partial<SalesRow> = {}): SalesRow => ({
  id: idOf(index), kind: "lead", clientId: null, client: `Contact ${String(index).padStart(3, "0")}`, eventId: null,
  title: `Lead ${String(index).padStart(3, "0")}`, eventDate: null, eventType: "wedding", stage: "inquiry", ownerId: casey.id, owner: casey.name,
  eventSalespeople: [], source: null, totalCents: index * 100, receivedCents: 0, balanceCents: null,
  lastActivity: new Date(Date.UTC(2026, 10, 1) - index * 60_000).toISOString(), nextFollowUp: null,
  bookedAt: null, eventStatus: null, leadStatus: "inquiry", versionNumber: null, ...extra,
});
const rows = (count: number) => Array.from({ length: count }, (_, index) => row(index + 1));
const proposal = (index: number, title: string, extra: Partial<SalesRow> = {}) => row(index, { kind: "proposal", title, versionNumber: 1, ...extra });

const member = ({ id, name }: typeof casey): StaffMember => ({
  id, name, email: "person@example.com", secondaryEmail: null, mobile: null, role: "salesperson", hasAccount: true, status: "active", active: true, positions: [],
  notes: null, address: null, employeeId: null, drives: null, hasCar: null, smsConsent: false, smsConsentAt: null, proposalTitle: "", proposalBio: "", skills: [],
});

const start = (list: SalesRow[], routes: Parameters<typeof serve>[0] = {}) => {
  const tracker = portionsOf(list, PORTION);
  serve({
    "GET /api/sales": (url) => tracker.answer(url),
    "GET /api/sales/views": () => Response.json([]),
    "GET /api/staff": () => Response.json([]),
    "GET /api/copy": () => Response.json({}),
    ...routes,
  });
  return tracker;
};
const open = (page = <SalesTracker />) => render(<TestAuth><QueryClientProvider client={queryClient}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider></TestAuth>);
let stopLive = () => {};
function liveUpdates() {
  let ping: Parameters<ChangeTransport>[0]["onPing"] = () => {};
  stopLive = startLiveUpdates(({ onPing, onConnected }) => { ping = onPing; onConnected(true); return () => {}; });
  return { change: (areas: Parameters<typeof ping>[0]) => act(() => ping(areas)) };
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const pager = () => document.querySelector(".pagination")?.textContent ?? "";
const cell = (text: string | RegExp) => screen.queryByText(text);
const search = (value: string) => fireEvent.change(screen.getByPlaceholderText("Search"), { target: { value } });
const exportButton = () => screen.getByRole("button", { name: "Export CSV" });
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
// The filter row's dropdowns; a cell's has the same name while it is open.
const filter = (name: string) => screen.getByRole("combobox", { name });
const pick = (name: string, choice: string) => choose(user(), filter(name), choice);


beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  queryClient.clear();
  resetRefetchCauses();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  stopLive();
  vi.useRealTimers();
});

it("shows the first rows while the next are on their way, then searches, filters, sorts, counts and exports all of them", async () => {
  const list = start([...rows(100), row(101, { title: "Oldest lead", stage: "closed", leadStatus: "closed", ownerId: robin.id, owner: robin.name, totalCents: 9_999_900 })]);
  const release = list.hold(2);
  open();
  expect(await screen.findByText("Contact 001 · Lead 001")).toBeInTheDocument();
  await waitFor(() => expect(list.asked).toEqual([1, 2]));
  expect(screen.getByRole("heading", { name: "60+ rows" })).toBeInTheDocument();
  expect(pager()).toContain("1–25 of 60+");
  expect(exportButton()).toBeDisabled();
  // Nothing found yet isn't nothing found.
  search("oldest");
  expect(cell(/Lead 001/)).toBeNull();
  expect(screen.getByRole("heading", { name: "0+ rows" })).toBeInTheDocument();

  await release();
  expect(await screen.findByText("Contact 101 · Oldest lead")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "1 rows" })).toBeInTheDocument();
  search("");
  expect(await optionTexts(user(), filter("Stage"))).toEqual(["All Stages", "Closed", "Inquiry"]);
  expect(await optionTexts(user(), filter("Salesperson"))).toEqual(["All Salespeople", casey.name, robin.name]);
  await pick("Sort", "Sort: Total");
  expect(screen.getAllByRole("row")[1]).toHaveTextContent("Oldest lead");
  expect(screen.getAllByRole("row")[2]).toHaveTextContent("Lead 100");
  await pick("Salesperson", casey.name);
  expect(screen.getByRole("heading", { name: "100 rows" })).toBeInTheDocument();
  expect(list.asked).toEqual([1, 2]);

  const saved: Blob[] = [];
  Object.assign(URL, { createObjectURL: (blob: Blob) => { saved.push(blob); return "blob:test"; }, revokeObjectURL: () => {} });
  fireEvent.click(exportButton());
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(saved[0]);
  });
  // The heading and every row that matches.
  expect(text.trim().split("\r\n")).toHaveLength(101);
  expect(text).not.toContain("Oldest lead");
});

it("keeps a chosen Stage and Salesperson by name while no loaded row has them", async () => {
  const live = liveUpdates();
  const list = start([...rows(100), row(101, { stage: "closed", leadStatus: "closed", ownerId: robin.id, owner: robin.name })], { "GET /api/staff": () => Response.json([member(robin)]) });
  open();
  await screen.findByRole("heading", { name: "101 rows" });
  await pick("Stage", "Closed");
  await pick("Salesperson", robin.name);
  expect(screen.getByRole("heading", { name: "1 rows" })).toBeInTheDocument();
  // The row is gone from the next answer.
  list.rows = rows(100);
  live.change(["leads"]);
  await wait(1_000);
  await screen.findByRole("heading", { name: "0 rows" });
  expect(filter("Stage")).toHaveTextContent("Closed");
  expect(filter("Salesperson")).toHaveTextContent(robin.name);
});

it("leaves the person on their page of the table while rows arrive; a Type goes to the first", async () => {
  // The later rows are the last changed, so they come first in the table.
  const list = start([...rows(60), ...Array.from({ length: 40 }, (_, index) => row(61 + index, { lastActivity: new Date(Date.UTC(2026, 11, 1) + index * 60_000).toISOString() }))]);
  const release = list.hold(2);
  open();
  expect(await screen.findByText("Contact 001 · Lead 001")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next Page" }));
  expect(pager()).toContain("Page 2 of 3+");
  await release();
  await waitFor(() => expect(pager()).toContain("Page 2 of 4"));
  await pick("Type", "Lead");
  expect(pager()).toContain("Page 1 of 4");
});

describe("a proposal changed in the table", () => {
  const detail = (extra: Record<string, unknown> = {}) => ({
    id: idOf(1), leadId: idOf(2), eventId: null, clientId: null, title: "First Offer", assignedSalesperson: casey, leadStatus: "inquiry", currentVersion: 1,
    createdAt: "2026-11-01T15:00:00.000Z", updatedAt: "2026-11-01T15:00:00.000Z", versions: [], history: [], sentAt: null, sentMethod: null, changeLog: [], urlsExpireAt: null, ...extra,
  });

  it("shows the new title with every row once they are in again", async () => {
    const list = start([proposal(1, "First Offer"), ...rows(100).slice(1)], {
      [`GET /api/proposals/${idOf(1)}`]: () => Response.json(detail()),
      [`PUT /api/proposals/${idOf(1)}`]: (_url, init) => {
        const { title } = JSON.parse(String(init?.body)) as { title: string };
        list.rows = list.rows.map((each) => (each.id === idOf(1) ? { ...each, title } : each));
        return Response.json(detail({ title }));
      },
    });
    open();
    await screen.findByRole("heading", { name: "100 rows" });
    fireEvent.click(screen.getByTitle("Proposal Title"));
    const release = list.hold(2);
    fireEvent.change(screen.getByRole("textbox", { name: "Proposal Title" }), { target: { value: "Second Offer" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Proposal Title" }), { key: "Enter" });
    await waitFor(() => expect(list.asked).toEqual([1, 2, 1, 2]));
    // The rows stay until all are in again.
    expect(screen.getByRole("heading", { name: "100 rows" })).toBeInTheDocument();
    await release();
    await waitFor(() => expect(screen.getByTitle("Proposal Title")).toHaveTextContent("Second Offer"));
    expect(screen.getByRole("heading", { name: "100 rows" })).toBeInTheDocument();
    expect(list.asked).toEqual([1, 2, 1, 2]);
  });

  it("shows a new salesperson on the lead, its event and its other proposals too", async () => {
    const linked = [1, 70, 71, 72];
    const list = start(rows(100).map((each, index) => (index === 0 ? proposal(1, "First Offer") : index === 70 ? proposal(71, "Other Offer")
      : index === 71 ? { ...each, kind: "event" as const, eventId: each.id, stage: "pending", eventStatus: "pending" as const } : each)), {
      "GET /api/staff": () => Response.json([member(robin)]),
      [`GET /api/proposals/${idOf(1)}`]: () => Response.json(detail()),
      [`PUT /api/proposals/${idOf(1)}`]: () => {
        list.rows = list.rows.map((each, index) => (linked.includes(index + 1) ? { ...each, ownerId: robin.id, owner: robin.name } : each));
        return Response.json(detail({ assignedSalesperson: robin }));
      },
    });
    open();
    await screen.findByRole("heading", { name: "100 rows" });
    fireEvent.click(screen.getByTitle("Salesperson"));
    await choose(user(), within(screen.getByRole("table")).getByRole("combobox", { name: "Salesperson" }), robin.name);
    await waitFor(() => expect(list.asked).toEqual([1, 2, 1, 2]));
    await wait(100);
    await pick("Salesperson", robin.name);
    await waitFor(() => expect(screen.getByRole("heading", { name: "4 rows" })).toBeInTheDocument());
  });
});

it("is right about what someone else changed while the rows were arriving", async () => {
  const live = liveUpdates();
  const list = start(rows(100));
  const release = list.hold(2);
  open();
  expect(await screen.findByText("Contact 001 · Lead 001")).toBeInTheDocument();
  // A new lead, one moved to Lost, and a client with another name.
  list.rows = [row(0, { title: "New lead" }), ...rows(100).filter((each) => each.id !== idOf(2)).map((each) => (each.id === idOf(3) ? { ...each, client: "Renamed Contact" } : each))];
  live.change(["leads"]);
  live.change(["clients"]);
  await release();
  await wait(20_000);
  expect(await screen.findByText("Contact 000 · New lead")).toBeInTheDocument();
  expect(cell(/Lead 002/)).toBeNull();
  expect(screen.getByText("Renamed Contact · Lead 003")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "100 rows" })).toBeInTheDocument();
});

it.each([
  ["a server error", async () => failure(500, "The server is busy."), /The server is busy\./],
  ["a lost connection", async () => { throw new TypeError("Failed to fetch"); }, /connection|network|reach|fetch/i],
] as const)("keeps the rows after %s, and asks again only for Load More", async (_name, answer, message) => {
  const list = start(rows(150));
  list.answers.set(2, answer);
  open();
  expect(await screen.findByText(message)).toBeInTheDocument();
  await wait(60_000);
  expect(list.asked.filter((portion) => portion > 2)).toEqual([]);
  const { length } = list.asked;
  expect(screen.getByText("Contact 001 · Lead 001")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "60+ rows" })).toBeInTheDocument();
  expect(exportButton()).toBeDisabled();

  list.answers.delete(2);
  fireEvent.click(screen.getByRole("button", { name: "Load More" }));
  await screen.findByRole("heading", { name: "150 rows" });
  expect(list.asked.slice(length)).toEqual([2, 3]);
  expect(cell(message)).toBeNull();
  expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  expect(exportButton()).toBeEnabled();
});

it("clears the rows when a later portion is refused", async () => {
  const list = start(rows(150));
  const release = list.hold(2, () => failure(403, "You no longer have access."));
  open();
  expect(await screen.findByText("Contact 001 · Lead 001")).toBeInTheDocument();
  await release();
  expect(await screen.findByText(/You no longer have access\./)).toBeInTheDocument();
  expect(cell(/Lead 001/)).toBeNull();
});

it("shows a failed portion and Load More in its card on a Dashboard", async () => {
  const list = start(rows(100), { "GET /api/layout/sales.tracker": () => Response.json(null) });
  list.answers.set(2, async () => failure(500, "The server is busy."));
  const catalog = dashboardCatalog({ userId: "38000000-0000-4000-8000-000000000001", role: "admin" }, { layouts: new Map(), nav: null, hidden: emptyNavHidden() }, []);
  open(<LibraryCard card={catalog.find((card) => card.id === "sales.tracker/table")!} />);
  const card = await waitFor(() => {
    const shown = document.querySelector<HTMLElement>(".dashboard-library-card[data-placed]");
    expect(shown).not.toBeNull();
    return within(shown!);
  });
  expect(await card.findByText(/The server is busy\./)).toBeInTheDocument();
  list.answers.delete(2);
  fireEvent.click(card.getByRole("button", { name: "Load More" }));
  expect(await card.findByRole("heading", { name: "100 rows" })).toBeInTheDocument();
});
