import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { noFacts, type EventFact, type Facts } from "../../shared/analytics";
import { forecastOf, type DecidedLeads, type OpenLead } from "../../shared/revenue-forecast";
import { FilterNotes } from "../../src/components/reports/filter-notes";
import { ReportFilterBar } from "../../src/features/analytics/filters";
import { RevenueForecastCard } from "../../src/features/analytics/revenue-forecast";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

const event = (date: string, revenueCents: number | null): EventFact => ({ date, eventType: "Wedding", finished: false, revenueCents, costCents: null, costsComplete: false });
const lead = (at: number, cents: number | null, date: string | null, values: Partial<OpenLead> = {}): OpenLead =>
  ({ id: `c2200000-0000-4000-8000-00000000000${at}`, name: `Synthetic lead ${at}`, status: "p_sent", date, eventType: "Wedding", cents, ...values });
// 8 of the 32 decided leads that reached P Sent booked: 25%. Only those 8
// reached Negotiation.
const decided: DecidedLeads[] = [{ reached: "p_sent", booked: false, leads: 24 }, { reached: "closed", booked: true, leads: 8 }];
const report = (values: { events?: EventFact[]; undated?: Facts["undated"]; open?: OpenLead[] } = {}) => forecastOf({
  today: "2026-12-23", types: [], decided,
  booked: { ...noFacts, events: values.events ?? [event("2027-01-16", 12_000_000), event("2027-02-13", 13_300_000)], undated: values.undated ?? [] },
  open: values.open ?? [lead(1, 40_000_000, "2027-01-30"), lead(2, 23_200_000, "2027-02-27")],
});

const asked: string[] = [];
let answer: () => Response | Promise<Response>;
const user = userEvent.setup();
beforeEach(() => {
  asked.length = 0;
  answer = () => Response.json(report());
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn((input: string, init?: RequestInit) => {
    if (!String(input).startsWith("/api/analytics/forecast")) return rest(input, init);
    asked.push(decodeURIComponent(String(input)));
    return Promise.resolve(answer());
  }));
});
const open = (search = "") => render(
  <TestAuth>
    <MemoryRouter initialEntries={[`/analytics/overview${search}`]}>
      <FilterNotes><ReportFilterBar /><RevenueForecastCard /></FilterNotes>
    </MemoryRouter>
  </TestAuth>,
);
const card = () => screen.getByRole("heading", { name: "Revenue Forecast" }).closest<HTMLElement>("section")!;
const cells = (row: HTMLElement) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent ?? "");

