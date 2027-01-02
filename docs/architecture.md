# Flowbase architecture


## System layout and request path

How the parts fit, as the code stands. The decisions behind it are the ADRs below; where a file or folder is, see [REPO_MAP.md](../REPO_MAP.md) and the generated [repo index](repo-index.md).

| Layer | Where | Owns |
| --- | --- | --- |
| Screens | `src/app/router.tsx` (hash routes) → `src/features/<area>/` | Pages, forms and tables; each routed page renders a `PageGrid` |
| App shell and state | `src/app/` | Sign-in (`auth.tsx`), permissions (`permissions.tsx`), the query cache (`queryClient.ts`, `useResource.ts`), live updates (`liveUpdates.ts`), saved values put on screen (`saved-value.ts`) and saves shown at once (`optimistic.ts`), the layout and wording editor (`live-edit/`) |
| Shared screen pieces | `src/components/` | Tables, pickers, dialogs, drawers, print and rich text (REPO_MAP › Shared capabilities) |
| API clients | `src/services/<name>.ts` | One typed client per resource; every call goes through `send` in `src/services/core.ts` |
| Contracts and rules | `shared/` | Zod schemas and types for every request and response, the policy (`policy.ts`), dates and money helpers; used by the app and the Worker |
| HTTP | `worker/app.ts` → `worker/routes/<area>/` | Middleware (security headers, the request's database client, sign-in) and the mounts; a route parses input, checks the action (`requirePermission`) and calls a record function |
| Records | `worker/records/<area>/` | Business rules, row scope (what this user may see), transactions, audit rows and jobs |
| Data | `worker/db/schema/`, `drizzle/` | Drizzle tables (one file per area plus shared ones) and the generated migrations |
| Background and integrations | `worker/index.ts` (`scheduled`), `worker/jobs/`, `worker/notifications/`, `worker/ingest/`, `worker/attachments/`, `worker/google/` | Cron and the jobs outbox, bell/email/SMS fan-out, lead webhooks, presigned file storage, Google Calendar |
| Outside the Worker | `collector/`, `ops-templates/`, `scripts/` | The lead collector and backup jobs (run from the private ops repo, ADR-14/26), CI and developer scripts |

**A request.** A screen loads with `useResource(key, service)`; the service calls `/api/...` through `send`; `worker/app.ts` resolves the signed-in user; the route checks the action and parses the body with a `shared/` schema; the record function checks the row, writes in one transaction (audit row and jobs included) and answers. The answer's `X-Changed-Areas` header and the Realtime ping refresh the screens that show those areas (ADR-11 freshness below).

**Dependency directions.** `src/` and `worker/` import `shared/`; `shared/` imports only `shared/`, Zod, `@tiptap/core` (types), `pdf-lib`, `@pdf-lib/fontkit`, `uqr` (QR codes) and `package.json`; `src/` never imports `worker/`, and `worker/` never imports `src/`: what both need (the document model and PDF renderer the invoice PDFs use, the seed's sample records) lives in `shared/`. No file imports itself through other files: when two files need the same thing, it lives in a file that imports neither, and an import names the file that defines a thing, not one that passes it on, where that would close a circle. Imports of types only and `import()` don't count. `worker/` still has circles; there no new link between two files, late ones included, may lie inside one (links between the files of `worker/db/schema/` are free). `npm run check:cycles` enforces both. What tests do enforce: the Worker imports nothing from `src/` (`tests/worker/import-boundaries.test.ts`), every API endpoint has policy middleware (`tests/worker/policy.test.ts`), every routed page has a `PageGrid` (`tests/settings/page-layout-coverage.test.ts`), and the lint rules in `eslint.config.js` (screen text, `confirm()`, direct query cache writes, raw `z-index`, colour literals outside `tokens.css`).

## Architecture decisions (ADRs) — binding for every FLOW issue

| ADR | Decision |
| --- | --- |
| ADR-01 | Frontend: the existing Vite + React 19 + strict TypeScript SPA. Keep current libs (Tailwind 4, Radix/shadcn-style, React Router, TanStack Table, Recharts, dnd-kit); add TanStack Query and Zod. Server data goes through TanStack Query: one client (`src/app/queryClient.ts`), used by screens through `useResource(key, load)` and `usePagedList(key, load)`; data with the same key is fetched once and shared, reference lists (pickers, sections) are reused for 5 minutes, every save marks cached data stale, and the cache is cleared when the signed-in user changes. Forms stay on React state; React Hook Form is not adopted. |
| ADR-02 | Hosting: one Cloudflare Worker (Workers Free) serves the SPA as static assets and the API on the same origin. Production is the Worker `flowbase`, deployed by **Cloudflare Workers Builds** from the `production` branch (Free: 3,000 build minutes/month), which only the Release workflow (`.github/workflows/release.yml`) fast-forwards. A Release is started by hand and refuses without a database backup under 24 hours old; a merge to `main` runs the full suite and deploys nowhere ([Deploy](development.md#deploy)). |
| ADR-03 | API: Hono on the Worker; Zod schemas/types shared between app and API. |
| ADR-04 | Database: Supabase Postgres (one production project; the plan is Pro, ADR-28); local runs and CI use their own Postgres. Drizzle ORM + drizzle-kit is the only migration path. RLS on for every table with no browser-facing policies; the browser never queries the database directly. |
| ADR-05 | DB connection: Worker → Hyperdrive (Free, 100k queries/day) with caching disabled. Use Supabase's direct connection if reachable (IPv6), else the session pooler (IPv4). Never buy the IPv4 add-on. |
| ADR-06 | Sign-in: Supabase Auth, Google only, invite-only allowlist; the Worker verifies the Supabase JWT on every API request. |
| ADR-07 | Authorization: one TypeScript policy module (role, employment type, record assignment, field visibility), enforced in the API and tested per role. Admin can do everything. |
| ADR-08 | **Superseded by ADR-28.** Files: R2 (Free 10 GB) via short-lived presigned uploads; the browser resizes images before upload. |
| ADR-09 | CPU budget: Workers Free = 10 ms CPU per request and per cron run. Heavy work runs in the browser (proposal .docx parsing, image resizing, CSV/XLSX parsing, printable documents). API requests validate and write; cron runs process small batches. The exceptions are three bounded PDF snapshots made on the Worker with `pdf-lib`, where no browser is open or the browser must not see the data: the invoice PDF (job `invoice.render`), the BEO PDF, drawn from the least-privileged BEO view so it holds no contact details (job `beo.render`, run once the edits have settled), and the client recipe book (`POST /api/recipes/client-book`). Each is one record's document in a fixed layout; the PDF is drawn and stored before any database lock is taken, and recording it in Documents is a short transaction afterwards. |
| ADR-10 | Scheduled jobs: Workers Cron Triggers (max 5 per account) + a `jobs` outbox table. |
| ADR-11 | Realtime: Supabase Realtime broadcast "changed" pings (no data, only the names of the areas changed); clients refetch the affected screens via the API; 30 s polling fallback. |
| ADR-12 | Outbound email: Resend's free transactional tier, behind the provider interface in `worker/notifications/email.ts`; the jobs outbox sends it ([Notifications](features/notifications.md)). |
| ADR-13 | Lead intake: official channels where they exist (Thumbtack lead webhooks, Shopify webhooks, the website form). For Bark, Perfect Venue, WeddingPro and Eventective the collector reads the sites' new-lead notification emails from the lead mailbox through the Gmail API, read-only; the Playwright scrapers stay in the code but are off unless `COLLECTOR_BROWSER_SITES=on`. Clients' own email conversations are not read. No AI. Proposals are signed with DocuSign: the Worker sends them through its eSignature REST API (JWT grant, `worker/signing/docusign.ts`) and hears back through its Connect webhook, verified by HMAC. |
| ADR-14 | Lead collector: Node + Playwright code in `collector/` (Flowbase repo). It runs on a schedule in the **ops repo** (every 2 h, 8am–8pm ET, ≤5 min per run): the ops workflow checks out Flowbase `main` read-only and posts to the Worker ingestion endpoint with a service token. Read-only; stops and alerts on 2FA/CAPTCHA/blocks and never tries to bypass them. |
| ADR-15 | SMS: provider interface with a stub provider (an outbox) now; Twilio adapter is deferred (it costs money). |
| ADR-16 | Proposal intake: the Google Docs proposal exported as .docx, parsed in the browser + template rules + manual review/mapping. Optional PDF stored for reference. No AI. |
| ADR-17 | Printable documents (BEO, client recipe book, order list) are generated in the browser: printing, previews and the PDFs and Word files people download. The Worker keeps a PDF of three of them in Documents (ADR-09): the invoice, the BEO and the client recipe book. The invoice's and the BEO's use the browser's own model and renderer (`shared/invoice-model.ts`, `shared/proposal-model.ts`, `shared/doc-pdf.ts`). |
| ADR-18 | Offline: vite-plugin-pwa (Workbox) keeps the app; a BEO is kept on a device only when someone presses Make Available Offline on it, as a copy (the BEO, its PDF and its photos) in IndexedDB (Dexie) that is read-only but for its pull list checks, which are sent when the signal is back. Copies are brought up to date each time the app opens online, and go when the BEO is deleted or closed to the person, the day after its event ends, or on sign-out. Works in a normal Safari tab. |
| ADR-19 | Calendar: FullCalendar standard (MIT) views only + ICS subscription feed. |
| ADR-20 | Venue layouts: uploaded images + notes per layout area, with optional Excalidraw annotation (lazy-loaded). |
| ADR-21 | CI: the existing GitHub Actions workflow + Worker tests + DB integration tests on a Postgres service container. Flowbase CI never uses secrets. Flowbase is public (ADR-27), so its CI runs on GitHub-hosted runners at no cost and does not use the account's 2,000 free Actions minutes/month; those minutes cover the private ops repo's schedules (collector, backups). |
| ADR-22 | **Superseded by ADR-28.** Backups: nightly `pg_dump` of production to R2, run from the ops repo, 30-day retention, restore tested before go-live. |
| ADR-23 | Observability: Sentry free plan + Cloudflare Workers logs + free-tier usage guardrails. |
| ADR-24 | Search: Postgres full-text search + pg_trgm. |
| ADR-25 | Rich text: TipTap free core only (no Pro extensions). |
| ADR-26 | Secrets isolation: no production or lead-site secrets in the Flowbase repo or its Actions. Production secrets live in Cloudflare (Worker secrets and Workers Builds variables). Scheduled jobs that need secrets (backups, collector) run in a separate private **ops repo** that only the developer controls. Flowbase holds the scripts and workflow templates (`ops-templates/`), which the developer copies into the ops repo. Agents never touch the ops repo. |
| ADR-27 | Public repository: `seethesy/Flowbase` stays public so its CI runs free (ADR-21). Making it private would put Flowbase CI (about 1,500–2,400 minutes/month in Oct–Nov 2026) on the same 2,000-minute allowance as the ops schedules. Everything committed is public, so the repo never holds secrets (ADR-26), real business data or client details. Real business files (inventory, ingredient, bar and recipe sheets, BEOs, proposals, lead sheets) live in the private **data repo** `seethesy/Flowbase-Data`, cloned beside the worktrees as `Flowbase-Data`. Agents may read it to write importers and template rules, but never copy its files or rows into Flowbase. Tests use synthetic fixtures that reproduce each file's layout and quirks with invented values. Identifiers that are not credentials (Supabase project refs, Cloudflare account and resource ids, the Worker URL, the Linear workspace) may stay public: access depends on keys held in Cloudflare and Supabase, RLS and the Worker's sign-in. The repo uses GitHub secret scanning with push protection, a ruleset on `main` and approval for workflow runs from outside contributors. |
| ADR-28 | File storage and backups: Supabase Storage on the Pro plan. Files live in the private `files` bucket of each environment's Supabase project, uploaded and downloaded through short-lived presigned S3 URLs (the browser resizes images before upload; uploads and downloads never pass through the Worker). The Worker writes file bytes itself only for the PDF snapshots it makes (ADR-09: invoices, BEOs, the client recipe book) and the signed proposals it fetches from DocuSign, with `env.FILES.put`, and copies or deletes stored objects server-side. Production is dumped nightly from the ops repo, encrypted, to the private `backups` bucket of `flowbase-prod` with 30-day retention, with an off-site copy of the dumps and uploaded files in a separate, bucket-locked Cloudflare bucket ([restore.md](restore.md)). Replaces ADR-08 (files in R2) and ADR-22 (dumps to R2); the R2 file store is gone. |

**Cost rule:** everything runs on free tiers except Supabase, which is on the paid Pro plan for file storage, backups and the database disk (ADR-28). Anything else that would cost money, and any Supabase use beyond what Pro includes, must be raised to the developer as a question before it's added.

## Design principles

1. The Event is the spine: Lead → Client Communication → Proposal/Menu Curation → Proposal Revisions → Contract → Payments → BEO, with the pull list, production timeline and truck log attached to one Event.
2. One inventory core: rentals, decor, consumables (ingredients, bar, supplies) and services share one item model, one stock ledger and one reservation/allocation model; they differ by `kind` and category.
3. One task engine: communal, delegated, kitchen, production, truck-loading and miscellaneous tasks are all `Task` records with a `type`.
4. One approval engine: rental Master changes, order lists and profile changes. Proposals and BEOs need no approval: a proposal can be recorded as sent as soon as it has a version, and an event's BEO is always current.
5. Client-facing views are projections of internal records (field-visibility rules), not copies.
6. Uploaded proposal versions and signed contracts are immutable. An event has one BEO, always current: every edit saves to it and is logged, and importing another replaces it (the old one moves to Deleted Records).
7. Automations suggest; humans confirm. Automations are idempotent; "Regenerate" shows a diff and never duplicates.
8. Money in integer cents; times stored in UTC, shown in America/New_York.
9. Card data never touches Flowbase (at most "card on file: yes/no" + last 4).
10. Stay on free tiers (Supabase Pro is the one paid plan, ADR-28): heavy work in the browser; every request within 10 ms CPU.

## Terms

Use the business's terms: **Client** (prototype: Customer), **Proposal** (prototype: Contract pipeline), **Vendor** (prototype: Supplier). Built-in roles (`builtinRoles` in `shared/access.ts`): **Admin**, **Software Engineer**, **Technical**, Sales Manager, Salesperson, Marketing, Kitchen Lead, Kitchen Staff, Staff, Part Time Staff; full-time/part-time is a separate field. "FT+" = any full-time user plus Admin, Technical and Sales Manager.

## ADR-07 enforcement

`shared/policy.ts` owns the role/action map, stock permissions, record scopes and
event status override rule. `worker/policy.ts` re-exports it;
`src/app/permissions.tsx` provides `usePermissions` and `Allowed` to hide actions.
Role and employment type remain independent stored fields; employment type never
changes access. What was "full-time or above" (FT+) is the Contact Details
and Costs areas of Roles & permissions, seeded Read for every role but Part Time Staff.

Routes own action checks: every concrete staff API endpoint attaches
`requirePermission(action)` after sign-in. Record modules own row checks, including
assignment predicates in list/search queries and 404 for individual inaccessible
records. Stock functions check each item's count/movement permission; attachment
functions check the parent record's visibility and write permission. Time reports
retain their own-user scope except for Admin and Sales Manager. The route audit in
`tests/worker/policy.test.ts` inspects actual Hono handlers and fails for an endpoint
without policy middleware, even beneath a resource that already requires sign-in.
The audit exempts health, public Auth configuration and service-authenticated
ingestion. Wildcard middleware and the API 404 fallback are not record endpoints.

Admin has every action. Technical sees all records and can record bookings,
addendums and payments, but has no approval or user-management permissions. Admin
approves rental Master changes and order lists; Sales Manager
applies their own rental edits directly. These actions are policy
capabilities; their feature tickets add the corresponding APIs. Existing stock,
lead assignment and manual event status rules are retained. Salespeople see only
their assigned leads, clients and events. Cross-owner lead duplicates no longer
expose the `assignedElsewhere` signal; the compatibility field stays false.

`shared/visibility.ts` defines each field group's rule once:

| Group | Visibility |
| --- | --- |
| `client_contact`, `venue_contact`, `vendor_contact` | Contact details area (`contacts.read`) |
| `lead_contact` | Anyone with lead access, after record scoping |
| `internal_cost` | Costs area (`costs.read`) |
| `financials` | Admin, Technical, Sales Manager and the assigned Salesperson |
| `staff_contact` | Contact details area and the staff member themselves (`subjectUserId`) |

Company notes about a person, on their profile and as `staff_member.notes`, follow the Contact Details area only.

`serializeFields` projects existing API shapes, with null for hidden values as
required by their schemas. `redactFieldHistory` projects stored before/after values
through those same field paths and drops changes with identical visible values.
Search includes sensitive columns in matching only when `canSeeField` allows them.
Raw lead payloads follow the Contact Details area because they contain unclassified
source data. Record modules do not inspect roles for visibility.

Document builders use `serializeFields` and `serializeFieldGroups` with a view
context, after record authorization. `client_recipe` suppresses internal costs;
`beo` suppresses costs, financial groups and catalog prices for every role,
including Admin. Financials require the record's assigned salesperson ID; omitting
it never grants a salesperson access. BEO and recipe-book feature tickets consume
these projections when their document modules are implemented.

## ADR-11 freshness

An open screen shows another user's committed change without navigating.

- **Ping.** `announceChanges` (`worker/realtime.ts`) runs on every `/api/*` request.
  After a write (any method but GET/HEAD/OPTIONS) answers 2xx, which means its
  transaction committed, it broadcasts one `changed` event on the private Supabase
  Realtime channel `flowbase-changes` (`shared/realtime.ts`). Only active staff
  sessions may join it and only the Worker's secret key sends (policy on
  `realtime.messages` in `drizzle/0142`, browsers join with their access token). A failed or rolled-back write
  answers with an error and sends nothing. Sign-in and a person's own
  notification writes are skipped, and so are writes that change nothing shared
 : the activity tracker's `POST /api/time/sessions`, the read-only
  regeneration previews, and saves whose handler calls `unchanged(c)` (resetting
  a layout or wording that was never saved). The ping runs after the response
  (`waitUntil`); a failed ping is logged, never returned. Without
  `SUPABASE_URL`/`SUPABASE_SECRET_KEY` nothing is sent.
- **Areas.** The ping is `{ at, areas }`: the parts of the app the write
  changed (`changeAreas`: leads, events, inventory, kitchen, tasks, users,
  settings, layout, copy, …). `ROUTE_AREAS` in `worker/realtime.ts` gives each
  router's mount path its areas (sub-paths that also change other areas come
  first); a handler adds more with `touches(c, …)`, which is also the only way a
  read pings (someone's first sign-in, during whichever request came first). A write no rule covers pings
  without areas, and `tests/worker/realtime.test.ts` fails for a write route or a
  mount in `worker/app.ts` that has no rule and isn't on its short list of routers
  that ping nobody or only read. The write's response also carries `X-Changed-Areas`, so the
  browser that saved marks only those areas' cached data stale (`send` in
  `src/services/core.ts`); without the header it marks everything stale.
- **One person's changes.** A write only its author may hear of (a personal
  note's) calls `onlyFor(c, userId)`: the same `changed` ping goes to that
  person's private topic (`messagesTopic`) instead of the shared channel, and
  `receiveOwnPing` treats it like any other.
- **Origin.** Each browser tab sends a random tab id on every `/api/`
  call (`X-Flowbase-Client`, `CLIENT_ID` in `src/services/auth.ts`); the ping
  carries it as `origin`. The tab that saved has already shown its own change
  (`src/app/optimistic.ts`), so on its own ping it refetches only the
  queries still marked stale and not already loading, instead of every query the
  areas cover. Other tabs treat the ping as before.
- **A saved value stays on screen.** A load that began before a save may answer
  after it with the value from before. So a saved value goes into the query cache
  only through `showSaved` (`src/app/saved-value.ts`; `useResource`'s `replace`
  and `update` use it) or `optimistic` (`src/app/optimistic.ts`): both stop a load
  under way for that data and start one new load, which brings the rest. With
  nothing loading, the save sends no request. `optimistic`, and
  `optimisticSetting` for a setting that is all of the data under its key, show
  the value when the person chooses it and start the new load only after the last
  save on its way for that data has landed. `refresh` answers with the new load.
  A direct `setQueryData` or `setQueriesData` elsewhere in `src/` is a lint error.
- **No data.** The payload is only `{ at, areas, origin? }`, area names and a
  random tab id, never record ids or fields: every
  active staff session hears the channel, whatever its role. Browsers read records only
  through the Worker API, which applies the reader's role and assignment scope.
- **Client.** `src/app/liveUpdates.ts` holds one subscription and at most one timer
  for the whole app (reference-counted; AuthGate mounts it while someone is signed
  in). A ping (bursts within 500 ms count once, with their areas combined)
  invalidates the cached queries those areas cover and refetches the ones a mounted
  screen uses. `src/app/queryAreas.ts` maps each query key's first segment to the
  areas it shows; a key it doesn't list, a ping without areas (an older Worker
  during a deploy) and a `settings` ping refetch everything. Until Realtime
  confirms the subscription, and whenever it drops, visible pages poll every 30 s
  instead (`POLL_FALLBACK_MS`); reconnecting refetches everything once for pings
  lost meanwhile, and a connection that keeps dropping and returning does so at
  most once per 30 s (`RECONNECT_GAP_MS`; reconnects meanwhile wait for its end
  and then refresh once). While the tab is hidden nothing is fetched or polled; the areas
  missed meanwhile (or everything, with no Realtime) refetch once when the tab is
  shown again. Cached data counts as fresh for 30 s (`staleTime`), so returning to
  a screen within 30 s makes no request unless a ping or a save covered it.
- **Loaded ahead.** An event's page and its Operations page load together
  (`src/features/events/loaded-event-pages.tsx`, [Core records](features/core-records.md)).
  Hooks under `BackgroundData` (`src/app/background-data.ts`) load and follow data
  no page on screen has asked for: it runs no loading bar and never holds back a
  page change. `lazyPage(...).preload()` fetches a page's code ahead, and a page
  whose code is there draws at once.
- **Access changes.** A `users` ping (or one without areas) re-reads
  `/api/auth/me`, and a `settings` ping (roles and permissions) re-reads the
  permissions matrix. A changed role or employment type refetches every cached
  query; a different user or sign-out clears the cache. What a screen keeps
  besides the cache (the last two proposals' PDFs) goes with it on both: it
  registers with `alsoClear` in `src/app/queryClient.ts`. `useResource`,
  `usePagedList` and `useWholeList` stop returning cached data once a refetch answers 403 or 404,
  so a record the reader lost stays hidden.
- **Consumers.** Every `useResource` / `usePagedList` / `useWholeList` screen takes part with no
  extra code. A new screen loads its data with
  `useResource` under a key that names it; it must not open its own Realtime
  channel or timer. Something outside the query cache that must react (e.g. a
  board's own "last updated" note) can listen with `onDataChanged`, which fires
  after each visible refresh. Data with its own expiry, such as signed attachment
  links, uses `useResource`'s `expiresAt` option instead: it renews once shortly
  before expiry, and a renewal that comes back already due (a wrong device
  clock) waits 10 s, then 20 s, 40 s and so on up to 5 minutes.
- **Quiet and rate-limited.** Every refetch carries its cause
  (`src/app/refetch-causes.ts`): the person's own (a reload, a search or
  filter, a save) or a background one (a ping, a reconnect, the fallback
  timer, a renewal, the page shown again). Background refetches show nothing on
  screen and keep the data when they fail, and the same query refetches in the
  background at most once every 10 s (`BACKGROUND_FLOOR_MS`): a later request
  waits for its turn and then runs once. The tab's own save is never held back.
  Requests that change nothing anyone else sees send no ping (`NO_PING` in
  `worker/realtime.ts`: tracker sessions, a person's Dashboard arrangement,
  an import's dry run, previews and the document editors' locks).
- **Refetch log.** A diagnostic, off by default, lists each refetch with its
  time, cause and request (path and parameter names, never values or record
  content) in the browser console. In a browser's DevTools console:
  `localStorage.setItem("flowbase.refetchLog", "on")`, then reload the page;
  every refetch prints a `[refetch]` line, and `flowbaseRefetches()` shows the
  last 50 on the current screen as a table. A request that refetches more than
  5 times in 30 s without the person acting logs one warning, to the console and
  to error tracking. `localStorage.removeItem("flowbase.refetchLog")` and a
  reload turn it off.

## Request pipeline and isolate caches

- **One database client per request.** The first `/api/*` middleware
  (`worker/app.ts`) creates a lazy request client (`worker/db/request.ts`,
  `c.var.db`) on first use and closes it after the response (`waitUntil`; awaited
  in tests). Sign-in (`resolveUser`), the policy reload and route handlers
  (`recordRunner`/`runDb`) share it; transactions still use `db.transaction`.
  Cron, jobs and tests call `withDb` directly.
- **Work after the response.** The BEO sync (`worker/beo-sync.ts`,
  which assembles the event's BEO and logs what changed) and the production-scan
  enqueue run after a write answers, through `afterResponseDb` (`worker/hono.ts`)
  on a fresh client under `waitUntil`, since the request client closes with the
  response. A BEO that changed sends an `events` ping, so open BEO screens
  refetch within a second or two (or at the 30 s poll without Realtime). Without
  an execution context (tests) the work is awaited on the request client.
- **Smart Placement.** `wrangler.jsonc` sets `placement.mode: smart`,
  so Cloudflare may run the Worker near the database rather than near the
  browser. With `run_worker_first`, asset requests go through the placed Worker
  too, which can add a little latency to the first page load.
- **Plain sign-in lookup.** An active account already linked to the token's `sub`
  costs one plain select. Only first sign-in, invitation activation and identity
  mismatches take the locked transaction.
- **Isolate caches.** The roles and permissions matrix (`POLICY_TTL_MS`) and the
  business settings and lists served by `GET /api/settings` (`SETTINGS_TTL_MS`)
  are cached per Worker isolate for 60 seconds, wherever Hyperdrive is bound. A
  save replaces the copy in the isolate that saved it, so the Admin sees the change at
  once; **other isolates can show an Admin's change up to 60 seconds late.** A
  failed matrix reload uses a copy up to 5 minutes old, else answers 503; each
  request and job binds its own matrix ([Roles and permissions](features/roles-and-permissions.md)). Reads
  inside a write transaction and the cron always read the database.
- **Usage counts.** No request or query writes a counter row. With the
  `CF_ANALYTICS_TOKEN` Worker secret, the hourly cron stores today's Worker
  requests and Hyperdrive queries from Cloudflare's GraphQL Analytics API. Without
  it, each isolate counts in memory and writes all metrics in one upsert at most
  once a minute and at the end of each cron run; counts in an evicted isolate are
  lost, so Company Settings › usage marks the figure as an estimate.
