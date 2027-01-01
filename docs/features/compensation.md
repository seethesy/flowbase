## Compensation

What people worked and what they are paid for it. The **Compensation** heading has four tabs: **Hours** and **Earnings** for everyone, each person's own, and **Staff Hours** and **Payroll** for people with the Staff Pay area (`staff.pay.read` to open them, `staff.pay.write` to change anything; Admin and Software Engineer until a Software Engineer grants it, [Roles and permissions](roles-and-permissions.md)). Pay rates and the pay schedule are set on Company Settings › Setup › Compensation (same area). [Time tracking](time-tracking.md) is something else: it measures work in the app and pays nobody.

Screens are in `src/features/staff/compensation/`, server code in `worker/records/staff/`, rules both sides share in `shared/pay-rates.ts`, `pay-periods.ts`, `work-hours.ts`, `event-hours.ts`, `hours-approvals.ts`, `pay-run.ts` and `compensation.ts`. Hours are stored as start and end times and counted in hundredths of an hour, money in cents, days and times in New York time. The four tabs show the period in their address (`?period=<first day>`), so a link opens the same one; without it they open the period today is in.

### Pay rates

- **Company rate:** each value of the Staff Positions list can have an hourly rate, a color for its chip and **Approves Hours** (`position_rates`, `position_pay`; Catering Lead/Captain approves to begin with). The rate stays with the position when it is renamed.
- **A person's own rate** (`staff_rates`): for one position or for All Positions, hourly, per event or a yearly salary (a salary covers All Positions).
- **Which one counts** (`resolveRate`): the person's own for the position, then their own for All Positions, then the company's, on the day that was worked. A new rate counts from the day it is set and a removed one stops that day; earlier days keep theirs. A day before any rate takes the first one set later. Without one, the row says **No Rate** and payroll can't be approved.
- A row's rate is worked out each time until the row is approved, which keeps it on the row.
- The server decides rates and statuses. One a browser sends with its hours is dropped.

### Pay schedule

`pay_schedules` holds versions: the first day of a period, how many days after a period its hours are due and how many days after it the paycheck comes. Periods are 14 days, in two weeks that start on the period's first weekday. Nobody has periods until it is set: the tabs say "Pay periods aren't set up yet."

A changed schedule counts from the day after the last period with hours or an approved payroll, so no period with hours in it moves. The first period of a new version runs from there to the end of its first full period, 14 to 27 days.

### Hours

A row (`hours_entries`) is a day, In and Out, a position and, optionally, an event. Out before In is the next day. Rows of one person can't overlap (409 `HOURS_OVERLAP`, naming the row in the way). Someone can pick an event they are staffed on or may open.

Statuses: **Not Submitted**, **Submitted**, **Sent Back**, **Approved**. **Submit Hours** sends every row of the period not sent yet. Changing a sent or approved row sends it for approval again. Once an approved payroll paid a row, nobody changes it (409 `PERIOD_APPROVED`).

**Event hours.** When an event is Finished and its last assigned shift is over, everyone assigned on it gets a card on Hours, **To Confirm** (`event_hours`; `askForEventHours`, every 15 minutes, up to 60 days after the event), with a line per position filled in from the schedule. The lines follow the schedule until the person types something. **Confirm** turns them into submitted rows; **I Didn't Work This Event** keeps none and tells the approver so. Submitting asks first while an event of the period still waits (409 `EVENTS_TO_CONFIRM`). Events that had finished before the feature existed ask nobody (`events.asks_hours`).

A row belongs to the period of its day, or, when that period's payroll is approved already, to the next one that is open, marked with its own date (**From an Earlier Pay Period**).

### Approving hours

The captain of an event is whoever is staffed on it in a position marked Approves Hours. Rules in `shared/hours-approvals.ts`, checked on the server for each row:

| Hours | Who approves them |
| --- | --- |
| Of a captain's event, anyone else's | That event's captains |
| A captain's own | A Sales Manager or an Admin |
| Of an event without a captain, or of no event | A Sales Manager or an Admin |
| Any, in Staff Hours | An Admin (the Staff Pay area) |