describe("the Revenue Forecast card", () => {
  it("says what it covers and states the forecast and its two parts", async () => {
    open();
    expect(await screen.findByText("$411,000 is forecast for the next twelve months: $253,000 already booked and $158,000 expected from open proposals.")).toBeVisible();
    expect(within(card()).getByText(factLine("As of December 23, 2026 · By Event Month"))).toBeVisible();
    expect(within(card()).getByText("Based on 4 booked events and open leads.")).toBeVisible();
    expect(asked).toEqual(["/api/analytics/forecast"]);
  });

  it("shows four numbers for each of twelve months in the table, with totals, the same as the chart's", async () => {
    open();
    const chart = await screen.findByRole("application", { name: /^Revenue Forecast: chart/ });
    chart.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(within(card()).getByRole("status")).toHaveTextContent("Jan 2027Confirmed$120,000Open Proposals, Weighted$100,000Forecast$220,000"));
    await user.click(within(card()).getByRole("radio", { name: "Table" }));
    const table = within(card()).getByRole("table", { name: "Revenue Forecast" });
    const [head, ...rows] = within(table).getAllByRole("row");
    expect([...head.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual(["Month", "Confirmed", "Open Proposals", "Open Proposals, Weighted", "Forecast"]);
    expect(rows).toHaveLength(13);
    expect(rows.slice(0, 3).map(cells)).toEqual([
      ["Dec 2026", "$0", "$0", "$0", "$0"],
      ["Jan 2027", "$120,000", "$400,000", "$100,000", "$220,000"],
      ["Feb 2027", "$133,000", "$232,000", "$58,000", "$191,000"],
    ]);
    expect(cells(rows[11])[0]).toBe("Nov 2027");
    expect(cells(rows[12])).toEqual(["Total", "$253,000", "$632,000", "$158,000", "$411,000"]);
  });

  it("shows each weight with the leads behind it and the day it was worked out", async () => {
    open();
    expect(await screen.findByText("Weights by stage, worked out December 23, 2026:")).toBeVisible();
    const stages = () => [...card().querySelectorAll(".forecast-weights li")].map((item) => item.textContent);
    expect(stages()).toContain("P Sent 25%, from 32 decided leads");
    // Too few leads that reached the later stages are decided.
    expect(stages().join()).not.toMatch(/Negotiation|Closing/);
  });

  it("says what a stage with too little history has open, outside the forecast", async () => {
    answer = () => Response.json(report({ open: [lead(1, 4_000_000, "2027-01-30", { status: "negotiation" }), lead(2, 1_500_000, "2027-03-06", { status: "negotiation" })] }));
    open();
    expect(await screen.findByText("Negotiation: $55,000 from 2 open leads, not weighted, too little history")).toBeVisible();
    expect(screen.getByText(/^\$253,000 is forecast .* \$0 expected from open proposals\.$/)).toBeVisible();
  });

  it("lists the open leads that are in no month, each a link, and closes back to its line", async () => {
    answer = () => Response.json(report({ open: [lead(1, null, "2027-01-30"), lead(2, null, null), lead(3, 100_000, "2026-12-01")] }));
    open();
    const line = await screen.findByRole("button", { name: "2 open leads have no price" });
    expect(screen.getByRole("button", { name: "1 open lead has no event date" })).toBeVisible();
    expect(screen.getByRole("button", { name: "1 open lead has an event date that has passed" })).toBeVisible();
    await user.click(line);
    const dialog = screen.getByRole("dialog", { name: "Open Leads With No Price" });
    expect(within(dialog).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Synthetic lead 1", "/leads/c2200000-0000-4000-8000-000000000001"], ["Synthetic lead 2", "/leads/c2200000-0000-4000-8000-000000000002"],
    ]);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(line).toHaveFocus();
  });

  it("shows only the count of leads the person may not open", async () => {
    answer = () => Response.json(report({ open: [lead(1, null, "2027-01-30", { name: null }), lead(2, 100_000, null), lead(3, 100_000, null, { name: null })] }));
    open();
    expect(await screen.findByText("1 open lead has no price")).toBeVisible();
    expect(screen.queryByRole("button", { name: /no price/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "2 open leads have no event date" }));
    expect(within(screen.getByRole("dialog")).getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("1 more lead you can't open")).toBeVisible();
  });

  it("follows Event Type, and says under Period that it doesn't apply", async () => {
    open("?type=Wedding&type=Gala&period=last-month");
    expect(await screen.findByText(factLine("As of December 23, 2026 · Wedding, Gala · By Event Month"))).toBeVisible();
    expect(asked).toEqual(["/api/analytics/forecast?type=Wedding&type=Gala"]);
    expect(screen.getByText("Period does not apply to Revenue Forecast.")).toBeVisible();
    expect(screen.queryByText(/Event Type does not apply/)).toBeNull();
  });

  it("names what it leaves out in How Is This Calculated", async () => {
    answer = () => Response.json(report({ events: [event("2027-01-16", 12_000_000), event("2027-01-17", null)], undated: [{ eventType: "Gala", finished: false }] }));
    open();
    await user.click(await screen.findByRole("button", { name: "How Is This Calculated" }));
    expect(await screen.findByText("1 record left out: it has no total yet.")).toBeVisible();
    expect(screen.getByText("1 event left out: it has no date yet.")).toBeVisible();
    expect(screen.getByText(/The chances are the company's, over every event type/)).toBeVisible();
  });
});

describe("with no forecast to show", () => {
  it("says nothing is booked, and still lists the leads that are in no month", async () => {
    answer = () => Response.json(report({ events: [], open: [lead(1, null, "2027-01-30")] }));
    open();
    expect(await screen.findByText("No booked events or weighted proposals in the next twelve months.")).toBeVisible();
    expect(screen.getByRole("button", { name: "1 open lead has no price" })).toBeVisible();
    expect(screen.queryByText(/is forecast/)).toBeNull();
  });

  it("shows a placeholder first, and a failure with Retry", async () => {
    answer = () => Response.json({ error: { code: "INTERNAL", message: "The forecast couldn't be loaded." } }, { status: 500 });
    open();
    expect(card().querySelector("[aria-busy='true']")).not.toBeNull();
    const retry = await screen.findByRole("button", { name: "Retry" }, { timeout: 5_000 });
    answer = () => Response.json(report());
    await user.click(retry);
    expect(await screen.findByText(/^\$411,000 is forecast/)).toBeVisible();
  });

  it("says so to someone the server refuses", async () => {
    answer = () => Response.json({ error: { code: "FORBIDDEN", message: "No." } }, { status: 403 });
    open();
    expect(await screen.findByText("You don't have access to this report.")).toBeVisible();
    expect(card().querySelector(".forecast-notes")).toBeNull();
  });
});
