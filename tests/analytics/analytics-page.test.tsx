import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { emptyNavHidden, setNavHidden } from "../../shared/nav-visibility";
import { queryClient } from "../../src/app/queryClient";
import { AppShell } from "../../src/components/layout/AppShell";
import { FilterNotes, useIgnoredFilters } from "../../src/components/reports/filter-notes";
import { AnalyticsPage } from "../../src/features/analytics/analytics";
import { ReportFilterBar } from "../../src/features/analytics/filters";
import { TestAuth } from "../auth-provider";

beforeEach(() => {
  window.localStorage.clear();
  // An evening in New York: already May 1 in UTC.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-05-01T01:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  setNavHidden(emptyNavHidden());
});

const Address = () => {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + decodeURIComponent(search)}</output>;
};
function open(path: string, role: Role = "admin") {
  return render(
    <QueryClientProvider client={queryClient}>
      <TestAuth role={role}>
        <MemoryRouter initialEntries={[path]}>
          <Address />
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<p>Home</p>} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/analytics/:tab" element={<AnalyticsPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </TestAuth>
    </QueryClientProvider>,
  );
}
const address = () => screen.getByTestId("address").textContent;
const entry = () => within(screen.getByRole("navigation", { name: "Main" })).queryByRole("link", { name: "Analytics" });
const tabs = () => within(screen.getByRole("navigation", { name: "Analytics pages" })).getAllByRole("link");
const tabNames = () => tabs().map((tab) => tab.textContent);
const period = () => screen.getByRole("combobox", { name: "Period" });
const eventType = () => screen.getByRole("combobox", { name: "Event Type" });
const user = userEvent.setup();
const choose = async (control: HTMLElement, option: string) => {
  await user.click(control);
  await user.click(await screen.findByRole("option", { name: option }));
};

describe("who sees Analytics", () => {
  it.each(["admin", "sales_manager"] as const)("shows %s the entry and five tabs in order, for every record", (role) => {
    open("/analytics", role);
    expect(entry()).toHaveAttribute("href", "/analytics/overview");
    expect(address()).toBe("/analytics/overview");
    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    expect(tabNames()).toEqual(["Overview", "Sales", "Profitability", "Clients & Venues", "Operations"]);
    expect(screen.queryByText("Showing your leads.")).toBeNull();
  });

  it("shows a salesperson the Sales tab only, on their own leads", () => {
    open("/analytics?type=Wedding", "salesperson");
    expect(entry()).toHaveAttribute("href", "/analytics/sales?type=Wedding");
    expect(address()).toBe("/analytics/sales?type=Wedding");
    expect(tabNames()).toEqual(["Sales"]);
    expect(screen.getByText("Showing your leads.")).toBeVisible();
  });

  it("answers a salesperson's address of another tab with the no-access page", () => {
    open("/analytics/profitability", "salesperson");
    expect(screen.getByTestId("no-access")).toHaveTextContent("You don't have access to this part of Analytics.");
    expect(screen.queryByRole("combobox", { name: "Period" })).toBeNull();
    // The way out: the tab they have.
    expect(tabNames()).toEqual(["Sales"]);
  });

  it("opens the first tab that isn't hidden from their role", () => {
    setNavHidden({ ...emptyNavHidden(), sales_manager: ["analytics.overview"] });
    open("/analytics?type=Wedding", "sales_manager");
    expect(address()).toBe("/analytics/sales?type=Wedding");
    expect(tabNames()).toEqual(["Sales", "Profitability", "Clients & Venues", "Operations"]);
  });

  it.each(["kitchen_lead", "technical", "part_time_staff"] as const)("shows %s no entry, and the no-access page at its address", (role) => {
    open("/analytics/sales", role);
    expect(entry()).toBeNull();
    expect(screen.getByTestId("no-access")).toHaveTextContent("You don't have access to Analytics.");
  });
});

