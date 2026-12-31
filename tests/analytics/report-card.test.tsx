import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Answer } from "../../shared/analytics";
import ReportChart from "../../src/components/reports/charts";
import { ReportCard } from "../../src/components/reports/report-card";
import { reportStatus, type ReportStatus, type ReportWords } from "../../src/components/reports/report-state";
import { colorSeries, type ReportData } from "../../src/components/reports/series";
import { StatTile } from "../../src/components/reports/stat-tile";
import { factLine } from "../fact-line";

const series = colorSeries([{ key: "weddings", name: "Weddings" }, { key: "corporate", name: "Corporate" }, { key: "social", name: "Social" }]);
const data: ReportData = {
  category: "Month", unit: "money", totals: "sum", series,
  rows: [
    { key: "2026-01", label: "Jan 2026", values: { weddings: 300_000, corporate: 500_000, social: null } },
    { key: "2026-02", label: "Feb 2026", values: { weddings: 900_000, corporate: 100_050, social: 200_000 } },
  ],
};
const words: ReportWords = {
  none: "No finished events in this period.",
  missing: "Planning time isn't recorded.",
  counted: (count) => `${count} finished ${count === 1 ? "event" : "events"}`,
};
const value: Answer = { state: "value", value: 2_000_050, records: 5, leftOut: [{ reason: "costs_incomplete", count: 1 }] };
const card = (status: ReportStatus, more: Partial<Parameters<typeof ReportCard>[0]> = {}) => (
  <ReportCard title="Revenue by month" period="January to February 2026" filters={["Weddings"]} basis="event_date" status={status} data={data}
    chart={{ form: "line" }} summary="Revenue is $20,001." words={words} calculation="The final total of every finished event." {...more} />
);
const chart = () => document.querySelector("svg.recharts-surface");
const cells = (row: HTMLElement) => [...row.querySelectorAll("th, td")].map((cell) => cell.lastChild?.textContent ?? "");

