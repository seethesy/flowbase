## Analytics

Analytics, the last sidebar heading before Company settings, holds the reports about the business: five tabs of one page with one Period and one Event Type above them. Overview has three reports: the [scorecard](#the-scorecard), [Revenue Forecast](#revenue-forecast) and [Cash Flow](#cash-flow). Each other tab says what will be there until it has a report. The figures behind every report are defined once, on the server, so the same figure is the same number everywhere.

| Part | Files |
| --- | --- |
| The figures: names, definitions, arithmetic, answers, API schemas | `shared/analytics.ts` |
| Periods (month, quarter, season, year), presets, a range in words | `shared/report-periods.ts` |
| The records the figures count (SQL) | `worker/records/analytics/facts.ts` |
| Who may read which figure, and the answer to a request | `worker/records/analytics/figures.ts` |
| The routes, and the browser's calls to them | `worker/routes/analytics/analytics.ts`, `src/services/analytics.ts` |
| The scorecard: arithmetic and schema, records, screen, what its chart shows | `shared/scorecard.ts`, `worker/records/analytics/scorecard.ts`, `src/features/analytics/scorecard.tsx`, `src/features/analytics/scorecard-data.ts` |
| Yearly targets: rules and schema, reading and saving, the form | `shared/analytics-targets.ts`, `worker/records/analytics/targets.ts`, `src/features/analytics/targets-form.tsx` |
| Revenue Forecast: arithmetic and schema, records, card | `shared/revenue-forecast.ts`, `worker/records/analytics/revenue-forecast.ts`, `src/features/analytics/revenue-forecast.tsx` |
| Cash Flow: arithmetic and schema, records, card | `shared/cash-flow.ts`, `worker/records/analytics/cash-flow.ts`, `src/features/analytics/cash-flow.tsx` |
| What an event is worth | `worker/records/sales/event-revenue.ts` |
| The tabs and their addresses | `shared/analytics-tabs.ts`, `src/app/navigation.ts` |
| The page, its filters and its tabs' reports | `src/features/analytics/` |
| Filters in the address | `shared/report-filters.ts` |
| Report cards, charts, tables, tiles | `src/components/reports/` ([Charts and Reports](../design-standards.md#charts-and-reports)) |

### The figures

Money is whole cents. Dates are New York dates: an event that finishes at 11:30 PM on March 31 is March's. Internal and archived events never count.

| Figure | What it is | Dated by |
| --- | --- | --- |
| `revenue` | The revenue of Finished events | Event date |
| `booked_revenue` | The revenue of Confirmed and Finished events, past or to come. It holds the finished ones too, so it is shown beside `revenue`, never added to it | Event date |
| `cost` | The recorded costs of Finished events, complete or not. One with nothing entered is left out, unless its costs are marked complete: then it had none | Event date |
| `profit` | Revenue less cost, for Finished events whose costs are marked complete | Event date |
| `margin` | That profit as a percentage of the same events' revenue: totals divided, never an average of margins | Event date |
| `bookings` | Leads that became booked: at Closed now, each counted once, on the day it first moved to Closed. A lead whose event is Canceled, internal or archived is left out | Booking date |
| `booked_value` | What those leads are worth | Booking date |
| `average_event_value` | That divided by how many of them have a total | Booking date |

- **What an event is worth** (`eventRevenueCents`) is what its Financials card shows: the revenue typed there, else its invoice's total once the invoice has lines, else its lead's deciding proposal's total (signed, else Active, else newest). With none of them it is unknown: the event is left out and counted as left out, never a zero. A booked lead is worth what its event is, or its deciding proposal's total when it has no event.
- **An imported lead** that came in already Closed was not booked on the day it was imported. It takes the day its event's contract was signed (`events.booked_at`); with none, its booking day isn't known, and it is left out and counted as left out.
- **Costs complete** is a check in the Financials card's Cost box ([Core records](core-records.md), Financials). Profit and margin count an event only once it is on, because costs that aren't all in would make the profit read too high.
- **Unknown is not zero.** An answer is one of `value`, `zero` (records exist and add up to nothing), `no_records`, `not_enough_data` with its reason, `not_collected` and `not_allowed`; only the first two carry a number. Each says how many records are behind it and how many were left out, by reason (`costs_incomplete`, `no_costs`, `no_total`, `no_date`, `no_booking_date`).
- **A change** (`changeBetween`) is an amount and a percent of the earlier number. A percent of zero or of a loss is not enough data, and with no earlier number neither is the amount; a percentage moves in points only. It counts the later period's records, or the earlier one's when the later has none.
- **Groups**: by month, quarter, season (Winter is December to February, named by its January) or year, each in the range whether or not anything happened in it, or by event type. Event types match whatever their capitals, and the groups add up to the whole.

Sales › Overview's **Booked this month** is `bookings` and `booked_value`, and the Sales tracker's event totals and reports read the same event revenue, for whoever may see the event's Financials card (anyone else sees their own lead's proposal total). Its proposals show the total event revenue takes from a proposal: the price made in the app, else the one read from the file. A new screen that shows event money asks for a figure, or reads `event-revenue.ts`; it never adds up its own.

### API

| Route | Who | Answers |
| --- | --- | --- |
| `GET /api/analytics/figures?from=&to=&figure=&type=&by=` | `analytics.read`; a salesperson for the sales figures of their own leads | `figuresReportSchema`: the figures asked for, and their groups when `by` is given |
| `GET /api/analytics/scorecard?from=&to=&type=` | Everyone who reads all of Analytics | `scorecardSchema`: the period, its months, quarters and seasons, and its event types, each beside last year |
| `GET /api/analytics/forecast?type=` | Everyone who reads all of Analytics | `revenueForecastSchema` |
| `GET /api/analytics/cash-flow` | Everyone who reads all of Analytics and may see payments | `cashFlowReportSchema` |
| `GET /api/analytics/targets` | Admin (`analytics.targets`) | `targetsSchema`: every year's targets, and when they last changed |
| `PUT /api/analytics/targets/<year>` | Admin (`analytics.targets`) | Saves that year's five targets, null for none, with the `updatedAt` they were read with. An outdated one is refused (409) |

`figure` and `type` repeat; no `type` is every type and an empty one is the records with none. A range is at most ten years, from 2000 to 2099. Anyone signed in without the right gets a 403.

### Who sees what

The **Analytics** area in Roles & permissions decides (`analytics.read`, `analyticsScope` in `shared/policy.ts`): Admin has it by rule, and it starts at Read for the Sales Manager, Own for a salesperson and None for everyone else.

- **Read** (or Write): every tab and every record. Cost, profit and margin also need the right to see payments; without it those answers are `not_allowed`, and a request for nothing else is a 403. On Overview such a person has no Profit or Margin tile, no Compare Revenue and Profit, and no Cash Flow.
- **Own**: the Sales tab alone, with "Showing your leads." above it. `bookings`, `booked_value` and `average_event_value` are worked out over the person's own leads; a request for any other figure is refused (403), never answered with an empty one. Another tab's address shows the no-access page. The one tab still shows its tab row (`alone` in `src/app/navigation.ts`), so the page keeps its place.
- **None**: no heading, and the no-access page at its addresses.

Only an Admin sets the yearly targets (`analytics.targets`). That right is in no area of Roles & permissions, so no level gives it to anyone else. Everyone who reads the scorecard sees the targets of the figures they may see.

### The page

- **Filters** (`ReportFilterBar`, read with `useReportFilters`): Period is This Month, Last Month, This Quarter, This Year, Last 12 Months (twelve whole months, this one last) or Custom Range, which starts from the dates on show; Event Type takes any number of the Event types list's values, archived ones last, Internal not offered. The choice is written out beside them ("April 2026 · Wedding"), and **Clear Filters** shows once it isn't This Month and every type.
- **In the address**: `?period=last-month`, or `?from=2026-04-01&to=2026-04-30` for a custom range, and `&type=` for each event type. The defaults leave it clean, and a part that makes no sense falls back to its default. A tab link carries these keys (`carries` in `src/app/navigation.ts`), so a choice stays from tab to tab, from the sidebar's Analytics and the breadcrumb (`linkFrom`), after a reload and in a copied link. A named period moves with the calendar: a link to Last Month opened in June shows May.
- **A report that can't use a filter** names it (`ignores` on `ReportCard`), and the page writes it under that control: "Event Type does not apply to Cash Flow."
- **Blocks**: each tab has its own page layout (`analytics.<tab>`), a `Block` to a report, so an Admin moves, hides and limits reports by role in the page editor ([Page layouts](../page-layouts.md)). Overview's are `scorecard`, `forecast` and `cash-flow`; the scorecard folds as a whole, tiles and chart together. On a phone the reports go one under another, whatever the saved layout.

### The scorecard

Five figures for the page's period and event types: revenue, profit, margin, bookings and average event value. Each stands beside its target and the same period last year.

- **The sentence over it** states the figure on show and how it moved: "April revenue was $12,000, up $2,000 (20%) from last April." A month of the current year goes by its name; any other period by its dates ("April 2025", "2025"). With event types chosen it ends "Event types: Wedding."
- **A tile** has the figure, its move, last year's number, the target and what is missing to it, the date basis and the records behind it. Pressing one shows its figure in the chart.
- **The chart** runs over the calendar year the period is in, by month, or over the whole months of the period when it is in more than one year; the card says which. The page's period is marked on it, unless every row is in it.
- **Its controls**: Show picks the figure. Compare Revenue and Profit draws both, without targets or last year. Group By is time or Event Type. Compare With Last Year draws last year beside it and adds the table's change columns. Compare By (Month, Quarter, Season) is there while that is on and the chart is over time.
- **By event type**, the rows are the period's types and last year's, largest first, records with no type last. Pressing a type sets the page's Event Type to it and shows it by month; **Back to Overview** brings back what was there before.
- **Which rows have a value**: a month still to come has a target and nothing else, for this year or last. A month that has begun with no records is zero for revenue, profit and bookings, and unknown ("—") for margin and average event value, which have nothing to divide.
- **Left out**: the period and the total row count the records with no date among the ones left out; a single month can't. A line under the chart counts the finished events whose costs aren't marked complete, for profit and margin.

### Yearly targets

**Set Targets** opens a form for one year: revenue, profit and bookings for the whole year, a margin and an average event value. An empty box is no target. A target is more than zero, a margin is at most 100%, and bookings are a whole number. They are the company's, over every event type together, so with event types chosen a tile says "No target set for one event type." and the chart has no target line. They are one setting (`targets`), and a change is in Company settings › History as "Analytics targets".

What a year's target asks of a period (`targetOver`), all of it, also while the period is still running:

- **Revenue, profit and bookings** are shared out over the months. A month's share is the part it brought of last year's total of the same figure: with 10% of last year's revenue in April, April's target is 10% of the year's. A month that lost money, or had nothing, gets no share.
- **With nothing last year to follow**, the year is spread evenly by days, so a month of 31 days gets 31 parts of 365. A target for a year to come follows the last year that is over: set in 2026, the target for 2027 follows 2025.
- **Part of a month** gets its share by days: ten days of April get a third of April's.
- **Margin and average event value** are the same for any part of the year. A period in two years weighs each year's target by its days in it.
- **A period in two years** needs the target of both. With one missing it has none.
- **Rounding**: whole cents. Bookings and a margin keep one decimal: a target of 40 bookings a year is "3.4" in a month of 31 days, so the months add up to the year.

### Compared with last year

Last year's period is the same dates a year earlier; the end of a month stays the end of the month.

- **A period that isn't over** is compared with as many days of last year's as it has had, today among them. On April 10 that is the first ten days of last April. The chart's running month, quarter or season and the total row follow the same rule. A period that hasn't begun has no comparison.
- **Nothing last year**: an amount, or a count, moved from zero. It keeps its amount, and the percentage says "not enough data".
- **Nothing this year** is a fall to zero for revenue, profit and bookings. Margin and average event value are unknown, so they only show last year's number.
- **Margin** moves in points ("-0.3 points") and has no % Change column. With no margin last year there is nothing to compare with.
- **Seasons** stay whole across the year end. Winter 2026 is December 2025 to February 2026, against the winter before it. So the seasons of 2026 run from Winter 2026 to Winter 2027, and their total covers more than the calendar year.

### Revenue Forecast

What each of the next twelve months is expected to bring, by event date: this month, from its first day, and the eleven after it. Period does not apply to it; Event Type does.

- **Confirmed** is the `booked_revenue` figure: Confirmed and Finished events at what they are worth. A Closed lead with no event counts too, on the lead's own date at its proposal's total. A month whose booked events have no total is unknown, not zero.
- **Open proposals** are the leads from Inquiry to Closing that have no booked event, each once, at the total of its deciding proposal. The table shows them whole, whether or not they are weighted.
- **Open proposals, weighted** is that total times the weight of the lead's stage, rounded for each lead. **Forecast** is Confirmed and this added up.
- **A stage's weight** is the share of decided leads that booked, of those that reached the stage. A lead that reached a stage reached the ones before it. It counts the leads that are Closed or Lost now and were decided in the twelve months up to today: a Closed one on the day it first moved to Closed, a Lost one on the day it last moved to Lost. A status a lead came in with (an imported record, a past lead brought in as Lost) decides nothing, and archived leads are left out. The weights are the company's, over every event type.
- **Fewer than ten decided leads** give a stage no weight (`MIN_DECIDED`). Its proposals stay out of the forecast, and a line under the chart says what they are worth.
- **Open leads in no month** are counted under the chart: the ones with no price, with no event date, and with a date that has passed. A lead can be in two of the lists. Each list opens to the leads the person may open; the others are only counted.

### Cash Flow

The scheduled payments clients still owe, by the day each is due: Overdue, then this week and the five after it, or this month and the five after it (**By Week**, **By Month**). Weeks start on Monday. Neither Period nor Event Type applies to it.

- **What is owed** comes from the payment schedules of Pending, Confirmed and Finished events. Canceled, archived and internal events are left out. What a client has paid goes to their oldest scheduled payment first, the same as on the event itself, and only what is left of each payment counts.
- **Overdue** is a payment whose due date is before today. It is in no week or month. One due today isn't overdue: it is in this week, and this month.
- **Deposits and Remaining balances** are the two parts of a bar: deposits, and every other payment.
- **Received** is what came in so far this week or month, by the day it was received, canceled events' payments included. It is a column of its own, never added to what is due or taken from it.
- **Pressing a bar or its total** opens the payments behind it, each with its event and, once there is one, its invoice. The table's total row opens every one of them.
- **No due date**: what an invoice asks for past its event's schedule, less what was paid past it, is in a line under the chart and in no week or month. An invoice still waiting for its lines asks for nothing yet.
- **Payments due in only.** Expenses are not included, so there is never a net. Payments due after the last week or month on show are not counted.

### Adding a report

1. Ask `/api/analytics/figures` for the figures first. If the report needs a new one, add the key and its arithmetic to `shared/analytics.ts`, and to `salesFigures` or `costFigures` if a rule there covers it; extend the facts only when they lack a field. Test the arithmetic in `tests/analytics/figures.test.ts` and the SQL and access in `tests/db/analytics/figures.test.ts`.
2. A report with rules of its own, as Overview's have, has its arithmetic and schema in `shared/`, its records and access in `worker/records/analytics/`, a route in `worker/routes/analytics/analytics.ts` and a call in `src/services/analytics.ts`. It still takes event money from the figures or the facts. Test the arithmetic in `tests/analytics/` and the SQL and access in `tests/db/analytics/`.
3. In the tab (`src/features/analytics/tabs.tsx`), add a `Block` holding a `ReportCard` that reads `useReportFilters()`, passing the answer through `reportStatus` so every state has its words. The tab's first report takes the place of its "will appear here" block; list that block and its wording under `removed` in `shared/live-edit-renames.ts`.
4. A new chart form goes in `src/components/reports/` and on the gallery page (`tests/e2e/gallery/main.tsx`), which the browser checks open in light, dark and at phone width.