describe("Overview's reports", () => {
  it("fold one by one, the scorecard as a whole", async () => {
    open("/analytics/overview");
    const targets = screen.getByRole("button", { name: "Set Targets" });
    expect(screen.getAllByRole("button", { name: /^Fold / }).map((arrow) => arrow.getAttribute("aria-label"))).toEqual(["Fold Scorecard", "Fold Revenue Forecast", "Fold Cash Flow"]);
    await user.click(screen.getByRole("button", { name: "Fold Scorecard" }));
    expect(targets).not.toBeVisible();
    expect(screen.getByText("Scorecard")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Unfold Scorecard" }));
    expect(targets).toBeVisible();
  });
});

describe("the period and event type", () => {
  it("starts on this month in New York and every event type", () => {
    open("/analytics/overview");
    expect(period()).toHaveTextContent("This Month");
    expect(eventType()).toHaveTextContent("All Event Types");
    expect(screen.getByText("April 2026")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Clear Filters" })).toBeNull();
  });

  it("stay chosen on the next tab, and Clear Filters takes both back", async () => {
    open("/analytics/overview");
    await choose(period(), "Last Month");
    await user.click(eventType());
    await user.click(await screen.findByRole("option", { name: "Wedding" }));
    await user.click(screen.getByRole("option", { name: "Corporate" }));
    // Internal events are in no report.
    expect(screen.queryByRole("option", { name: "Internal" })).toBeNull();
    await user.keyboard("{Escape}");
    expect(eventType()).toHaveTextContent("2 Event Types");
    expect(screen.getByText("March 2026 · Wedding, Corporate")).toBeVisible();
    await user.click(tabs()[1]);
    expect(address()).toBe("/analytics/sales?period=last-month&type=Wedding&type=Corporate");
    expect(screen.getByRole("heading", { level: 1, name: "Sales" })).toBeVisible();
    expect(period()).toHaveTextContent("Last Month");
    expect(screen.getByText("March 2026 · Wedding, Corporate")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear Filters" }));
    expect(address()).toBe("/analytics/sales");
    expect(period()).toHaveTextContent("This Month");
    expect(eventType()).toHaveTextContent("All Event Types");
    expect(period()).toHaveFocus();
  });

  it("reads a copied address in a new session", () => {
    open("/analytics/operations?from=2026-04-01&to=2026-04-30&type=wedding&type=Retired+Type");
    expect(screen.getByRole("heading", { level: 1, name: "Operations" })).toBeVisible();
    expect(period()).toHaveTextContent("Custom Range");
    expect(screen.getByLabelText("From")).toHaveValue("2026-04-01");
    expect(screen.getByLabelText("To")).toHaveValue("2026-04-30");
    // A type is written as the list writes it, and one that left the list as it came.
    expect(screen.getByText("April 2026 · Wedding, Retired Type")).toBeVisible();
    expect(eventType()).toHaveTextContent("2 Event Types");
  });

  it("stay chosen from the sidebar's entry and the breadcrumb too", () => {
    open("/analytics/sales?period=last-month&type=Wedding");
    const kept = "/analytics/overview?period=last-month&type=Wedding";
    expect(entry()).toHaveAttribute("href", kept);
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole("link", { name: "Analytics" })).toHaveAttribute("href", kept);
  });

  it("takes two dates once they make a period, and says why they don't", async () => {
    open("/analytics/overview");
    // The reports under the filters have no data here, and say so on their own.
    const filters = within(screen.getByRole("group", { name: "Filters for every report" }));
    await choose(period(), "Custom Range");
    expect(address()).toBe("/analytics/overview?from=2026-04-01&to=2026-04-30");
    const [first, last] = [screen.getByLabelText("From"), screen.getByLabelText("To")];
    await user.clear(first);
    // Half typed: nothing is asked for and nothing is wrong yet.
    expect(address()).toBe("/analytics/overview?from=2026-04-01&to=2026-04-30");
    expect(filters.queryByRole("alert")).toBeNull();
    await user.tab({ shift: true });
    expect(filters.getByRole("alert")).toHaveTextContent("Enter a first and a last day, from 2000 to 2099.");
    await user.type(first, "2026-05-10");
    expect(filters.getByRole("alert")).toHaveTextContent("The first day must be on or before the last.");
    expect(first).toHaveAccessibleDescription("The first day must be on or before the last.");
    await user.clear(last);
    await user.type(last, "2026-06-12");
    expect(filters.queryByRole("alert")).toBeNull();
    expect(address()).toBe("/analytics/overview?from=2026-05-10&to=2026-06-12");
    expect(screen.getByText("May 10 to Jun 12, 2026")).toBeVisible();
  });

  it("says beside a filter which reports can't use it, and keeps the choice", () => {
    const Report = () => {
      useIgnoredFilters("Cash Flow", ["event_type"]);
      return null;
    };
    render(<MemoryRouter initialEntries={["/analytics/overview?type=Wedding"]}><FilterNotes><ReportFilterBar /><Report /></FilterNotes></MemoryRouter>);
    expect(screen.getByText("Event Type does not apply to Cash Flow.")).toBeVisible();
    expect(eventType()).toHaveAccessibleDescription("Event Type does not apply to Cash Flow.");
    expect(eventType()).toHaveTextContent("Wedding");
    expect(period()).not.toHaveAccessibleDescription();
  });
});

describe("a tab with no reports yet", () => {
  it.each([
    ["sales", /Booking rates, reply times/],
    ["profitability", /Event profit, profit per guest/],
    ["clients-venues", /Client value, venues/],
    ["operations", /Time saved, admin time/],
  ])("names what will be on %s", (tab, text) => {
    open(`/analytics/${tab}`);
    expect(screen.getByText(text)).toBeVisible();
  });
});
