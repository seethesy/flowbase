import { TestAuth } from "../auth-provider";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { TimeReports } from "../../src/features/staff/time-tracking";
import { queryClient } from "../../src/app/queryClient";
import type { TimeReport } from "../../shared/time-tracking";

// The People view renders one row per person, and a row opens on
// its splits; By date and By event rows open onto their lines.
const ana = "77100000-0000-4000-8000-000000000001";
const ben = "77100000-0000-4000-8000-000000000002";
const gala = "77100000-0000-4000-8000-0000000000e1";
const inquiry = "77100000-0000-4000-8000-0000000000d1";
const report: TimeReport = {
  scope: "all",
  workload: [
    { userId: ana, userName: "Ana Test", activity: "event_planning", seconds: 3600 },
    { userId: ana, userName: "Ana Test", activity: "general", seconds: 1800 },
    { userId: ben, userName: "Ben Test", activity: "kitchen", seconds: 600 },
  ],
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
  entries: [
    { date: "2026-12-02", userId: ana, recordType: "event", recordId: gala, activity: "event_planning", seconds: 3600 },
    { date: "2026-12-02", userId: ben, recordType: null, recordId: null, activity: "kitchen", seconds: 600 },
    { date: "2026-12-01", userId: ana, recordType: "lead", recordId: inquiry, activity: "lead_follow_up", seconds: 900 },
    { date: "2026-12-01", userId: ana, recordType: null, recordId: null, activity: "general", seconds: 900 },
  ],
  records: [
    { recordType: "event", recordId: gala, title: "Synthetic gala", jobType: "event", jobId: gala, jobTitle: "Synthetic gala", jobDate: "2026-12-12" },
    { recordType: "lead", recordId: inquiry, title: "Synthetic inquiry", jobType: "lead", jobId: inquiry, jobTitle: "Synthetic inquiry", jobDate: null },
  ],
};

beforeEach(() => queryClient.clear());

let reports = 0;
function mount(path = "/sales/time-tracking", data: TimeReport = report) {
  reports = 0;
  vi.mocked(fetch).mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith("/api/time/report")) { reports++; return Response.json(data); }
    if (url === "/api/staff") return Response.json([]);
    throw new Error(`Unexpected request ${url}`);
  });
  return render(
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
  // By kind of work: the groups, each with the kinds that make it up.
  expect(within(split).getByRole("row", { name: /Event planning/ }).textContent).toContain("67%");
  expect(within(split).getByRole("row", { name: /Event planning/ }).textContent).toContain("Event prep 1 h 00 min");
  expect(within(split).getByRole("row", { name: /Other/ }).textContent).toContain("30 min");
  fireEvent.click(within(split).getByRole("button", { name: "By record" }));
  // An event opens the event page, a lead the lead's page.
  expect(within(split).getByRole("link", { name: /Synthetic gala/ }).getAttribute("href")).toBe(`/events/${gala}`);
  expect(within(split).getByRole("link", { name: /Synthetic inquiry/ }).getAttribute("href")).toBe(`/leads/${inquiry}`);
  fireEvent.click(open);
  expect(screen.queryByTestId("time-person-split")).toBeNull();
});

