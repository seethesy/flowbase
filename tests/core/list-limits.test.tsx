import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowEvent } from "../../shared/core-records";
import { queryClient } from "../../src/app/queryClient";
import { BeoList } from "../../src/features/beo/beo-list";
import { EventInventoryCard } from "../../src/features/events/event-planning";
import { InfluencerPage } from "../../src/features/home/influencer-page";
import { OrderListsTable } from "../../src/features/inventory/purchasing";
import { NotesListPage } from "../../src/features/notes/notes-pages";
import { SopLibrary } from "../../src/features/tasks/sops";
import { TestAuth } from "../auth-provider";

// The line under a list that stops at a fixed number of rows: it shows when the
// API's answer says that rows were left out, and only then. Invented data only.
const id = (n: number) => `e1750000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-12-01T12:00:00.000Z";

// What each address answers, and whether its list left rows out.
let answer: (url: URL) => { json: unknown; more?: boolean } | undefined;
beforeEach(() => {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const { json, more = false } = answer(new URL(String(input), "http://localhost")) ?? { json: [] };
    return Response.json(json, { headers: { "X-Has-More": String(more) } });
  });
});
afterEach(() => queryClient.clear());

const show = (element: ReactNode, path = "/", address = path) => {
  const router = createMemoryRouter([{ path, element }], { initialEntries: [address] });
  return render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
};
const line = (text: string) => screen.queryByText(text);

describe("BEOs", () => {
  const beo = (n: number, title: string, owner: { id: string; name: string } | null) => ({
    id: id(n), eventId: id(100 + n), eventTitle: title, eventStatus: "preparation", eventStartsAt: at, guestCount: 80,
    owner, lastEditedBy: null, updatedAt: at, pdf: null,
  });
  const lines = {
    upcoming: "Only the next 500 BEOs are listed.",
    past: "Only the 500 most recent BEOs are listed.",
    all: "Only the 500 BEOs with the latest event dates are listed.",
  };

  it("names the BEOs that Upcoming, Past or All lists, also when the Owner filter matches none of them", async () => {
    const user = userEvent.setup();
    const gala = beo(1, "Fall gala", { id: id(9), name: "Sam Seller" });
    const picnic = beo(2, "Park picnic", null);
    answer = (url) => url.pathname === "/api/beos" ? { json: url.searchParams.get("when") === "past" ? [picnic] : [gala, picnic], more: true } : undefined;
    show(<BeoList />);
    expect(await screen.findByText(lines.upcoming)).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Owner" }));
    await user.click(await screen.findByRole("option", { name: /Sam Seller/ }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByText("Park picnic")).toBeNull());
    expect(line(lines.upcoming)).toBeInTheDocument();
    for (const [name, text, listed] of [["Past", lines.past, false], ["All", lines.all, true]] as const) {
      await user.click(screen.getByRole("combobox", { name: "When" }));
      await user.click(await screen.findByRole("option", { name }));
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(line(lines.upcoming)).toBeNull();
      // No past BEO is Sam's.
      expect(screen.queryAllByText("Fall gala")).toHaveLength(listed ? 1 : 0);
      expect(screen.queryByText("Park picnic")).toBeNull();
    }
  });

  it("has no line when every BEO is listed", async () => {
    answer = (url) => url.pathname === "/api/beos" ? { json: [beo(1, "Fall gala", null)] } : undefined;
    show(<BeoList />);
    expect(await screen.findByText("Fall gala")).toBeInTheDocument();
    expect(line(lines.upcoming)).toBeNull();
  });
});

it("shows the SOPs' line until a search or an Area finds few enough to list", async () => {
  const user = userEvent.setup();
  const text = "Only the first 200 SOPs are listed, by area and title. Search finds the others.";
  const sops = Array.from({ length: 201 }, (_, n) => ({ id: id(n), title: n < 3 ? `Truck wash ${n}` : `Prep ${n}`, category: n < 3 ? "Trucks" : "Kitchen", version: 1, updatedAt: at, owner: null }));
  answer = (url) => {
    if (url.pathname !== "/api/sops") return undefined;
    const [q, area] = [url.searchParams.get("q"), url.searchParams.get("category")];
    const found = sops.filter((sop) => (!q || sop.title.includes(q)) && (!area || sop.category === area));
    return { json: found.slice(0, 200), more: found.length > 200 };
  };
  show(<SopLibrary />);
  expect(await screen.findByText(text)).toBeInTheDocument();
  for (const [box, value] of [["Search SOPs", "Truck wash"], ["Area", "Trucks"]]) {
    const field = screen.getByPlaceholderText(box);
    await user.click(field);
    await user.paste(value);
    await waitFor(() => expect(line(text)).toBeNull());
    expect(screen.getAllByText(/^Truck wash \d$/)).toHaveLength(3);
    await user.clear(field);
    expect(await screen.findByText(text)).toBeInTheDocument();
  }
});

it("shows the line on a Notes tab for Company and not for My Notes", async () => {
  const user = userEvent.setup();
  const note = (n: number, title: string, space: "company" | "personal") => ({
    id: id(n), title, space, place: { kind: "page", key: space === "personal" ? "staffing" : null }, pinned: false, editRoles: null, source: null,
    createdBy: "Robin Reed", updatedBy: "Robin Reed", updatedAt: at, canEdit: true,
  });
  answer = (url) => url.pathname === "/api/notes/places/page/staffing" ? { json: {
    canAdd: true, readsCompany: true,
    company: { count: 1, more: true, notes: [note(1, "Load-in", "company")] },
    personal: { count: 2, more: false, notes: [note(2, "Ideas", "personal"), note(3, "Follow up", "personal")] },
  } } : undefined;
  show(<NotesListPage heading="staffing" />);
  expect(await screen.findByText("Only the first 500 notes are listed, by title.")).toBeInTheDocument();
  await user.click(screen.getByRole("radio", { name: "My Notes · 2" }));
  expect(await screen.findByText("Follow up")).toBeInTheDocument();
  expect(screen.queryByText(/notes are listed|notes changed last/)).toBeNull();
});

// The lists with one line each: the screen, the address of its list, a row and
// what the screen shows of it.
const influencer = {
  id: id(7), name: "Juniper Vale", niche: "", area: "", bio: "", photoUrl: "", email: null, phone: null, notes: "", favorite: false, workedWithUs: false,
  channels: [], largest: null, eventCount: 0, lastEventAt: null, totalRevenueCents: null, canEdit: true, archivedAt: null, createdAt: at, updatedAt: at,
};
describe.each([
  {
    name: "Order Lists", text: "Only the 100 newest order lists are listed.", list: "/api/order-lists", shows: "Dec 1 – Dec 9",
    row: { id: id(1), from: "2026-12-01", to: "2026-12-09", status: "draft", lines: [], approvalId: null, createdAt: at, updatedAt: at },
    open: () => show(<OrderListsTable />),
  },
  {
    name: "an influencer's Activity", text: "Only the 200 newest entries are listed.", list: `/api/influencers/${id(7)}/activity`, shows: "Emailed about the gala",
    row: { id: id(2), kind: "email", summary: "Emailed about the gala", actorName: null, at },
    open: () => show(<InfluencerPage />, "/marketing/influencers/:id", `/marketing/influencers/${id(7)}`),
  },
  {
    name: "an event's conflicts", text: "Only the 200 newest conflicts are listed.", list: `/api/events/${id(3)}/conflicts`, shows: /Dinner plates/,
    row: { id: id(4), reservationId: id(5), itemId: id(6), itemName: "Dinner plates", eventId: id(3), eventTitle: "Fall gala", eventDate: "2026-12-14", kind: "conflict",
      state: "open", quantity: 60, allocated: 20, shortfall: 40, openedAt: at, resolution: null, resolvedBy: null, resolvedAt: null },
    open: () => show(<EventInventoryCard event={{ id: id(3) } as FlowEvent} canEdit={false} card="holds" />),
  },
])("$name", ({ text, list, shows, row, open }) => {
  it.each([true, false])("shows the line when rows were left out (%s)", async (more) => {
    answer = (url) => url.pathname === list ? { json: [row], more }
      : url.pathname === `/api/influencers/${id(7)}` ? { json: influencer }
      : url.pathname.startsWith("/api/notes/places") ? { json: { canAdd: false, readsCompany: true, company: { count: 0, more: false, notes: [] }, personal: { count: 0, more: false, notes: [] } } }
      : undefined;
    open();
    expect((await screen.findAllByText(shows)).length).toBeGreaterThan(0);
    expect(screen.queryAllByText(text)).toHaveLength(more ? 1 : 0);
  });
});
