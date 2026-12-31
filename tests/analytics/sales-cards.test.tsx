import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "../../shared/access";
import type { JourneyReport, LeadTimesReport, LostGrouping, LostReport, ReplyTimesReport } from "../../shared/sales-reports";
import { queryClient } from "../../src/app/queryClient";
import { JourneyCard } from "../../src/features/analytics/sales/journey-card";
import { LeadTimeCard } from "../../src/features/analytics/sales/lead-time-card";
import { LostCard } from "../../src/features/analytics/sales/lost-card";
import { ReplyTimesCard } from "../../src/features/analytics/sales/reply-times-card";
import { analyticsApi } from "../../src/services/analytics";
import { leadsApi } from "../../src/services/leads";
import { TestAuth } from "../auth-provider";
import { factLine } from "../fact-line";

// The cards of Analytics › Sales, each from its report's answer: what they say,
// and that the chart and the table hold the same numbers.
vi.mock("../../src/services/analytics", () => ({ analyticsApi: { journey: vi.fn(), replyTimes: vi.fn(), lost: vi.fn(), leadTimes: vi.fn() } }));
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
    expect(screen.getByText(factLine("April 2026 · Wedding · By Date Received"))).toBeVisible();
    expect(screen.getByText(/Based on 20 leads\./)).toHaveTextContent("Based on 20 leads. 2 left out.");
    expect(screen.getByText("2 leads left out: they were imported from past records, so the days they arrived aren't known.")).toBeInTheDocument();

    const steps = within(screen.getByRole("list", { name: "From Inquiry to Booked: Steps" }));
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

  it("asks again for a lead source or a salesperson, and keeps the step chosen", async () => {
    open(<JourneyCard />);
    await user.click(await screen.findByRole("button", { name: /Inquiry to First Response/ }));
    expect(api.journey).toHaveBeenLastCalledWith({ ...range, types: [], sources: [], salespeople: [] });
    await user.click(screen.getByRole("button", { name: "More Filters" }));
    await user.click(screen.getByRole("combobox", { name: "Lead Source" }));
    await user.click(await screen.findByRole("option", { name: "Bark" }));
    await waitFor(() => expect(api.journey).toHaveBeenLastCalledWith({ ...range, types: [], sources: ["Bark"], salespeople: [] }));
    expect(cardText()).toContain("April 2026 · Bark · By Date Received");
    await user.click(screen.getByRole("combobox", { name: "Salesperson" }));
    await user.click(await screen.findByRole("option", { name: "Rae Example" }));
    await waitFor(() => expect(api.journey).toHaveBeenLastCalledWith({ ...range, types: [], sources: ["Bark"], salespeople: ["c1100000-0000-4000-8000-000000000004"] }));
    expect(cardText()).toContain("Bark · Rae Example · By Date Received");
    expect(await screen.findByRole("button", { name: /Inquiry to First Response/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("tells a salesperson it is their own leads, and offers them no salesperson", async () => {
    api.journey.mockResolvedValue({ ...journey, scope: "own" });
    open(<JourneyCard />, { role: "salesperson" });
    expect(await screen.findByText(factLine("April 2026 · Your leads only · By Date Received"))).toBeVisible();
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

// The words of a card's chart, beside and under its bars.
const chartWords = async (title: string) => {
  await screen.findByRole("application", { name: new RegExp(`^${title}: chart`) });
  return [...document.querySelectorAll(".report-chart__names > span")].map((span) => span.textContent);
};

// The names of its bars, from the top.
const barNames = () => [...document.querySelectorAll(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value")].map((name) => name.textContent);

const replies: ReplyTimesReport = {
  ...range, scope: "all", leads: 25, leftOut: [], sources: ["Bark"],
  groups: [
    { group: "under_1_hour", booked: 6, lost: 4, open: 2 },
    { group: "1_to_4_hours", booked: 2, lost: 4, open: 0 },
    { group: "4_to_8_hours", booked: 1, lost: 2, open: 1 },
    { group: "1_to_2_days", booked: 0, lost: 0, open: 0 },
    { group: "over_2_days", booked: 0, lost: 0, open: 0 },
    { group: "not_answered", booked: 0, lost: 2, open: 1 },
  ],
};

describe("Booked Rate by First Reply Time", () => {
  beforeEach(() => { api.replyTimes.mockResolvedValue(replies); });

  it("gives a bar its rate and what it is out of, and says when there are too few to compare", async () => {
    open(<ReplyTimesCard />);
    const said = await chartWords("Booked Rate By First Reply Time");
    expect(said.filter((text) => text!.endsWith("%"))).toEqual(["60%", "33.3%"]);
    expect(said).toEqual(expect.arrayContaining(["of 10 decided, 2 open", "of 6 decided, 0 open", "3 decided, 1 open: too few to compare", "2 decided, 1 open: too few to compare"]));
  });

  it("has the same numbers in its table", async () => {
    open(<ReplyTimesCard />);
    await chartWords("Booked Rate By First Reply Time");
    await showTable();
    expect(rows("Booked Rate By First Reply Time")).toEqual([
      ["Under 1 Hour", "60%", "6", "4", "2"],
      ["1 to 4 Hours", "33.3%", "2", "4", "0"],
      ["4 to 8 Hours", "Too few to compare", "1", "2", "1"],
      ["1 to 2 Working Days", "Too few to compare", "0", "0", "0"],
      ["Over 2 Working Days", "Too few to compare", "0", "0", "0"],
      ["Not Answered", "Too few to compare", "0", "2", "1"],
      ["Total", "42.9%", "9", "12", "4"],
    ]);
  });

  it("says what went together, and never that one made the other", async () => {
    const group = (at: number, change: Partial<ReplyTimesReport["groups"][number]>) => replies.groups.map((each, index) => (index === at ? { ...each, ...change } : each));
    for (const [groups, words] of [
      [replies.groups, "Leads answered within an hour were booked more often: 60% of those decided, and 27.3% of the others."],
      [group(0, { booked: 1, lost: 9 }), "Leads answered within an hour were booked less often: 10% of those decided, and 27.3% of the others."],
      [group(0, { booked: 1, lost: 0 }), "33.3% of decided leads were booked (4 of 12). Too few are decided to compare replies within an hour with the rest."],
      [replies.groups.map((each) => ({ ...each, booked: 0, lost: 0 })), "Too few of these leads are booked or lost yet to compare reply times."],
    ] as const) {
      queryClient.clear();
      api.replyTimes.mockResolvedValue({ ...replies, groups: [...groups] });
      const { unmount } = open(<ReplyTimesCard />);
      expect(await screen.findByText(words)).toBeVisible();
      expect(cardText()).not.toMatch(/because|due to|leads to|causes?|improves?|raises?/i);
      unmount();
    }
  });
});

describe("Lost Business", () => {
  const group = (key: string, label: string, leads: number, quotedCents: number, unquoted: number, budgetCents: number | null = null) => ({ key, label, leads, quotedCents, unquoted, budgetCents });
  const base: LostReport = {
    ...range, scope: "all", budgets: true, leftOut: [],
    totals: { leads: 5, quotedCents: 950_000, unquoted: 2, budgetCents: 500_000 },
    unknown: { reason: 1, competitor: 4, budget: 4 }, groups: [],
  };
  const grouped: Record<LostGrouping, LostReport["groups"]> = {
    reason: [group("price", "Price", 3, 950_000, 0), group("other", "Other", 1, 0, 1, 500_000), group("", "", 1, 0, 1)],
    competitor: [group("example catering", "Example Catering", 1, 450_000, 0), group("", "", 4, 500_000, 2, 500_000)],
    budget: [group("under_2500", "under_2500", 0, 0, 0), group("2500_to_4999", "2500_to_4999", 0, 0, 0), group("5000_to_9999", "5000_to_9999", 1, 0, 1, 500_000), group("10000_and_over", "10000_and_over", 0, 0, 0), group("", "", 4, 950_000, 1)],
    event_type: [group("wedding", "Wedding", 5, 950_000, 2, 500_000)],
  };
  beforeEach(() => { api.lost.mockImplementation(async ({ by = "reason" }) => ({ ...base, groups: grouped[by] })); });

  it.each([
    ["Reason", [["Price", "$9,500", "3", "0", "—"], ["Other", "$0", "1", "1", "$5,000"], ["Unknown", "$0", "1", "1", "—"]]],
    ["Competitor", [["Example Catering", "$4,500", "1", "0", "—"], ["Unknown", "$5,000", "4", "2", "$5,000"]]],
    ["Budget Range", [["Under $2,500", "$0", "0", "0", "—"], ["$2,500 to $4,999", "$0", "0", "0", "—"], ["$5,000 to $9,999", "$0", "1", "1", "$5,000"], ["$10,000 and Over", "$0", "0", "0", "—"], ["Unknown", "$9,500", "4", "1", "—"]]],
    ["Event Type", [["Wedding", "$9,500", "5", "2", "$5,000"]]],
  ])("shows the same groups in its chart and its table by %s", async (by, expected) => {
    open(<LostCard />);
    await chartWords("Lost Business");
    if (by !== "Reason") {
      await user.click(screen.getByRole("combobox", { name: "Group By" }));
      await user.click(await screen.findByRole("option", { name: by }));
    }
    await waitFor(() => expect(barNames()).toEqual(expected.map(([label]) => label)));
    // Each bar's number, then each bar's note.
    expect(await chartWords("Lost Business")).toEqual([
      ...expected.map(([, value]) => value),
      ...expected.map(([, , leads, unquoted]) => `${leads} ${leads === "1" ? "lead" : "leads"}${unquoted === "0" ? "" : `, ${unquoted} unquoted`}`),
    ]);
    await showTable();
    expect(rows("Lost Business")).toEqual([...expected, ["Total", "$9,500", "5", "2", "$5,000"]]);
  });

  it("says what was lost, what was never quoted and how many leads have nothing entered", async () => {
    open(<LostCard />);
    expect(await screen.findByText(/5 leads were lost\./)).toHaveTextContent("5 leads were lost. $9,500 had been quoted, and 2 had no quote.");
    expect(screen.getByText(factLine("April 2026 · By Date Lost"))).toBeVisible();
    expect(screen.getByText("Not entered on these leads: Reason on 1, Competitor on 4, Budget on 4.")).toBeVisible();
  });

  it("offers no budgets to someone who may not see them", async () => {
    api.lost.mockResolvedValue({ ...base, budgets: false, totals: { ...base.totals, budgetCents: null }, unknown: { ...base.unknown, budget: null }, groups: [group("price", "Price", 3, 950_000, 0)] });
    open(<LostCard />);
    expect(await screen.findByText("Not entered on these leads: Reason on 1, Competitor on 4.")).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Group By" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Reason", "Competitor", "Event Type"]);
    await user.keyboard("{Escape}");
    await showTable();
    expect(screen.queryByRole("columnheader", { name: "Budget" })).toBeNull();
  });

  it("offers them no budgets while the report loads either", async () => {
    api.lost.mockReturnValue(new Promise(() => {}));
    open(<LostCard />, { role: "marketing" });
    await user.click(screen.getByRole("combobox", { name: "Group By" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Reason", "Competitor", "Event Type"]);
  });

  it("says so when no lead was lost", async () => {
    api.lost.mockResolvedValue({ ...base, totals: { leads: 0, quotedCents: 0, unquoted: 0, budgetCents: null }, unknown: { reason: 0, competitor: 0, budget: 0 } });
    open(<LostCard />);
    expect(await screen.findByText("No leads lost in this period.")).toBeVisible();
    expect(screen.queryByText(/Not entered on these leads/)).toBeNull();
  });
});

describe("Lead Time: Booking to Event", () => {
  const bands = (...counts: number[]) => ({ "0_to_30": counts[0], "31_to_60": counts[1], "61_to_90": counts[2], "91_to_180": counts[3], "181_to_365": counts[4], over_365: counts[5] });
  const base: LeadTimesReport = {
    ...range, scope: "all", leftOut: [{ reason: "no_event_date", count: 1 }, { reason: "after_event", count: 2 }],
    all: { bookings: 7, medianDays: 45, bands: bands(2, 2, 1, 1, 1, 0) },
    groups: [
      { key: "wedding", label: "Wedding", bookings: 5, medianDays: 70.5, bands: bands(1, 1, 1, 1, 1, 0) },
      { key: "corporate", label: "Corporate", bookings: 2, medianDays: null, bands: bands(1, 1, 0, 0, 0, 0) },
    ],
    records: [
      { id: "c1300000-0000-4000-8000-000000000001", name: "Garden wedding", reason: "no_event_date" },
      { id: "c1300000-0000-4000-8000-000000000002", name: "Late booking", reason: "after_event" },
    ],
  };
  beforeEach(() => { api.leadTimes.mockResolvedValue(base); });
  const chart = (name: string) => screen.findByRole("application", { name: new RegExp(`^${name}: chart`) });

  it("shows each group's median and its bookings, and how far ahead all of them were made", async () => {
    open(<LeadTimeCard />);
    expect(await screen.findByText("The median booking was made 45 days before its event.")).toBeVisible();
    expect(screen.getByText(factLine("April 2026 · By Booking Date"))).toBeVisible();
    await chart("Median Lead Time By Event Type");
    const [medians, ahead] = [...document.querySelectorAll(".report-pair > div")];
    expect([...medians.querySelectorAll(".report-chart__names > span")].map((word) => word.textContent))
      .toEqual(["70.5 days", "5 bookings", "2 bookings: too few for a median"]);
    expect(within(ahead as HTMLElement).getByRole("heading", { name: "All Bookings By Days Before the Event" })).toBeVisible();
    expect([...ahead.querySelectorAll(".recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value")].map((name) => name.textContent))
      .toEqual(["0 to 30", "31 to 60", "61 to 90", "91 to 180", "181 to 365", "Over 365"]);
    expect([...ahead.querySelectorAll(".report-chart__names > span")].map((word) => word.textContent)).toEqual(["2", "2", "1", "1", "1", "0"]);
  });

  it("has the same numbers in its table", async () => {
    open(<LeadTimeCard />);
    await chart("Median Lead Time By Event Type");
    await showTable();
    expect(rows("Lead Time: Booking to Event")).toEqual([
      ["Wedding", "70.5 days", "5", "1", "1", "1", "1", "1", "0"],
      ["Corporate", "Too few for a median", "2", "1", "1", "0", "0", "0", "0"],
      ["Total", "45 days", "7", "2", "2", "1", "1", "1", "0"],
    ]);
  });

  it("groups by the season of the event", async () => {
    open(<LeadTimeCard />);
    await chart("Median Lead Time By Event Type");
    await user.click(screen.getByRole("combobox", { name: "Group By" }));
    await user.click(await screen.findByRole("option", { name: "Season of the Event" }));
    expect(await chart("Median Lead Time By Season of the Event")).toBeVisible();
    expect(api.leadTimes).toHaveBeenLastCalledWith({ ...range, types: [], by: "season" });
  });

  it("lists the bookings left out by why, each opening its record, and stays open in another grouping", async () => {
    open(<LeadTimeCard />);
    await user.click(await screen.findByRole("button", { name: /Left Out/ }));
    const list = () => [...document.querySelectorAll(".report-left-out > div")].map((reason) => [...reason.children].map((each) => each.textContent));
    expect(list()).toEqual([["No event date", "Garden wedding"], ["Booked after the event", "Late booking1 not listed"]]);
    expect(screen.getByRole("link", { name: "Garden wedding" })).toHaveAttribute("href", "/leads/c1300000-0000-4000-8000-000000000001");
    await user.click(screen.getByRole("combobox", { name: "Group By" }));
    await user.click(await screen.findByRole("option", { name: "Season of the Event" }));
    await chart("Median Lead Time By Season of the Event");
    expect(screen.getByRole("link", { name: "Garden wedding" })).toBeVisible();
  });

  it("says when there are too few bookings for a median, none with a lead time, or none", async () => {
    const none = { bookings: 0, medianDays: null, bands: bands(0, 0, 0, 0, 0, 0) };
    const cases: [LeadTimesReport, string][] = [
      [{ ...base, all: base.groups[1], groups: [base.groups[1]] }, "2 bookings are too few for a median."],
      [{ ...base, all: none, groups: [] }, "Not enough data to calculate. None of these bookings has an event date on or after the day it was booked."],
      [{ ...base, all: none, groups: [], leftOut: [], records: [] }, "No bookings made in this period."],
    ];
    for (const [report, words] of cases) {
      queryClient.clear();
      api.leadTimes.mockResolvedValue(report);
      const { unmount } = open(<LeadTimeCard />);
      expect(await screen.findByText(words)).toBeVisible();
      expect(screen.queryAllByRole("button", { name: /Left Out/ })).toHaveLength(report.leftOut.length ? 1 : 0);
      unmount();
    }
  });
});