describe("a report card", () => {
  it("shows what it covers, its sentence, its chart and its record count", async () => {
    render(card(value));
    expect(screen.getByText(factLine("January to February 2026 · Weddings · By Event Date"))).toBeVisible();
    expect(screen.getByText("Revenue is $20,001.")).toBeVisible();
    expect(await screen.findByRole("application", { name: /^Revenue by month: chart/ })).toBeVisible();
    expect(screen.getByText(/Based on 5 finished events\./)).toHaveTextContent("Based on 5 finished events. 1 left out.");
  });

  it("switches to a table of the chart's numbers, with a total row, that sorts", async () => {
    const user = userEvent.setup();
    render(card(value));
    await user.click(screen.getByRole("radio", { name: "Table" }));
    expect(chart()).toBeNull();
    const table = screen.getByRole("table", { name: "Revenue by month" });
    const rows = () => within(table).getAllByRole("row").slice(1).map(cells);
    expect(rows()).toEqual([
      ["Jan 2026", "$3,000.00", "$5,000.00", "—"],
      ["Feb 2026", "$9,000.00", "$1,000.50", "$2,000.00"],
      ["Total", "$12,000.00", "$6,000.50", "$2,000.00"],
    ]);
    await user.click(within(table).getByRole("button", { name: "Weddings" }));
    expect(rows().map(([label]) => label)).toEqual(["Feb 2026", "Jan 2026", "Total"]);
    expect(within(table).getByRole("columnheader", { name: "Weddings" })).toHaveAttribute("aria-sort", "descending");
    // An unknown value stays last whichever way it is sorted.
    await user.click(within(table).getByRole("button", { name: "Social" }));
    await user.click(within(table).getByRole("button", { name: "Social" }));
    expect(rows().map(([label]) => label)).toEqual(["Feb 2026", "Jan 2026", "Total"]);
  });

  const retry = vi.fn();
  const none = { records: 0, leftOut: [] };
  it.each<[ReportStatus, string]>([
    [{ state: "no_records", ...none }, "No finished events in this period."],
    [{ state: "not_enough_data", reason: "no_complete_costs", ...none }, "Not enough data to calculate. No finished event in this period has its costs marked complete."],
    [{ state: "not_collected", ...none }, "Not collected. Planning time isn't recorded."],
    [{ state: "not_allowed", ...none }, "You don't have access to this report."],
    [{ state: "failed", message: "The report couldn't be loaded.", retry }, "The report couldn't be loaded."],
  ])("says why it has no number: $state", (status, text) => {
    render(card(status));
    expect(screen.getByText((_, element) => element?.tagName === "P" && element.textContent === text)).toBeVisible();
    expect(chart()).toBeNull();
    expect(screen.queryByRole("radio", { name: "Table" })).toBeNull();
    expect(screen.queryByText("Revenue is $20,001.")).toBeNull();
    expect(screen.queryByText("$0")).toBeNull();
  });

  it("shows a target's cents beside the rows'", async () => {
    const whole = { ...data, series: [series[0]], target: { name: "Target", value: 100_050 } };
    render(card(value, { data: whole }));
    await userEvent.click(screen.getByRole("radio", { name: "Table" }));
    expect(screen.getByText("$1,000.50")).toBeVisible();
    expect(screen.getByText("$3,000.00")).toBeVisible();
  });

  it("offers Retry after a failure, and a placeholder while loading", async () => {
    const { rerender } = render(card({ state: "failed", message: "The report couldn't be loaded.", retry }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
    rerender(card({ state: "loading" }, { data: null }));
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(chart()).toBeNull();
  });

  it("shows a true zero as $0, not as no records", () => {
    const flat = { ...data, rows: data.rows.map((row) => ({ ...row, values: { weddings: 0, corporate: 0, social: 0 } })) };
    render(card({ state: "zero", value: 0, records: 2, leftOut: [] }, { data: flat, summary: "Revenue is nothing." }));
    expect(screen.getByText("$0")).toBeVisible();
    expect(screen.getByText("Based on 2 finished events.")).toBeVisible();
    expect(screen.queryByText("No finished events in this period.")).toBeNull();
    expect(chart()).toBeNull();
  });

  it("opens and closes How Is This Calculated by mouse and keyboard, and names what is left out", async () => {
    const user = userEvent.setup();
    render(card(value));
    const how = screen.getByRole("button", { name: "How Is This Calculated" });
    const definition = screen.getByText("The final total of every finished event.");
    expect(definition).not.toBeVisible();
    await user.click(how);
    expect(how).toHaveAttribute("aria-expanded", "true");
    expect(definition).toBeVisible();
    expect(screen.getByText("Counted: 5 finished events.")).toBeVisible();
    expect(screen.getByText("1 event left out: its costs are not marked complete.")).toBeVisible();
    expect(screen.getByText("Internal events are never counted.")).toBeVisible();
    await user.keyboard("{Enter}");
    expect(definition).not.toBeVisible();
    await user.keyboard(" ");
    expect(definition).toBeVisible();
  });

  it("keeps a report's own filters behind More Filters, with how many are set", async () => {
    render(card(value, { more: { controls: <button type="button">Salesperson</button>, set: 1 } }));
    const own = screen.getByText("Salesperson");
    expect(own).not.toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /^More Filters/ }));
    expect(own).toBeVisible();
  });

  it("keeps its picker in view, and offers its own table where there is nothing to draw", async () => {
    const user = userEvent.setup();
    const own = { controls: <button type="button">Item</button>, table: <table aria-label="Every Price"><tbody /></table>, children: <p>What follows</p> };
    const { rerender } = render(card(value, own));
    expect(screen.getByRole("button", { name: "Item" })).toBeVisible();
    expect(screen.getByText("What follows")).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "Table" }));
    expect(screen.getByRole("table")).toHaveAccessibleName("Every Price");
    await user.click(screen.getByRole("radio", { name: "Chart" }));
    rerender(card({ state: "not_enough_data", reason: "no_comparable_units", records: 0, leftOut: [{ reason: "unit_not_comparable", count: 2 }] }, { ...own, data: null }));
    expect(screen.getByText(/None of these prices is in a unit that can be compared\./)).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "Table" }));
    expect(screen.getByRole("table")).toHaveAccessibleName("Every Price");
    rerender(card({ state: "no_records", records: 0, leftOut: [] }, own));
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("says a price goes by its own day, with no word of events", async () => {
    render(card(value, { basis: "price_date" }));
    expect(screen.getByText(/By the Day a Price Was Recorded/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "How Is This Calculated" }));
    expect(screen.queryByText("Internal events are never counted.")).toBeNull();
  });

  it("draws a funnel's steps with each one's share of the step before, and the same in its table", async () => {
    const steps: ReportData = {
      category: "Step", unit: "count", series: colorSeries([{ key: "leads", name: "Leads" }]),
      rows: [["Received", 120], ["Contacted", 90], ["Booked", 0]].map(([label, leads]) => ({ key: String(label), label: String(label), values: { leads: Number(leads) } })),
    };
    render(card({ ...value, value: 0, state: "value" }, { data: steps, chart: { form: "funnel" } }));
    expect(within(screen.getByRole("list", { name: "Revenue by month: Steps" })).getAllByRole("listitem").map((step) => step.textContent)).toEqual([
      "Received120", "75%75% of the step beforeContacted90", "0%0% of the step beforeBooked0",
    ]);
    await userEvent.click(screen.getByRole("radio", { name: "Table" }));
    expect(within(screen.getByRole("table")).getAllByRole("row").slice(1).map(cells)).toEqual([["Received", "120", "—"], ["Contacted", "90", "75%"], ["Booked", "0", "0%"]]);
  });
});

