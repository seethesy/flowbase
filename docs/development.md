# Development

`drizzle/meta` keeps only its newest snapshot. `npm run db:generate` prunes older snapshots after Drizzle writes a migration; the SQL migrations and journal remain complete. `npm run db:check` still checks migration drift. Generated snapshots, the lockfile and generated live-edit keys are marked as generated in GitHub. Open them by path when needed.

## CI and testing

GitHub Actions (`.github/workflows/ci.yml`) is the execution authority. Before every push, agents run `npm run verify` (CI's `static` and `unit` checks for the branch's diff), as the [agent workflow](agents-workflow.md) §4.5 says. Agents never run Playwright locally; CI runs the specs. Developers can still run them by hand: [Local Playwright](#local-playwright). The full suite and the DB tests stay in CI. Every PR push runs lint, app and Worker typechecks, migration drift checks and build, plus the tests that cover its changes; the full suite (frontend Vitest, Node Worker tests, Postgres integration tests, and desktop Playwright against the actual Worker) runs on every push to `main`, and production deploys only after it passes. PRs changing only Markdown or docs run no tests.

**How much runs.** The `changes` job (`scripts/select-tests.mjs`) picks a tier and writes it, with the files and specs it chose, to its job summary:

| Tier | When | Vitest unit + Worker | DB | Playwright |
|---|---|---|---|---|
| `affected` | a PR push (draft or ready) | `vitest related` on the changed files, plus changed tests, tests that name a changed file, and tests that scan the source tree; all of it when shared config changed | related tests in one job, none for a screen-only change; all of it on two jobs for `drizzle/`, `worker/db/` or shared config | smoke + changed areas; all for a shared foundation or an unmapped file |
| `merge-sync` | a push whose new commits are all merges, on a head that passed `ci-ok` | related to the files changed by hand in the merge (combined diff) | none | smoke specs, one shard |
| `full` | a push to `main`, a manual run | all | all, two jobs | all, eight shards |

`static` runs in every tier. `vitest related` follows imports, so tests that read a file as text or scan folders are added by name or by their scan (`relatedTests`). To run the full suite on a branch before merging, start the workflow manually on it (Actions → Platform quality → Run workflow).

The workflow is split into parallel jobs, so a PR takes about as long as its slowest job:

| Job | Runs | Postgres |
|---|---|---|
| `changes` | the tier, each suite's mode and the specs per shard (`scripts/select-tests.mjs`, `scripts/select-e2e.mjs`); its output gates `unit`, `db` and `e2e` | no |
| `static` | `lint`, docs links and code paths (`scripts/check-doc-links.mjs`), the repository index (`scripts/repo-map.mjs --check`, see [REPO_MAP.md](../REPO_MAP.md#tooling-and-validation)), no FLOW issue keys outside the allowed paths (`scripts/check-tracking-keys.mjs`), on a PR the changelog entry check (`scripts/check-changelog.mjs`), the production dependency audit (`scripts/check-audit.mjs`), `db:check` (migration drift, no database needed), `build` (type-checks app and Worker, then bundles), chunk budget; each step runs even when an earlier one failed | no |
| `unit` | `npm test`, `npm run test:worker`, or `vitest related` for both configs; Worker Vitest runs even when frontend Vitest failed | no |
| `db (1..2)` | full: about half of the DB test time each (`scripts/db-shards.mjs`), twice (second shuffled); `db (2)` then runs `db:seed`. Affected (a `shared/`, `drizzle/` or `worker/db/` change counts as full): one job, related DB tests, twice. Files run four at a time, each worker on its own database copy | one per job, in memory, durability off |
| `spa` | `vite build` once per run, uploaded as the `spa-dist` artifact for the e2e shards; starts with `changes` | no |
| `e2e (1..8)` | `npm run test:e2e:ci -- <this shard's spec files>` in the Playwright container image, on the `spa` job's `dist/` | one per shard, reached as host `postgres` |
| `ci-ok` | passes only if every job above succeeded or was skipped | no |
| `deploy-dev` | `main` only, after a green `ci-ok`: dev migrations, `wrangler deploy --env dev`, dev health check ([Deploy](#deploy)) | no |
| `main-red` | `main` only, after a red `ci-ok` or a failed `deploy-dev`: opens or comments on the issue "CI: the full suite is failing on main" | no |

`ci-ok` is the single required status check in branch protection, so adding or removing shards does not change required checks. The DB tests run on two jobs: `scripts/db-shards.mjs` assigns whole files from `tests/db/**/*.test.ts` to the jobs by their recorded seconds in `tests/db/timings.json` (splitter), so every file runs in exactly one job and a new file, weighted at the median until timed, needs no workflow edit; the shuffled second pass runs the same files. `node scripts/db-shards.mjs` prints the predicted split; refresh `tests/db/timings.json` from a CI run's Vitest per-file times when the two jobs drift apart. To run one half locally: `npm run test:db -- $(node scripts/db-shards.mjs --shard 1)`. Each e2e shard has its own database and `wrangler dev`, so the one-database / one-Worker setup below holds inside a shard. Failure traces upload as `browser-failure-artifacts-N` for the failing shard. In CI, Playwright retries a failed test once and stops a shard after 10 failing tests, so one run reports nearly everything a PR broke while a systemic failure still ends inside the job timeout. A test that failed and then passed on its retry keeps the run green but is listed as flaky in the shard's job summary (`tests/e2e/timing-reporter.ts`). In the `db` jobs the shuffled pass and the seed check run even when the first pass failed. Every shard, passing or failing, also uploads `e2e-timings-<run>-<attempt>-N`: one record of how long each spec file and test took, written by `tests/e2e/timing-reporter.ts`. `node scripts/e2e-timings.mjs summary [--full] <folders>` prints the median seconds and retry rate per spec file across downloaded runs; `--full` keeps only runs that covered every spec. The full suite runs on eight shards. Playwright's `--shard=k/N` splits by test count, which left one shard about 60% slower than another, so `scripts/e2e-shards.mjs` instead assigns whole spec files to shards by their recorded seconds in `tests/e2e/timings.json`; `node scripts/e2e-shards.mjs` prints the predicted minutes per shard. A PR's selection gets one shard per about three minutes of predicted time, from one to eight. To run one shard locally: `npm run test:e2e:ci -- $(node scripts/e2e-shards.mjs --shards 8 --shard 1)`.

After every full-suite run, `ci-ok` writes each shard's predicted and actual Playwright minutes to its job summary, names spec files that have no manifest entry yet (they are placed at the median weight; a new spec never needs a manifest entry to pass CI), and adds a warning annotation, without failing the run, when the slowest shard of a passing run took more than 1.25 times the fastest. Refresh the manifest when that warning appears, after a batch that adds or reworks many specs, or about monthly: run `node scripts/e2e-timings.mjs refresh` with `gh` signed in. It downloads the `e2e-timings-*` artifacts of the five most recent complete full-suite runs (`--runs N` to change), writes `tests/e2e/timings.json` from their median seconds per spec, prints the predicted eight-shard split, and says so when nothing changed. It runs locally and starts no CI run; commit the manifest in its own PR or with the batch that needed it.

The `mobile` Playwright project (iPhone 13 on Chromium) is not run in CI for now: CI runs `npm run test:e2e:ci`, which is only `desktop` and `webkit-offline`; `npm run test:e2e` still runs every project. Phone-width coverage stays in CI where specs set their own 390×844 viewport under `desktop` (`counts`, `closeout`, `beo-print`, `beo-sections`); the `isMobile` paths in `live-edit` and `calendar` (the nav drawer) are no longer exercised in CI. When a change touches the mobile nav drawer, the `AppShell` responsive layout or phone-only screens, run `npx playwright test --project=mobile` locally. Superseded runs on the same PR are cancelled; runs on `main` are not, so each merge gets its full run. The e2e shards run in the official `mcr.microsoft.com/playwright` image, whose Chromium, WebKit and system packages need no install step. Its tag must equal the exact `@playwright/test` version in `package.json` and `package-lock.json`: `tests/core/playwright-image.test.ts` fails when they drift, and the shard's first step (`scripts/check-playwright-image.mjs`) fails with the tag to use. To upgrade Playwright, change the pin and the image tag in the same PR. `node_modules` is restored from a cache keyed on the lockfile and Node version (`npm ci` runs only on a miss) in `spa` and `e2e`; the other jobs use the npm download cache. No workflow holds production credentials; the only secrets are the `dev` environment's, used by `deploy-dev` alone.

Postgres 17 runs as a disposable service with public CI-only credentials. In the `db` jobs its data directory is in memory and `fsync`, `synchronous_commit` and `full_page_writes` are off: nothing outlives the job, and these settings change no query result. The DB test files run in parallel, `DB_TEST_WORKERS` at a time (CI: 4; locally: up to 4, one CPU left for Postgres; `DB_TEST_WORKERS=1` restores one file at a time on `DATABASE_URL`'s own database). After migrating and seeding `DATABASE_URL`'s database, `tests/db/global-setup.ts` copies it to `<name>_w1` .. `<name>_wN` with `CREATE DATABASE ... TEMPLATE`, replacing copies from an earlier run, and `tests/db/worker-database.ts` points each worker's files at its own copy, so files on different workers never share rows. The `DATABASE_URL` role needs `CREATEDB` for this (the CI role is a superuser). Output from passing DB tests is hidden (`silent: "passed-only"`); a failing test still prints its logs. `DATABASE_URL` points only to that service. `worker/db/schema/` (one file per area, re-exported by `worker/db/schema/index.ts`) and the Drizzle migrations in `drizzle/` define the application schema. Before each `npm run test:db` run, `tests/db/global-setup.ts` drops and re-creates the `public` and `drizzle` schemas and applies the committed migrations once, so the suite passes again on the same database and in any file order; it refuses to run unless `DATABASE_URL` points at localhost or the CI service. A test file that clears migration-seeded rows (the default inventory locations) restores them when it finishes. CI runs the suite twice, the second time in shuffled file order. The DB suite applies committed migrations, checks the base column conventions and soft delete on the real tables, tests a separate CI fixture for reads/writes/rollback, and checks `pg_class.relrowsecurity` and browser-facing policies for all application tables. The drift check runs Drizzle generation and rejects both modified and newly generated migration files. CI does not contact Hyperdrive or any deployed database; that path is covered by the manual live check in [Database](#database).

The DB setup also runs the development seed. Browser tests re-create, migrate and seed the same disposable database before starting their scenarios. They share **one local `wrangler dev` process**, using `tests/e2e/wrangler.jsonc` and the separate `tests/e2e/worker.ts` entry point. That entry point alone trusts a public test signing key; the normal auth resolver still loads each seeded identity from the real allowlist, and all policies, routes and Postgres operations run normally. The production entry point never imports the test verifier. No production credentials, Google login or Supabase Auth service is needed in CI.

Browser tests run serially and reset data between scenarios, without repeating migrations or restarting the Worker. Existing create/edit, transfer, count, lead conversion, search and tracking scenarios use database fixtures instead of an in-memory API. `real-stack.spec.ts` covers all seven modules as Admin and a restricted Salesperson in the desktop project (and in mobile when that project is run locally). The contract fixture forwards actual Worker responses after parsing them with shared Zod schemas; unknown or malformed response contracts fail the test. This avoids waiting on browser response bodies during page unload. CI stops after three failing tests to bound repeated failures. Only unavailable external OAuth, invitation delivery, storage transport and explicit failure states are mocked; retained Flowbase mock responses are schema-validated. `event-time-contract.spec.ts` compares New York fixture timestamps with the actual event route in summer, winter, overnight across both DST transitions, and for skipped spring-forward times.

Commands used by CI:

```sh
npm run lint
npm run build            # includes both type-checks
npm test
npm run test:worker
npm run db:check
npm run test:db
npm run test:e2e:ci -- <spec files of shard N>   # from scripts/select-e2e.mjs
```

`npm run typecheck` and `npm run typecheck:worker` remain for local use.

**Pinned actions and Dependabot.** Every `uses:` in `.github/workflows/ci.yml` and `ops-templates/*.yml` names a full 40-character commit SHA, with its version as a comment (`actions/checkout@<sha> # v4.4.0`), so a moved or compromised tag can't change what runs in CI or in the ops workflows that hold production secrets. Never pin by tag (`@v4`). `.github/dependabot.yml` opens weekly update PRs: npm minor and patch updates grouped into one PR, each npm major update on its own, and all GitHub Actions updates grouped, with a small open-PR limit so CI isn't flooded. Dependabot keeps the SHA pins and their version comments current. Review a Dependabot PR like any other: read the release notes it links, let CI run, and squash merge it yourself. For an Actions update, also copy the new pins into the workflows of the `flowbase-ops` repo that came from `ops-templates/`.

**Dependency audit.** The `static` job runs `node scripts/check-audit.mjs`, which runs `npm audit --omit=dev` and fails on any high or critical advisory in a production dependency that isn't on the allowlist, `scripts/audit-allowlist.json`. Fix an advisory by upgrading the package, or with an entry under `overrides` in `package.json` when its parent hasn't released a fix. Allowlist it only when it can't be fixed yet and doesn't apply to Flowbase: an entry names the advisory `id` (GHSA), the `package`, its dependency `path`, the `reason` it doesn't apply, and a `review` date (YYYY-MM-DD). After the review date the entry stops counting and CI fails until someone reviews it again. The script prints a notice for an entry that no longer matches any advisory; remove it. To check locally: `node scripts/check-audit.mjs`.

Manual workflow verification: push two commits to a PR while the first run is active and confirm cancellation; check the `node_modules` cache hits in `spa` and `e2e` on a subsequent run; open a Markdown-only PR and confirm the `e2e` shards are skipped and `ci-ok` passes. Flowbase is public, so its Actions runs on standard runners use no billed minutes; the account's 2,000 monthly free minutes apply to the private `flowbase-ops` repo and its schedules. Cloud setup and production deploy verification remain developer tasks.

## Local Playwright

For developers only; agents leave Playwright to CI (agent workflow §3). `npm run verify:e2e` (`scripts/verify-e2e.mjs`) runs Playwright's `desktop` project on the specs CI's affected tier would select for the branch: the smoke specs plus the specs of each area the branch changes (`scripts/select-e2e.mjs`, `tests/e2e/areas.json`). It prints the list first; `-- --list` prints only the list. When CI would run every spec (a shared foundation or a file in no area changed), it runs the smoke specs and the areas it can map and says that CI covers the rest. `offline.spec.ts` (`webkit-offline`) stays CI-only. It runs `vite build` only when `dist/` is older than the source. It records a pass for the commit under `.git/flowbase-verify/`; `-- --force` runs it again.

It needs a Postgres it may wipe at `DATABASE_URL` (localhost only, like the DB tests). Without one it stops and says how to start it.

**Cloud containers.** No setup: when `DATABASE_URL` is unset, the command starts the container's Postgres and creates the CI role and database (`postgres://flowbase:flowbase@localhost:5432/flowbase_ci`). The container's Chromium is an older build than the one Playwright downloads, and downloads are blocked there, so the command passes it to `playwright.config.ts` as `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

**Mac (Homebrew `postgresql@17`, matching CI).** Once:

```sh
brew install postgresql@17
brew services start postgresql@17
# postgresql@17 is keg-only: put its commands on PATH
echo 'export PATH="$(brew --prefix postgresql@17)/bin:$PATH"' >> ~/.zshrc
echo 'export DATABASE_URL=postgres://flowbase:flowbase@localhost:5432/flowbase_ci' >> ~/.zshrc
source ~/.zshrc
createuser --superuser flowbase
psql -d postgres -c "alter role flowbase with password 'flowbase'"
createdb -O flowbase flowbase_ci
npx playwright install chromium
npm run verify:e2e
```

After a restart, `brew services start postgresql@17` again if it is not set to start at login (`brew services list` shows it). The same database serves `npm run test:db` when you need it.

## Tokmizer

[Tokmizer](https://tokmizer.com/) shortens command output (test runs, builds, `git log`) before it reaches an agent; agents follow the rule in the [agent workflow](agents-workflow.md) §1.

- **Version:** pinned to **1.2.8** everywhere. No setting or install command here resolves to the latest release, so a new Tokmizer release never runs in a session until it has been reviewed.
- **Claude Code, local:** `.claude/settings.json` turns it on for this repo from an inline `tokmizer` marketplace that names the npm package `@tokmizer/plugin` at exactly `1.2.8`. (The `norwelltw/Tokmizer` GitHub marketplace is not used: even pinned to a commit, its entry installs the npm package's latest release.) Trust the folder and accept the plugin install once.
- **Claude Code, cloud:** the cloud environment's setup script installs it as `tokmizer@tokmizer-local` from a local marketplace, because GitHub's marketplace is unreachable from cloud sessions. Its install line names the same version: `npm install -g @tokmizer/plugin@1.2.8`. `tkr --version` in a fresh cloud session prints `1.2.8`.
- **Codex:** one-time setup per machine: `npm install -g @tokmizer/plugin@1.2.8 && tkr setup-codex && tkr telemetry off`, then approve the hook in `/hooks` and restart Codex.
- **Usage stats** are never sent from this repo. Tokmizer has no repo-level switch for stats alone, so the settings set `TOKMIZER_NETWORK=0` for Claude Code (no network at all, built-in rules only). On a machine where `tkr telemetry off` has been run, a developer may set `TOKMIZER_NETWORK` to `1` in `.claude/settings.local.json` to get rule updates. Savings stay on the machine; `tkr gain` shows them.

**Updating Tokmizer.** Read the new release's changes (the `norwelltw/Tokmizer` release notes and the diff since `1.2.8`). If nothing in it is a concern, bump the version in one PR: `.claude/settings.json` (the plugin entry's `version` and its npm `version`) and every command in this section. After that PR merges, the developer updates the install line in the cloud environment's setup script to the same version, and each machine re-runs its install command.

## Design tokens

App-wide visual defaults live as CSS custom properties in `src/styles/tokens.css`; shared components and new or touched CSS use them instead of raw values.

- **Cards** (`.panel` from `Section`, `.kpi-card`): `--surface` with `--hairline` (1 px `--border`), `--radius` (10 px) and `--shadow-card`. A card title has a thin `--title-rule` line under it.
- **Buttons** (`src/components/ui/button.tsx`): the default variant is a card's main action, filled `--primary` green with `--shadow-button`; `outline` is secondary; `destructive`/`destructive-outline`/`destructive-ghost` stay red #a91e34 for delete only. Button rows (`.page-actions`, `.form-actions`, `.panel-actions`, card heading actions) keep 8 px between buttons.
- **Tables** (every table): `--table-head-bg` header row with 11 px text, 12 px cells, a `--table-divider` line under each row, `--table-row-hover`; numeric columns are right-aligned (`meta.numeric`, a number edit, or a number as the first value).
- **Spacing**: `--space-1..6` = 4, 8, 12, 16, 24, 32 px; `--gap-control` (8 px, an icon or check and its label) and `--gap-items` (12 px, items in a row).
- **Colours**: every colour the app draws is a token in `tokens.css`, named for what it is for (`--surface`, `--on-fill` for text on a solid fill, `--tone-warning-bg`, `--calendar-shift-border`, …). `npm run lint` fails on a hex, `rgb()`/`hsl()` or named colour anywhere else in `src/**/*.css` (`flowbase-colors/no-raw-color`, `scripts/eslint-colors.mjs`) and on a colour literal in a component's inline `style` (`flowbase-colors/no-inline-color`). Allowed: `tokens.css`, the document renderers (`src/features/documents/render/`), the BEO PDF host (`src/features/beo/beo-download.tsx`), and `@media print` / `@page` rules. Printouts, PDFs and document pages use the `--paper*` tokens. Reuse a token only when its meaning matches; otherwise add a purpose-named one.
- **Dark mode**: `tokens.css` holds each colour token's Light value (`:root, .theme-light`) and its Dark value (`:root[data-theme="dark"]`, screen only, so printing stays light). A new colour token needs both. Paper tokens, the colour picker's spectrum and chrome that is already dark (sidebar, toasts) keep one value. Text and fills that share a colour in Light have separate tokens so both read in Dark: `--primary-text` and `--editor-text` for text, `--danger-fill` and `--warning-fill` for solid fills under white words. Anything that must look like paper in both modes (printouts, PDFs drawn from the page, client previews, the template builder's pages) carries the `theme-light` class, which brings back the Light values inside it. `tests/core/dark-contrast.test.ts` checks every Dark text and status colour at 4.5:1 on the page, cards and its own fill. Colours an Admin picks in the live editor get a Dark twin from `styleVars` (`shared/dark-colors.ts`: same hue, pale fills turn dark, words take whichever of light or dark reads); `globals.css` swaps the twins in while Dark is on. Third-party colours (FullCalendar's variables, Recharts' axes) are set for Dark beside their other styles.
- **Layers**: every `z-index` in `src/**/*.css` is a `--z-*` token (`tests/core/design-tokens.test.ts` fails on a raw number). Lowest to highest: in-page `--z-page*` (sticky cells, guides, tags, in-card menus), `--z-sticky*` (sidebar), `--z-lifted`, the live editor `--z-dock*`, `--z-popover`, `--z-dialog` / `--z-dialog-panel` (above the dock and floating panels), `--z-menu` (portaled select lists and the wording editor, which open from inside dialogs) and `--z-toast`. Add a token there rather than a number.
- **Saved Admin styles win**: a block's saved fill, border, corners and shadow (live edit) sit on its wrapper and override these defaults; a saved shadow, None included, removes the default card shadow.

## Demo limitations

The Proposals navigation opens the real sales tracker; proposal creation and stage changes remain on the event hub. The header has no demo quick-create control; real modules provide their own create forms. Purchasing and Help remain placeholders. Clients, venues, events, leads, inventory, global search, time tracking, attachments, jobs and ingestion use real APIs; records persist in Postgres and attachment content uses Supabase Storage. Google-only, invite-only authentication is configured per environment (see [Sign-in setup](sign-in-setup.md)); File storage uses each environment's Supabase Storage `files` bucket (production and dev, ADR-28); CI and local runs without its secrets answer 503 for file routes. The deployable unit is the Worker and its static SPA assets. No secrets or real client data are stored in the repository. This prototype targets WCAG 2.2 AA, but does not claim an independent accessibility audit.

## Database

Supabase Free Postgres (`flowbase-prod` `lfsznrmrzxiohzydetbd`, `flowbase-dev` `qlnjdckcrawrcgcoecpl`), reached from the Worker through Hyperdrive with caching disabled. The browser never queries the database. Schema and migrations are Drizzle only: `worker/db/schema/` defines tables (one file per area, re-exported by `worker/db/schema/index.ts`) and `drizzle/` holds the generated SQL and snapshots. Never edit generated migrations by hand, and never change the database any other way.

**Development seed:** after migrations, set `DATABASE_URL` to the known `flowbase-dev` direct/session-pooler URL or local/CI Postgres and run `npm run db:seed`. The guard rejects the production project, unknown remote destinations and `NODE_ENV=production` before connecting. Stable IDs, a transaction and an advisory lock make repeats safe and preserve development edits. The seed maps the prototype's 35 clients, 45 contacts, 50 inventory items and 10 events to real tables, with every lifecycle stage, opening stock in Warehouse, Jamie's - Garage, Cozy Cafe and Vendor (supplies in Warehouse, ingredients in the Fridge), a sample lead, and 14 users covering every role and both employment types. Opening ledger entries and stock balances are inserted together; rental quantities are distributed across locations without multiplying the prototype total. Proposals and purchase orders remain the existing prototype fixtures until their durable tables are implemented; the vendor directory starts empty. Later modules extend `worker/db/seed.ts` with their own stable ID group. Seed identities use fictional `.example` addresses and cannot be used for real Google sign-in.

**Connection string type: direct connection.** Both Hyperdrive configs use Supabase's direct connection string (`db.<project-ref>.supabase.co:5432`), which Hyperdrive reaches over IPv6. The session pooler is not needed and the paid IPv4 add-on is never used. Confirm it with the live check below. If that check fails to connect, recreate the Hyperdrive config with the session pooler string (`--caching-disabled`), then update this paragraph. Your own laptop may lack IPv6: for `db:migrate` only, use the dev project's session pooler string as `DATABASE_URL`.

**Conventions** (`worker/db/conventions.ts`; CI tests enforce them):

- UUID primary keys generated by the database (`gen_random_uuid()`).
- `created_at`, `updated_at` (set on every Drizzle update), `created_by`, `updated_by`. The two `*_by` columns are nullable and have no foreign key until the users table exists.
- Soft delete through `archived_at`; list queries exclude archived rows.
- Money as integer cents (`moneyCents`), all times as `timestamptz` (`timestamptz`).
- RLS on every table with no browser-facing policies.
- A CHECK constraint on every enum-like text column (`oneOf(name, column, values)` with the column's `enum` list), and `inventory_stock.quantity >= 0`. A unique violation answers `409 ALREADY_EXISTS` and a CHECK violation `400 INVALID_VALUE` (`onError` in `worker/app.ts`).

**Adding a table:** spread `...baseColumns()` into `pgTable(...)`, end it with `.enableRLS()`, run `npm run db:generate`, and commit the SQL and snapshot together with the schema change. CI rejects a schema without a matching migration, and any table in `public` without RLS.

**Hand-written SQL** (data fixes, seed rows, triggers) goes in its own migration created with `npx drizzle-kit generate --custom --name=<name>`, never appended to a generated file (`0010_stock_ledger.sql` predates this rule).

**Migration order:** Drizzle skips a migration whose journal `when` is not later than the last one applied, so `npm run db:check` fails when a migration added on your branch is not newer than the last one on `main` (`scripts/check-migration-order.mjs`). If it fails, merge `main`, delete your migration and its snapshot, remove its journal entry, and run `npm run db:generate` again.

**Using it in the Worker:** `withDb(env, (db) => ...)` in `worker/db/client.ts` opens a request-local postgres.js client from the `HYPERDRIVE` binding (`max: 5`, `fetch_types: false`, prepared statements on), runs the callback with a typed Drizzle `db`, and always closes the client. Without the binding it throws `DatabaseNotConfiguredError`; `/api/health` keeps reporting `not_configured`.

**Environments** (`wrangler.jsonc`). There is deliberately no top-level Hyperdrive binding, so plain `wrangler dev` and CI run without a database. `--env dev` binds the dev Hyperdrive config and enables `/api/dev/db-check`; `--env production` binds the production config and is what [Deploy](#deploy) ships. There is no preview environment. Outside the dev environment `/api/dev/*` answers 404.

**Migrate the dev database:**

```sh
DATABASE_URL="<dev connection string>" npm run db:migrate
```

**Live check through Hyperdrive (manual, dev only).** CI cannot reach Hyperdrive, so run this once after migrating. It writes to the dev database.

```sh
npx wrangler dev --remote --env dev
curl -X POST http://localhost:8787/api/dev/db-check -d '{"note":"hello"}'
curl http://localhost:8787/api/dev/db-check
curl http://localhost:8787/api/health
```

The POST returns `201` with the new row, the GET lists it, and health reports `database: "reachable"`. Local mode (without `--remote`) skips Hyperdrive and needs `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE`; see `.env.example`.

**Backups.** Production is dumped nightly from the private ops repo to the Supabase Storage `backups` bucket, with an encrypted off-site copy (ADR-28). Setup, contents and the restore procedure: [docs/restore.md](restore.md).

## Deploy

Three places run Flowbase code: CI on every PR and merge, the **dev site** after every green `main`, and **production** only when someone runs a Release.

| | Dev site | Production |
| --- | --- | --- |
| Worker | `flowbase-dev` (`wrangler.jsonc` `env.dev`) | `flowbase` (`env.production`) |
| Address | `https://dev.acecrm.cloud` | `https://acecrm.cloud` (see [Custom domain](#custom-domain)) |
| Database, storage | flowbase-dev (dev Hyperdrive, dev Storage) | flowbase-prod |
| Updated | by CI's `deploy-dev` job after every green full run on `main` | by Workers Builds when the Release workflow moves the `production` branch |
| Secrets | dev-only Worker secrets | production Worker secrets |

The dev site shows a thin "Dev site, test data only" bar (the `DEV_SITE` var, read through `/api/auth/config`); production never does. Both show their version in Settings › System health and at the foot of Help & resources.

**Dev site (every green `main`).** After `ci-ok` passes on a push to `main`, `deploy-dev` (`.github/workflows/ci.yml`) takes the run's built SPA, applies committed migrations to the dev database (`npm run deploy:migrate` with `DATABASE_URL` = `DEV_DATABASE_URL`), runs `wrangler deploy --env dev`, then `scripts/check-health.mjs` against `https://dev.acecrm.cloud`. A failure opens or comments on the `main-red` issue. Its three secrets, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and `DEV_DATABASE_URL` (the flowbase-dev session pooler string), belong to the GitHub environment `dev` (Settings › Environments › dev, deployment branches: `main` only), so no PR branch can read them; until they are set the job says "not set up yet" and passes. The token can edit Workers in the account, so it lives only there. The dev Worker's own secrets (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY` and any others production has that the dev site needs) are set with `npx wrangler secret put <NAME> --env dev`, always with flowbase-dev values; `APP_URL` is a var in `wrangler.jsonc`, not a secret. Supabase flowbase-dev › Authentication › URL Configuration needs `https://dev.acecrm.cloud` as Site URL and `https://dev.acecrm.cloud/**` as a redirect URL. The one-time setup is a manual task for the developer.

**Release (production).** Production moves only when someone runs **GitHub › Actions › Release › Run workflow** on `main` and picks which number goes up: `patch` (only fixes), `minor` (new or improved things) or `major`. `.github/workflows/release.yml`:

1. Refuses, changing nothing, when `changelog/unreleased/` has no entries ("Nothing to release").
2. Refuses unless `main`'s latest commit passed its full CI run (red, still running or no run yet each say so).
3. Runs `scripts/release.mjs`: bumps `package.json` and `package-lock.json` (`shared/version.ts` reads `package.json`), moves every unreleased entry under the new version with today's New York date in `shared/changelog.json`, and deletes the entry files.
4. Commits that as "Release vX.Y.Z" on a `release/vX.Y.Z` branch and starts CI's full suite on it (the `main` and `production` rulesets accept only commits that passed `ci-ok`), then waits for it, about 20 minutes. A red run releases nothing.
5. Fast-forwards `main` to the release commit, tags it `vX.Y.Z` and fast-forwards `production`, then deletes the release branch. If something merged into `main` meanwhile, the fast-forward fails and nothing is released: run Release again.

Workers Builds then deploys `production` as before (below). What's new in Help shows the new version's entries, and each person sees a one-time note about the update.

**Production deploy (every update of `production`).** Workers Builds installs dependencies from `package-lock.json`, then runs `npm run deploy`, which stops at the first failing step:

1. `npm run build`: type checks and builds the SPA into `dist/`.
2. `npm test` and `npm run test:worker`: the frontend and Worker unit tests. The database (`test:db`) and browser (`test:e2e`) suites run only in CI, so a PR still has to be green before it merges.
3. `npm run deploy:migrate`: refuses to run without `DATABASE_URL`, then applies committed Drizzle migrations to the production database with `drizzle-kit migrate`.
4. `wrangler deploy --env production`: uploads and activates the new Worker version.
5. `npm run deploy:verify` (`scripts/check-health.mjs`): calls `https://acecrm.cloud/api/health` and passes only when the body says `"database":"reachable"`. It retries 8 times, 5 seconds apart, while the new version activates. `HEALTH_URL`, `HEALTH_ATTEMPTS` and `HEALTH_RETRY_MS` override the defaults.

If the build, a test or a migration fails, nothing is deployed and the previous version keeps serving. **A failed health check is different: the new version is already live** but cannot reach its database (`unreachable`, `not_configured` or no answer), and the Workers Builds log shows "Deploy verification failed". Check the `HYPERDRIVE` binding and the production database, or roll back (below). Drizzle applies the pending migrations in one transaction, so a failing migration leaves the schema as it was. Migrations run before the new code goes live, so they must stay compatible with the version currently serving (add columns and tables first; remove them in a later release). The dev site runs each migration first, on every green `main`.

**No previews of the production Worker**. Worker secrets belong to the Worker, not to a version, so a preview version of `flowbase` would run unmerged code at a public URL with the production runtime secrets (`INGEST_TOKEN_LEADS`, `INGEST_TOKEN_THUMBTACK`, `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY`, `SENTRY_DSN`). Non-production branch builds are therefore off and there is no `deploy:preview` script. The dev site is the separate Worker that rule asks for: `flowbase-dev`, bound to the dev database with dev-only secrets, and only merged code reaches it. Check an unmerged branch with CI and `wrangler dev --remote --env dev` (see [Database](#database)).

**Workers Builds settings** (Worker `flowbase` → Settings → Build; developer-configured):

| Setting | Value |
| --- | --- |
| Production branch | `production` (only the Release workflow moves it) |
| Build command | *(empty; `npm run deploy` builds)* |
| Deploy command | `npm run deploy` |
| Non-production branch builds | disabled |

**Build variables** (names only; values live in Cloudflare, never in this repo):

- `DATABASE_URL`: production Postgres connection string used for migrations. Set it as a secret build variable on the Production settings only. Use the `flowbase-prod` session pooler string if the build environment cannot reach the direct connection over IPv6.
- `VITE_SENTRY_DSN`: public SPA Sentry DSN (optional; see [Observability](#observability)).
- `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`: provided by Workers Builds automatically.

Runtime secrets such as `SENTRY_DSN` are Worker secrets (`wrangler secret put SENTRY_DSN --env production`), not build variables.

**Rollback.** Roll back to the previous production deployment:

```sh
npx wrangler rollback --env production
```

To pick a specific version, list deployments with `npx wrangler deployments list --env production` and pass its version ID: `npx wrangler rollback <version-id> --env production`. Rollback does not undo migrations; fix forward with a new migration if the schema must change back.

**Manual verification.** Run a Release, then in the Cloudflare dashboard confirm the build log shows the build, the two test runs, migrate, deploy and the health check in that order, and that the new version is active. A failing step before `wrangler deploy` ends the build, so the active version in the dashboard stays the same.

### Custom domain

Production answers on three hosts: `acecrm.cloud` and `www.acecrm.cloud`, the two Worker custom domains in `wrangler.jsonc`, and the old `flowbase.sybertechlabs.workers.dev`, which stays on for good (`workers_dev: true`). The dev site has its own Worker and address, `dev.acecrm.cloud`, and no workers.dev address ([Deploy](#deploy)).

- **Where the app lives** is the host of the `APP_URL` Worker secret, the same address email links and the Google Calendar callback use. Page requests (anything but `/api/*`) on the other two hosts answer `301` to the same path and query there; the browser keeps the `#/…` part. With `APP_URL` unset or naming another host, nothing redirects. The cutover sets `APP_URL` to `https://acecrm.cloud`; putting the old address back undoes it without a deploy.
- **`/api/*` is never redirected** on any host: webhooks and the inquiry form POST there, and a 301 would turn a POST into a GET. Outside services can keep calling the old address.
- **Old offline copies.** A browser that used the old address has its service worker, which answers page loads from its cache. On a redirecting host `/sw.js` answers with a replacement worker that clears those caches and unregisters once the open app applies it like any new version (never over unsaved edits); the app's reload then reaches the Worker and lands on the new address.
- The rules live in `worker/canonical-host.ts`. The Worker runs first for every request except the hashed build files (`run_worker_first: ["/*", "!/assets/*"]`), so it also sets `Cache-Control: no-cache` on `/`, `/index.html`, `/sw.js` and other HTML itself, matching `public/_headers`.

Check after a deploy (PowerShell, any folder; `curl.exe`, not `curl`):

```powershell
curl.exe -s https://acecrm.cloud/api/health
curl.exe -sI https://flowbase.sybertechlabs.workers.dev/settings?x=1
```

The first prints `"database":"reachable"`. Once `APP_URL` is `https://acecrm.cloud`, the second starts with `HTTP/1.1 301` and has `location: https://acecrm.cloud/settings?x=1`.

## Observability

Worker API requests emit JSON logs and return `X-Request-ID`. All API errors use `{ error: { code, message, requestId } }`; unexpected failures return a generic message and send the exception to Sentry tagged with that same ID. The SPA displays request references on API failures. Set `SENTRY_DSN` as a Worker secret and `VITE_SENTRY_DSN` as a public SPA build variable to enable Sentry; without DSNs, reporting is disabled. `APP_VERSION` optionally overrides the Worker release; both targets otherwise use the package version. Browser errors are captured by Sentry's React integration and error boundary. Request/user objects are stripped from Sentry events, and tracing/replays are disabled. Cloudflare custom application logs are enabled in Wrangler; invocation logs are disabled, because they store the full request URL, including Thumbtack path tokens. The application request log masks ingestion path tokens. See [Cloudflare invocation logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#invocation-logs). Existing logs age out under Cloudflare retention; rotate the Thumbtack token during the hardening cutover. Use only the Sentry free plan; monitor its event quota and Cloudflare usage before go-live.

Health reports Worker liveness plus version and `database: reachable | unreachable | not_configured`. With an optional `HYPERDRIVE` binding it executes `select 1` using a request-local Postgres.js client, then closes it. A missing binding is reported as `not_configured`; it is never treated as a verified database connection. Hyperdrive binding IDs and the connection decision are in [Database](#database); live dev verification is a manual check there.

Manual telemetry check after developer setup: configure both DSNs, trigger a controlled Worker failure in a development environment, and confirm the event's request ID matches its response header and Cloudflare log. Trigger a browser render error and confirm the fallback and Sentry event. No failure-trigger route is shipped. Confirm both projects remain on free tiers and inspect quotas. CI verifies middleware, SDK wiring, and DB-probe states without contacting Sentry or production resources.


### Browser security and public intake

Every request passes through the Worker, including hashed assets, so pages and API responses receive enforced CSP, `nosniff`, strict-origin referrers and disabled camera/microphone/geolocation/payment permissions. Only the inquiry form (`/inquiry.html`, which static assets redirect to `/inquiry`) permits embedding; other pages use `frame-ancestors 'none'` and `X-Frame-Options: DENY`. HSTS applies only to `acecrm.cloud`, for one year without subdomains or preload. Page/service-worker revalidation and immutable hashed asset caching remain unchanged.

CSP allows the deployment's Supabase Auth/Realtime origin, signed storage origins and Sentry ingest origin from Worker bindings. The browser and Worker Sentry DSNs must use the same ingest origin. Scripts never allow eval or inline code; Tiptap, Excalidraw, FullCalendar and the live layout editor require inline styles. Excalidraw fonts ship from the installed package at `/excalidraw/fonts/`; PDF.js disables evaluation. Blob/data previews and the offline service worker remain supported. The shared Playwright fixture fails on CSP console violations, including popups.

Set `TURNSTILE_SECRET_KEY` as a Worker secret and `TURNSTILE_SITE_KEY` as a Worker variable (or secret). `GET /api/ingest/website/config` exposes only whether the check is enabled and its public site key, without caching. No rebuild is needed. Without the secret, intake and the form remain usable without Turnstile. With it, the form loads the Cloudflare widget and the Worker calls Siteverify before storing the inquiry; missing, invalid or unavailable verification fails closed with 400. Verification tokens are never stored. Use [Cloudflare's documented test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) in tests, never production secrets.

The per-sender cap is five stored inquiries per ten minutes; the source-wide cap of 100 is a backstop. A transaction-scoped advisory lock serializes website receipt counting, insertion and job creation across Worker isolates/connections. Check the sender cap before the global cap. The honeypot remains active.

`collector-runs` uses `INGEST_TOKEN_COLLECTOR` and `actions-usage` uses `INGEST_TOKEN_USAGE`. Each falls back to `INGEST_TOKEN_LEADS` only until its own secret is configured. Each Worker secret accepts comma-separated rotation values. The ops template and collector send separate credentials; install the updated template and coordinate the ops and Worker secrets during cutover.
