# Lead collector

Reads new and updated leads from the lead sites that have no official integration
(Bark, Perfect Venue, WeddingPro, Eventective), from their
notification emails in the lead mailbox, and posts them to Flowbase (
ADR-13, ADR-14). It runs on a schedule in the private **ops repo**, never in Flowbase
CI, and never with credentials in this repo (ADR-21, ADR-26).

## Lead mailbox

Every lead site blocks the browser scrapers (403, CAPTCHA, unrecognized login
pages), but each one emails new leads to the business mailbox. The collector
therefore reads those notification emails through the Gmail API instead:

- `src/email/gmail.ts` signs in with an OAuth client and a refresh token limited to
  `gmail.readonly`. It only searches and reads messages; it never labels, marks
  read, moves or deletes anything.
- Each run searches the last `COLLECTOR_GMAIL_LOOKBACK_DAYS` days (default 3) for
  mail from the lead sites (`defaultGmailQuery` in `src/email/parse.ts`, or
  `COLLECTOR_GMAIL_QUERY`), parses each email (`src/email/parse.ts`) and posts
  the leads oldest first. Re-reading an email gives the same record id, so the
  Worker ignores repeats.
- Parsed layouts: Perfect Venue "New Booking Request from …" (source lead id from
  the request's reply address) and The Knot / WeddingPro "… sent you a new
  message" (source lead id from the couple's relay address, so later messages
  update the same lead). Perfect Venue account mail is ignored.
- Bark and Eventective are parsed without a real sample (best-guess
  layouts): `labelledFields` reads "Label: value" lines and
  question/answer pairs ("How many guests?" then "50 - 75"), and the site's lead
  subject ("Sam is looking for a Caterer", "New Event Request from …") must be
  there with at least one of event date, guests or event type. A lead subject
  without those fields is counted as `not recognized`; other mail from the site
  (newsletters, billing, account mail) is ignored. Lead fields carry
  `raw.layout: "best-guess"`. When a real email shows up as not recognized, add
  an invented copy of its layout to `fixtures/email/` and adjust the parser.
- Every parser keeps the lead's "View / Respond" link as `sourceLeadUrl`
  (`leadLinkFrom`): the link after the site's label, only on the site's
  own domain or its mail-tracking domain (`linkDomains`: Perfect Venue also
  `sendgrid.net`), kept as given (never followed), always https.
- One `CollectorRun` with site `gmail` per run. A revoked or expired grant is
  `needs_login`; the run log and record carry counts only, never client details.
- Fixtures are synthetic emails in `fixtures/email/`
  (`tests/leads/collector-email.test.ts`).

**Import past lead emails (once):** in the ops repo, Actions → Flowbase
lead collector → Run workflow, tick **Import past lead emails** and give a start
date (`YYYY-MM-DD`; empty is two years back). Instead of the normal run it walks
the mailbox from that date forward 14 days per search (`src/email/import.ts`),
posts each window's leads oldest first with `pastImport`, and saves where it got
to in `.collector-state/gmail-import.json` (cached like the browser sessions).
It stops itself after 45 minutes (`COLLECTOR_GMAIL_IMPORT_MINUTES`); run it again
with the same start date to continue. Already-imported emails have the same
record id as the scheduled run gives them, so the Worker skips them and the run
counts them as duplicates; a second complete run imports nothing. The Worker
files a lead whose event date has passed as Lost ("past date, imported") and any
other as New; both keep the email's received date. The job summary lists emails
read, imported, skipped as duplicates and not recognized. It posts no
`CollectorRun`, so collector health is unchanged. The scheduled run keeps its
look-back (`COLLECTOR_GMAIL_LOOKBACK_DAYS`, 1–365).

**Authorize the mailbox (once):** in Google Cloud, enable the Gmail API, set the
OAuth consent screen to *Internal* (a Workspace account, so the grant does not
expire after 7 days), create an OAuth client of type *Desktop app*, then on your
computer run

```sh
COLLECTOR_GMAIL_CLIENT_ID=… COLLECTOR_GMAIL_CLIENT_SECRET=… \
  node --experimental-strip-types collector/src/email/authorize.ts
```

sign in as the mailbox that receives the lead emails and allow read-only access.
It prints the refresh token for `COLLECTOR_GMAIL_REFRESH_TOKEN`.

The browser scrapers below stay in the code but run only when
`COLLECTOR_BROWSER_SITES=on`; without it, saved logins are ignored, Chromium is
not installed and `COLLECTOR_STATE_KEY` is not needed.

## How it works (browser sites, off by default)

- `src/main.ts` is the entry point. Node 24 runs the TypeScript directly:
  `node collector/src/main.ts` (scheduled) or `node collector/src/main.ts --any-time`
  (manual run, ignores the time window).
- It runs only at 8am, 10am, … 8pm New York time (`src/window.ts`). Outside those
  slots it exits before opening a browser.
- Each site is a module (`src/types.ts`, registered in `src/sites/index.ts`) with
  `checkLogin`, optional `logIn`, `listLeads` (new or updated since the last
  successful run) and `readLead(id)`, which returns the normalized lead fields
  (`shared/collector.ts`).
- **Configuration** (`src/config.ts`): a site runs when its login
  (`COLLECTOR_<SITE>_USERNAME` and `_PASSWORD`) or its `COLLECTOR_<SITE>_BASE_URL`
  is set. Each site has a built-in origin (`src/sites/index.ts`: `www.bark.com`,
  `app.perfectvenue.com`, `www.weddingpro.com`, `www.eventective.com`); a
  `BASE_URL` overrides it (only the origin is used) and `BASE_URL=off` turns that
  site off. `FLOWBASE_URL` defaults to the production Worker. Blank values count as
  unset. Every missing or malformed setting is reported in one `collector_failed`
  line (`problems`), and the run logs `collector_config` with the sites it will run.
