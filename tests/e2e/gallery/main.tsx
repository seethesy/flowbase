import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "../../../src/styles/globals.css";
import type { Answer } from "../../../shared/analytics";
import { ReportCard } from "../../../src/components/reports/report-card";
import { StepDetail } from "../../../src/components/reports/funnel";
import type { ReportStatus, ReportWords } from "../../../src/components/reports/report-state";
import { colorSeries, foldSeries, type ReportData, type RowPick } from "../../../src/components/reports/series";
import { StatTile } from "../../../src/components/reports/stat-tile";

// One of every chart form and every state, on the app's own styles, for the
// report building blocks' browser checks (tests/e2e/analytics/report-gallery.spec.ts).
// The app has no such page. Every number here is invented.
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const byMonth = (series: Record<string, (number | null)[]>) =>
  months.map((label, index) => ({ key: `2026-${index + 1}`, label, values: Object.fromEntries(Object.entries(series).map(([key, values]) => [key, values[index] ?? null])) }));
const dollars = (values: (number | null)[]) => values.map((value) => (value === null ? null : value * 100));

const three = colorSeries([{ key: "weddings", name: "Weddings" }, { key: "corporate", name: "Corporate" }, { key: "social", name: "Social" }]);
const trend: ReportData = {
  category: "Month", unit: "money", totals: "sum", series: three,
  rows: byMonth({
    weddings: dollars([12000, 14500, 18000, 26000, 41000, 52000, 48000, 45500, 50250, 38000, 21000, 24000]),
    corporate: dollars([22000, 21000, 24500, 27000, 25000, 23000, 19000, 18000, 29000, 33000, 36500, 47000]),
    social: dollars([4000, 5200, 6100, 5900, 8200, 9900, 12100, 11800, 8700, 7600, 6900, 14000]),
  }),
};
const margin: ReportData = {
  category: "Month", unit: "percent", series: colorSeries([{ key: "margin", name: "Margin" }]), target: { name: "Target", value: 22 },
  rows: byMonth({ margin: [18.2, 17.5, null, 21.4, 24.8, 25.1, null, 23.3, null, 26.9, 19.4, 20.6] }),
};
const profit: ReportData = {
  category: "Month", unit: "money", totals: "sum", series: colorSeries([{ key: "profit", name: "Profit" }]),
  // August is unknown, so it has no bar; the months after it still have theirs.
  rows: byMonth({ profit: dollars([1200, -800, 2300, 4100, 6200, 7400, 5100, null, 6800, 5200, -1500, 3100]) }),
};
// One line, unnamed at its right edge, under labels wider than its points are apart.
const average: ReportData = {
  category: "Month", unit: "money", series: colorSeries([{ key: "value", name: "Average event value" }]),
  rows: ([["September 2026", 6200], ["October 2026", 7400], ["November 2026", 6900], ["December 2026", 9100]] as const).map(([label, dollar]) => ({ key: label, label, values: { value: dollar * 100 } })),
};
// Each vendor has days of its own: one price to a row, the hollow ones edited by hand.
const prices: ReportData = {
  category: "Date", unit: "unit_price", series: colorSeries([{ key: "harbor", name: "Harbor Wine" }, { key: "summit", name: "Summit Beverage" }, { key: "unknown", name: "Unknown Vendor" }]),
  rows: ([["Jan 12, 2026", "unknown", 195], ["Feb 3, 2026", "summit", 210], ["Mar 9, 2026", "harbor", 200], ["May 1, 2026", "summit", 216.6667], ["Jun 18, 2026", "harbor", 225], ["Sep 2, 2026", "harbor", 250]] as const)
    .map(([label, vendor, cents]) => ({ key: label, label, values: { [vendor]: cents } })),
};
const recorded = { solid: "Received", hollow: "Edited By Hand", hollowRows: new Set(["Jan 12, 2026", "Jun 18, 2026"]) };
const mix: ReportData = foldSeries({
  category: "Month", unit: "money", totals: "sum",
  series: [...three, { key: "nonprofit", name: "Nonprofit" }, { key: "school", name: "School" }],
  rows: byMonth({
    weddings: trend.rows.map((row) => row.values.weddings), corporate: trend.rows.map((row) => row.values.corporate), social: trend.rows.map((row) => row.values.social),
    nonprofit: dollars([2000, 1000, 0, 3000, 4000, 2500, 1500, 900, 2200, 3100, 2800, 5200]), school: dollars([500, 700, 900, 1100, 3000, 5200, 0, 0, 1700, 1300, 900, 600]),
  }),
}, "Other");
const byType: ReportData = {
  category: "Event type", unit: "money", totals: "sum", series: colorSeries([{ key: "value", name: "Average event value" }]),
  rows: ([["Wedding", 1845000], ["Corporate holiday party", 1210050], ["Bar and bat mitzvah", 990000], ["Cocktail reception", 415000], ["Drop-off", 62000]] as const)
    .map(([label, value]) => ({ key: label, label, values: { value } })),
};
const compared: ReportData = {
  category: "Event type", unit: "count", totals: "sum", series: colorSeries([{ key: "won", name: "Booked" }, { key: "lost", name: "Lost" }]),
  rows: ([["Wedding", 18, 9], ["Corporate holiday party", 12, 14], ["Bar and bat mitzvah", 7, 3]] as const).map(([label, won, lost]) => ({ key: label, label, values: { won, lost } })),
};
// Bars with a line under each, one of them for a value that isn't known, and a table with columns of its own.
const noted: ReportData = {
  category: "First Reply", unit: "percent", series: colorSeries([{ key: "rate", name: "Booked Rate" }]),
  columns: [{ key: "booked", name: "Booked", unit: "count" }, { key: "lost", name: "Lost", unit: "count" }, { key: "open", name: "Still Open", unit: "count" }],
  rows: ([["Under 1 Hour", 60, 6, 4, 2], ["1 to 2 Working Days", 25, 2, 6, 0], ["Over 2 Working Days", null, 1, 2, 9]] as const).map(([label, rate, booked, lost, open]) => ({
    key: label, label, values: { rate, booked, lost, open }, unknown: "Too few to compare",
    note: rate === null ? `${booked + lost} decided, ${open} open: too few to compare` : `of ${booked + lost} decided, ${open} open`,
  })),
};
// How far ahead of their events the bookings are made, beside the median of each type.
const ahead: ReportData = {
  category: "Days Before the Event", unit: "count", series: colorSeries([{ key: "bookings", name: "Bookings" }]),
  rows: ([["0 to 30", 4], ["31 to 60", 7], ["61 to 90", 12], ["91 to 180", 21], ["181 to 365", 9], ["Over 365", 2]] as const).map(([label, bookings]) => ({ key: label, label, values: { bookings } })),
};
const medians: ReportData = {
  category: "Event type", unit: "days", series: colorSeries([{ key: "median", name: "Median Lead Time" }]),
  columns: ahead.rows.map(({ key }) => ({ key, name: key, unit: "count" as const })),
  rows: ([["Wedding", 184, 41], ["Corporate holiday party", 45.5, 12], ["Drop-off", null, 2]] as const).map(([label, median, count]) => ({
    key: label, label, values: { median, ...Object.fromEntries(ahead.rows.map(({ key }, index) => [key, index])) },
    note: median === null ? `${count} bookings: too few for a median` : `${count} bookings`, unknown: "Too few for a median",
  })),
};
const steps: ReportData = {
  category: "Step", unit: "count", series: colorSeries([{ key: "leads", name: "Leads" }]),
  rows: ([["Received", 120], ["Contacted", 110], ["Proposal sent", 64], ["Negotiating", 31], ["Booked", 24]] as const).map(([label, leads]) => ({ key: label, label, values: { leads } })),
};
// Three kinds of line, a target of its own for each month, and a marked spring.
const lines: ReportData = {
  category: "Month", unit: "money", totals: "sum",
  series: colorSeries([{ key: "now", name: "Revenue" }, { key: "plan", name: "Plan", line: "dashed" }, { key: "before", name: "2025", line: "dotted" }]),
  rows: byMonth({
    now: dollars([12000, 14500, 18000, 26000, 41000, 52000, 48000, 45500, null, null, null, null]),
    plan: dollars([14000, 15000, 20000, 28000, 36000, 47000, 50000, 47000, 44000, 39000, 30000, 33000]),
    before: dollars([9000, 11000, 15500, 21000, 33500, 44000, 41000, 36500, 40250, 31000, 18000, 20000]),
  }),
  target: { name: "Target", byRow: Object.fromEntries(months.map((_, index) => [`2026-${index + 1}`, (16000 + index * 2500) * 100])), total: 35_700_000 },
  marked: { name: "March to May", from: "2026-3", to: "2026-5" },
};
// Each week's total opens what is behind it; the fifth has nothing to open.
const weeks: ReportData = {
  category: "Week", unit: "money", totals: "sum", stackName: "Due", series: colorSeries([{ key: "deposits", name: "Deposits" }, { key: "balances", name: "Balances" }]),
  rows: ([["Mar 2", 4000, 6000], ["Mar 9", 2500, 0], ["Mar 16", 8000, 12500], ["Mar 23", 0, 9000], ["Mar 30", 0, 0], ["Apr 6", 3000, 15000]] as const)
    .map(([label, deposits, balances]) => ({ key: label, label, values: { deposits: deposits * 100, balances: balances * 100 } })),
};
const opening: ReportData = { ...byType, rows: [...byType.rows, { key: "", label: "No Event Type", values: { value: 48000 } }] };
const flat: ReportData = { ...profit, rows: byMonth({ profit: months.map(() => 0) }) };

