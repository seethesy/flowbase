## App analytics

App analytics shows the Software Engineer where the app costs the team time and which repeated hand work is worth automating. It keeps counts and timings only: people appear as numbered codes, and nothing anyone types, writes in a note or says is read or sent.

| Part | Files |
| --- | --- |
| Event kinds, screens, control and step names, schemas, retention | `shared/app-usage.ts` |
| Report query, workflows, report schema | `shared/app-usage-reports.ts` |
| The lead journey's steps and working hours, shared with Analytics › Sales | `shared/lead-journey.ts`, `worker/records/leads/lead-journey.ts` |
| Store, codes, collection switch, roll-up | `worker/records/settings/app-usage.ts` |
| Reports (SQL) | `worker/records/settings/app-usage-reports.ts` |
| Routes | `worker/routes/settings/app-usage.ts` |
| Browser recorder | `src/app/usage-recorder.ts` (`UsageRecorder`), `src/app/usage.ts`, `src/app/useUsageRecording.ts` |
| Developer › App Analytics | `src/features/settings/developer-page.tsx`, `src/features/settings/tabs/app-analytics.tsx`, `src/features/settings/app-analytics.css` |
| Named-control lint rule | `scripts/eslint-usage.mjs` |

| Route | Who | Purpose |
| --- | --- | --- |
| `POST /api/app-usage/events` | anyone signed in | `{session, events}`, up to 200 events of the caller's own. Answers `202 {accepted}` before storing; events the schema refuses, or older than a day, are dropped. At most 20 batches a minute per person (429). Sends no realtime ping |
| `GET /api/app-usage/status` | anyone signed in | `{enabled, configured, collecting}` |
| `PUT /api/app-usage/collection` | Software Engineer (`usage.analytics`) | `{enabled}`: turns collection on or off for the whole company, audited as a setting |
| `GET /api/app-usage/report?from=&to=&role=` | Software Engineer (`usage.analytics`) | The reports below. New York dates, inclusive; the last 30 days by default |

### What is stored

- **`usage_events`**: one row per event: when, the tab's session code, the person code, their role, the screen as a route pattern (`/leads/:id`, never the address itself), the kind (`active`, `click`, `step`, `error`, `repeat`), the control or step name, a duration or count, the error code, and for a record its kind, record code and job code. No user id, record id, name or text.
- **Codes**: HMAC-SHA-256 of the person's user id, the record, or the job with the Worker secret `USAGE_CODE_SECRET`, first 8 bytes as hex. A job is the record's lead, or its event when it has none; a client belongs to no job. Without the secret nothing is collected (the status says `configured: false`). Replacing the secret starts new codes, so old and new rows no longer join.
- **Collection switch**: the `usage` business setting (`{enabled}`, on by default). With it off the browser sends nothing and `POST /events` stores nothing.
- **Retention**: the hourly job (`worker/jobs/cron.ts`) rolls each finished New York day into `usage_daily_totals` (per day, kind, screen, name, error code and role: people, events, total and median duration and count), deletes events older than 30 days (`USAGE_DETAIL_DAYS`) and totals older than 12 months (`USAGE_TOTALS_MONTHS`). Re-running a day replaces its totals.

### What the browser records

The recorder runs only in the app shell, so print views and the offline copies record nothing, and only while the status says `collecting`.

- **Active time**: time on a screen while the tab is visible and the person typed or clicked within the idle cutoff (the time tracking setting). Hiding the tab or a screen change ends the stretch.
- **Clicks**: a press on an element with a `data-usage` name. The click listener reads that attribute and nothing else; elements without one produce nothing, and nothing is recorded while the page editor is open. Names are fixed codes listed in `usageControls` (for example `proposal.send`, `task.new`, `beo.open`). `FormDrawer` and `DrawerFooter` take a `usage` prop for their save button.
- **Workflow steps** (`usageStep`): the services send a step when a save succeeds (a lead created, its status changed, its first response, a proposal created and sent, a BEO Saved, staff assigned, a task created) and screens send one when it happens there (an inquiry opened, a BEO page or the staffing sheet opened). Each carries the record's kind and id; the Worker stores codes.
- **Errors shown**: an error line (`ErrorText`) or an error page shows. It carries the code of an API error from the last 5 seconds (else `FORM_BLOCKED`, or `PAGE_ERROR` for a page) and the named control pressed in the last 15 seconds. Never the message.
- **Repeated actions**: the same named control pressed again on the same record within 10 seconds (one event with the count), an undo within a minute of a save, and a press on the control a refused save came from within two minutes.
- **Sending**: events wait in memory and go in batches of up to 200 every 30 seconds and when the tab is hidden or closed (`keepalive`). A failed batch is retried once, then dropped; a 401 or 403 stops the recorder for that page. Nothing is kept on disk.

The lint rule `flowbase-usage/named-controls` allows `data-usage` only on a button or link (`button`, `a`, `Button`, `Link`, `NavLink`) and only as a string literal or a `usage` prop, so no input, text area, editor or record content can carry one; `tests/core/usage-lint.test.ts` checks every name used is in `usageControls`.

The time tracking notice (`src/components/TrackingNotice.tsx`) and the Help page say that the app counts clicks, steps and errors, shows people as numbered codes and never collects typing, notes or audio. Changing the notice's meaning clears `users.tracking_notice_seen_at` in a migration so everyone sees it again once.

### The reports

Every figure is a count, a median or a sum over many people's work. A figure built from fewer than 3 people (`USAGE_MIN_PEOPLE`) comes back as `few_people`. Ranges that start more than 30 days back read the daily totals: figures that need one job's own events (per-job medians, workflow runs, automation candidates) are `detail_only` there. The aggregation runs in Postgres.

- **Headline**: median active time and clicks per booked job (a lead that reached Closed in the range), each with the change from the range of the same length before; the median time from inquiry to first response in working hours (Monday to Friday, 9 AM to 5 PM New York); errors shown, with the control that produced the most.
- **From Inquiry to Booked**: leads that arrived in the range and reached Inquiry, First Response, Proposal sent, Closing and Closed, read from each lead's status history, with the median hours from the step before. A lead that skips a step still counts at the steps before.
- **Repeated By Hand**: sequences of two or three workflow steps on the same job, each within 30 minutes of the one before, done at least 10 times by at least 3 people. Times is how often the sequence followed its first step; sorted by total time.
- **Workflows**: Qualify an Inquiry (inquiry opened to first response), Build and Send a Proposal (created to sent), Prepare a BEO (opened to saved), Staff an Event (staffing opened to staff assigned). A run starts at the first step and ends at the last on the same job; one not finished within 7 days is abandoned. Completed, abandoned, median active time and clicks, repeated steps per run and errors.

### Developer › App Analytics

Software Engineers only (`/developer/analytics`; anyone else, an Admin too, gets the no-access page there and no tab). `/company-settings/analytics` and `/settings?view=analytics` open it. Its page layout is `settings.analytics`. Under the title, a "Software Engineers Only" tag and what is collected. Filters for dates (Last 7, 30 or 90 days, Last 12 Months; 30 by default) and role apply to every card. Four stat tiles, the journey as five steps, the automation and workflow tables (one card per row on a phone), and Collection at the bottom: whether it is on, what is kept, and a switch that asks before turning collection off. With collection off the top of the page says so and offers the switch.