- **Preflight:** before Chromium starts, an empty `POST /api/ingest/collector-runs`
  proves `FLOWBASE_URL` reaches the Worker and the token is accepted (it answers
  400 and stores nothing); a wrong URL or token fails in seconds with its name.
- `src/run.ts` drives them with one Chromium and one page at a time, a 2–6 s pause
  between page visits or in-page detail selections and a page limit per site (40). Leads left over at the limit wait
  for the next run. Setup takes about a minute of the workflow's 5-minute time
  box, so no new site starts after 3 minutes and no new lead is read after 3.5;
  the rest wait for the next run.
- **Read-only:** modules only open and read pages. They never buy, answer or dismiss
  a lead.
- **Stops, never bypasses:** a CAPTCHA, block (403/429, "unusual traffic") or
  two-factor prompt stops that site with `blocked` or `needs_login`
  (`src/blocked.ts`). The other sites still run.
- Leads post one per request to `POST /api/ingest/leads` with the collector token,
  each as soon as it is read, so a site that fails or runs out of time keeps
  what it already read.
  Each version of a lead has its own record id (site, lead id and a hash of its
  details), so unchanged leads are ignored and changed ones update the stored lead.
- After each site, a `CollectorRun` (start, finish, leads found, status
  `ok | needs_login | blocked | error`) posts to `POST /api/ingest/collector-runs`
  and is stored in `collector_runs` for the System status card.
- **Sessions:** each site's Playwright `storageState` and last successful run are
  saved in `.collector-state/<site>.state`, encrypted with AES-256-GCM under
  `COLLECTOR_STATE_KEY`; the workflow caches the folder between runs, so a site
  logs in again only when its session expires. A changed key just starts signed out.
- **Failures:** screenshots and HTML of a failed page go to `collector-artifacts/`,
  uploaded only when the run fails and kept 3 days, because they contain client
  details.

## Ops repo setup

Copy `ops-templates/collector.yml` to `.github/workflows/collector.yml` in the ops
repo and add these Actions secrets (names only here; values never enter Flowbase):

| Secret | What it is |
| --- | --- |
| `FLOWBASE_READ_TOKEN` | Fine-grained PAT with read-only access to `seethesy/Flowbase` contents |
| `FLOWBASE_URL` | Optional. The Worker URL; defaults to the production address, `https://acecrm.cloud` |
| `INGEST_TOKEN_LEADS` | Same value as the Worker secret `INGEST_TOKEN_LEADS` |
| `COLLECTOR_GMAIL_CLIENT_ID`, `COLLECTOR_GMAIL_CLIENT_SECRET` | The Google Cloud OAuth client (Desktop app) for the lead mailbox |
| `COLLECTOR_GMAIL_REFRESH_TOKEN` | Printed by `src/email/authorize.ts` for the lead mailbox |
| `COLLECTOR_GMAIL_QUERY`, `COLLECTOR_GMAIL_LOOKBACK_DAYS` | Optional. Replace the lead-site sender search; days to look back (default 3) |
| `COLLECTOR_BROWSER_SITES` | Optional. `on` runs the browser scrapers below; anything else leaves them off |
| `COLLECTOR_STATE_KEY` | A long random string that encrypts saved sessions; needed only with browser sites |
| `COLLECTOR_<SITE>_USERNAME`, `COLLECTOR_<SITE>_PASSWORD` | Each site's login, for `BARK`, `PERFECT_VENUE`, `WEDDINGPRO`, `EVENTECTIVE` (added as each site module lands) |
| `COLLECTOR_<SITE>_BASE_URL` | Optional. Overrides a site's built-in origin; `off` turns the site off |
| `GH_BILLING_TOKEN` | Fine-grained PAT for the account's billing usage summary with Plan (read) permission. The ops workflow posts account-wide Actions minutes to Flowbase; without it, the usage metric is unavailable. Not `GITHUB_BILLING_TOKEN`: GitHub refuses secret names that start with `GITHUB_`. |

The saved fixtures contain signed-in pages, not login forms. On an expired session,
the modules submit credentials only when a conventional login form is visible. An
unrecognized form or two-factor challenge reports `needs_login` for manual renewal.
WeddingPro's direct inbox URL may mark a lead as read when opened;
the fixture cannot establish whether the site supports a non-mutating read path.
Confirm this with a dedicated test account before enabling that module.
Every site sends its budget as text, as the site states it: `budget` is
"$15 - $25 / person" or "Flexible" for Eventective, the budget field for the others.
An older collector build still sends `budgetCents`; Flowbase stores it as
"$3,000" until the ops repo runs a newer commit (below).

The workflow checks out Flowbase at a full commit SHA written in the ops repo's
`collector.yml`, never a tag or `main`, so a merged change to `collector/`,
or to a `shared/` file it imports, runs with these secrets only after you review it
and commit its SHA in the ops repo. Steps: [Update the scripts the ops repo runs](../docs/restore.md#update-the-scripts-the-ops-repo-runs).

## Tests

Flowbase CI tests the framework against sanitized fixture pages in
`collector/fixtures/<site>/` only (`tests/e2e/leads/collector.spec.ts`,
`tests/leads/collector.test.ts`); it never signs in to a live site or uses a secret.

Run reports use `INGEST_TOKEN_COLLECTOR`; Actions usage reports use `INGEST_TOKEN_USAGE`. Each falls back to `INGEST_TOKEN_LEADS` until its own secret is configured. Set matching values in the Worker and ops repository; after a source-specific Worker secret is set, the lead token no longer opens that endpoint. Worker secrets accept comma-separated tokens during rotation.