it("shows the four groups' key, and a split part's kinds of work on keyboard focus", async () => {
  mount();
  const key = await screen.findByRole("list", { name: "Kinds of work" });
  expect(within(key).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Sales", "Event planning", "Operations", "Other"]);
  const ana = await screen.findByRole("row", { name: /Ana Test/ });
  // At most four parts, one per group with time.
  const parts = within(ana).getAllByRole("button", { name: /min/ });
  expect(parts.map((part) => part.textContent)).toEqual(["Event planning 1 h 00 min, 67%", "Other 30 min, 33%"]);
  act(() => parts[0].focus());
  // The open tip is drawn over the page; the part names it as its description.
  const tip = document.querySelector<HTMLElement>(".time-group-tip[data-open]")!;
  expect(tip.textContent).toContain("Event planning · 1 h 00 min");
  expect(tip.textContent).toContain("Event prep 1 h 00 min");
  expect(parts[0].getAttribute("aria-describedby")).toBe(tip.id);
  act(() => parts[0].blur());
  expect(document.querySelector(".time-group-tip[data-open]")).toBeNull();
});

it("an old Summary link opens By event", async () => {
  mount("/sales/time-tracking?view=summary");
  expect(await screen.findByRole("link", { name: /Synthetic gala/ })).toBeTruthy();
});

it("By date: a heading per day, a row per person that opens onto their work and stays open through a refresh", async () => {
  mount("/sales/time-tracking?view=by-date");
  const table = await screen.findByTestId("time-by-date");
  const heads = within(table).getAllByRole("rowheader");
  expect(heads.map((head) => head.textContent)).toEqual([
    "Wed, Dec 2, 2026 · 2 people · 1 h 10 min",
    "Tue, Dec 1, 2026 · 1 person · 30 min",
  ]);
  const toggles = within(table).getAllByRole("button", { name: "Ana Test" });
  expect(toggles).toHaveLength(2);
  expect(toggles[1].getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggles[1]);
  expect(toggles[1].getAttribute("aria-expanded")).toBe("true");
  const lines = within(table).getByTestId("time-day-lines");
  expect(within(lines).getAllByRole("listitem").map((line) => line.textContent)).toEqual([
    "Sales · Synthetic inquirylead15 min",
    "Other · not tied to a record15 min",
  ]);
  expect(within(lines).getByRole("link", { name: /Synthetic inquiry/ }).getAttribute("href")).toBe(`/leads/${inquiry}`);
  // A background refresh keeps the row open.
  await act(() => queryClient.invalidateQueries());
  await waitFor(() => expect(reports).toBe(2));
  expect(within(table).getAllByRole("button", { name: "Ana Test" })[1].getAttribute("aria-expanded")).toBe("true");
  expect(within(table).getByTestId("time-day-lines")).toBeTruthy();
});

it("an opened row stays open when the page is drawn again, as the page editor does", async () => {
  // The browser entry's own key, which the app gives every entry it opens.
  window.history.replaceState({ key: "time-reports-test" }, "");
  try {
    const first = mount("/sales/time-tracking?view=by-date");
    const toggle = within(await screen.findByTestId("time-by-date")).getAllByRole("button", { name: "Ana Test" })[1];
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    first.unmount();
    mount("/sales/time-tracking?view=by-date");
    const again = within(await screen.findByTestId("time-by-date")).getAllByRole("button", { name: "Ana Test" });
    expect(again.map((row) => row.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
  } finally {
    window.history.replaceState(null, "");
    sessionStorage.clear();
  }
});

it("By event: one row per job, opening onto its linked work", async () => {
  mount("/sales/time-tracking?view=by-event");
  const table = await screen.findByTestId("time-by-event");
  const rows = within(table).getAllByRole("row").slice(1);
  // Event (name, date and tag), People and Total; the split's tips are hidden.
  const cells = (row: HTMLElement) => [...row.querySelectorAll("td")].filter((cell) => !cell.classList.contains("time-row-split")).map((cell) => cell.textContent);
  expect(rows.map(cells)).toEqual([
    ["", "Synthetic galaDec 12, 2026", "1 person", "1 h 00 min"],
    ["", "Synthetic inquiryLead, no event yet", "1 person", "15 min"],
    ["", "Not tied to an event or lead", "2 people", "25 min"],
  ]);
  fireEvent.click(within(rows[2]).getByRole("button", { name: "Not tied to an event or lead" }));
  const lines = within(table).getByTestId("time-event-lines");
  expect(within(lines).getAllByRole("listitem").map((line) => line.textContent)).toEqual(["Not tied to a record25 min"]);
  fireEvent.click(within(rows[0]).getByRole("button", { name: "Synthetic gala" }));
  expect(within(table).getAllByTestId("time-event-lines")[0].textContent).toContain("Event page");
  expect(within(table).getByRole("link", { name: /Event page/ }).getAttribute("href")).toBe(`/events/${gala}`);
});

it("names the range when it has no time", async () => {
  mount("/sales/time-tracking?view=by-event&from=2026-11-01&to=2026-11-30", { ...report, workload: [], byRecord: [], byDay: [], entries: [], records: [] });
  expect(await screen.findByText("No time recorded from Nov 1, 2026 to Nov 30, 2026")).toBeTruthy();
});
