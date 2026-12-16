import { TestAuth } from "../auth-provider";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { TimeReports } from "../../src/features/staff/time-tracking";
import { queryClient } from "../../src/app/queryClient";
import type { TimeReport } from "../../shared/time-tracking";

// The People view renders one row per person, and a row opens on
// its splits.
const ana = "77100000-0000-4000-8000-000000000001";
const ben = "77100000-0000-4000-8000-000000000002";
const gala = "77100000-0000-4000-8000-0000000000e1";
const inquiry = "77100000-0000-4000-8000-0000000000d1";
const report: TimeReport = {
  scope: "all",
  effort: [{ eventId: gala, title: "Synthetic gala", date: "2026-12-01", clientName: "", bookedTotalCents: null, seconds: 3600, people: 1 }],
  proposals: [],
  workload: [
    { userId: ana, userName: "Ana Test", activity: "event_planning", seconds: 3600 },
    { userId: ana, userName: "Ana Test", activity: "general", seconds: 1800 },
    { userId: ben, userName: "Ben Test", activity: "kitchen", seconds: 600 },
  ],
  byDate: [],
  byRecord: [
    { userId: ana, recordType: "event", recordId: gala, activity: "event_planning", what: "Synthetic gala", seconds: 3600 },
    { userId: ana, recordType: "lead", recordId: inquiry, activity: "lead_follow_up", what: "Synthetic inquiry", seconds: 900 },
    { userId: ana, recordType: null, recordId: null, activity: "general", what: "General", seconds: 1800 },
    { userId: ben, recordType: null, recordId: null, activity: "kitchen", what: "Kitchen", seconds: 600 },
  ],
  byDay: [
    { userId: ana, date: "2026-12-02", seconds: 3600 },
    { userId: ana, date: "2026-12-01", seconds: 1800 },
    { userId: ben, date: "2026-12-02", seconds: 600 },
  ],
};

beforeEach(() => queryClient.clear());

function mount(path = "/sales/time-tracking") {
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith("/api/time/report")) return Response.json(report);
    if (url === "/api/staff") return Response.json([]);
    throw new Error(`Unexpected request ${url}`);
  });
  render(
    <TestAuth>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <TimeReports embedded />
        </MemoryRouter>
      </QueryClientProvider>
    </TestAuth>,
  );
}

it("one row per person; a row opens on its splits", async () => {
  mount();
  const ana = await screen.findByRole("row", { name: /Ana Test/ });
  expect(ana.textContent).toContain("1 h 30 min");
  expect(screen.getByRole("row", { name: /Ben Test/ }).textContent).toContain("10 min");
  const open = within(ana).getByRole("button", { name: /Ana Test/ });
  expect(open.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(open);
  expect(open.getAttribute("aria-expanded")).toBe("true");
  const split = screen.getByTestId("time-person-split");
  expect(split.textContent).toContain("Event prep");
  expect(split.textContent).toContain("67%");
  fireEvent.click(within(split).getByRole("button", { name: "By record" }));
  // An event opens the event page, a lead the lead's page.
  expect(within(split).getByRole("link", { name: /Synthetic gala/ }).getAttribute("href")).toBe(`/events/${gala}`);
  expect(within(split).getByRole("link", { name: /Synthetic inquiry/ }).getAttribute("href")).toBe(`/leads/${inquiry}`);
  fireEvent.click(open);
  expect(screen.queryByTestId("time-person-split")).toBeNull();
});

it("an old Summary link opens By event", async () => {
  mount("/sales/time-tracking?view=summary");
  expect(await screen.findByRole("link", { name: "Synthetic gala" })).toBeTruthy();
});
