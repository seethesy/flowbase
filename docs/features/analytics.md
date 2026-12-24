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
| The Sales tab's reports: arithmetic and API schemas | `shared/sales-reports.ts` |
| The leads those reports count (SQL), and who reads them | `worker/records/analytics/sales-reports.ts` |
| The lead journey and working hours, shared with App analytics | `shared/lead-journey.ts`, `worker/records/leads/lead-journey.ts` |
| The tabs and their addresses | `shared/analytics-tabs.ts`, `src/app/navigation.ts` |
| The page, its filters and its tabs' reports | `src/features/analytics/`, the Sales tab's in `src/features/analytics/sales/` |
| Filters in the address | `shared/report-filters.ts` |
| Vendor Price History: schemas, the common unit, suppliers, changes | `shared/vendor-prices.ts` |
| Its records, routes and card | `worker/records/analytics/vendor-prices.ts`, `worker/routes/analytics/vendor-prices.ts`, `src/features/analytics/vendor-price-history.tsx`, `vendor-price-tables.tsx` |
| The Pricing Simulator: its arithmetic, who may use it, its API schemas | `shared/pricing-simulator.ts` |
| What it starts from | `worker/records/analytics/pricing-baseline.ts`, `worker/routes/analytics/pricing-simulator.ts` |
| Its card | `src/features/analytics/pricing-simulator.tsx`, `proposal-picker.tsx`, `simulator-inputs.tsx`, `simulator-results.tsx` |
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
- **An imported lead** that came in already Closed was not booked on the day it was imported, whether the import made it Closed or moved it there in the change that added it (`movedSince` in `facts.ts`). It takes the day its event's contract was signed (`events.booked_at`); with none, its booking day isn't known, and it is left out and counted as left out.
- **Costs complete** is a check in the Financials card's Cost box ([Core records](core-records.md), Financials). Profit and margin count an event only once it is on, because costs that aren't all in would make the profit read too high.
- **Unknown is not zero.** An answer is one of `value`, `zero` (records exist and add up to nothing), `no_records`, `not_enough_data` with its reason, `not_collected` and `not_allowed`; only the first two carry a number. Each says how many records are behind it and how many were left out, by reason (`leftOutReasons`).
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

### The Sales reports

Each is a card of Analytics › Sales with a request of its own under `/api/analytics`, taking `from`, `to` and `type` as the figures do. A salesperson's cover their own leads (any lead they are a salesperson of) and the card says "Your leads only". Leads that are archived or merged away, and an internal event's, are in none of them. A lead's event type is its event's once it has one. The records these reports are about are leads, so each counts a lead once, however often it was reopened.

**From Inquiry to Booked** (`GET /journey`, also `source` and `salesperson`, both repeatable) follows the leads *received* in the period through five stages: Inquiry, First Response, Proposal Sent, Closing and Closed.

- **Reaching a stage** follows the lead journey (`shared/lead-journey.ts`), the one App analytics uses: First Response is the first move out of Inquiry other than to Lost, and each later stage the first move to it or past it. A lead whose status is past a stage has passed it even with no history of the move.
- **Time between two stages** is the median over the leads that moved to one and then, by a move of its own, to the other. A stage that one move went past counts as passed and gets no time, neither to it nor from it. The time to First Response is in working hours; the others are by the clock.
- **Still Open and Lost** are the leads that went no further than a stage: Lost if that is their status now, else open. With the ones that moved on they add up to the leads at the stage. A booked lead lost later still counts at Closed.
- **Past records** that an import made at a later status have no arrival day of their own, so they are left out and counted as left out (`past_record`).
- The two rates are Inquiry to Closed and Proposal Sent to Closed.

**Booked Rate by First Reply Time** (`GET /reply-times`, also `source`) groups the leads *received* in the period by the working time from their arrival to their first response: Under 1 Hour, 1 to 4 Hours, 4 to 8 Hours, 1 to 2 Working Days (8 to 16 hours), Over 2 Working Days, and Not Answered.

- **The rate** is the booked leads (Closed now) out of the *decided* ones, booked or lost. Open leads are counted beside it and are in no rate. A group with fewer than five decided leads (`MIN_DECIDED`) shows its counts and "too few to compare".
- **Not Answered** is a lead still at Inquiry or lost from it. One that has been past Inquiry with no first response on record (taken up again after it was lost) is left out and counted as left out (`no_reply_time`), as past records are.
- **Its words describe what went together, never a cause.** The summary compares the leads answered within an hour with all the others; "How Is This Calculated" says the groups can differ in other ways.