Nobody approves their own hours but an Admin. An approver can approve a line or all of them, correct a line (saved as approved, and the person is told both times) or send it back with a note. For someone without an account they enter the hours, approved as they are saved. A captain or a Sales Manager is sent no rate and no amount.

**Staff Hours** lists everyone with hours, or an event to confirm, in the period; a person opens in place. Changes wait until **Save**, so the person gets one notice for all of them. Someone with an event to confirm counts as Not Submitted. The CSV has a line per row of the people the filters keep.

### Pay

`payFor` in `shared/pay-run.ts` works out one person's pay for one period, and Earnings and Payroll both use it, so Payroll's total is the sum of everyone's Earnings:

- Hourly: hours × the rate, one line per rate and position. There is no overtime rate; a week over 40 hours is flagged (**Over 40**).
- Per event: the amount once per event, in the period that approves its hours first.
- Salary: the yearly amount ÷ 26, with or without hours, in periods that end once it was set.
- **Pay exceptions** (`staff_pay_exceptions`): an amount for an event replaces the person's pay for that event; one for a project is added in the period of its date. Neither can change once an approved payroll paid it.

Amounts are before taxes. **Earnings** says what is approved so far and which events aren't counted until their hours are confirmed.

### Payroll

**Approve Payroll** opens on the period's last day (409 `PERIOD_OPEN` before it). It names each missing rate, which has to be set first (409 `RATES_MISSING`), and whoever's hours aren't confirmed, submitted or approved (409 `NOT_READY`); those can be left out and are paid in the next period. Approving locks the period and saves a copy of everyone's names, positions, rates and amounts (`payrolls`, `paychecks`), so nothing changed later moves it, and tells everyone paid. Approving twice at once makes one payroll (409 `ALREADY_APPROVED`).

**Reopen** needs a reason, takes the paychecks back and unlocks the hours. A period can't be reopened while a later one is approved (409 `LATER_APPROVED`).

Every change to a rate, the schedule, a row, an event's hours, an exception or a payroll is in Company Settings › History › Recent Changes, under Pay ([Business settings](business-settings.md)).

| Route | Purpose |
| --- | --- |
| `GET /api/hours?period=` | The person's own rows, event cards, rates and choices for a period |
| `POST /api/hours`, `PATCH` and `DELETE /api/hours/<id>` | Add, change or delete an own row `{date, start, end, positionId, eventId}` |
| `POST /api/hours/submit` | `{period, anyway}`; `anyway` sends the rest while an event waits |
| `PUT /api/hours/cards/<id>`, `POST …/confirm`, `POST …/not-worked` | Keep what is typed on an event's card, confirm it, or say it wasn't worked |
| `GET /api/hours/approvals`, `POST /api/hours/approvals/approve` | What waits for this approver; approve `{ids}` |
| `PATCH /api/hours/approvals/<id>`, `POST …/<id>/send-back` | Correct and approve a line; send it back with `{note}` |
| `POST /api/hours/approvals/cards/<id>/confirm`, `…/not-worked` | Enter the hours of someone without an account |
| `GET /api/earnings?period=`, `GET /api/earnings/past` | The person's own pay for a period; their paychecks, paged |
| `GET /api/staff-hours?period=`, `POST …/save`, `POST …/approve` | Everyone's hours; one person's changes `{userId, add, change, remove}`; approve `{ids}` |
| `GET /api/payroll?period=`, `POST …/approve`, `POST …/reopen` | A period's payroll; approve `{period, leaveOut}`; reopen `{period, reason}` |
| `/api/staff-pay/exceptions` | List, add, change and delete pay exceptions |
| `/api/pay-settings/rates`, `/schedule`, `/positions/<id>`, `/staff-rates` | Company Settings › Setup › Compensation |

The table `staff_pay` holds the pay that people's own rates were made from and is no longer read. Saved pay without a matching position waits on Company Settings › Setup › Compensation for someone to pick one.
