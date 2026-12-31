import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import { noFacts, type BookingFact, type EventFact } from "../../shared/analytics";
import { noTargets, yearTargetsSchema, type Targets, type TargetsInput } from "../../shared/analytics-targets";
import { STALE_CODE } from "../../shared/schema-primitives";
import { scorecardOf } from "../../shared/scorecard";
import { FilterNotes } from "../../src/components/reports/filter-notes";
import { ReportFilterBar } from "../../src/features/analytics/filters";
import { ScorecardReport } from "../../src/features/analytics/scorecard";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

const TODAY = "2026-12-24";
const event = (date: string, dollars: number, cost: number | null, eventType = "Wedding"): EventFact =>
  ({ date, eventType, finished: true, revenueCents: dollars * 100, costCents: cost === null ? null : cost * 100, costsComplete: cost !== null });
const booking = (date: string, dollars: number, eventType = "Wedding"): BookingFact => ({ date, eventType, valueCents: dollars * 100 });
// April: weddings brought $8,000 at a cost of $6,000, against $10,000 a year ago.
const facts = {
  ...noFacts,
  events: [
    event("2026-04-10", 8_000, 6_000), event("2026-04-20", 4_000, 3_500, "Corporate"), event("2026-09-05", 20_000, 15_000), event("2026-12-12", 3_000, 2_000),
    event("2025-04-12", 10_000, 8_000), event("2025-12-20", 2_000, 1_000), event("2025-12-28", 9_000, 1_000),
  ],
  bookings: [booking("2026-04-02", 3_000), booking("2026-04-22", 5_000)],
};

