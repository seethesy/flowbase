# Development

`drizzle/meta` keeps only its newest snapshot. `npm run db:generate` prunes older snapshots after Drizzle writes a migration; the SQL migrations and journal remain complete. `npm run db:check` still checks migration drift. Generated snapshots, the lockfile and generated live-edit keys are marked as generated in GitHub. Open them by path when needed.

## CI and testing

GitHub Actions (`.github/workflows/ci.yml`) is the execution authority. Before every push, agents run `npm run verify` (CI's `static` and `unit` checks for the branch's diff), as the [agent workflow](agents-workflow.md) §4.5 says. Agents never run Playwright locally; CI runs the specs. Developers can still run them by hand: [Local Playwright](#local-playwright). The full suite and the DB tests stay in CI. Every PR push runs lint, app and Worker typechecks, migration drift checks and the build, plus every suite its changes can affect, each one whole: frontend Vitest, Node Worker tests, Postgres integration tests, and desktop Playwright against the actual Worker. A push to `main` runs every suite as well, unless a run that tested the same files in full has already passed ("Tested once" below), and production deploys only after `ci-ok` passes. PRs changing only Markdown or docs run no tests.

**How much runs.** A suite runs whole or not at all: no run picks tests out of a suite by the files that changed. The `changes` job (`scripts/select-tests.mjs`) picks a tier and writes it, with each suite's mode, to its job summary:

| Tier | When | Vitest unit + Worker | DB | Playwright |
|---|---|---|---|---|
| `affected` | a PR push (draft or ready) | all; none when no test can notice the change (`NO_TESTS`: Markdown, `docs/`, changelog entries) | all, two jobs; none for a `NO_TESTS` change or one to screens and browser tests alone (`DB_IRRELEVANT`: `src/`, `public/`, `index.html`, `tests/e2e/`) | all, 15 shards (14 beside a `lane`); none when no changed file can change what the browser shows (`BROWSER_IRRELEVANT` in `scripts/select-e2e.mjs`: docs, the tests of the other suites, skills, the checks' own scripts); the PR's own spec files in the `lane` as well |
| `merge-sync` | a push whose new commits are all merges, on a head that passed `ci-ok` | all when the merge changed a file by hand (combined diff) that a test can notice; else none | none | smoke specs, one shard |
| `full` | a manual run; a push to `main` whose files no run has passed in full | all | all, two jobs | all, 15 shards |
| `taken-over` | a push to `main` whose files already passed every suite in an earlier run | none | none | none |

`static` runs in every tier. A run that leaves a suite out is not taken over on `main`, which then runs every suite after the merge. To run every suite on a branch before merging, start the workflow manually on it (Actions → Platform quality → Run workflow). `npm run verify` is the author's quick check and not CI's: it still picks the Vitest tests related to the branch's diff (`scripts/verify.mjs`).

**Tested once.** A branch is up to date with `main` when it merges, so the commit the merge puts on `main` holds exactly the files the pull request's last run checked out. When that run tested every suite whole and passed, the push to `main` tests nothing again: its tier is `taken-over`, its `changes` summary links the run whose result it takes over, `static` still runs on the commit, and `ci-ok` passes with the suites skipped. The record is an artifact, `full-pass-<tree>`, which `ci-ok` uploads from a run that ran every suite itself and passed, and which GitHub keeps for three days; the name holds the tree, because the pull request's merge commit and the commit on `main` have different ids and the same tree. On a push to `main`, `changes` looks the record up (`scripts/ci-takeover.mjs`) and accepts the newest run for which GitHub's own data about the run, and not the record alone, says all of this:

- it checked out the same tree;
- it belongs to a branch of this repository and not to a fork, whose pull request can change the workflow and upload any artifact;
- it is a run of this workflow, and not the run that asks;
- it has `unit`, `db` and `e2e` jobs and none of them was skipped or cancelled, so a run that took a result over is never taken over itself;
- its `ci-ok` passed;
- it finished at most three days ago.

Anything else leaves `main` to run every suite: a branch that was behind `main`, a last run that left a suite out (docs only, screens only, tests only, merge only), a record that has expired, a lookup GitHub does not answer. A run started by hand never asks and always tests, so a Release's own run does too. To test a commit of `main` whose result was taken over, start the workflow on `main` by hand.

The workflow is split into parallel jobs, so a PR takes about as long as its slowest job:

| Job | Runs | Postgres |
|---|---|---|
| `changes` | on `main`, whether an earlier run already passed these files (`scripts/ci-takeover.mjs`); the tier, each suite's mode, the specs per shard and the lane's files (`scripts/select-tests.mjs`, `scripts/select-e2e.mjs`), and the browser jobs' container image (`scripts/playwright-image.mjs`); its output gates `unit`, `db`, `e2e` and `lane` | no |
| `static` | `lint`, docs links and code paths (`scripts/check-doc-links.mjs`), the repository index (`scripts/repo-map.mjs --check`, see [REPO_MAP.md](../REPO_MAP.md#tooling-and-validation)), the wording list (`scripts/live-edit-keys.mjs --check`, see [Live text editing](live-text-editing.md)), no FLOW issue keys outside the allowed paths (`scripts/check-tracking-keys.mjs`), no bare "Loading…" line or spinner outside document and print views and buttons (`scripts/check-loading-lines.mjs`), no files that import each other in a circle (`scripts/check-import-cycles.mjs`; in `worker/`, compared with `main`, no new link inside one), on a PR the changelog entry check (`scripts/check-changelog.mjs`), the production dependency audit (`scripts/check-audit.mjs`; fails only a PR that changes `package-lock.json`), `db:check` (the migration order compared with `main`, and migration drift; no database needed), the app and Worker type-checks (`typecheck`, `typecheck:worker`), and the chunk budget (`scripts/check-bundle-size.mjs`) on the `spa` job's `dist/`, which is why it starts after `spa`; each step runs even when an earlier one failed, and all but the chunk budget when the build failed | no |
| `unit` | `npm test` and `npm run test:worker`; Worker Vitest runs even when frontend Vitest failed | no |
| `db (1..2)` | about half of the DB test time each (`scripts/db-shards.mjs`), twice (second shuffled); `db (2)` then runs `db:seed`. Files run four at a time, each worker on its own database copy | one per job, in memory, durability off |
| `spa` | the run's one `vite build`, uploaded as the `spa-dist` artifact for the e2e shards and for `static`'s chunk budget; starts with `changes` | no |
| `e2e (1..15)`, 14 beside a `lane` | `npm run test:e2e:ci -- <this shard's spec files>` in the Playwright container image, on the `spa` job's `dist/` | one per shard, in memory, durability off, reached as host `postgres` |
| `lane` | a PR's own spec files, up to three times in a row and with no retry, with a shard's steps and setup | as a shard |
| `second-look` | a full run off a pull request in which `e2e` failed: decides whether the failed browser tests get a second look (`scripts/ci-result.mjs decide`) | no |
| `e2e-again` | the second look: only the spec files with a failed test, once more on a fresh machine, with a shard's steps and setup | as a shard |
| `ci-ok` | the run's result (`scripts/ci-result.mjs verdict`): passes if every job above succeeded or was skipped, or if only browser tests failed and each passed its second look. A run that tested every suite whole and passed then uploads its record, `full-pass-<tree>` ("Tested once" above) | no |
| `notice` | `main` and `release/v…` only, after `ci-ok`: keeps the notice about `main` and the issues of unsteady browser tests (`scripts/ci-notice.mjs`) | no |

`ci-ok` is the single required status check in branch protection, so adding or removing shards does not change required checks. The DB tests run on two jobs: `scripts/db-shards.mjs` assigns whole files from `tests/db/**/*.test.ts` to the jobs by their recorded seconds in `tests/db/timings.json` (splitter), so every file runs in exactly one job and a new file, weighted at the median until timed, needs no workflow edit; the shuffled second pass runs the same files. `node scripts/db-shards.mjs` prints the predicted split; refresh `tests/db/timings.json` from a CI run's Vitest per-file times when the two jobs drift apart. To run one half locally: `npm run test:db -- $(node scripts/db-shards.mjs --shard 1)`. Each e2e shard has its own database and `wrangler dev`, so the one-database / one-Worker setup below holds inside a shard. Failure traces upload as `browser-failure-artifacts-N` for the failing shard. In CI, Playwright retries a failed test once and stops a shard after 10 failing tests, so one run reports nearly everything a PR broke while a systemic failure still ends inside the job timeout. A test that failed and then passed on its retry keeps the run green but is listed as flaky in the shard's job summary (`tests/e2e/timing-reporter.ts`). In the `db` jobs the shuffled pass and the seed check run even when the first pass failed. Every shard, passing or failing, also uploads `e2e-timings-<run>-<attempt>-N`: one record of how the shard ended and how long each spec file and test took, written by `tests/e2e/timing-reporter.ts`. `node scripts/e2e-timings.mjs summary [--full] <folders>` prints the median seconds and retry rate per spec file across downloaded runs; `--full` keeps only runs that covered every spec. The full suite runs on 15 shards: GitHub runs 20 jobs of this account at a time, and a Release holds one of them while it waits for its own run. A PR run with a lane has 14 shards. `scripts/e2e-shards.mjs` assigns whole spec files to shards so that each shard gets about as many tests. A file weighs as much as the `test(` and `databaseTest(` calls in it, counted from the file itself, so every spec file is in exactly one shard, the same files always give the same shards, and a new spec file needs no other change. The few files that take far longer than their tests say stand in `SLOW_SPECS` there with the number of average tests they take as long as: when a shard nears its time limit, look there first. `node scripts/e2e-shards.mjs` prints the tests per shard. To run one shard locally: `npm run test:e2e:ci -- $(node scripts/e2e-shards.mjs --shards 15 --shard 1)`.

**Loading never changes data.** The DB suite records every statement each request sends (`tests/db/read-only-gets.setup.ts`, whatever app and database a test file builds). A test in which a `GET` writes fails and names the request and the table, also when the route swallowed the error or wrote after its answer. The few allowed writes, such as a person's first sign-in, stand in `tests/db/allowed-read-writes.ts` with the table, the kind of write, the path and the reason; a new one needs the developer's yes.

**Paged lists.** `keyset` (`worker/records/core/paging.ts`) reads one page in the list's own order, `pageRequest` and `sendPage` (`worker/hono.ts`) take the cursor in and send the page out, and `usePagedList` with `LoadMore` (`src/app/paging.tsx`) shows it. A screen that counts, filters or sorts every row in the browser uses `useWholeList` instead, which asks for the remaining pages by itself. A list whose rows carry signed file links passes `expiresAt` to `usePagedList`, which asks for its loaded pages again before the links end, and one that is a single record's (an album, a gallery) passes `ownRows`, so another list's rows never stand in while it loads. A request signs 300 file links at most (`MAX_SIGNED_LINKS` in `worker/attachments/link-count.ts`), and one that signs more is reported: a list with one link a row answers pages of 300 rows at most, one with three links a row pages of 100 (the `largest` of `keyset`). A reason in `tests/worker/read-routes/reasons.ts` is for a route that needs every row, not a way around paging a new list.

**A list asks the database a fixed number of times.** `tests/worker/read-routes/` calls every `GET` route of the app twice, with 20 and with 60 made-up rows in every table, and fails when more rows mean more statements. It needs no Postgres: `stand-in-db.ts` answers each query with rows made from its columns and conditions. A new route is covered as soon as the app has it. When one doesn't answer 200, give it what it needs in its area's file under `samples/` (a query string, a column's value, or the rows of a plain SQL statement); the few that can't answer in a test stand in `cannot-answer.ts` with the reason. A changed sample can hide what the test looks for, so a reviewer looks at it.

**A list answers one page.** The same test reads the text of every statement and fails when a route reads a growing table from start to end. A read isn't whole when it has a limit of one page (500 rows), names its records, starts no more than a year back, or adds up to one total or a few fixed groups (`whole-reads.ts`). Every table counts as growing, a new one too; the tables people set up and daily work adds nothing to stand in `set-up-tables.ts`. It also looks at the answer: a row of a list carries one file link at most and no picture. A list that takes a limit is also asked for its largest page, which may sign 300 links at most. A route that needs every row, or more links, stands in `reasons.ts` with a reason that lasts: "Not paged yet." is none, and one its route no longer needs fails too. When a query value changes what a route reads, name each value under `queries` in its samples. The [error reports](#observability) say when such a list has grown long. A list a screen needs whole loads in portions (`useWholeList`) of at most its size in `shared/list-pages.ts`, which `tests/db/settings/list-cpu.test.ts` measures full.

**The lane.** Most browser tests that fail on a PR are in a spec file the PR itself adds or changes, so those files also run in a job of their own, `lane`, which starts with the shards and gives its first answer after about three minutes. Read a red lane first. It takes nothing away: the shards still run every file.

- **What runs:** the `*.spec.ts` files under `tests/e2e/` that the branch adds or changes compared with where it left its base, named one by one in the `changes` job's summary. A deleted file and a helper don't count, however many specs import the helper.
- **How often:** every file once; when all tests passed, two more times. Eleven to 30 files run once. With no file or more than 30 there is no lane, and `ci-ok` passes without it. The numbers are `LANE` in `scripts/select-tests.mjs`. A push that only merges other branches in, `main` and a run started by hand have no lane.
- **What fails it:** a test that fails in any pass, because nothing is retried. A failed first pass ends the lane before the repeats. The error says which pass it was: a test that passed first and failed in a repeat is unsteady, and would otherwise fail now and then after the merge. Its traces upload as `browser-failure-artifacts-lane`.

`scripts/e2e-ci.mjs` runs the passes. The lane's record (`shard` is `lane`, or `lane-repeats`) is no shard's, so no table or summary of the shards counts it.

**Time limits in the browser tests.** A click or a page load waits 60 seconds at most (`actionTimeout` and `navigationTimeout` in `playwright.config.ts`), then fails and names what it waited for; a test that sets a longer limit for itself would otherwise wait that limit out. The two tests that visit every screen may take 5 minutes. In CI, `scripts/e2e-ci.mjs` (`npm run test:e2e:ci`) stops a shard's tests after 15 minutes, before the job itself is stopped at 18 (the lane's after 22, before 25), by sending Playwright an interrupt: the running test ends, its trace is uploaded, and the shard's record says `interrupted` and marks the test as `cutoff` and the tests after it as `notrun`. The shard fails, with an error that names the test that was cut off.

**Second look.** A browser test that fails once and passes when asked again should not hold up a Release, and should not be forgotten either. When one to three browser tests fail in a full run (`main`, a Release, or a run started by hand), `e2e-again` runs only the spec files with a failed test once more, on a fresh machine. It does so only when the rest of the run is certain (`secondLook` in `scripts/ci-result.mjs`): nothing but browser tests failed, every shard left a record that ended as `passed` or `failed` (its newest one, when failed jobs were run again), every failed shard names a failed test, and no test was cut off or left out. Four or more failed tests, a failed check, a shard that ran out of time or whose server did not start, and every run on a pull request get no second look: the run is red at once. The run passes only when the second look is green and its own record shows every one of those tests as passed at the first attempt; a second look that ran nothing is a failure. "Passes" means that **`ci-ok` is `success`. GitHub still shows the run as failed**, because the first shard stays failed, so read `ci-ok` and never the run's own result (`gh pr checks <n> --required` looks only at `ci-ok`; `release.yml` reads nothing else). `node scripts/ci-failures.mjs` marks such a run with "ci-ok passed". A run started by hand takes no input, so none can leave tests out: a Release accepts any full run of its commit.

After every full-suite run, `ci-ok` writes each shard's tests, Playwright minutes and result to its job summary, and under them its verdict: whether there was a second look and why, the tests that passed it, and each failed job with its step, tests, file, line and error. The traces of a test that passed only on its second attempt are uploaded like those of a failed one.

**The notice about `main`.** One GitHub issue, kept by the `notice` job, says what is wrong with `main`; its title says whether `main` is red ("CI notice: main is red" or "CI notice: main is green"). Every run on `main`, after a merge or started by hand, rewrites its own parts of it, so it is updated instead of repeated, and it closes itself when no part is left:

- **Red**: opens when `ci-ok` fails and names what failed: a test with file, line and error, a check, a failed download ("Initialize containers"), or a time limit. A job that GitHub stopped at its time limit counts as a failure with that reason, here and in `scripts/ci-failures.mjs`; a job cancelled by hand does not. The next green run removes the part.
- **Open advisories**: how many high or critical advisories are open in the production dependencies, and whether an allowlist entry has run out ("Dependency audit" below). `main` stays green.
- **Slow**: opens when a job of a green run used more than 75% of its `timeout-minutes`, and names the job and its minutes. It stays while any job is at 65% or more and goes when every job is under 65%. A red run leaves the part as it is, and so does a run that took another run's result over, because it ran no suite.

A run that could not read its own jobs changes no part it cannot answer for, and a run that gets no list of issues from GitHub fails its `notice` job and closes nothing. A browser test that failed and then passed its second look gets an issue of its own, "Unsteady browser test: <spec> › <title>", with its file, line, error and run, on `main` and in a Release's own run, also when the run stays red because of another test; a second time adds a comment. Close it with the pull request that repairs the test or the app (`Closes #<number>`). Any other run writes the same into its summary and opens nothing.

The `mobile` Playwright project (iPhone 13 on Chromium) is not run in CI for now: CI runs `npm run test:e2e:ci`, which is only `desktop` and `webkit-offline`; `npm run test:e2e` still runs every project. CI covers phone widths where a spec sets a phone-sized viewport of its own under `desktop`, as `phone-layout.spec.ts` and `card-carousel.spec.ts` in `tests/e2e/core/` do; a test step behind `isMobile` never runs there. A developer can run that project by hand with `npx playwright test --project=mobile`; agents leave Playwright to CI ([agent workflow](agents-workflow.md) §3) and cover a phone screen with such a viewport. Superseded runs on the same PR are cancelled; runs on `main` are not, so each merge gets its own run. The e2e shards run in the official `mcr.microsoft.com/playwright` image, whose Chromium, WebKit and system packages need no install step. Its tag is the version of `@playwright/test` that `package-lock.json` installs: the `changes` job reads it (`scripts/playwright-image.mjs`), names the image in its summary and fails when there is no version to read. No workflow holds the number, so an upgrade of Playwright, by hand or by Dependabot, changes `package.json` and the lockfile only. No job installs the packages for a lockfile CI has already seen: `node_modules` is restored from a cache keyed on the lockfile and Node version, and `npm ci` runs only on a miss, so a changed lockfile gets a fresh install. `static`, `unit`, `db` and `spa` share one cache, made on the runner; the browser jobs share another, made in their container. The app is built once per run, in `spa`. No workflow holds production credentials. CI uses no secrets; the Release's one secret only reads when the nightly backup ran ([Backup check](#backup-check)).

Postgres 17 runs as a disposable service with public CI-only credentials. In the `db` and `e2e` jobs its data directory is in memory and `fsync`, `synchronous_commit` and `full_page_writes` are off: nothing outlives the job, and these settings change no query result. The `db` jobs set them with `psql`; the `e2e` jobs, whose container has no `psql`, when the database is made (`POSTGRES_INITDB_ARGS`). The DB test files run in parallel, `DB_TEST_WORKERS` at a time (CI: 4; locally: up to 4, one CPU left for Postgres; `DB_TEST_WORKERS=1` restores one file at a time on `DATABASE_URL`'s own database). After migrating and seeding `DATABASE_URL`'s database, `tests/db/global-setup.ts` copies it to `<name>_w1` .. `<name>_wN` with `CREATE DATABASE ... TEMPLATE`, replacing copies from an earlier run, and `tests/db/worker-database.ts` points each worker's files at its own copy, so files on different workers never share rows. The `DATABASE_URL` role needs `CREATEDB` for this (the CI role is a superuser). Output from passing DB tests is hidden (`silent: "passed-only"`); a failing test still prints its logs. `DATABASE_URL` points only to that service. `worker/db/schema/` (one file per area, re-exported by `worker/db/schema/index.ts`) and the Drizzle migrations in `drizzle/` define the application schema. Before each `npm run test:db` run, `tests/db/global-setup.ts` drops and re-creates the `public` and `drizzle` schemas and applies the committed migrations once, so the suite passes again on the same database and in any file order; it refuses to run unless `DATABASE_URL` points at localhost or the CI service. A test file that clears migration-seeded rows (the default inventory locations) restores them when it finishes. CI runs the suite twice, the second time in shuffled file order. The DB suite applies committed migrations, checks the base column conventions and soft delete on the real tables, tests a separate CI fixture for reads/writes/rollback, and checks `pg_class.relrowsecurity` and browser-facing policies for all application tables. The drift check runs Drizzle generation and rejects both modified and newly generated migration files. CI does not contact Hyperdrive or any deployed database; each production deploy proves that path with its health check ([Deploy](#deploy)).

The DB setup also runs the development seed. Browser tests re-create, migrate and seed the same disposable database before starting their scenarios. They share **one local `wrangler dev` process**, using `tests/e2e/wrangler.jsonc` and the separate `tests/e2e/worker.ts` entry point. That entry point alone trusts a public test signing key; the normal auth resolver still loads each seeded identity from the real allowlist, and all policies, routes and Postgres operations run normally. The production entry point never imports the test verifier. No production credentials, Google login or Supabase Auth service is needed in CI.

Browser tests run serially and reset data between scenarios, without repeating migrations or restarting the Worker. Existing create/edit, transfer, count, lead conversion, search and tracking scenarios use database fixtures instead of an in-memory API. `real-stack.spec.ts` covers all seven modules as Admin and a restricted Salesperson in the desktop project (and in mobile when that project is run locally). The contract fixture forwards actual Worker responses after parsing them with shared Zod schemas; unknown or malformed response contracts fail the test. This avoids waiting on browser response bodies during page unload. CI stops a shard after ten failing tests to bound repeated failures. Only unavailable external OAuth, invitation delivery, storage transport and explicit failure states are mocked; retained Flowbase mock responses are schema-validated. `event-time-contract.spec.ts` compares New York fixture timestamps with the actual event route in summer, winter, overnight across both DST transitions, and for skipped spring-forward times.

**One browser test at a time on each CI machine.** Two at a time work: with `E2E_WORKERS=2` every simultaneous test gets a copy of the database and a Worker of its own (`tests/e2e/worker-stack.ts`, `playwright.config.ts`, `tests/db/global-setup.ts`), so tests never see each other's records. CI stays at one because two were measured on the same code and did not pay: the full suite on 15 shards took 109.9 minutes of Playwright time added up with one at a time (slowest shard 12.0 minutes, two tests needed a second attempt, every shard green) and 84.1 minutes with two (slowest shard 8.2 minutes), which is 1.31 times faster, not the 1.4 times that would justify it; and with two, six tests needed a second attempt and one failed outright, a test that times a 220 ms slide and passed alone on a fresh machine. Two browsers and two Workers on one runner share its cores, which is the likely reason tests that time something get unsteady. Measure again before changing it: a full run by hand with `E2E_WORKERS` set in the `e2e` job, read off the "Report the Playwright shards" step of `ci-ok`, and switch only for 1.4 times or more with no more second attempts than before.

Commands used by CI:

```sh
npm run lint
npm run typecheck
npm run typecheck:worker
npx vite build           # once per run, in `spa`
npm test
npm run test:worker
npm run db:check
npm run test:db
npm run test:e2e:ci -- <spec files of shard N>   # from scripts/select-e2e.mjs
```

`npm run build` (both type-checks, then the bundle) remains for local use and for a deploy.

**Compared with `main`.** Three checks ask what a branch changed since it left `main`: the migration order ([Database](#database)), the import circles in `worker/` (`npm run check:cycles`) and the saved wording's keys (`tests/settings/live-edit-keys.test.ts`). `scripts/main-base.mjs` finds the commit for all three, and a new check of this kind uses it too: on a branch or a pull request the newest commit of `main` it holds, on `main` itself the commit before the last merge. The log names that commit. The job needs the history (`fetch-depth: 0` in its checkout step): in GitHub Actions a check that can't find `main` fails and says what is missing, and anywhere else, the production deploy included, it says so and passes.

**Two linters.** `npm run lint` runs ESLint (`eslint.config.js`, every house rule) and then `npm run lint:types`: Oxlint with its type-aware engine (`oxlint` and `oxlint-tsgolint`, both pinned exactly; `.oxlintrc.json`) over `src`, `worker`, `shared` and `tests`, with four rules on and nothing else. They need types, which ESLint here does not read: a promise nobody waits for (`no-floating-promises`), an async function handed to code that ignores what it returns (`no-misused-promises`; an async `onClick` on a screen element is allowed, and what it throws reaches error reporting), an `await` of something that is no promise (`await-thenable`), and a `switch` over a union that names not every case (`switch-exhaustiveness-check`; a `default` beside the named cases is fine, and a new value then fails lint until it gets its case). The typed lint takes about 15 seconds for the whole project, so `npm run verify` runs it too. Repair a finding: await or return the promise, or give it a handler for its error; `void` is for a call whose error is handled inside it, with a comment that says so. Pages are opened with `useNavigate` from `src/app/use-navigate.ts`, which drops the router's promise in one place; ESLint refuses the router's own in `src/`.

**Lint rules for the tests.** ESLint reads the tests with two plugins, both pinned exactly, and every rule named here is an error. `eslint-plugin-playwright` over `tests/e2e/`: a fixed wait (`no-wait-for-timeout`), a wait for a quiet network (`no-networkidle`), a forced click or fill (`no-force-option`), an assertion nobody waits for (`missing-playwright-await`), a value read once and then compared where a retrying assertion exists (`prefer-web-first-assertions`), an `expect` inside an `if`, a `?:`, an `&&` or a `catch` (`no-conditional-expect`), a test without an assertion (`expect-expect`) and a leftover `test.only` (`no-focused-test`). `@vitest/eslint-plugin` over every `tests/**/*.test.*`: an `expect` that asserts nothing or takes more than a value and a message (`valid-expect`), `no-conditional-expect`, `expect-expect` and `no-focused-tests`. What counts as an assertion besides `expect`: in a browser test a helper whose name starts with `expect` followed by a capital (`expectNoCrowding`); in the other suites a helper named `expect…`, the DB suites' `as(…)` and a `.send(…)` that checks the answer itself. A function shared as the body of several tests is declared below them, where the rule can follow it. What to write instead of a wait is under "How a browser test waits" below. An assertion that depends on a condition is repaired by moving the condition out of it: filter the list first, put the condition into the expected value or the chosen element, or split the test. A forced click that has a reason (the test is about what an element under another one does) keeps `// eslint-disable-next-line playwright/no-force-option -- <reason>`.

**How a browser test waits.** A browser test waits for what a person would see, not for the address: after a click that opens a page, wait for that page's heading or content before the next step, because `toHaveURL` passes while the old page is still on screen. After a save, wait for its result (the saved value, or a button that only a saved record has) before leaving the page. Positions are measured inside a retry, because an element has no box while it is redrawn: `boxOf` from `tests/e2e/box.ts`, or `await expect(async () => { … }).toPass({ timeout: 5_000 })` around the measuring and its assertions; `npm run lint` fails on `(await x.boundingBox())!` inside `expect.poll`, which ends at the first missing box. A list that is still loading is not picked from. A spec that watches for loading states starts its watch with `watchOnceLoaded` (`tests/e2e/loading.ts`). Never a fixed wait (`waitForTimeout`), a wait for a quiet network (`networkidle`) or a forced click, and never a longer limit to get a test through; `npm run lint` fails on the first three. What to wait for instead: a page with its content, `pageLoaded` (`tests/e2e/loading.ts`); a reload of a page whose layout was just saved, `reloadWithLayout` (`tests/e2e/settings/page-grid-helpers.ts`); the end of a slide or a fade, `motionEnded`; a request, `requestEnded`; and before "nothing more happened" is asserted, `caughtUp`, which lets the page handle what is queued and draw (all three in `tests/e2e/settled.ts`). A wait built into the app (a search that starts after a pause) is passed with `page.clock`, not sat out.

**Disable comments.** A comment that switches a lint finding off (`eslint-disable…`, `oxlint-disable…`) gives its reason after ` -- `: the house rule `flowbase-comments/disable-reason` (`scripts/eslint-disable-reason.mjs`) fails on one without, and ESLint fails on one that no longer silences anything (`reportUnusedDisableDirectives`). On a pull request the `changes` job adds a section to the run summary (`scripts/test-changes.mjs`): the tests the branch removes, with how many it adds, so that a rename reads as one of each; the tests it newly skips or marks `fixme`, `todo` or `only`; and the disable comments it adds for lint or the type check. It compares the head with where the branch left `main`, reads the changed lines only, says so in one line when there is nothing to list, and cannot fail the run.

**Two TypeScript versions.** The type checks (`npm run typecheck`, `npm run typecheck:worker`, `npm run build`, `npm run verify`) run the TypeScript 7 compiler, which is about ten times as fast. It is installed as `typescript7`, an npm alias of `typescript`, and called by its own path (`node_modules/typescript7/bin/tsc`), because npm may link `tsc` to either version. TypeScript 5.9 stays installed as `typescript`: version 7 ships the compiler only, and ESLint and the scripts and tests that read source files import the 5.9 library. Dependabot updates `typescript` below 6.1, the newest that typescript-eslint accepts. It skips aliases, so the compiler is updated by hand: `npm install -D typescript7@npm:typescript@latest`.

**Frontend tests share an environment.** The files of `npm test` run one after another in a few processes (`isolate: false` in `vite.config.ts`), and those in one process share a page. `tests/setup.ts` runs again before each file and cleans up after it, so a test file needs no clean-up of its own for:

- the app's modules: each file loads its own copy, so a `vi.mock` or a module's state never reaches the next file;
- the page: its content, attributes, listeners, address and storage, and what a test redefines on `document`, `navigator`, `Element`, `HTMLElement`, `HTMLImageElement`, `Range` or `URL`;
- fake timers, animation frames left waiting on them, spies, stubbed globals and environment variables, and the query cache.

A file must put back anything else it changes on `window` or on another built-in object, best with `vi.spyOn` or `vi.stubGlobal`, which are undone for it. It must not count on an earlier file, or on the order of the files: `npx vitest run --sequence.shuffle.files` runs them in another order. The Worker that answers `fetch` is loaded once per process. The Worker and DB suites keep Vitest's own environment per file.

**Pinned actions and Dependabot.** Every `uses:` in `.github/workflows/ci.yml` and `ops-templates/*.yml` names a full 40-character commit SHA, with its version as a comment (`actions/checkout@<sha> # v4.4.0`), so a moved or compromised tag can't change what runs in CI or in the ops workflows that hold production secrets. Never pin by tag (`@v4`). `.github/dependabot.yml` opens weekly update PRs: npm minor and patch updates grouped into one PR, each npm major update on its own, and all GitHub Actions updates grouped, with a small open-PR limit so CI isn't flooded. Dependabot keeps the SHA pins and their version comments current. Review a Dependabot PR like any other: read the release notes it links, let CI run, and squash merge it yourself. For an Actions update, also copy the new pins into the workflows of the `flowbase-ops` repo that came from `ops-templates/`.

**Dependency audit.** `node scripts/check-audit.mjs` runs `npm audit --omit=dev` and looks for high and critical advisories in production dependencies that aren't on the allowlist, `scripts/audit-allowlist.json`. An advisory is news about a package, not about a change, so it stops only the change that could have brought the package in. In the `static` job:

- a pull request that changes `package-lock.json` fails on such an advisory; the log names the package and what to do, and the run's page shows it as an error;
- a pull request that doesn't change `package-lock.json` is not checked;
- every other run (`main`, a Release's own run, a run started by hand) checks, never fails, and writes how many advisories are open and how serious into its summary. A run on `main` also sets the "Open advisories" part of the notice about `main`, and only a later check that got its answer and found nothing removes it; a check that gets no answer from the registry says so and changes nothing.

The Release workflow runs the same check with `--report`: its summary says how many advisories are open, or that the check got no answer, and the Release goes on. The notice and the summaries are public pages, so they give counts and severity only; the packages are named in the log of the step, as plain lines. Fix an advisory by upgrading the package, or with an entry under `overrides` in `package.json` when its parent hasn't released a fix. Allowlist it only when it can't be fixed yet and doesn't apply to Flowbase: an entry names the advisory `id` (GHSA), the `package`, its dependency `path`, the `reason` it doesn't apply, and a `review` date (YYYY-MM-DD). After the review date the entry stops counting: its advisory is open again, and the notice says that an entry has run out, until someone reviews it. The script prints a notice for an entry that no longer matches any advisory; remove it. To check locally, where it fails as on a pull request that changes the lock file: `node scripts/check-audit.mjs`.

Manual workflow verification: push two commits to a PR while the first run is active and confirm cancellation; check the `node_modules` cache hits in `spa` and `e2e` on a subsequent run; open a Markdown-only PR and confirm the `e2e` shards are skipped and `ci-ok` passes. Flowbase is public, so its Actions runs on standard runners use no billed minutes; the account's 2,000 monthly free minutes apply to the private `flowbase-ops` repo and its schedules. Cloud setup and production deploy verification remain developer tasks.

## Run it locally

One way, for every machine: a local Postgres, the development seed, and the test sign-in the browser tests use (`tests/e2e/wrangler.jsonc`, `tests/e2e/worker.ts`). It needs no Supabase project, Google account or secret, and nothing it does leaves the machine: signatures, invoices and speech to text run their test engines, email is skipped, and file uploads and live updates between browsers don't work (open screens refresh every 30 seconds).

**Once: Postgres 17 with the `flowbase` role and the `flowbase_ci` database.** On a Mac, the commands under [Local Playwright](#local-playwright) up to `createdb`. On Windows, in PowerShell (any folder), install it and choose a password for its `postgres` user when the installer asks:

```powershell
winget install --interactive PostgreSQL.PostgreSQL.17
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -c "create role flowbase superuser login password 'flowbase'" -c "create database flowbase_ci owner flowbase"
```

**Then, in the repo folder.** Mac (Terminal):

```sh
export DATABASE_URL=postgres://flowbase:flowbase@localhost:5432/flowbase_ci
npm ci
npm run db:migrate
npm run db:seed
npm run build
npx wrangler dev --config tests/e2e/wrangler.jsonc --local
```

Windows (PowerShell):

```powershell
$env:DATABASE_URL = "postgres://flowbase:flowbase@localhost:5432/flowbase_ci"
npm ci
npm run db:migrate
npm run db:seed
npm run build
npx wrangler dev --config tests/e2e/wrangler.jsonc --local
```

Open `http://localhost:8787/api/test-sign-in` and pick a person: the seed has two for each role, and the app opens signed in as them for 30 days. To be someone else, open that page again and pick; Sign Out needs Supabase, so it fails here. Only the test Worker serves the page and trusts its key; the deployed Worker has neither.

For hot reload of screens, run `npm run dev` in a second terminal and use the same path on the address it prints (`http://localhost:5173/api/test-sign-in`); without it, `npm run build` again after a change to `src/`. After pulling new migrations, run `db:migrate` and `db:seed` again: both are safe to repeat. `npm run test:db` and Playwright wipe this database and seed it again.

## Local Playwright

For developers only; agents leave Playwright to CI (agent workflow §3). `npm run verify:e2e` (`scripts/verify-e2e.mjs`) runs Playwright's `desktop` project on a quick selection for the branch: the smoke specs (`SMOKE` in `scripts/select-e2e.mjs`) plus the spec files the branch itself adds or changes. It prints the list first; `-- --list` prints only the list. CI runs every spec, so a pass here is a first answer and not CI's; when no changed file can change what the browser shows, it runs nothing, as CI does. `offline.spec.ts` (`webkit-offline`) stays CI-only. It runs `vite build` only when `dist/` is older than the source. It records a pass for the commit under `.git/flowbase-verify/`; `-- --force` runs it again.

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

How the tokens in `src/styles/tokens.css` are used, which colour and layer rules lint and tests enforce, and how screens should look: [Design standards](design-standards.md).

## What runs where

Every screen uses the API; records persist in Postgres and attachment content uses Supabase Storage. Production has Google-only, invite-only sign-in (see [Sign-in setup](sign-in-setup.md)); local runs and the browser tests use the [test sign-in](#run-it-locally). File storage uses production's Supabase Storage `files` bucket (ADR-28). CI and local runs have no real bucket: a local upload fails. The deployable unit is the Worker and its static SPA assets. No secrets or real client data are stored in the repository. The app targets WCAG 2.2 AA, but does not claim an independent accessibility audit.

## Database

Production is Supabase Postgres on the Pro plan (`flowbase-prod` `lfsznrmrzxiohzydetbd`), reached from the Worker through Hyperdrive with caching disabled. The browser never queries the database. Schema and migrations are Drizzle only: `worker/db/schema/` defines tables (one file per area, re-exported by `worker/db/schema/index.ts`) and `drizzle/` holds the generated SQL and snapshots. Never edit generated migrations by hand, and never change the database any other way.

**Development seed:** after migrations, set `DATABASE_URL` to a local or CI Postgres and run `npm run db:seed` ([Run it locally](#run-it-locally)). The guard rejects every other database and `NODE_ENV=production` before connecting. Stable IDs, a transaction and an advisory lock make repeats safe and preserve local edits. The seed maps the sample records' 35 clients (`shared/demo-fixtures.ts`), 45 contacts, 50 inventory items and 10 events to real tables, with every lifecycle stage, opening stock in Warehouse, Jamie's - Garage, Cozy Cafe and Vendor (supplies in Warehouse, ingredients in the Fridge), a sample lead, and two users for every role. Opening ledger entries and stock balances are inserted together; rental quantities are distributed across locations without multiplying the sample total. Proposals, purchase orders and the vendor directory start empty. Later modules extend `worker/db/seed.ts` with their own stable ID group. Seed identities use fictional `.example` addresses, which only the test sign-in accepts.

**Connection string type: direct connection.** The production Hyperdrive config uses Supabase's direct connection string (`db.<project-ref>.supabase.co:5432`), which Hyperdrive reaches over IPv6. The session pooler is not needed and the paid IPv4 add-on is never used. `https://acecrm.cloud/api/health` saying `"database":"reachable"` confirms it. If it can't connect, recreate the Hyperdrive config with the session pooler string (`--caching-disabled`), then update this paragraph.

**Conventions** (`worker/db/conventions.ts`; CI tests enforce them):

- UUID primary keys generated by the database (`gen_random_uuid()`).
- `created_at`, `updated_at` (set on every Drizzle update), `created_by`, `updated_by`. The two `*_by` columns are nullable and have no foreign key until the users table exists.
- Soft delete through `archived_at`; list queries exclude archived rows.
- Money as integer cents (`moneyCents`), all times as `timestamptz` (`timestamptz`).
- RLS on every table with no browser-facing policies.
- A CHECK constraint on every enum-like text column (`oneOf(name, column, values)` with the column's `enum` list), and `inventory_stock.quantity >= 0`. A unique violation answers `409 ALREADY_EXISTS` and a CHECK violation `400 INVALID_VALUE` (`onError` in `worker/app.ts`).

**Adding a table:** spread `...baseColumns()` into `pgTable(...)`, end it with `.enableRLS()`, run `npm run db:generate`, and commit the SQL and snapshot together with the schema change. CI rejects a schema without a matching migration, and any table in `public` without RLS.

**Hand-written SQL** (data fixes, seed rows, triggers) goes in its own migration created with `npx drizzle-kit generate --custom --name=<name>`, never appended to a generated file (`0010_stock_ledger.sql` predates this rule).

**Migration order:** Drizzle skips a migration whose journal `when` is not later than the last one applied, so `scripts/check-migration-order.mjs` (part of `npm run db:check` and `npm run verify`) fails when a migration added on your branch is not newer than the last one on `main`. It also fails when an entry of `main` was changed, moved or left out, when a migration is listed twice (the same name after the number), and when an entry has no SQL file or a file no entry. If it fails, merge `main` and run `npm run db:renumber`.

**Two branches with the same migration number:** `npm run db:renumber` (`scripts/renumber-migrations.mjs`) puts the migrations of both sides of a merge into one list: `main`'s as they are, then those of the branch you are on, then the other side's. Run it in the middle of the merge, once every conflict outside `drizzle/` is solved; it solves the ones inside and stages them. After a merge that is already committed it repairs the branch's newest merge, and you commit the result on its own. A migration that has to move gets the next free number and a later time; its SQL never changes. The snapshot is merged from the three committed ones and never made from the schema code, so a column that lost its migration still fails `npm run db:check`, which you run once the merge is committed. The command prints what it renumbered, the branch's lines that still name an old number, and the tables that new migrations of both sides change. When it can't be sure, for example because both sides changed the same constraint, it says why and changes nothing; then renumber by hand as the `combine-prs` skill describes. Never delete a migration to generate it again: that loses SQL written by hand.

**Using it in the Worker:** `withDb(env, (db) => ...)` in `worker/db/client.ts` opens a request-local postgres.js client from the `HYPERDRIVE` binding (`max: 5`, `fetch_types: false`, prepared statements on), runs the callback with a typed Drizzle `db`, and always closes the client. Without the binding it throws `DatabaseNotConfiguredError`; `/api/health` keeps reporting `not_configured`.

**Environments** (`wrangler.jsonc`). Production is the only one: `--env production` binds its Hyperdrive config and is what [Deploy](#deploy) ships. There is deliberately no top-level Hyperdrive binding, so plain `wrangler dev` runs without a database. A local run with a database uses `tests/e2e/wrangler.jsonc` ([Run it locally](#run-it-locally)). There is no preview environment.

**Backups.** Production is dumped nightly from the private ops repo to the Supabase Storage `backups` bucket, with an encrypted off-site copy (ADR-28). Setup, contents and the restore procedure: [docs/restore.md](restore.md).

## Deploy

Two places run Flowbase code: CI, on every PR and merge, and **production**. A merge into `main` runs the full suite, or takes over the result of the pull request's own full run ([CI and testing](#ci-and-testing), "Tested once"), and deploys nowhere; a Release, started by hand, is the only way to production.

| | Production |
| --- | --- |
| Worker | `flowbase` (`wrangler.jsonc` `env.production`) |
| Address | `https://acecrm.cloud` (see [Custom domain](#custom-domain)) |
| Database, storage | flowbase-prod |
| Updated | by Workers Builds when the Release workflow moves the `production` branch |

Its version shows in Company Settings › System Health and at the foot of Help & Resources.

**Release (production).** Production moves only when someone runs **GitHub › Actions › Release › Run workflow** on `main` and picks which number goes up: `patch` (only fixes), `minor` (new or improved things) or `major`. `.github/workflows/release.yml`:

1. Refuses, changing nothing, unless the newest database backup is under 24 hours old ([Backup check](#backup-check)).
2. Refuses, changing nothing, when `changelog/unreleased/` has no entries ("Nothing to release").
3. Refuses unless `main`'s latest commit passed its full CI run (red, still running or no run yet each say so).
4. Runs `scripts/release.mjs`: bumps `package.json` and `package-lock.json` (`shared/version.ts` reads `package.json`), moves every unreleased entry under the new version with today's New York date in `shared/changelog.json`, and deletes the entry files.
5. Commits that as "Release vX.Y.Z" on a `release/vX.Y.Z` branch and starts CI's full suite on it (the `main` and `production` rulesets accept only commits that passed `ci-ok`), then waits for it, about 20 minutes. A red run releases nothing.
6. Fast-forwards `main` to the release commit, tags it `vX.Y.Z` and fast-forwards `production`, then deletes the release branch. If something merged into `main` meanwhile, the fast-forward fails and nothing is released: run Release again.

Workers Builds then deploys `production` as before (below). What's new in Help shows the new version's entries, and each person sees a one-time note about the update.

**Production deploy (every update of `production`).** Workers Builds installs dependencies from `package-lock.json`, then runs `npm run deploy`, which stops at the first failing step:

1. `npm run build`: type checks and builds the SPA into `dist/`.
2. `npm test` and `npm run test:worker`: the frontend and Worker unit tests. The database (`test:db`) and browser (`test:e2e`) suites run only in CI, so a PR still has to be green before it merges.
3. `npm run deploy:migrate`: refuses to run without `DATABASE_URL`, then applies committed Drizzle migrations to the production database with `drizzle-kit migrate`.
4. `wrangler deploy --env production`: uploads and activates the new Worker version.
5. `npm run deploy:verify` (`scripts/check-health.mjs`): calls `https://acecrm.cloud/api/health` and passes only when the body says `"database":"reachable"`. It retries 8 times, 5 seconds apart, while the new version activates. `HEALTH_URL`, `HEALTH_ATTEMPTS` and `HEALTH_RETRY_MS` override the defaults.

If the build, a test or a migration fails, nothing is deployed and the previous version keeps serving. **A failed health check is different: the new version is already live** but cannot reach its database (`unreachable`, `not_configured` or no answer), and the Workers Builds log shows "Deploy verification failed". Check the `HYPERDRIVE` binding and the production database, or roll back (below). Drizzle applies the pending migrations in one transaction, so a failing migration leaves the schema as it was. Migrations run before the new code goes live, so they must stay compatible with the version currently serving (add columns and tables first; remove them in a later release). CI applies every migration to an empty and a seeded database first; no hosted copy of the app runs it before production, which is why a Release needs a recent backup.

**No previews of the production Worker**. Worker secrets belong to the Worker, not to a version, so a preview version of `flowbase` would run unmerged code at a public URL with the production runtime secrets (`INGEST_TOKEN_LEADS`, `INGEST_TOKEN_THUMBTACK`, `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY`, `SENTRY_DSN`). Non-production branch builds are therefore off and there is no `deploy:preview` script. Check an unmerged branch with CI and a [local run](#run-it-locally).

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

App analytics turns people, records and jobs into codes with the Worker secret `USAGE_CODE_SECRET`, a long random value (`npx wrangler secret put USAGE_CODE_SECRET --env production`). Until it is set nothing is collected. Replacing it starts new codes, so earlier rows no longer join the new ones (see [App analytics](features/app-analytics.md)).

**Rollback.** Roll back to the previous production deployment:

```sh
npx wrangler rollback --env production
```

To pick a specific version, list deployments with `npx wrangler deployments list --env production` and pass its version ID: `npx wrangler rollback <version-id> --env production`. Rollback does not undo migrations; fix forward with a new migration if the schema must change back.

**Manual verification.** Run a Release, then in the Cloudflare dashboard confirm the build log shows the build, the two test runs, migrate, deploy and the health check in that order, and that the new version is active. A failing step before `wrangler deploy` ends the build, so the active version in the dashboard stays the same.

### Backup check

A Release applies migrations to production, and the nightly backup is the way back, so a Release needs a recent one. `scripts/check-backup-age.mjs` asks GitHub for the newest successful run of "Nightly Flowbase backup" (`backup.yml` on `main` in the private `seethesy/flowbase-ops` repo, scheduled or started by hand) and counts from that run's start. Over 24 hours, or an age it can't read (no token, an expired token, no successful run, no answer from GitHub), stops the Release with a message that says which. Nothing skips it. When the backup is too old, open [the backup workflow](https://github.com/seethesy/flowbase-ops/actions/workflows/backup.yml), press **Run workflow**, wait until the run is green (about two minutes), then run Release again.

The check reads the ops repo with the repository secret `OPS_ACTIONS_READ_TOKEN`; until it is set, every Release refuses. To set it (developer only, in a browser; the same on Windows and Mac):

1. Open `https://github.com/settings/personal-access-tokens/new`. Name it `Flowbase Release: read backup runs`, choose **Resource owner** `seethesy` and an expiration date you will renew it by.
2. Under **Repository access** choose **Only select repositories** and pick `seethesy/flowbase-ops` alone. Under **Permissions › Repository permissions** set **Actions** to **Read-only** and leave everything else (GitHub adds Metadata itself). Press **Generate token** and copy it.
3. Open `https://github.com/seethesy/Flowbase/settings/secrets/actions`, press **New repository secret**, name it `OPS_ACTIONS_READ_TOKEN`, paste the token and press **Add secret**. When it expires, make a new one the same way and update this secret.

### Custom domain

Production answers on three hosts: `acecrm.cloud` and `www.acecrm.cloud`, the two Worker custom domains in `wrangler.jsonc`, and the old `flowbase.sybertechlabs.workers.dev`, which stays on for good (`workers_dev: true`).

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

Worker API requests emit JSON logs and return `X-Request-ID`. All API errors use `{ error: { code, message, requestId } }`; unexpected failures return a generic message and send the exception to Sentry tagged with that same ID. The SPA displays request references on API failures. Set `SENTRY_DSN` as a Worker secret and `VITE_SENTRY_DSN` as a public SPA build variable to enable Sentry; without DSNs, reporting is disabled. `APP_VERSION` optionally overrides the Worker release; both targets otherwise use the package version. Browser errors are captured by Sentry's React integration and error boundary. Three reports say that a list has grown too long for its page, each once per route with the route's pattern and the number alone: the Worker's when a `GET` request runs more than 100 statements (`worker/db/statement-count.ts`), the Worker's when any request signs its 301st file link (`worker/attachments/link-count.ts`), and the browser's when an answer that isn't a page has more than 1,000 rows, or a picker that loads every page stops at its fiftieth (`src/services/core.ts`). Request/user objects are stripped from Sentry events, and tracing/replays are disabled. Cloudflare custom application logs are enabled in Wrangler; invocation logs are disabled, because they store the full request URL, including Thumbtack path tokens. The application request log never holds an address. See [Cloudflare invocation logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#invocation-logs). Existing logs age out under Cloudflare retention; rotate the Thumbtack token during the hardening cutover. Use only the Sentry free plan; monitor its event quota and Cloudflare usage before go-live.

**What an error says.** `worker/errors.ts` holds the one description of an error, used for everything the Worker logs, stores or sends. It says whether the database, an outside service or the app's own code failed (`source`). A database error is its code with the table, column and constraint, never the statement or a value: those hold a client's details, also in the error's stack. An outside service's error and the app's own keep their message, and a mistake in the code names its place (`at`). Use `errorFields(error)` in a log line, `describeError(error)` for a stored text (a failed job's error, which the System health notice repeats) and `reportableError(error)` for Sentry. A text staff read uses `staffReason` (`worker/hono.ts`): the app's own message, or plain words that something unexpected stopped it. An outside service's error class extends `ServiceError`. The lint rule `flowbase-errors/no-caught-error-text` (`scripts/eslint-caught-errors.mjs`) refuses anything else in `worker/`: a caught error given to `console`, or its message, stack or text read, except to compare it or after `instanceof` one of the app's own error classes.

The `api_request` and `api_error` lines name the method and the route's pattern (`/api/leads/:id`), never the address, which can hold a token or a record's id.

Health reports Worker liveness plus version and `database: reachable | unreachable | not_configured`. With an optional `HYPERDRIVE` binding it executes `select 1` using a request-local Postgres.js client, then closes it. A missing binding is reported as `not_configured`; it is never treated as a verified database connection. The connection decision is in [Database](#database).

Manual telemetry check after developer setup: configure both DSNs, trigger a controlled Worker failure in a local run, and confirm the event's request ID matches its response header and Cloudflare log. Trigger a browser render error and confirm the fallback and Sentry event. No failure-trigger route is shipped. Confirm both projects remain on free tiers and inspect quotas. CI verifies middleware, SDK wiring, and DB-probe states without contacting Sentry or production resources.


### Browser security and public intake

Every request passes through the Worker, including hashed assets, so pages and API responses receive enforced CSP, `nosniff`, strict-origin referrers and disabled camera/microphone/geolocation/payment permissions. Only the inquiry form (`/inquiry.html`, which static assets redirect to `/inquiry`) permits embedding; other pages use `frame-ancestors 'none'` and `X-Frame-Options: DENY`. HSTS applies to `acecrm.cloud` and `www.acecrm.cloud` only, for one year without subdomains or preload. Page/service-worker revalidation and immutable hashed asset caching remain unchanged.

CSP allows the deployment's Supabase Auth/Realtime origin, signed storage origins and Sentry ingest origin from Worker bindings. The browser and Worker Sentry DSNs must use the same ingest origin. Scripts never allow eval or inline code; Tiptap, Excalidraw, FullCalendar and the live layout editor require inline styles. Excalidraw fonts ship from the installed package at `/excalidraw/fonts/`; PDF.js disables evaluation. Blob/data previews and the offline service worker remain supported. The shared Playwright fixture fails on CSP console violations, including popups.

Set `TURNSTILE_SECRET_KEY` as a Worker secret and `TURNSTILE_SITE_KEY` as a Worker variable (or secret). `GET /api/ingest/website/config` exposes only whether the check is enabled and its public site key, without caching. No rebuild is needed. Without the secret, intake and the form remain usable without Turnstile. With it, the form loads the Cloudflare widget and the Worker calls Siteverify before storing the inquiry; missing, invalid or unavailable verification fails closed with 400. Verification tokens are never stored. Use [Cloudflare's documented test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/) in tests, never production secrets.

The per-sender cap is five stored inquiries per ten minutes; the source-wide cap of 100 is a backstop. A transaction-scoped advisory lock serializes website receipt counting, insertion and job creation across Worker isolates/connections. Check the sender cap before the global cap. The honeypot remains active.

`collector-runs` uses `INGEST_TOKEN_COLLECTOR` and `actions-usage` uses `INGEST_TOKEN_USAGE`. Each falls back to `INGEST_TOKEN_LEADS` only until its own secret is configured. Each Worker secret accepts comma-separated rotation values. The ops template and collector send separate credentials; install the updated template and coordinate the ops and Worker secrets during cutover.
