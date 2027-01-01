import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { resetRefetchCauses } from "../../src/app/refetch-causes";
import { MarketingEventsTable } from "../../src/features/home/marketing-events";
import { MarketingInfluencers } from "../../src/features/home/influencers";
import { MarketingOrdersTable } from "../../src/features/home/marketing-orders";
import type { Role } from "../../shared/access";
import { LIST_PAGE } from "../../shared/list-pages";
import type { SocialLead } from "../../shared/influencers";
import type { Lead } from "../../shared/leads";
import type { MarketingEventRow } from "../../shared/marketing-events";
import type { MarketingOrder } from "../../shared/marketing-orders";
import { TestAuth } from "../auth-provider";
import { failure, portionsOf, serve } from "../portions";

// Marketing's Orders, Social Leads and Events while their rows arrive in portions.
// Made-up rows, and portions of 60.
const PORTION = 60;
const at = "2026-11-02T15:00:00.000Z";
const id = (kind: string, n: number) => `a11${kind}0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const number = (n: number) => String(n).padStart(3, "0");
const every = <T,>(count: number, make: (n: number) => T) => Array.from({ length: count }, (_, index) => make(index + 1));

const order = (n: number, extra: Partial<MarketingOrder> = {}): MarketingOrder => ({
  id: id("0", n), title: `Order ${number(n)}`, placed: true, placedOn: "2026-10-20", orderedFrom: "", trackingNumber: "", trackingUrl: null,
  status: "placed", pickupBy: null, pickupDate: "2026-11-20", event: null, costCents: null, notes: "", canEdit: true, canMarkPickedUp: true,
  archivedAt: null, createdAt: at, updatedAt: at, ...extra,
});
const lead = (n: number, extra: Partial<SocialLead> = {}): SocialLead => ({
  id: id("1", n), source: "Instagram", platform: "instagram", handle: `synthetic.${number(n)}`, url: null, name: `Lead ${number(n)}`, phone: "", email: "",
  inquiry: "", salesperson: null, status: "p_creation", closed: "no", createdAt: at, influencer: null, ...extra,
});
const event = (n: number, extra: Partial<MarketingEventRow> = {}): MarketingEventRow => ({
  id: id("2", n), title: `Past ${number(n)}`, date: "2026-10-01", startTime: "19:00", endTime: null, status: "preparation", internal: true, venue: null, address: "",
  guestCount: null, poster: null, menuDishes: null, scheduleCount: 0, designCount: 0, updatedAt: at, ...extra,
});
const coming = (n: number, extra: Partial<MarketingEventRow> = {}) => event(1000 + n, { title: `Coming ${number(n)}`, date: "2027-02-01", ...extra });

// Where the page's own links and rows lead.
function Address() {
  const { pathname } = useLocation();
  return <output aria-label="Address">{pathname}</output>;
}
const show = (page: React.ReactNode, role?: Role) =>
  render(<TestAuth role={role}><QueryClientProvider client={queryClient}><MemoryRouter>{page}<Address /></MemoryRouter></QueryClientProvider></TestAuth>);
const pager = () => document.querySelector(".pagination")?.textContent ?? "";
// The table's rows on screen, without its headings.
const rows = () => screen.getAllByRole("row").slice(1);
const search = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: /^Search/ }), { target: { value } });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const noMatch = () => screen.queryByText(/match these filters/);

// Each page on a server with these rows in its list. Resolves once the first are
// on screen.
const pages = {
  "Orders": {
    first: "Order 001",
    async open(list: ReturnType<typeof portionsOf<unknown>>) {
      serve({ "GET /api/marketing/orders": list.answer });
      show(<MarketingOrdersTable />);
    },
    rows: (count: number) => every(count, (n) => order(n)),
    largest: LIST_PAGE.marketingOrders, path: "/api/marketing/orders",
  },
  "Social Leads": {
    first: "Lead 001",
    async open(list: ReturnType<typeof portionsOf<unknown>>, role?: Role) {
      serve({ "GET /api/marketing/social-leads": list.answer, "GET /api/influencers": () => Response.json([]), "GET /api/marketing/designs/counts": () => Response.json({ total: 0, tabs: {} }) });
      show(<MarketingInfluencers />, role);
      fireEvent.click(await screen.findByRole("radio", { name: "Social Leads" }));
    },
    rows: (count: number) => every(count, (n) => lead(n)),
    largest: LIST_PAGE.socialLeads, path: "/api/marketing/social-leads",
  },
  "Events": {
    first: "Past 001",
    async open(list: ReturnType<typeof portionsOf<unknown>>) {
      serve({ "GET /api/marketing/events": () => Response.json({ rows: [] }), "GET /api/marketing/events/past": list.answer });
      show(<MarketingEventsTable />);
    },
    rows: (count: number) => every(count, (n) => event(n)),
    largest: LIST_PAGE.pastMarketingEvents, path: "/api/marketing/events/past",
  },
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetRefetchCauses();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => { vi.useRealTimers(); });

describe.each(Object.entries(pages))("Marketing › %s", (_name, page) => {
  it("asks for the largest portions, keeps its rows when a later one fails and asks again only for Load More", async () => {
    const list = portionsOf<unknown>(page.rows(150), PORTION);
    list.answers.set(2, async () => failure(500, "The server is busy."));
    await page.open(list);
    expect(await screen.findByText(/The server is busy\./)).toBeInTheDocument();
    const asked = vi.mocked(fetch).mock.calls.map(([input]) => new URL(String(input), "http://localhost")).find((url) => url.pathname === page.path);
    expect(asked!.searchParams.get("limit")).toBe(String(page.largest));
    await wait(60_000);
    expect(list.asked).toEqual([1, 2]);
    expect(screen.getByText(page.first)).toBeInTheDocument();
    expect(pager()).toContain("of 60+");

    list.answers.delete(2);
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));
    await waitFor(() => expect(pager()).toContain("of 150 "));
    expect(list.asked).toEqual([1, 2, 2, 3]);
    expect(screen.queryByText(/The server is busy\./)).toBeNull();
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  });

  it("clears its rows when a later portion is refused", async () => {
    const list = portionsOf<unknown>(page.rows(150), PORTION);
    const release = list.hold(2, () => failure(403, "You no longer have access."));
    await page.open(list);
    expect(await screen.findByText(page.first)).toBeInTheDocument();
    await release();
    expect(await screen.findByText(/You no longer have access\./)).toBeInTheDocument();
    expect(screen.queryByText(page.first)).toBeNull();
    await wait(60_000);
    expect(list.asked).toEqual([1, 2]);
  });
});

it("shows the first orders while the rest are on their way, then searches, sorts and counts all of them", async () => {
  const oldest = order(130, { title: "Oldest banner", pickupDate: "2026-11-01" });
  const list = portionsOf<unknown>([...every(129, (n) => order(n)), oldest], PORTION);
  const release = list.hold(2);
  await pages.Orders.open(list);
  expect(await screen.findByText("Order 001")).toBeInTheDocument();
  expect(pager()).toContain("1–25 of 60+");
  expect(pager()).toContain("Page 1 of 3+");
  // Nothing found yet isn't nothing found.
  search("oldest");
  expect(screen.queryByText("Order 001")).toBeNull();
  expect(noMatch()).toBeNull();

  await release();
  expect(await screen.findByText("Oldest banner")).toBeInTheDocument();
  expect(pager()).toContain("1–1 of 1 ");
  search("no such order");
  await waitFor(() => expect(noMatch()).toBeInTheDocument());
  search("");
  expect(pager()).toContain("1–25 of 130 ");
  fireEvent.click(screen.getByRole("button", { name: "Pickup Date" }));
  expect(rows()[0]).toHaveTextContent("Oldest banner");
  expect(list.asked).toEqual([1, 2, 3]);
});

it("finds the oldest social lead by its handle once every portion is in", async () => {
  const list = portionsOf<unknown>([...every(129, (n) => lead(n)), lead(130, { handle: "first.of.all", name: "Oldest lead" })], PORTION);
  const release = list.hold(3);
  await pages["Social Leads"].open(list);
  await waitFor(() => expect(pager()).toContain("of 120+"));
  search("first.of.all");
  expect(noMatch()).toBeNull();
  await release();
  expect(await screen.findByText("Oldest lead")).toBeInTheDocument();
  expect(pager()).toContain("1–1 of 1 ");
});

it("opens a social lead from its row for a person who reads leads, and only shows it to Marketing", async () => {
  const list = portionsOf<unknown>([lead(1)], PORTION);
  const address = () => screen.getByRole("status", { name: "Address" });
  await pages["Social Leads"].open(list, "marketing");
  const shown = (await screen.findByText("Lead 001")).closest("tr")!;
  expect(shown).toHaveTextContent("@synthetic.001");
  expect(shown).not.toHaveClass("table-row-openable");
  fireEvent.click(screen.getByText("Lead 001"));
  expect(within(shown).queryByRole("link")).toBeNull();
  expect(address()).toHaveTextContent("/");
  expect(address()).not.toHaveTextContent("lead");

  cleanup();
  await pages["Social Leads"].open(list, "sales_manager");
  fireEvent.click(await screen.findByText("Lead 001"));
  expect(address()).toHaveTextContent(`/leads/${lead(1).id}`);
});

it("leaves the Social Leads switch out for a person who gets no social leads, and never asks for them", async () => {
  const asked = vi.fn(() => failure(403, "You don't have access."));
  serve({ "GET /api/marketing/social-leads": asked, "GET /api/influencers": () => Response.json([]), "GET /api/marketing/designs/counts": () => Response.json({ total: 0, tabs: {} }) });
  show(<MarketingInfluencers />, "staff");
  expect(await screen.findByText("No influencers yet.")).toBeInTheDocument();
  expect(screen.queryByRole("radio", { name: "Social Leads" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "Influencers" })).toBeNull();
  expect(asked).not.toHaveBeenCalled();
});

it("lists the coming events before the past ones, and adds later portions at the end without moving a row", async () => {
  const list = portionsOf<unknown>(every(130, (n) => event(n)), PORTION);
  const release = list.hold(2);
  serve({ "GET /api/marketing/events": () => Response.json({ rows: every(20, (n) => coming(n)) }), "GET /api/marketing/events/past": list.answer });
  show(<MarketingEventsTable />);
  await screen.findByText("Coming 001");
  const names = () => rows().map((row) => /(Coming|Past) \d+/.exec(row.textContent ?? "")![0]);
  const muted = () => rows().map((row) => row.classList.contains("marketing-events__past"));
  const expected = [...every(20, (n) => `Coming ${number(n)}`), ...every(130, (n) => `Past ${number(n)}`)];
  const first = names();
  expect(first).toEqual(expected.slice(0, 25));
  expect(muted()).toEqual(first.map((name) => name.startsWith("Past")));
  expect(pager()).toContain("of 80+");

  await release();
  await waitFor(() => expect(pager()).toContain("of 150 "));
  expect(names()).toEqual(first);
  const all = [...first];
  for (let page = 2; page <= 6; page += 1) {
    fireEvent.click(screen.getByRole("button", { name: "Next Page" }));
    all.push(...names());
    expect(muted()).not.toContain(false);
  }
  expect(all).toEqual(expected);
});

it("waits for the coming events and the first past ones before it shows any", async () => {
  const list = portionsOf<unknown>([event(1)], PORTION);
  const release = list.hold(1);
  serve({ "GET /api/marketing/events": () => Response.json({ rows: [coming(1)] }), "GET /api/marketing/events/past": list.answer });
  show(<MarketingEventsTable />);
  await waitFor(() => expect(list.asked).toEqual([1]));
  await wait(100);
  expect(screen.queryByText("Coming 001")).toBeNull();
  await release();
  expect(await screen.findByText("Coming 001")).toBeInTheDocument();
  expect(screen.getByText("Past 001")).toBeInTheDocument();
});

it("shows a poster picture from its link, and a PDF poster as a file icon", async () => {
  const urlsExpireAt = new Date(Date.now() + 300_000).toISOString();
  serve({
    "GET /api/marketing/events": () => Response.json({ rows: [coming(1, { poster: { attachmentId: id("3", 1), kind: "photo", url: "https://files.example.test/flyer.jpg", urlsExpireAt, fileName: "flyer.jpg" } })] }),
    "GET /api/marketing/events/past": portionsOf<unknown>([event(1, { poster: { attachmentId: id("3", 2), kind: "document", url: null, urlsExpireAt: null, fileName: "flyer.pdf" } })], PORTION).answer,
  });
  show(<MarketingEventsTable />);
  const picture = await screen.findByRole("img", { name: "Poster: flyer.jpg" });
  expect(picture).toHaveAttribute("src", "https://files.example.test/flyer.jpg");
  const icon = screen.getByRole("img", { name: "Poster: flyer.pdf" });
  expect(icon.tagName).toBe("SPAN");
  expect(icon.querySelector("svg")).not.toBeNull();
});

it("renews the poster links before they end", async () => {
  const poster = (ends: number) => ({ attachmentId: id("3", 1), kind: "photo" as const, url: "https://files.example.test/flyer.jpg", urlsExpireAt: new Date(Date.now() + ends).toISOString(), fileName: "flyer.jpg" });
  let asked = 0;
  const past = portionsOf<unknown>([event(1)], PORTION);
  serve({
    "GET /api/marketing/events": () => { asked += 1; return Response.json({ rows: [coming(1, { poster: poster(300_000) })] }); },
    "GET /api/marketing/events/past": (url) => { past.rows = [event(1, { poster: poster(300_000) })]; return past.answer(url); },
  });
  show(<MarketingEventsTable />);
  await screen.findByText("Coming 001");
  await wait(200_000);
  expect([asked, past.asked.length]).toEqual([1, 1]);
  await wait(80_000);
  expect([asked, past.asked.length]).toEqual([2, 2]);
});

it("shows a status changed in the table with every order again, the rows staying meanwhile", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const list = portionsOf<unknown>(every(130, (n) => order(n)), PORTION);
  const changed = order(1, { status: "ready" });
  serve({
    "GET /api/marketing/orders": list.answer,
    [`POST /api/marketing/orders/${changed.id}/status`]: () => {
      list.rows = [...every(129, (n) => order(n + 1)), changed];
      return Response.json(changed);
    },
  });
  show(<MarketingOrdersTable />);
  await waitFor(() => expect(pager()).toContain("of 130 "));
  const release = list.hold(1);
  await user.click(within(rows()[0]).getByRole("button", { name: "Placed" }));
  await user.click(await screen.findByRole("option", { name: "Ready for Pickup" }));
  await waitFor(() => expect(list.asked).toEqual([1, 2, 3, 1]));
  expect(screen.getByText("Order 002")).toBeInTheDocument();
  await release();
  await waitFor(() => expect(list.asked).toEqual([1, 2, 3, 1, 2, 3]));
  await waitFor(() => expect(rows()[0]).toHaveTextContent("Order 002"));
  expect(pager()).toContain("of 130 ");
  search("order 001");
  expect(rows()[0]).toHaveTextContent("Ready for Pickup");
});

// What the lead form gets back.
const created: Lead = {
  id: id("1", 131), receivedAt: at, channel: "manual", source: "Instagram", sourceLeadId: "", sourceLeadUrl: "", purchased: false,
  name: "Brand New Lead", email: "", phone: "", eventDate: null, guestCount: null, location: "", eventType: "", budget: "", message: "", socialHandle: "",
  status: "p_creation", lostReason: "", firstRespondedAt: null, firstResponseSeconds: null, assignedSalespersonId: null, convertedClientId: null,
  convertedEventId: null, mergedIntoLeadId: null, needsReview: false, archivedAt: null, createdAt: at, updatedAt: at,
};

it("shows a new social lead with every lead again, the rows staying meanwhile", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const list = portionsOf<unknown>(every(130, (n) => lead(n)), PORTION);
  await pages["Social Leads"].open(list);
  await waitFor(() => expect(pager()).toContain("of 130 "));
  const answered = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (init?.method !== "POST") return answered(input, init);
    list.rows = [lead(131, { name: "Brand New Lead" }), ...list.rows];
    return Response.json(created, { status: 201 });
  });
  const release = list.hold(1);
  await user.click(screen.getByRole("button", { name: "New Social Lead" }));
  const form = await screen.findByRole("dialog", { name: "New Lead" });
  await user.type(within(form).getByRole("textbox", { name: /^Name/ }), "Brand New Lead");
  await user.click(within(form).getByRole("button", { name: "Create Lead" }));
  await waitFor(() => expect(list.asked).toEqual([1, 2, 3, 1]));
  expect(screen.getByText("Lead 001")).toBeInTheDocument();
  await release();
  expect(await screen.findByText("Brand New Lead", { selector: "td *, td" })).toBeInTheDocument();
  await waitFor(() => expect(pager()).toContain("of 131 "));
});