**Lost Business** (`GET /lost`, also `by`) is about the leads *lost* in the period: Lost now, by the day of their latest move to Lost. A reopened lead is out of it until it is lost again. `by` groups them by `reason` (the default), `competitor`, `budget` or `event_type`.

- **Quoted value lost** is the total of the lead's last proposal version finished before the loss, across its proposals, once per lead: the version's own price, else the total read from its file. A lead with none, or whose last version has no total, is **unquoted**: it counts, and adds nothing to the value.
- **The budget** is what was entered with the loss ([Leads](leads.md)). It decides the budget range and has a column of its own, and is never part of the quoted value. It follows the rule for who sees an event's payments (`seesLostBudgets`): without it the answer has no budgets (`budgets: false`) and grouping by them is a 403.
- **Unknown** holds the leads with nothing entered, last in every grouping; a lead with only a note is Unknown by reason. The card says how many have no reason, no competitor and no budget. Names match whatever their capitals, the group that lost the most comes first, and the budget ranges keep their order and are always listed.
- **A lead imported as Lost** never moved there, so its day isn't known: it is left out and counted as left out (`no_lost_date`).

**Lead Time: Booking to Event** (`GET /lead-times`, also `by`) is about the bookings *made* in the period, the ones the `bookings` figure counts: leads Closed now, by the day they were first Closed (`stillBooked` and `bookedAt` in `facts.ts`), without a canceled, deleted or internal event's.

- **The lead time** is the calendar days in New York from that day to the event's date; the same day is 0. The card shows the median, the bookings in six bands (0 to 30, 31 to 60, 61 to 90, 91 to 180, 181 to 365 and Over 365 days) and, `by` `event_type` (the default) or `season`, each group's median, count and bands. A season is the event's own, named by its year ("Winter 2027" is December 2026 to February 2027).
- **Fewer than three bookings** (`MIN_BOOKINGS`), in a group or in all, have a count and no median.
- **Left Out** holds the bookings with no lead time: no event date (`no_event_date`), booked after the event (`after_event`), or a booking day that isn't known (`no_booking_date`). They are in no number, and the card lists them by reason, each opening its record: the first 100 (`MAX_LEFT_OUT`) of the ones this person may open, with how many more there are.

**Working hours** are Monday to Friday, 9 AM to 5 PM New York time (`WORKING_DAY`, `workingHours`): a lead received on a Friday at 4 PM and answered on Monday at 10 AM took two.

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

### Vendor Price History

A card on Operations: what one consumable cost, supplier by supplier, and what its latest change does to the recipes that use it. It reads the item's cost history ([Inventory](inventory.md)) and writes nothing. Its prices belong to no event, so it uses neither Period nor Event Type.

- **One common unit**: the item's stock unit; stock kept by the case is compared by the each. A price is what one purchase unit cost divided by what that purchase unit held **then**, never by the item's present pack: $24 for a case of 12 and $30 for a case of 15 are both $2.00. Fractions of a cent are kept until the number is written.
- **Unit not comparable**: a price whose own pack can't be converted, or one with no pack recorded, unless the item is bought by the common unit itself and none of its recorded prices is for anything else. It is in the table at its recorded cost, and off the line. An entry that cleared the cost is not a price.
- **Suppliers**: by the vendor's record (its present name), else by the name on the price, else "Unknown vendor". A price with only a name joins the vendor on record with that name, unless two have it. The one with the latest comparable price comes first and Unknown vendor last. The first three have a line, and the card says how many more are in the table. The order is taken over every price, so the filter never recolours a line.
- **Received or Edited by Hand**: a solid or a hollow point, and a filter. The summary and the change follow the filter.
- **The change** is the latest comparable price less the comparable one before it, whichever supplier each is from.
- **Recipes This Changes**: that change times what each recipe's lines use of the item, converted by its present pack, for the full recipe and for one serving. Archived recipes are left out, and so are menu items linked to the item without a recipe. Someone without `recipes.read` doesn't see this part, and the API answers `recipes: null`.
- **Table** lists every price, newest first, with the pack it was for.