const words: ReportWords = {
  none: "No finished events in this period.",
  missing: "The time each event's planning takes isn't recorded.",
  counted: (count) => `${count} finished ${count === 1 ? "event" : "events"}`,
};
const value = (cents: number, records = 48): Answer => ({ state: "value", value: cents, records, leftOut: [{ reason: "costs_incomplete", count: 3 }] });
const shared = { period: "2026", basis: "event_date" as const, words, calculation: "The final total of every event with the status Finished, added up by the day of the event." };
const none = { records: 0, leftOut: [] };
const states: [string, ReportStatus][] = [
  ["True zero", { state: "zero", value: 0, records: 2, leftOut: [] }],
  ["No records", { state: "no_records", ...none }],
  ["Not enough data", { state: "not_enough_data", reason: "no_complete_costs", records: 0, leftOut: [{ reason: "costs_incomplete", count: 4 }] }],
  ["Not collected", { state: "not_collected", ...none }],
  ["Not allowed", { state: "not_allowed", ...none }],
  ["Loading", { state: "loading" }],
  ["Failed", { state: "failed", message: "Couldn't load this report.", retry: () => undefined }],
];
const change = (amount: number, percent: number) => ({ by: { amount: value(amount), percent: value(percent) }, since: "2025" });
const Named = ({ name, children }: { name: string; children: ReactNode }) => <div data-example={name}>{children}</div>;