let targets: Targets;
let saved: { path: string; body: TargetsInput }[];
let refuse: Response | null;
// Set to make the report fail, or to hold its answer back.
let answer: (() => Promise<Response>) | null;
let hidden: ("profit" | "margin")[];
const user = userEvent.setup();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T17:00:00Z`) });
  targets = { years: {}, updatedAt: null };
  saved = [];
  refuse = null;
  answer = null;
  hidden = [];
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://app.example");
    if (url.pathname === "/api/analytics/scorecard") {
      if (answer) return answer();
      const [from, to] = ["from", "to"].map((key) => url.searchParams.get(key)!);
      return Response.json(scorecardOf({ range: { from, to }, today: TODAY, facts, types: url.searchParams.getAll("type"), targets, hidden }));
    }
    if (url.pathname === "/api/analytics/targets") return Response.json(targets);
    if (url.pathname.startsWith("/api/analytics/targets/")) {
      const body = JSON.parse(String(init?.body)) as TargetsInput;
      saved.push({ path: url.pathname, body });
      if (refuse) return refuse;
      targets = { years: { ...targets.years, [url.pathname.split("/").at(-1)!]: yearTargetsSchema.parse(body) }, updatedAt: "2026-12-24T17:00:00.000Z" };
      return Response.json(targets);
    }
    return rest(input, init);
  }));
});
afterEach(() => { vi.useRealTimers(); });

const Address = () => <output data-testid="address">{decodeURIComponent(useLocation().search)}</output>;
const april = "?from=2026-04-01&to=2026-04-30";
async function open(search = april, role: Role = "admin") {
  render(
    <TestAuth role={role}>
      <MemoryRouter initialEntries={[`/analytics/overview${search}`]}>
        <Address />
        <FilterNotes><ReportFilterBar /><ScorecardReport /></FilterNotes>
      </MemoryRouter>
    </TestAuth>,
  );
  await screen.findByRole("group", { name: "Chart or Table" }).catch(() => null);
  await screen.findByRole("radiogroup", { name: "Group By" });
}
const summary = () => document.querySelector(".scorecard__summary")!.textContent;
const card = () => screen.getAllByRole("heading", { level: 2 }).find((heading) => / By (Month|Quarter|Season|Event Type)$/.test(heading.textContent ?? ""))!;
const tile = (name: string) => screen.getByRole("button", { name }).closest<HTMLElement>("section")!;
const press = async (role: "button" | "radio" | "switch", name: string) => user.click(screen.getByRole(role, { name }));
const legend = () => within(screen.getAllByRole("list")[0]).getAllByRole("listitem").map((item) => item.textContent);
const table = () => screen.getByRole("table");
const head = () => within(table()).getAllByRole("columnheader").map((cell) => cell.textContent);
const cells = (row: HTMLElement) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent ?? "");
const row = (name: string) => cells(within(table()).getAllByRole("row").find((each) => each.querySelector("th")?.textContent?.startsWith(name))!);

describe("the scorecard's tiles", () => {
  it("each show the period's figure, last year's, the target and the records behind it", async () => {
    targets.years[2026] = { ...noTargets, revenue: 21_000_00 * 4, bookings: 61 };
    await open();
    // Last April had $10,000 of last year's $21,000.
    expect(tile("Revenue")).toHaveTextContent("Revenue Shown$12,000+$2,000 (+20%)April 2025: $10,000Target $40,000 · $28,000 to goBy Event Date · Based on 2 finished events.".replace("Revenue Shown", "RevenueShown"));
    expect(tile("Profit")).toHaveTextContent("Profit$2,500+$500 (+25%)April 2025: $2,000No target set.By Event Date · Based on 2 finished events.");
    expect(tile("Margin")).toHaveTextContent("Margin20.8%+0.8 pointsApril 2025: 20%No target set.");
    expect(tile("Bookings")).toHaveTextContent("Bookings2+2 (percentage: not enough data)April 2025: noneTarget 5 · 3 to goBy Booking Date · Based on 2 bookings.");
    expect(tile("Average Event Value")).toHaveTextContent("Average Event Value$4,000");
    expect(summary()).toBe("April revenue was $12,000, up $2,000 (20%) from last April.");
  });

  it("have no target while event types are chosen, and say why", async () => {
    targets.years[2026] = { ...noTargets, revenue: 100_000 };
    await open(`${april}&type=Wedding`);
    expect(tile("Revenue")).toHaveTextContent("No target set for one event type.");
    expect(summary()).toBe("April revenue was $8,000, down $2,000 (20%) from last April. Event types: Wedding.");
  });

  it("leave out what the person may not see", async () => {
    hidden = ["profit", "margin"];
    await open();
    expect(screen.queryByRole("button", { name: "Profit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Compare Revenue and Profit" })).toBeNull();
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Revenue", "Bookings", "Average Event Value"]);
  });

  it("compare a running period by its days so far, and say so", async () => {
    await open("");
    expect(tile("Revenue")).toHaveTextContent("$3,000+$1,000 (+50%)Dec 1 to Dec 24, 2025: $2,000");
    expect(summary()).toBe("December revenue was $3,000, up $1,000 (50%) from last December.First 24 days of December against the first 24 days of last December.");
  });

  it("compare nothing of a period that has not begun", async () => {
    await open("?from=2027-04-01&to=2027-04-30");
    expect(summary()).toBe("April 2027 has no finished events.April 2027 has not started yet.");
    expect(tile("Revenue")).not.toHaveTextContent("April 2026");
  });
});

describe("a report on its way", () => {
  it("says once that it couldn't be loaded, and tries again", async () => {
    answer = async () => Response.json({ error: { code: "INTERNAL", message: "Something went wrong.", requestId: "c4000000-0000-4000-8000-000000000001" } }, { status: 500 });
    render(<TestAuth role="admin"><MemoryRouter initialEntries={[`/analytics/overview${april}`]}><FilterNotes><ScorecardReport /></FilterNotes></MemoryRouter></TestAuth>);
    await screen.findByRole("alert");
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    answer = null;
    await press("button", "Retry");
    await waitFor(() => expect(tile("Revenue")).toHaveTextContent("$12,000"));
  });

  it("names the event types its numbers are about, not the ones still loading", async () => {
    await open();
    answer = () => new Promise(() => {});
    await press("radio", "Event Type");
    await user.click(await screen.findByRole("button", { name: "Show only Wedding" }));
    expect(screen.getByTestId("address")).toHaveTextContent("&type=Wedding");
    expect(tile("Revenue")).toHaveTextContent("$12,000");
    expect(screen.getByText(factLine("2026 · By Event Date"))).toBeVisible();
  });
});

describe("what the chart shows", () => {
  it("changes in place from a tile or from Show, and the filters stay", async () => {
    await open(`${april}&type=Wedding`);
    expect(card()).toHaveTextContent("Revenue By Month");
    await press("button", "Profit");
    expect(card()).toHaveTextContent("Profit By Month");
    expect(summary()).toBe("April profit was $2,000, the same as last April. Event types: Wedding.");
    expect(screen.getByRole("button", { name: "Profit" })).toHaveAttribute("aria-pressed", "true");
    expect(tile("Profit")).toHaveTextContent("Shown");
    expect(tile("Revenue")).not.toHaveTextContent("Shown");
    await user.click(screen.getByRole("combobox", { name: "Show" }));
    await user.click(screen.getByRole("option", { name: "Margin" }));
    expect(card()).toHaveTextContent("Margin By Month");
    expect(summary()).toBe("April margin was 25%, up 5 points from last April. Event types: Wedding.");
    expect(screen.getByTestId("address")).toHaveTextContent(`${april}&type=Wedding`);
  });

  it("draws Revenue and Profit on one scale, and goes back to the figure before", async () => {
    await open(`${april}&type=Wedding`);
    await press("button", "Bookings");
    await press("button", "Compare Revenue and Profit");
    expect(card()).toHaveTextContent("Revenue and Profit By Month");
    expect(summary()).toBe("April revenue was $8,000 and profit was $2,000. Event types: Wedding.");
    await waitFor(() => expect(legend()).toEqual(["Revenue", "Profit", "April 2026"]));
    await press("radio", "Table");
    expect(head()).toEqual(["Month", "Revenue", "Profit"]);
    expect(row("April 2026")).toEqual(["Selected", "$8,000", "$2,000"]);
    expect(row("Total")).toEqual(["Total", "$31,000", "$8,000"]);
    await press("button", "Show One Metric");
    expect(card()).toHaveTextContent("Bookings By Month");
    // Still a table.
    expect(row("April 2026")).toEqual(["Selected", "2"]);
  });

  it("still speaks of revenue beside a profit that isn't known", async () => {
    facts.events.push(event("2026-06-02", 1_000, null));
    try {
      await open("?from=2026-06-01&to=2026-06-30");
      await press("button", "Bookings");
      await press("button", "Compare Revenue and Profit");
      expect(summary()).toBe("June revenue was $1,000. There is not enough data to calculate profit.");
    } finally {
      facts.events.pop();
    }
  });

  it("puts last year beside it by month, quarter or season", async () => {
    targets.years[2026] = { ...noTargets, revenue: 2_100_000 };
    await open();
    expect(screen.queryByRole("radiogroup", { name: "Compare By" })).toBeNull();
    await press("switch", "Compare With Last Year");
    await waitFor(() => expect(legend()).toEqual(["2026", "2025", "Target", "April 2026"]));
    await press("radio", "Table");
    expect(head()).toEqual(["Month", "2026", "2025", "Change", "% Change", "Target"]);
    expect(row("April 2026")).toEqual(["Selected", "$12,000", "$10,000", "+$2,000", "+20%", "$10,000"]);
    expect(row("September 2026")).toEqual(["September 2026", "$20,000", "$0", "+$20,000", "—", "$0"]);
    // December by its first 24 days, as the total.
    expect(row("December 2026")).toEqual(["December 2026", "$3,000", "$2,000", "+$1,000", "+50%", "$11,000"]);
    expect(row("Total")).toEqual(["Total", "$35,000", "$12,000", "+$23,000", "+191.7%", "$21,000"]);
    expect(screen.getByText("December 2026 isn't over: its first 24 days are compared with Dec 1 to Dec 24, 2025.")).toBeVisible();
    const by = async (name: string) => user.click(within(screen.getByRole("radiogroup", { name: "Compare By" })).getByRole("radio", { name }));
    await by("Quarter");
    expect(card()).toHaveTextContent("Revenue By Quarter");
    // Group By goes on offering what it would show.
    await press("radio", "Event Type");
    const time = within(screen.getByRole("radiogroup", { name: "Group By" })).getByRole("radio", { name: "Quarter" });
    await user.click(time);
    expect(card()).toHaveTextContent("Revenue By Quarter");
    expect(row("Q2 2026")).toEqual(["Selected", "$12,000", "$10,000", "+$2,000", "+20%", "$10,000"]);
    await by("Season");
    expect(card()).toHaveTextContent("Revenue By Season");
    expect(within(table()).getAllByRole("row").slice(1, 6).map((each) => cells(each)[0].replace("Selected", ""))).toEqual(["Winter 2026", "", "Summer 2026", "Fall 2026", "Winter 2027"]);
    expect(screen.getByText(factLine("December 2025 to February 2027 · By Event Date"))).toBeVisible();
    expect(screen.getByTestId("address")).toHaveTextContent(april);
    // A margin moves in points, with no percentage of a percentage.
    await press("button", "Margin");
    expect(head()).toEqual(["Season", "This Period", "The Year Before", "Change"]);
  });

  it("goes by event type, opens one, and comes back", async () => {
    await open();
    await press("radio", "Event Type");
    expect(card()).toHaveTextContent("Revenue By Event Type");
    await press("radio", "Table");
    expect(within(table()).getAllByRole("row").slice(1).map(cells)).toEqual([["Wedding", "$8,000"], ["Corporate", "$4,000"], ["Total", "$12,000"]]);
    await press("button", "Show only Wedding");
    expect(screen.getByTestId("address")).toHaveTextContent(`${april}&type=Wedding`);
    await waitFor(() => expect(card()).toHaveTextContent("Revenue By Month"));
    expect(screen.getByRole("combobox", { name: "Show" })).toHaveFocus();
    await press("button", "Back to Overview");
    expect(screen.getByTestId("address").textContent).toBe(april);
    expect(card()).toHaveTextContent("Revenue By Event Type");
    expect(screen.queryByRole("button", { name: "Back to Overview" })).toBeNull();
  });

  it("says how many events the profit leaves out, in the year and in the period", async () => {
    facts.events.push(event("2026-04-28", 1_000, null), event("2026-07-01", 1_000, null));
    try {
      await open();
      expect(tile("Profit")).toHaveTextContent("Based on 2 finished events. 1 left out.");
      expect(screen.queryByText(/incomplete costs/)).toBeNull();
      await press("button", "Compare Revenue and Profit");
      expect(document.querySelector(".scorecard__notes")).toHaveTextContent("2 finished events in 2026 have incomplete costs, so their profit is left out. 1 of them in April 2026.");
    } finally {
      facts.events.splice(-2);
    }
  });
});

describe("Set Targets", () => {
  it("is for an Admin only", async () => {
    await open(april, "sales_manager");
    expect(screen.queryByRole("button", { name: "Set Targets" })).toBeNull();
  });

  it("saves the year's targets, and the tiles follow", async () => {
    await open();
    await press("button", "Set Targets");
    const form = within(await screen.findByRole("dialog", { name: "Set Targets" }));
    expect(form.getByRole("combobox", { name: "Year" })).toHaveTextContent("2026");
    const revenue = await form.findByLabelText("Revenue for the Year ($)");
    await user.type(revenue, "21,000");
    // The year is held until this one is saved.
    expect(form.getByRole("combobox", { name: "Year" })).toBeDisabled();
    await user.type(form.getByLabelText("Margin (%)"), "30");
    await user.click(form.getByRole("button", { name: "Save Targets" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(saved).toEqual([{ path: "/api/analytics/targets/2026", body: { ...noTargets, revenue: 2_100_000, margin: 30, updatedAt: null } }]);
    await waitFor(() => expect(tile("Revenue")).toHaveTextContent("Target $10,000 · $2,000 over"));
    expect(tile("Margin")).toHaveTextContent("Target 30% · 9.2 points to go");
  });

  it("shows what is set, by year, and takes a target away", async () => {
    targets = { years: { 2026: { ...noTargets, revenue: 12_345_050 }, 2025: { ...noTargets, bookings: 40 } }, updatedAt: "2026-01-02T00:00:00.000Z" };
    await open();
    await press("button", "Set Targets");
    const form = within(await screen.findByRole("dialog"));
    expect(await form.findByLabelText("Revenue for the Year ($)")).toHaveValue("123450.5");
    await user.click(form.getByRole("combobox", { name: "Year" }));
    await user.click(screen.getByRole("option", { name: "2025" }));
    expect(form.getByLabelText("Bookings for the Year")).toHaveValue("40");
    await user.clear(form.getByLabelText("Bookings for the Year"));
    await user.click(form.getByRole("button", { name: "Save Targets" }));
    await waitFor(() => expect(saved).toEqual([{ path: "/api/analytics/targets/2025", body: { ...noTargets, updatedAt: "2026-01-02T00:00:00.000Z" } }]));
  });

  it.each([
    ["Revenue for the Year ($)", "lots", "Revenue for the Year ($): Enter a number, or leave it empty for no target."],
    ["Margin (%)", "120", "Margin (%): A margin is at most 100%."],
    ["Bookings for the Year", "2.5", "Bookings for the Year: Bookings must be a whole number."],
  ])("says what is wrong with %s", async (box, typed, message) => {
    await open();
    await press("button", "Set Targets");
    const form = within(await screen.findByRole("dialog"));
    fireEvent.change(await form.findByLabelText(box), { target: { value: typed } });
    await user.click(form.getByRole("button", { name: "Save Targets" }));
    expect(await form.findByRole("alert")).toHaveTextContent(message);
    expect(form.getByLabelText(box)).toHaveAttribute("aria-invalid", "true");
    expect(saved).toEqual([]);
  });

  it("starts again from the current targets when someone changed them", async () => {
    await open();
    await press("button", "Set Targets");
    const form = within(await screen.findByRole("dialog"));
    await user.type(await form.findByLabelText("Bookings for the Year"), "40");
    targets = { years: { 2026: { ...noTargets, bookings: 55 } }, updatedAt: "2026-12-24T16:59:00.000Z" };
    refuse = Response.json({ error: { code: STALE_CODE, message: "The targets changed since you opened them.", requestId: "c4000000-0000-4000-8000-000000000001" } }, { status: 409 });
    await user.click(form.getByRole("button", { name: "Save Targets" }));
    expect(await form.findByRole("alert")).toHaveTextContent("The targets changed since you opened them.");
    await waitFor(() => expect(form.getByLabelText("Bookings for the Year")).toHaveValue("55"));
  });
});
