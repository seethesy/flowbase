import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { JourneyReport } from "../../shared/sales-reports";
import { queryClient } from "../../src/app/queryClient";
import { JourneyCard } from "../../src/features/analytics/sales/journey-card";
import { analyticsApi } from "../../src/services/analytics";
import { leadsApi } from "../../src/services/leads";
import { TestAuth } from "../auth-provider";

// The cards of Analytics › Sales, each from its report's answer: what they say,
// and that the chart and the table hold the same numbers.
vi.mock("../../src/services/analytics", () => ({ analyticsApi: { journey: vi.fn() } }));
const api = vi.mocked(analyticsApi);
const user = userEvent.setup();
const range = { from: "2026-04-01", to: "2026-04-30" };
const open = (card: ReactNode, { role = "admin", search = "" }: { role?: Role; search?: string } = {}) => render(
  <TestAuth role={role}>
    <MemoryRouter initialEntries={[`/analytics/sales?from=${range.from}&to=${range.to}${search}`]}>{card}</MemoryRouter>
  </TestAuth>,
);
// A row as the table writes it, its phone-only column names left out.
const rows = (name: string) => within(screen.getByRole("table", { name })).getAllByRole("row").slice(1)
  .map((row) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent ?? ""));
const showTable = () => user.click(screen.getByRole("radio", { name: "Table" }));
const cardText = () => document.querySelector(".report")!.textContent;

beforeEach(() => {
  queryClient.clear();
  vi.clearAllMocks();
  vi.spyOn(leadsApi, "owners").mockResolvedValue([
    { id: "c1100000-0000-4000-8000-000000000003", name: "Sam Example", role: "salesperson" },
    { id: "c1100000-0000-4000-8000-000000000004", name: "Rae Example", role: "salesperson" },
  ]);
});

const journey: JourneyReport = {
  ...range, scope: "all", leads: 20, leftOut: [{ reason: "past_record", count: 2 }], sources: ["Bark"],
  stages: [
    { step: "inquiry", leads: 20, open: 1, lost: 2, medianHours: null },
    { step: "first_response", leads: 17, open: 5, lost: 0, medianHours: 3.24 },
    { step: "proposal_sent", leads: 12, open: 3, lost: 1, medianHours: 50.4 },
    { step: "closing", leads: 8, open: 2, lost: 0, medianHours: 24 },
    { step: "closed", leads: 6, open: null, lost: null, medianHours: null },
  ],
};

describe("From Inquiry to Booked", () => {
  beforeEach(() => { api.journey.mockResolvedValue(journey); });

  it("shows both rates and what became of the leads at the stage chosen", async () => {
    open(<JourneyCard />, { search: "&type=Wedding" });
    expect(await screen.findByText(/Inquiry to Closed: 30% \(6 of 20\)\./)).toHaveTextContent("Proposal Sent to Closed: 50% (6 of 12).");
    expect(screen.getByText("April 2026 · Wedding · By date received")).toBeVisible();
    expect(screen.getByText(/Based on 20 leads\./)).toHaveTextContent("Based on 20 leads. 2 left out.");
    expect(screen.getByText("2 leads left out: they were imported from past records, so the days they arrived aren't known.")).toBeInTheDocument();

    const steps = within(screen.getByRole("list", { name: "From Inquiry to Booked: steps" }));
    expect(steps.getAllByRole("listitem")).toHaveLength(5);
    const pressed = () => steps.getAllByRole("button", { pressed: true }).map((button) => button.textContent);
    expect(pressed()).toEqual([expect.stringContaining("Proposal Sent to Closing: 66.7% of the step before")]);
    const facts = () => [...document.querySelectorAll(".report-detail dl > div")].map((fact) => [...fact.children].map((each) => each.textContent));
    expect(facts()).toEqual([
      ["Moved On", "866.7% of 12"], ["Still Open", "3Not counted as lost"], ["Lost", "18.3% of 12"], ["Median Time", "24 hoursBetween the two stages"],
    ]);
    await user.click(steps.getByRole("button", { name: /Inquiry to First Response/ }));
    expect(pressed()).toHaveLength(1);
    expect(facts()).toEqual([
      ["Moved On", "1785% of 20"], ["Still Open", "1Not counted as lost"], ["Lost", "210% of 20"], ["Median Time", "3.2 working hoursBetween the two stages"],
    ]);
  });

  it("has the same numbers in its table", async () => {
    open(<JourneyCard />);
    await screen.findByText(/Inquiry to Closed/);
    await showTable();
    expect(rows("From Inquiry to Booked")).toEqual([
      ["Inquiry", "20", "—", "1", "2", "—"],
      ["First Response", "17", "85%", "5", "0", "3.2 working hours"],
      ["Proposal Sent", "12", "70.6%", "3", "1", "2.1 days"],
      ["Closing", "8", "66.7%", "2", "0", "24 hours"],
      ["Closed", "6", "75%", "—", "—", "—"],
    ]);
  });

  it("asks again for a lead source or a salesperson", async () => {
    open(<JourneyCard />);
    await screen.findByText(/Inquiry to Closed/);
    expect(api.journey).toHaveBeenLastCalledWith({ ...range, types: [], sources: [], salespeople: [] });
    await user.click(screen.getByRole("button", { name: "More Filters" }));
    await user.click(screen.getByRole("combobox", { name: "Lead Source" }));
    await user.click(await screen.findByRole("option", { name: "Bark" }));
    await waitFor(() => expect(api.journey).toHaveBeenLastCalledWith({ ...range, types: [], sources: ["Bark"], salespeople: [] }));
    expect(cardText()).toContain("April 2026 · Bark · By date received");
    await user.click(screen.getByRole("combobox", { name: "Salesperson" }));
    await user.click(await screen.findByRole("option", { name: "Rae Example" }));
    await waitFor(() => expect(api.journey).toHaveBeenLastCalledWith({ ...range, types: [], sources: ["Bark"], salespeople: ["c1100000-0000-4000-8000-000000000004"] }));
    expect(cardText()).toContain("Bark · Rae Example · By date received");
  });

  it("tells a salesperson it is their own leads, and offers them no salesperson", async () => {
    api.journey.mockResolvedValue({ ...journey, scope: "own" });
    open(<JourneyCard />, { role: "salesperson" });
    expect(await screen.findByText("April 2026 · Your leads only · By date received")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "More Filters" }));
    expect(screen.getByRole("combobox", { name: "Lead Source" })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Salesperson" })).toBeNull();
  });

  it("says so when no lead was received", async () => {
    api.journey.mockResolvedValue({ ...journey, leads: 0, leftOut: [], stages: journey.stages.map((stage) => ({ ...stage, leads: 0, open: stage.open && 0, lost: stage.lost && 0, medianHours: null })) });
    open(<JourneyCard />);
    expect(await screen.findByText("No leads received in this period.")).toBeVisible();
    expect(screen.queryByRole("radio", { name: "Table" })).toBeNull();
  });
});