`GET /api/analytics/vendor-prices/items` answers the items with a price, the latest first, archived ones left out; `GET /api/analytics/vendor-prices?item=<id>` answers one item with its latest 1,000 prices and its recipe lines. Both need Read on Analytics and the right to see inventory costs (`costs.read`), and answer 403 otherwise; a person without that right sees the card say so.

### Pricing Simulator

A card on Operations that shows what a job would make at another price, guest count or cost, beside what it makes now. It is a sandbox: it only reads, keeps its numbers in the open card, and forgets them when the page is left or another record is picked. Period and Event Type don't apply to it.

- **Start From** an event, a proposal, or Typed Values. The four numbers it starts from are the **Original**. One the record gives is text with where it comes from under it; one it can't give is a box to type it in, with the reason beside it. With Typed Values all four are boxes.
- **What If** has a slider and a number box for each of the four. They follow the original until they are moved, and **Reset to the Quote** makes them follow it again. A slider runs from zero to about twice the original, or to a number typed past that.
- **Results**: revenue is price × guests, variable cost is cost per guest × guests, profit is revenue less both costs, margin is profit as a percentage of revenue. Original and What If stand side by side with the change beside each What If number. An input that is empty or can't be used is named beside its box, and only the results that need it say so ("Needs a guest count"); the rest still show.

| It starts from | An event | A proposal |
| --- | --- | --- |
| Guests | Its guest count | Its event's guest count, else its lead's |
| Price per Guest | Its revenue as Analytics counts it ÷ guests. A $0 nobody typed is no price yet, not a free event | The current version's total, with its taxes, service fee and other fees ÷ guests |
| Variable Cost per Guest | Costs marked complete: its Food and Drinks lines ÷ guests. Otherwise the recipe cost per serving of each dish on its kitchen menu × its planned servings ÷ guests | The same recorded costs, for the proposal its event was made from. Otherwise the recipe cost per serving of each dish on its menu, a serving a guest (or the event's servings count) |
| Fixed Cost | Costs marked complete: every other cost line | The same recorded costs, for the proposal its event was made from |

A proposal's menu is what was picked in one made in the app (its menu items and food packages, a dish in both once, and its custom items, which have no recipe), else the menu lines reviewed from its file. Until someone reviews the file its menu isn't known.

A number that isn't known is left for the person to type, never guessed and never $0: one dish with no recipe cost, no planned servings or no recipe leaves the whole variable cost unknown. Recipe costs cover food only, and the card says so.

`GET /api/analytics/pricing-simulator/baseline?event=<id>` (or `?proposal=<id>`, exactly one) answers `pricingBaselineSchema`: each input with its value and source, or with why it is missing. `GET /api/analytics/pricing-simulator/proposals?search=` lists the 20 newest live proposals that match by lead (its event or its contact), client or title, leaving out Lost leads'. There is no route that writes.

It is for whoever reads all of Analytics and may see both costs and payments (`maySimulatePricing`): Admin and the Sales Manager to begin with. Anyone else who can open the tab sees that they have no access, and both routes answer 403.

### Adding a report

1. Give a report about something other than the figures its own answer, as the Sales reports have: arithmetic and schema in `shared/`, the records in `worker/records/analytics/`, a route in `worker/routes/analytics/analytics.ts` and its schema in `tests/e2e/response-contracts.ts`. If it needs a new figure, add the key and its arithmetic to `shared/analytics.ts`, and to `salesFigures` or `costFigures` if a rule there covers it; extend the facts only when they lack a field. Test the arithmetic in `tests/analytics/figures.test.ts` and the SQL and access in `tests/db/analytics/figures.test.ts`.
   A report with a row to a record (a client, a venue) adds its grouping in a `shared/analytics-*.ts` file over `figuresOf`, never its own sums.
2. In the tab (`src/features/analytics/tabs.tsx`), add a `Block` holding a `ReportCard` that reads `useReportFilters()` and its request, passing the answer through `reportStatus` so every state has its words. The tab's first report takes the place of its "will appear here" block, which goes in `shared/live-edit-renames.ts`; every block is named in `shared/layout-editability.ts` and `shared/dashboard-library.ts`.
3. A new chart form goes in `src/components/reports/` and on the gallery page (`tests/e2e/gallery/main.tsx`), which the browser checks open in light, dark and at phone width.