describe("a report's status", () => {
  const reload = vi.fn();
  it("comes from its request: a refusal is no access, not a failure", () => {
    const pick = (loaded: Answer) => loaded;
    expect(reportStatus({ data: value, reload }, pick)).toBe(value);
    expect(reportStatus({ reload }, pick)).toEqual({ state: "loading" });
    expect(reportStatus({ error: "No.", errorStatus: 403, reload }, pick).state).toBe("not_allowed");
    expect(reportStatus({ error: "Down.", errorStatus: 500, reload }, pick)).toEqual({ state: "failed", message: "Down.", retry: reload });
  });
});

describe("a chart", () => {
  const strokes = () => [...document.querySelectorAll(".recharts-line-curve")].map((line) => line.getAttribute("stroke"));

  it("draws each series in its own colour, whichever others are shown", () => {
    const { rerender } = render(<ReportChart form="line" label="Revenue" data={data} />);
    expect(strokes()).toEqual(["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"]);
    rerender(<ReportChart form="line" label="Revenue" data={{ ...data, series: [series[0], series[2]] }} />);
    expect(strokes()).toEqual(["var(--chart-1)", "var(--chart-3)"]);
  });

  it("has one vertical scale and no way to ask for another", () => {
    // @ts-expect-error: a report's data has one unit, and a series can't bring its own.
    const mixed: ReportData = { ...data, series: [series[0], { ...series[1], unit: "percent" }] };
    render(<ReportChart form="bar" label="Revenue" data={mixed} />);
    expect(document.querySelectorAll(".recharts-yAxis")).toHaveLength(1);
  });

  it.each([
    ["line", { form: "line" }, "{ArrowRight}", "{ArrowLeft}"],
    ["standing bars", { form: "bar" }, "{ArrowRight}", "{ArrowLeft}"],
    ["bars across", { form: "bar", rows: true }, "{ArrowDown}", "{ArrowUp}"],
    ["a stack", { form: "stacked" }, "{ArrowRight}", "{ArrowLeft}"],
  ] as const)("reads out each value of %s by keyboard, and Escape closes the tooltip", async (_, form, next, back) => {
    const user = userEvent.setup();
    render(<ReportChart {...form} label="Revenue" data={data} />);
    await user.tab();
    expect(screen.getByRole("application", { name: /^Revenue: chart/ })).toHaveFocus();
    expect(await screen.findByRole("status")).toHaveTextContent("Jan 2026Weddings$3,000Corporate$5,000Social—");
    await user.keyboard(next);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Feb 2026Weddings$9,000Corporate$1,001Social$2,000"));
    await user.keyboard(back);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Jan 2026"));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it.each([
    ["line", { form: "line" }, "{ArrowRight}"],
    ["standing bars", { form: "bar" }, "{ArrowRight}"],
    ["bars across", { form: "bar", rows: true }, "{ArrowDown}"],
  ] as const)("opens %s's tooltip each time the focus comes back, at the value it was on", async (_, form, next) => {
    const user = userEvent.setup();
    render(<><ReportChart {...form} label="Revenue" data={data} /><button type="button">After</button></>);
    await user.tab();
    expect(await screen.findByRole("status")).toHaveTextContent("Jan 2026");
    await user.keyboard(next);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Feb 2026"));
    for (let time = 0; time < 2; time += 1) {
      await user.tab();
      await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      await user.tab({ shift: true });
      expect(await screen.findByRole("status")).toHaveTextContent("Feb 2026");
    }
  });

  it.each([
    ["standing", { form: "bar" }],
    ["across", { form: "bar", rows: true }],
    ["stacked", { form: "stacked" }],
  ] as const)("draws every known bar around an unknown one: %s", (_, form) => {
    const gaps: ReportData = {
      ...data, series: series.slice(0, 2),
      rows: [[100, null], [null, 200], [-300, 400], [500, 600]].map(([weddings, corporate], index) => ({ key: String(index), label: String(index), values: { weddings, corporate } })),
    };
    render(<ReportChart {...form} label="Revenue" data={gaps} />);
    expect(document.querySelectorAll("[data-bar=weddings]")).toHaveLength(3);
    expect(document.querySelectorAll("[data-bar=corporate]")).toHaveLength(3);
  });

  it("leaves room for the first and last points' labels under a line", () => {
    const months = ["September 2026", "October 2026", "November 2026"].map((label, index) => ({ key: String(index), label, values: { weddings: (index + 1) * 100_000 } }));
    render(<ReportChart form="line" label="Revenue" data={{ ...data, series: [series[0]], rows: months }} />);
    const width = Number(chart()!.getAttribute("width"));
    const at = [...document.querySelectorAll(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value")].map((tick) => Number(tick.getAttribute("x")));
    expect(at.length).toBeGreaterThan(1);
    // About half of "September 2026" at the axis' size.
    expect(at[0]).toBeGreaterThan(36);
    expect(width - at[at.length - 1]).toBeGreaterThan(36);
  });

  it("shows a crosshair and the values on hover", async () => {
    render(<ReportChart form="line" label="Revenue" data={data} />);
    const wrapper = document.querySelector(".recharts-wrapper")!;
    act(() => { fireEvent.mouseMove(wrapper, { clientX: 520, clientY: 100 }); });
    expect(await screen.findByRole("status")).toHaveTextContent("Feb 2026");
    expect(document.querySelector(".recharts-tooltip-cursor")).not.toBeNull();
  });

  describe("whose series have days of their own", () => {
    const prices: ReportData = {
      category: "Date", unit: "unit_price", series: series.slice(0, 2),
      rows: [["a", { weddings: 200 }], ["b", { corporate: 210 }], ["c", { weddings: 250 }], ["d", { corporate: 220 }]].map(([key, values]) => ({ key, label: `Day ${key}`, values }) as ReportData["rows"][number]),
    };
    const kinds = { solid: "Received", hollow: "Edited By Hand", hollowRows: new Set(["c"]) };

    it("joins each one's points, and draws a point's kind solid or hollow", () => {
      render(<ReportChart form="line" joined kinds={kinds} label="Prices" data={prices} />);
      // One unbroken line to a series: it moves once and only draws from there.
      const lines = [...document.querySelectorAll(".recharts-line-curve")].map((line) => line.getAttribute("d") ?? "");
      expect(lines).toHaveLength(2);
      for (const line of lines) expect(line).toMatch(/^M[^M]*L[^ML]*$/);
      expect(document.querySelectorAll("[data-point=solid]")).toHaveLength(3);
      const [hollow, ...more] = document.querySelectorAll("[data-point=hollow]");
      expect(more).toEqual([]);
      expect([hollow.getAttribute("fill"), hollow.getAttribute("stroke")]).toEqual(["var(--surface)", "var(--chart-1)"]);
      expect(within(screen.getByRole("list")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Weddings", "Corporate", "Received", "Edited By Hand"]);
    });

    it("reads out only the series a day has, and how it was recorded", async () => {
      const user = userEvent.setup();
      render(<ReportChart form="line" joined kinds={kinds} label="Prices" data={prices} />);
      await user.tab();
      expect(await screen.findByRole("status")).toHaveTextContent(/^Day aWeddings\$2\.00Received$/);
      await user.keyboard("{ArrowRight}{ArrowRight}");
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/^Day cWeddings\$2\.50Edited By Hand$/));
    });
  });

  it("names two or more series in a legend, and a single one only in its title", () => {
    const { rerender } = render(<ReportChart form="line" label="Revenue" data={data} />);
    expect(within(screen.getByRole("list")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Weddings", "Corporate", "Social"]);
    rerender(<ReportChart form="line" label="Revenue" data={{ ...data, series: [series[0]] }} />);
    expect(screen.queryByRole("list")).toBeNull();
  });
});

describe("a stat tile", () => {
  it("shows its number, its move and its record count", () => {
    render(<StatTile label="Margin" unit="percent" words={words} status={{ ...value, value: 25 } as Answer}
      change={{ by: { amount: { ...value, value: 5 } as Answer, percent: { state: "not_enough_data", reason: "no_base", records: 0, leftOut: [] } }, since: "March 2026" }} />);
    expect(screen.getByText("25%")).toBeVisible();
    expect(screen.getByText("+5 points on March 2026")).toBeVisible();
    expect(screen.getByText(/Based on 5 finished events\./)).toBeVisible();
  });
  it("says a move too small to show is no move", () => {
    render(<StatTile label="Margin" unit="percent" words={words} status={{ ...value, value: 25 } as Answer}
      change={{ by: { amount: { ...value, value: 0.03 } as Answer, percent: { state: "not_enough_data", reason: "no_base", records: 0, leftOut: [] } }, since: "March 2026" }} />);
    expect(screen.getByText("The same as March 2026")).toBeVisible();
  });
  it("says there is nothing to compare with, and how far it is to a target", () => {
    const missing: Answer = { state: "not_enough_data", reason: "no_base", records: 0, leftOut: [] };
    render(<StatTile label="Revenue" unit="money" words={words} status={{ ...value, value: 800_000 } as Answer} change={{ by: { amount: missing, percent: missing }, since: "March 2026" }} target={1_000_000} />);
    expect(screen.getByText("Not enough data to compare with March 2026.")).toBeVisible();
    expect(screen.getByText("Target $10,000").parentElement?.parentElement).toHaveTextContent("Target $10,000 · $2,000 to go");
  });
  const none: Answer = { state: "no_records", records: 0, leftOut: [] };
  const expectShown = (text: string) => expect(document.querySelector(".report-stat")).toHaveTextContent(text);
  const tile = (props: Partial<Parameters<typeof StatTile>[0]>) => render(<StatTile label="Revenue" unit="money" words={words} status={{ ...value, value: 1_200_000 } as Answer} {...props} />);
  it("says what it was, with an arrow, a sign and a colour where a rise is good", () => {
    const by = (amount: number, percent: number) => ({ amount: { ...value, value: amount } as Answer, percent: { ...value, value: percent } as Answer });
    const { rerender } = tile({ change: { by: by(200_000, 20), since: "April 2025", was: { ...value, value: 1_000_000 } as Answer, upIsGood: true } });
    expectShown("$12,000+$2,000 (+20%)April 2025: $10,000");
    expect(document.querySelector(".report-stat__change")).toHaveAttribute("data-move", "up");
    expect(document.querySelector(".lucide-arrow-up")).not.toBeNull();
    rerender(<StatTile label="Revenue" unit="money" words={words} status={{ ...value, value: 900_000 } as Answer} change={{ by: by(-100_000, -10), since: "April 2025", was: { ...value, value: 1_000_000 } as Answer }} />);
    expectShown("$9,000-$1,000 (-10%)April 2025: $10,000");
    expect(document.querySelector(".report-stat__change")).not.toHaveAttribute("data-move");
    expect(document.querySelector(".lucide-arrow-down")).not.toBeNull();
  });
  it("keeps the amount where the percentage can't be worked out", () => {
    tile({ change: { by: { amount: { ...value, value: 1_200_000 } as Answer, percent: { ...none, state: "not_enough_data", reason: "zero_base" } }, since: "April 2025", was: none } });
    expectShown("+$12,000 (percentage: not enough data)April 2025: none");
  });
  it.each<[Partial<Parameters<typeof StatTile>[0]>, string]>([
    [{ target: null }, "No target set."],
    [{ target: null, noTarget: "None for weddings." }, "None for weddings."],
    [{ target: 1_500_000 }, "Target $15,000 · $3,000 to go"],
    [{ target: 1_000_000 }, "Target $10,000 · $2,000 over"],
    [{ target: 1_200_000 }, "Target $12,000 · met"],
    [{ unit: "percent", target: 30, status: { ...value, value: 25 } as Answer }, "Target 30% · 5 points to go"],
    [{ unit: "count", target: 5, status: { ...value, value: 2 } as Answer }, "Target 5 · 3 to go"],
    [{ target: 500_000, status: none }, "Target $5,000"],
  ])("says its target and how far it is: %j", (props, text) => {
    tile(props);
    expectShown(text);
  });
  it("shows its figure in the report beside it when pressed, and says so in words", async () => {
    const onPick = vi.fn();
    const { rerender } = tile({ pick: { chosen: false, onPick }, basis: "event_date" });
    const button = screen.getByRole("button", { name: "Revenue" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("Shown")).toBeNull();
    fireEvent.click(button);
    expect(onPick).toHaveBeenCalledOnce();
    rerender(<StatTile label="Revenue" unit="money" words={words} status={{ ...value, value: 1 } as Answer} pick={{ chosen: true, onPick }} basis="event_date" />);
    expect(screen.getByRole("button", { name: "Revenue" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Shown")).toBeVisible();
    expectShown("By Event Date · Based on 5 finished events.");
  });
  it("words its missing number like a card does", () => {
    render(<StatTile label="Revenue" unit="money" words={words} status={{ state: "no_records", records: 0, leftOut: [] }} />);
    expect(screen.getByText("No finished events in this period.")).toBeVisible();
  });
});