function Gallery() {
  // What the last total, name or tile pressed said it opens.
  const [opened, setOpened] = useState("nothing");
  const pick: RowPick = { label: ({ label }) => `Open ${label}`, onPick: ({ label }) => setOpened(label), can: ({ key }) => key !== "" };
  const tile = { unit: "money", words, basis: "event_date" } as const;
  return (
    <main className="gallery" style={{ display: "grid", gap: 16, padding: 16, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 420px), 1fr))" }}>
      <Named name="line"><ReportCard {...shared} title="Revenue by month" filters={["Weddings, Corporate, Social"]} status={value(98295000)} data={trend} chart={{ form: "line" }} summary="Revenue is $982,950, up $82,000 (9%) on 2025." /></Named>
      <Named name="line-target"><ReportCard {...shared} title="Margin by month" status={value(21)} data={margin} chart={{ form: "line" }} summary="Margin is 21.4%, down 1.2 points on 2025." /></Named>
      <Named name="line-single"><ReportCard {...shared} title="Average event value by month" basis="booking_date" status={value(740000)} data={average} chart={{ form: "line" }} summary="The average event is worth $7,400." /></Named>
      <Named name="line-joined"><ReportCard {...shared} title="Vendor prices" basis="price_date" status={value(250, 6)} data={prices} chart={{ form: "line", joined: true, kinds: recorded }} summary="Prosecco is $2.50 per bottle, up $0.25 (11.1%) on the price before it."
        controls={<button type="button" className="btn btn-outline">Prosecco</button>} /></Named>
      <Named name="grouped"><ReportCard {...shared} title="Revenue side by side" status={value(98295000)} data={{ ...trend, rows: trend.rows.slice(0, 4) }} chart={{ form: "bar" }} summary="Corporate led the first four months, at $94,500." /></Named>
      <Named name="bar"><ReportCard {...shared} title="Profit by month" status={value(3910000)} data={profit} chart={{ form: "bar" }} summary="Profit is $39,100, with a loss in February and November." /></Named>
      <Named name="stacked"><ReportCard {...shared} title="Revenue by event type" status={value(98295000)} data={mix} chart={{ form: "stacked" }} summary="Weddings are 40% of revenue." /></Named>
      <Named name="rows"><ReportCard {...shared} title="Average event value" basis="booking_date" status={value(990000)} data={byType} chart={{ form: "bar", rows: true }} summary="A wedding is worth the most, at $18,450." /></Named>
      <Named name="rows-grouped"><ReportCard {...shared} title="Booked and lost" basis="booking_date" status={value(63)} data={compared} chart={{ form: "bar", rows: true }} summary="37 leads were booked and 26 were lost." /></Named>
      <Named name="rows-noted"><ReportCard {...shared} title="Booked Rate" basis="received_date" status={value(21)} data={noted} chart={{ form: "bar", rows: true }} summary="60% of leads answered within an hour were booked." /></Named>
      <Named name="pair"><ReportCard {...shared} title="Lead Time" basis="booking_date" status={value(55)} data={medians} chart={{ form: "bar", rows: true }} summary="The median booking was made 120 days before its event."
        second={{ first: "Median Lead Time By Event Type", heading: "All Bookings By Days Before the Event", data: ahead, chart: { form: "bar", rows: true } }} /></Named>
      <Named name="funnel"><ReportCard {...shared} title="From lead to booking" basis="booking_date" status={value(24)} data={steps} chart={{ form: "funnel" }} summary="24 of 120 leads were booked (20%)."
        more={{ set: 1, controls: <button type="button" className="btn btn-outline">Salesperson</button> }} /></Named>
      <Named name="funnel-detail"><ReportCard {...shared} title="Where leads stop" basis="received_date" status={value(24)} data={steps} summary="24 of 120 leads were booked (20%)."
        chart={{ form: "funnel", detail: (row) => <StepDetail title={`${steps.rows[row - 1].label} to ${steps.rows[row].label}`}
          facts={[{ key: "moved", name: "Moved On", value: steps.rows[row].values.leads, note: `of ${steps.rows[row - 1].values.leads}` }, { key: "time", name: "Median Time", value: "2.1 days" }]} /> }} /></Named>
      <Named name="line-styles"><ReportCard {...shared} title="Revenue against plan" status={value(25700000)} data={lines} chart={{ form: "line", tall: true }} summary="Revenue is $257,000 so far, up $45,500 (21.5%) on 2025." /></Named>
      <Named name="stacked-totals"><ReportCard {...shared} title="Due by week" basis="due_date" status={value(6000000)} data={weeks} chart={{ form: "stacked", totals: true }} summary="$60,000 is due in six weeks."
        pick={{ ...pick, all: { label: "Open every week", onPick: () => setOpened("every week") } }} /></Named>
      <Named name="rows-pick"><ReportCard {...shared} title="Average value to open" basis="booking_date" status={value(990000)} data={opening} chart={{ form: "bar", rows: true }} summary="Press an event type to open it." pick={pick} /></Named>
      <Named name="tile-chosen"><StatTile {...tile} label="Profit" status={value(200000, 6)} target={1000000} pick={{ chosen: true, onPick: () => setOpened("Profit") }}
        change={{ ...change(50000, 33.3), was: value(150000), upIsGood: true }} /></Named>
      <Named name="tile-other"><StatTile {...tile} label="Average Event Value" status={value(740000, 6)} target={null} pick={{ chosen: false, onPick: () => setOpened("Average Event Value") }}
        change={{ ...change(-90000, -10.8), was: value(830000), upIsGood: true }} /></Named>
      <p data-opened>Opened: {opened}</p>
      <Named name="stat"><StatTile label="Revenue" unit="money" words={words} status={value(98295000)} change={change(8200000, 9.1)} target={120000000} /></Named>
      <Named name="stat-points"><StatTile label="Margin" unit="percent" words={words} status={value(25)} change={{ by: { amount: value(5), percent: { state: "not_enough_data", reason: "no_base", ...none } }, since: "2025" }} /></Named>
      {states.map(([name, status]) => (
        <Named key={name} name={status.state}><ReportCard {...shared} title={name} status={status} data={flat} chart={{ form: "line" }} summary="Profit is $0." /></Named>
      ))}
    </main>
  );
}

if (new URLSearchParams(location.search).has("dark")) document.documentElement.dataset.theme = "dark";
createRoot(document.getElementById("root")!).render(<Gallery />);
