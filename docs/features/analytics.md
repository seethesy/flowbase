## Analytics

Analytics, the last sidebar heading before Company settings, holds the reports about the business: five tabs of one page with one Period and one Event Type above them. Each tab says what will be there until it has a report. The figures behind every report are defined once, on the server, so the same figure is the same number everywhere.

| Part | Files |
| --- | --- |
| The figures: names, definitions, arithmetic, answers, API schemas | `shared/analytics.ts` |
| Periods (month, quarter, season, year), presets, a range in words | `shared/report-periods.ts` |
| The records the figures count (SQL) | `worker/records/analytics/facts.ts` |
| Who may read which figure, and the answer to a request | `worker/records/analytics/figures.ts`, `worker/routes/analytics/analytics.ts` |
| Client Lifetime Value and Repeat Clients | `shared/analytics-clients.ts`, `worker/records/analytics/clients.ts`, `src/features/analytics/client-value.tsx` |
| Venues and Referral Partners | `shared/analytics-partners.ts`, `worker/records/analytics/partners.ts`, `src/features/analytics/partners.tsx` |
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
- **Unknown is not zero.** An answer is one of `value`, `zero` (records exist and add up to nothing), `no_records`, `not_enough_data` with its reason, `not_collected` and `not_allowed`; only the first two carry a number. Each says how many records are behind it and how many were left out, by reason (`costs_incomplete`, `no_costs`, `no_total`, `no_date`, `no_booking_date`, `no_client`).
- **A change** (`changeBetween`) is an amount and a percent of the earlier number. A percent of zero, or of nothing, is not enough data; a percentage moves in points only.
- **Groups**: by month, quarter, season (Winter is December to February, named by its January) or year, each in the range whether or not anything happened in it, or by event type. Event types match whatever their capitals, and the groups add up to the whole.

Sales › Overview's **Booked this month** is `bookings` and `booked_value`, and the Sales tracker's event totals and reports read the same event revenue, for whoever may see the event's Financials card (anyone else sees their own lead's proposal total). Its proposals show the total event revenue takes from a proposal: the price made in the app, else the one read from the file. A new screen that shows event money asks for a figure, or reads `event-revenue.ts`; it never adds up its own.

### Clients & Venues

Two cards, for people who read every tab. Profit and margin columns are there only for someone who may see payments.

**Client Lifetime Value** has a row to each client with a booked event (Confirmed or Finished); a row opens the client.

- **Lifetime**, which it starts on, is all time and says the day it runs to. Realized Revenue is `revenue` and Booked is `booked_revenue`, so Booked holds Realized Revenue and equals the client page's booked total; the two are never added. An event with no date yet counts here. Events counts each booked event once however many proposals its lead had, and Last Booking is the latest day one of them was booked.
- **Selected Period** shows the same columns for the events that take place in the page's period, and says it is activity, not lifetime. Event Type applies to both.
- An event with no client has no row and is counted as left out (`no_client`).
- **Repeat Clients** is on the same card: of the clients who booked an event in the period before, of the same length (`periodBefore`), the share who booked another in this one, with both counts. It goes by booking day: the day the event's lead first moved to Closed, else the day its contract was signed. A client new in this period is in neither count, and an event whose booking day isn't known is left out and said so. With no client in the period before there isn't enough data.

**Venues and Referral Partners** shows the period's finished events and bookings two ways, Venues and Referrals. Each event is once in either, each view's Revenue total is the `revenue` figure, and the two are never added together. A row opens the leads and events behind it.

- **Venues**: Events, Revenue, Profit and Margin by event date, and Bookings by booking date. Conversion reads "Not collected": a venue is recorded on booked events only, so lost leads have none and a rate would count wins alone.
- **Referrals** groups by the lead's source, whatever its capitals. Leads are the ones that came in during the period, and Conversion is the booked share of those already booked or lost, with both counts ("2 of 5"); the ones still open are a count beside Leads ("3 open") and in no rate. A booked lead whose event was canceled is in Leads alone. Bookings go by booking date and money by event date, so a row's Bookings can differ from its conversion's.
- What has no venue, or no source, is in an **Unattributed** row, always last.

### API

`GET /api/analytics/figures?from=2026-04-01&to=2026-04-30&figure=revenue&figure=profit&type=Wedding&by=month` answers `figuresReportSchema`. `figure` and `type` repeat; no `type` is every type and an empty one is the records with none; `by` is optional. A range is at most ten years, from 2000 to 2099.

`GET /api/analytics/clients` and `GET /api/analytics/partners` take the same `from`, `to` and `type`, and answer `clientsReportSchema` and `partnersReportSchema`. Someone who reads only their own leads is refused (403).

### Who sees what

The **Analytics** area in Roles & permissions decides (`analytics.read`, `analyticsScope` in `shared/policy.ts`): Admin has it by rule, and it starts at Read for the Sales Manager, Own for a salesperson and None for everyone else.

- **Read** (or Write): every tab and every record. Cost, profit and margin also need the right to see payments; without it those answers are `not_allowed`, and a request for nothing else is a 403.
- **Own**: the Sales tab alone, with "Showing your leads." above it. `bookings`, `booked_value` and `average_event_value` are worked out over the person's own leads; a request for any other figure is refused (403), never answered with an empty one. Another tab's address shows the no-access page. The one tab still shows its tab row (`alone` in `src/app/navigation.ts`), so the page keeps its place.
- **None**: no heading, and the no-access page at its addresses.

### The page

- **Filters** (`ReportFilterBar`, read with `useReportFilters`): Period is This Month, Last Month, This Quarter, This Year, Last 12 Months (twelve whole months, this one last) or Custom Range, which starts from the dates on show; Event Type takes any number of the Event types list's values, archived ones last, Internal not offered. The choice is written out beside them ("April 2026 · Wedding"), and **Clear Filters** shows once it isn't This Month and every type.
- **In the address**: `?period=last-month`, or `?from=2026-04-01&to=2026-04-30` for a custom range, and `&type=` for each event type. The defaults leave it clean, and a part that makes no sense falls back to its default. A tab link carries these keys (`carries` in `src/app/navigation.ts`), so a choice stays from tab to tab, from the sidebar's Analytics and the breadcrumb (`linkFrom`), after a reload and in a copied link. A named period moves with the calendar: a link to Last Month opened in June shows May.
- **A report that can't use a filter** names it (`ignores` on `ReportCard`), and the page writes it under that control: "Event Type does not apply to Cash Flow."
- **Blocks**: each tab has its own page layout (`analytics.<tab>`), a `Block` to a report, so an Admin moves, hides and limits reports by role in the page editor ([Page layouts](../page-layouts.md)).

### Adding a report

1. If it needs a new figure, add the key and its arithmetic to `shared/analytics.ts`, and to `salesFigures` or `costFigures` if a rule there covers it; extend the facts only when they lack a field. Test the arithmetic in `tests/analytics/figures.test.ts` and the SQL and access in `tests/db/analytics/figures.test.ts`.
   A report with a row to a record (a client, a venue) adds its grouping in a `shared/analytics-*.ts` file over `figuresOf`, never its own sums.
2. In the tab (`src/features/analytics/tabs.tsx`), add a `Block` holding a `ReportCard` that reads `useReportFilters()` and `/api/analytics/figures`, passing the answer through `reportStatus` so every state has its words. The tab's first report takes the place of its "will appear here" block.
3. A new chart form goes in `src/components/reports/` and on the gallery page (`tests/e2e/gallery/main.tsx`), which the browser checks open in light, dark and at phone width.
