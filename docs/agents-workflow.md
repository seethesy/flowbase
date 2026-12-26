# Flowbase Agent Workflow

Single source of truth for Claude Code and Codex when implementing FLOW tickets and when creating or updating them in Linear. Follow it exactly. Only a direct instruction from the developer in the current session overrides it.

## 1. Reference

| Item | Value |
|---|---|
| Repo | `github.com/seethesy/Flowbase`, default branch `main` |
| Linear workspace | `linear.app/sybertechlabs` |
| Linear team | Flowbase, key `FLOW` (issue `FLOW-123` is `https://linear.app/sybertechlabs/issue/FLOW-123`) |
| Developer's Linear user | Sean (user id `6143f8f6-96c2-454d-8f71-2cbcdd415a2d`) |
| Statuses | Triage, Backlog, Todo, In Progress, In Review, Done, Canceled, Duplicate |
| Labels | Only `batch` (every issue), `epic` (every issue in an epic) and one of `comp-1` to `comp-5` (the complexity of the issue's batch, the same on every issue in it). No type, status or topic labels; never a sub-issue |
| Batches and epics | Every issue is in one batch. Its title starts `epic-<slug> batch-<slug>` (the epic part only for an issue in an epic), then the outcome. An epic is a Linear project grouping several batches delivered as one PR (§5.1) |
| Feature areas | Linear projects numbered E00 onwards (e.g. "E00 Platform Foundation"); not epics |
| Assignee | Issues for a coding agent have no assignee and no agent delegate; only manual tasks are assigned to the developer |
| Manual tasks | Title ends with "(manual)": work only the developer does (setup, secrets, external configuration, manual checks), assigned to the developer's Linear user. Agents don't implement them; the `manual-tasks` skill lists and orders them. |
| Linear access | Linear MCP server `https://mcp.linear.app/mcp`. Claude Code reads it from the repo's `.mcp.json` (server `linear`; no token: each person signs in once with OAuth through `/mcp`). Codex registers the same server in its own config. Cloud sessions use the Claude project's Linear connector. |
| Repo visibility | **Public** (ADR-27). Everything you commit or write in a PR is public. |
| Real business data | Private data repo `seethesy/Flowbase-Data`, cloned as `Flowbase-Data` beside the checkouts. Read-only for agents (ADR-27). |

| Agent | Worktree | Base branch | Ticket branch prefix |
|---|---|---|---|
| Claude Code | `Flowbase-Claude` | `Flowbase-Claude` | `claude/` |
| Codex | `Flowbase-Codex` | `Flowbase-Codex` | `codex/` |

**Jira**: older FLOW issues were imported from Jira with the same key. The old Jira project is a read-only archive; never write to it.

Worktrees sit beside the main checkout (`Flowbase`) in the same parent folder, on Windows and macOS (`../Flowbase-Claude`; on the developer's Windows PC `C:\Coding-Projects\Flowbase-Repo\Flowbase`, `Flowbase-Claude`, `Flowbase-Codex`). Claude and Codex may run at the same time: work only in your own worktree and branches, never in the other agent's or the main checkout. The main checkout, the two agent worktrees, `main` and the base branches `Flowbase-Claude` and `Flowbase-Codex` are permanent: every new branch is built from a base branch, so never remove or delete them. Every other worktree (for example one Claude Code makes under `.claude/worktrees/`) and every ticket branch is temporary and is removed after its PR merges or closes (§4.8). Read `Flowbase-Data` only when a ticket needs a real source file; never write to it.

**Cloud sessions** (Claude Code on the web, Claude projects) have no worktree. Use the assigned branch. For tracked work, include the issue key in the PR title and each relevant commit message. Use `gh api` where `gh pr` and `gh issue` are unavailable.

**Tokmizer** shortens command output before it reaches you (setup: `docs/development.md`, "Tokmizer"). Cloud sessions load it as `tokmizer@tokmizer-local` from the environment's setup script, because the repo's GitHub marketplace is unreachable there. Work with its output; don't re-run commands to get around it. When something you need was cut, run the `tkr restore <hash>` it names (`--grep <text>` or `--lines <a:b>` for a part).

**Permissions** (`.claude/settings.json`) refuse the §3 commands and merging, and let routine checks run without a prompt. Machine-only settings go in `.claude/settings.local.json` (not committed).

## 2. Definitions

- **Done** = the ticket's PR has merged into `main`. A blocker in Done is satisfied: its code is in `main`.
- **Automation** (the Linear GitHub app) performs every status transition: to In Progress when a branch or draft PR with the key appears, to In Review when the PR is opened for review, to Done when it merges into `main`. If a status looks wrong, report it to the developer. Do not fix it.
- **Issue key linking**. For tracked work include the appropriate ticket key in the branch (except assigned cloud branches), PR title and commit subjects. Skill maintenance and scheduled documentation consolidation are ticket-free (§9).
- **CI** (`.github/workflows/ci.yml`) is the only test authority. A run's result is the job `ci-ok`, never the run's own red or green: a full run whose failed browser tests passed their second look has a green `ci-ok` on a run GitHub shows as failed. Read a failure from the job `ci-ok` names. Jobs, shards and tiers: `docs/development.md`, "CI and testing".
- **How much CI runs**: a suite runs whole or not at all. A PR push runs every suite its changes can affect (Markdown and `docs/` run none; a change to screens and browser tests alone runs no DB tests; a change that cannot change what the browser shows runs no browser tests), and the spec files the branch itself adds or changes up to three times in a row in the job `lane` (§4.6); a push that only merges `main` runs the essentials; a merge to `main` runs the full suite, unless the PR's last run already passed every suite on the same files, in which case `main` takes that result over and its `changes` summary links the run. No merge deploys. Production updates only when the developer runs the Release workflow (`docs/development.md`, Deploy), and Release refuses while `main` is red or the newest database backup is more than 24 hours old. A red `main` opens the issue "CI notice: main is red", which names what failed: fix it first. The same issue titled "CI notice: main is green" only warns (a job near its time limit) and blocks nothing; an open "Unsteady browser test: …" issue names a test to repair and blocks nothing either (`docs/development.md`, "The notice about `main`"). To run every suite whatever changed, for example after a push that only merged `main` into a large branch, start the workflow on the branch by hand (Actions → Platform quality → Run workflow).
  - Put new screens, routes, record modules and specs in their area's folder (`REPO_MAP.md` → System layout); a file added to a flat folder (`src/services/`, `shared/`) goes into its area's `paths` in `tests/e2e/areas.json`, which is the area list of the repository index and chooses no tests. `tests/core/select-e2e.test.ts` fails on a path that no longer exists.
- **Developer-only actions**: merging PRs (squash merge), closing rejected PRs, deciding what happens to their tickets.

## 3. Hard rules

Never:
- merge a PR, or commit to `main` or your base branch;
- run Playwright locally: no `npm run verify:e2e`, `npx playwright test` or `npm run test:e2e*`, not even one spec. CI runs every Playwright spec the change affects; read its result (§4.6);
- run the full suite, the DB tests or `npm run build` locally (`npm run verify`, §4.5, runs what it needs itself);
- run `git reset --hard`, `git clean`, `git stash`, `git checkout -- <path>`, `git rebase`, or `git push --force*`;
- leave build or test output in a checkout: delete any `dist/`, `test-results/`, `playwright-report/`, `coverage/` or other output folder you created before you finish (§4.8);
- remove the main checkout or the `Flowbase-Claude` / `Flowbase-Codex` worktrees, or delete `main` or their base branches (§1);
- discard, overwrite, or commit changes you did not make;
- invent product decisions, file paths, APIs, or issue keys;
- write tracking history into the repository: FLOW keys, AC or Q numbers, PR numbers, batch names or dated decisions in code, comments, test names, docs or skills (§4.3, "No tracking history in the repository");
- explore the repo beyond what the current task needs;
- commit, or paste into a PR, branch name or commit message, any secret, real business data or client or contact details, including files or rows from `Flowbase-Data`. Tests use synthetic fixtures with invented values that reproduce the real file's layout and quirks (ADR-27).

When blocked, pause affected work, report the exact obstacle and continue independent authorized work. Do not guess.

## 4. Implementing a ticket

Start tracked implementation when the developer names the requested ticket, batch or epic (§5). Use §9 for skill maintenance and scheduled documentation work. Before you start, clean up after your earlier PRs that have merged or closed since (§4.8).

### 4.1 Read
1. Fetch the issue with its description, labels, status, project and relations, then read its comments separately (Linear returns comments apart from the issue). Read every AC, Q, and A.
2. **Blockers.** Confirm external prerequisites are merged into `main`. Within the same PR, implement and verify prerequisites on the integration branch before their consumers. Check Dependencies notes even when there are no native blockers. Pause only the dependent work.
3. **Decisions.** Use `refine-decision` for unresolved legacy questions. Ask in chat only when an answer is still needed. Apply prior answers and continue independent work. On an authorized rewrite, incorporate resolved decisions into Requirements.
4. Check active assignments and the files changed in open PRs (§9). Include generated filenames in overlap checks, even where §4.3 excludes generated content from diff review.

### 4.2 Resume or start
1. Check for existing work:
   ```sh
   git branch -a --list "*FLOW-123*"
   gh pr list --state all --search "FLOW-123"
   ```
   - Open PR or existing branch: switch to it, continue from §4.3.
   - Closed, unmerged PR: stop and ask the developer.
2. Otherwise create the ticket branch:
   ```sh
   git status --porcelain            # must print nothing; otherwise stop and report
   git fetch origin
   git switch <base-branch>
   git merge --ff-only origin/main   # on failure: stop and report; never reset or rebase
   git switch -c <prefix>FLOW-123-short-slug
   ```
   Slug: 2–5 lowercase words, hyphenated.
3. Keep one active assignment per worktree. Use isolated temporary worktrees for parallel implementation from the verified integration branch. Preserve permanent checkouts (§1).

### 4.3 Implement
- Deliver the ticket's ACs and requirements. Nothing else: no unrelated refactors, renames, or reformatting.
- A new card, dialog or calculation gets its own component or function. Taking out the part a ticket extends belongs to that ticket; it is not an unrelated refactor. ESLint enforces the sizes: a function holds at most 60 branches (`complexity`, in `src/`, `worker/` and `shared/`) and, in `src/`, 400 lines (`max-lines-per-function`). A file with a larger function holds its own number, with the reason, in a comment at its top; there is no common list of exceptions. That number goes up only with a reason in its comment, and comes down in the PR that makes the function smaller.
- Work the way §7 (Working efficiently) describes.
- Follow the existing patterns in the files you touch. Find the feature's code, doc and main tests in `REPO_MAP.md` (§7), read only the doc for the feature you change, and update its notes there instead of in the README. Use `docs/development.md` for build, database and deploy details.
- **Frontend code**: before you write or change anything a user sees (screens, components and stylesheets under `src/`, print views, emails), read the parts of [Design standards](design-standards.md) your change touches and follow them. A change that sets or changes a standard rewrites its row there in the same PR.
- **Repository map** (`REPO_MAP.md`, `docs/repo-index.md`): a new feature, area or doc gets its row in `REPO_MAP.md` in the same PR. After adding, moving or removing a route file, a router mount, a page path, an area folder or a flat `shared/` or `src/services/` file, run `npm run repo-map` (a generator, not a check) and commit `docs/repo-index.md`. CI fails on a stale index, an area with no map row, a doc the map does not link, and a doc naming a file that no longer exists (`npm run docs:check-links`).
- Feature notes (`docs/features/*.md`, `docs/page-layouts.md`, `docs/live-text-editing.md`) describe current behaviour. When a ticket changes or reverses a rule, **rewrite that rule in place** and delete the old wording; never append a "since …" or "previously" note below it.
- **No tracking history in the repository.** Code, comments, test names and descriptions, docs (`README.md`, `REPO_MAP.md`, `CLAUDE.md`, `AGENTS.md`, everything under `docs/`), READMEs and the skills in `.claude/skills/` and `.agents/skills/` describe how the app works now. They never cite where a change came from: no FLOW keys (`FLOW-123`, `FLOW-12..20`), AC, Q or decision numbers, PR numbers, batch or audit names, "Art decided on Dec 8" notes, or "since FLOW-n" / "before this change" asides. Write the rule or behaviour itself; the branch, commit, PR and Linear issue already record which ticket made it. When you edit a line that still cites one, drop it in the same edit. Keys go only where automation or people look for them: branch names, commit messages, PR titles and bodies, Linear issues and the `keys` field of a changelog entry. Placeholder keys that show the key format (`FLOW-1`, `FLOW-12`, `FLOW-13`, `FLOW-14`, `FLOW-20`, `FLOW-123`, `FLOW-130`) are fine in docs and skills. `npm run verify` and CI fail on any other FLOW key outside the allowlist in `scripts/check-tracking-keys.mjs` (migrations, changelog entries and the code that reads keys).
- Make routine technical decisions yourself. Ask only about product decisions (behavior, scope, security, cost, architecture).
- Reuse the shared building blocks instead of writing local copies:
  - Routes (`worker/hono.ts`): `idParam(c, what, name = "id")` for a uuid path parameter (404 for `what` otherwise), `queryParam(c, key)` for an optional query value, `archiveRoutes(routes, record, { path, what, guard, set, check? })` for POST `<path>/archive` and `/restore`, and `historyRoute(routes, record, { path, what, guard, read })` for GET `<path>/history`. Each takes the router's policy middleware as `guard`; audit logging stays in the record function.
  - Lists: `keyset` (`worker/records/core/paging.ts`) reads one page in the list's own order, `pageRequest` and `sendPage` (`worker/hono.ts`) take the cursor in and send the page out, and `usePagedList` with `LoadMore` (`src/app/paging.tsx`) shows it. A screen that counts, filters or sorts every row in the browser uses `useWholeList` instead, which asks for the remaining pages by itself. A list whose rows carry signed file links passes `expiresAt` to `usePagedList`, which asks for its loaded pages again before the links end, and one that is a single record's (an album, a gallery) passes `ownRows`, so another list's rows never stand in while it loads. A request signs 300 file links at most (`MAX_SIGNED_LINKS` in `worker/attachments/link-count.ts`), and one that signs more is reported: a list with one link a row answers pages of 300 rows at most, one with three links a row pages of 100 (the `largest` of `keyset`). A list runs a fixed number of statements however many rows it has, and answers one page. `tests/worker/read-routes/` fails for a route that asks once per row, reads a growing table from start to end, puts more than one file link on a row, or signs more than 300 links for its largest page, and says what to do; a reason in its `reasons.ts` is for a route that needs every row, not a way around paging a new list.
  - Screens (`src/components/shared`): `ErrorText` for an error line (`<p role="alert" className="error-message">`, nothing when empty), and `FormDrawer` for a create/edit form (a centered card) (title, fields, `error`, `saving`, Save/Cancel labels; `before` for a stale-save conflict above the error).
- **Shared UI building blocks**. Use these instead of writing a one-off; extend one when it lacks something, in the same PR:

  | Building block | Import from | Use for |
  |---|---|---|
  | Element registry `elementKinds`, `describeElement` | `src/app/live-edit/element-kinds.ts` | An editor element's name, inspector tabs, mini-toolbar actions and style options. Add or change an entry; never branch per kind in an inspector or toolbar. |
  | `Dialog`, `confirmDialog` | `src/components/shared/dialog.tsx` (also re-exported from `src/components/shared`) | Every confirmation and modal. The browser's `confirm()` is a lint error. |
  | `ColorField` | `src/app/live-edit/inspector-controls.tsx` | Every color setting: swatch, picker, Your colors, Default. No hex text box outside it. |
  | `SizePick` (S / M / L) | `src/app/live-edit/inspector-controls.tsx` | Every small / medium / large choice, with an optional exact value. |
  | `SpacingField` | `src/app/live-edit/inspector-controls.tsx` | Margin, padding and border spacing (Compact / Fit / Spacious / Custom). |
  | `Choice`, `Stepper` | `src/app/live-edit/inspector-controls.tsx` | A row of exclusive options; a clamped integer. |
  | Design tokens | `src/styles/tokens.css` (rules: [Design standards › Tokens in code](design-standards.md#tokens-in-code)) | Colors, radius, shadows, spacing and every `z-index` (`var(--z-…)`). A raw `z-index` number or a colour literal (hex, `rgb()`, named) in a stylesheet or inline style is a lint error. |
  | Add-form pieces: `FormDrawer add`, `AddField`, `RequiredGroup` / `OptionalGroup`, `RequiredTag`, `HintTip`, `useRequiredFields`, `RequiredStatus`, `MissingBanner`, `PickedBubble` | `src/components/shared/add-form.tsx` (also re-exported from `src/components/shared`) | Every New … form: no description line under the title, a Required box, hints behind ⓘ (reachable with Tab, the field's description, Escape closes it), errors under each field plus a banner only after the first press, a footer that reads "Required fields filled", and a chosen record as a bubble with ×. Edit and Settings forms keep their hints as text. |
  | `JumpLinks`, `JumpTarget` | `src/components/shared/jump-links.tsx` | A record page's row of links to its own sections (not tabs): sticky under the header, the section in view marked, sideways scroll on a phone. Wrap each section in a `JumpTarget` so a link always lands. |
  | `ReorderList` | `src/components/shared/reorder-list.tsx` | A list a person puts in order: each row's handle drags it, and the arrow keys on the handle move it one place. |
  | `ReportCard`, `StatTile` and their charts, table and states | `src/components/reports/` (rules: [Design standards › Charts and Reports](design-standards.md#charts-and-reports)) | Every business report and its figures, which come from `shared/analytics.ts` ([Analytics](features/analytics.md)). Never a local chart or a local total of event money. |
  | `expectNoCrowding` | `tests/e2e/no-crowding.ts` | The layout check that controls don't overlap, touch or spill out of their container. |
- npm: run `npm ci` and the `npm run` scripts this document names. Use `npm install <pkg>` only to add a dependency the ticket requires, and justify it in the PR.
- Screen wording is editable live by the Admin: wrap new or changed screen text in `<T id="area.screen.element">`, `<Plural>` or `useCopy` (placeholders), never a bare string. `npm run lint` fails on unwrapped text. Key convention and exceptions: `docs/live-text-editing.md`.
- Every routed page must render a `PageGrid` with stable `Block` ids around its sections. `tests/settings/page-layout-coverage.test.ts` follows routed components and fails for uncovered pages. Print views, sign-in and offline BEO screens are exempt; redirects render no page. Keep record data in its own editor.
- The Admin's saved wording and layouts are matched by key. Renaming or removing a wording key, a layout `Block` id or a field-card id needs an entry in `shared/live-edit-renames.ts` (rename or `removed`); never rename a nav `copyId`. Regenerate `shared/generated/live-edit-keys.json` with `npm run live-edit:keys` (a generator, not a check) and commit it. CI fails on a stale manifest or a key lost without an entry. Details: `docs/live-text-editing.md`.
- Write or update tests for every delivered AC and for edge cases and regressions the change risks, each at the cheapest level that proves the point:
  - **Vitest** (`tests/`) for everything it can prove: a rule, a calculation, formatting, a permission, what an endpoint returns, what a component shows. Don't test it again in the browser.
  - **Playwright** (`tests/e2e/`) for what only a real browser shows: a new page, a new flow across pages, layout, drag and drop, focus and keyboard, print, offline.
  - A change to a screen that already has a browser test extends that test, with a step or more assertions. A new test or a new spec file is for a new page or flow.
  - **How a browser test waits.** It waits for what a person would see, not for the address: after a click that opens a page, wait for that page's heading or content before the next step, because `toHaveURL` passes while the old page is still on screen. After a save, wait for its result (the saved value, or a button that only a saved record has) before leaving the page. Positions are measured inside a retry, because an element has no box while it is redrawn: `boxOf` from `tests/e2e/box.ts`, or `await expect(async () => { … }).toPass({ timeout: 5_000 })` around the measuring and its assertions; `npm run lint` fails on `(await x.boundingBox())!` inside `expect.poll`, which ends at the first missing box. A list that is still loading is not picked from. A spec that watches for loading states starts its watch with `watchOnceLoaded` (`tests/e2e/loading.ts`). Never a fixed wait (`waitForTimeout`), a wait for a quiet network (`networkidle`) or a forced click, and never a longer limit to get a test through; `npm run lint` fails on the first three. What to wait for instead: a page with its content, `pageLoaded` (`tests/e2e/loading.ts`); a reload of a page whose layout was just saved, `reloadWithLayout` (`tests/e2e/settings/page-grid-helpers.ts`); the end of a slide or a fade, `motionEnded`; a request, `requestEnded`; and before "nothing more happened" is asserted, `caughtUp`, which lets the page handle what is queued and draw (all three in `tests/e2e/settled.ts`). A wait built into the app (a search that starts after a pause) is passed with `page.clock`, not sat out.
- **Changelog entry**: a PR that changes something a user can see adds one new file in `changelog/unreleased/` (`flow-123-short-slug.json`; format in `changelog/README.md`): kind `New`, `Improved` or `Fixed`, one plain-words sentence for staff, the area, an optional app path and the keys. Staff read it in Help › What's New after the next release, so write what they will notice, not what the code does; never a FLOW key or a code term in the sentence. A batch PR may list several entries in its file. A PR that changes nothing visible (tests, CI, docs, refactors) adds none and, if it touches `src/` or `worker/routes/`, gets the `no-changelog` label as soon as it is opened (CI's `static` job reads the label when it runs; after adding it later, re-run the failed job).
  - Good: `{ "kind": "Improved", "text": "The staffing person picker shows who is free, busy part of the day or unavailable.", "area": "Staffing", "link": "/staffing/schedule", "keys": ["FLOW-123"] }`
  - Good: `{ "kind": "Fixed", "text": "BEO prints and PDFs show the header on the first page only.", "area": "Documents", "keys": ["FLOW-130"] }`
  - Bad: `"FLOW-123: PersonPicker popover with availability"` (a ticket key and a component name; staff don't know either).
  - Bad: `"Refactored useCardRows to read real values while editing"` (describes code, and nothing a user can see changed: no entry, `no-changelog` label instead).
- **Stale tests**: before committing a behavior or wording change, grep `tests/` and `tests/e2e/` for the old label, role name, `<T id>`, route, `Block` id or error text, and update every hit in the same commit.
- **UI changes**: every screen whose layout the change touches has a layout check at **1280×800 with the editor open** (`startEditing`, the inspector docked): the changed controls are visible and `expectNoCrowding` passes on them. Add the changed controls to the screen's existing layout test; write a new one only when the screen has none. Narrow screens hide crowding that wide ones don't.
- While coding you may run single checks (`npm run typecheck`, `npx eslint <files>`, `npx vitest run <test files>`), never Playwright (§3). Before a push, run the pre-push check in §4.5; CI remains the authority.
- **Parallel work.** Both Claude Code and Codex may delegate disjoint implementation work within a batch or epic (§9). Serialize changes sharing a mutable contract or file. Verify the integrated result before publishing.
- Exclude generated files when reading diffs: `git diff origin/main... -- . ':!drizzle/meta' ':!package-lock.json' ':!shared/generated'`. Filter `gh pr diff` the same way; never read a snapshot diff.
- For ticket work use `FLOW-123: <imperative summary>`. Stage only files you changed for the current assignment.

### 4.4 Before the PR
1. Mark each AC delivered or not delivered. Unfinished or untested work is not delivered.
2. If any AC is not delivered, complete §6 first.
3. List manual checks the developer must do for anything automated tests cannot cover.
4. Changelog: a user-visible change has its `changelog/unreleased/` file; anything else touching `src/` or `worker/routes/` gets the `no-changelog` label (§4.3).

### 4.5 Open the PR
**Pre-push check**. Before every push, including a push that only merges `main` (§4.6 step 3), `npm run verify` must pass: what CI's `static` and `unit` jobs would run for the branch's diff from `origin/main` (both typechecks, ESLint on the changed files, docs links and code paths, the import circles, the migration order, the live-edit keys manifest, the repository index, and the Vitest tests related to the diff, including source-scanning tests; CI itself runs both Vitest suites whole). A docs-only branch runs only the docs link check. One line per check; full output only for a failure, with the whole log under `.git/flowbase-verify/`.

Playwright does not run before a push: write and update the specs (§4.3), push, and let CI run them. Fix a Playwright failure from CI's result (§4.6).

Claude Code: a `PreToolUse` hook (`.claude/settings.json`, `scripts/verify-hook.mjs`) runs `npm run verify` before any `git push` and blocks the push when it fails; a commit that already passed is not run again. Codex has no such hook: run `npm run verify` yourself before every push, and push only when it passes. Fix a failure before pushing; never bypass the check.

Push once, when all commits are ready. Every push to an open PR re-runs CI. Open it **ready for review**, not as a draft: draft and ready PRs run the same CI, every suite your change can affect, each one whole; after the merge `main` runs the suites again only when it cannot take that run's result over (§2).
```sh
git push -u origin <branch>
gh pr create --base main --title "FLOW-123: <summary>" --body-file <file>
```
Tracked PR body (omit empty sections and leave tracker references out of ticket-free work):
```markdown
Linear: [FLOW-123](https://linear.app/sybertechlabs/issue/FLOW-123)
Closes FLOW-123

## Summary
- <what changed and why>

## Acceptance criteria
- [x] AC1 <short text>
- [ ] AC3 <short text> → FLOW-130

## Tests
- <test file>: <what it covers>
- <test removed or skipped, or disable comment added>: <the reason>

## Changelog
- <the entry's sentence, or "None: nothing visible (no-changelog)">

## Manual checks
- <steps for the developer>

## Follow-ups
- FLOW-130
```

**Tests taken away and findings switched off are named.** A test the PR removes, a test it skips or marks `fixme` or `todo`, and every comment it adds that switches a lint or type finding off (`eslint-disable…`, `oxlint-disable…`, `@ts-expect-error`, `@ts-ignore`, `@ts-nocheck`) is listed under **Tests** in the description, with the reason: what replaced the test, why it cannot run, why the finding is wrong there. A test that was split or renamed is named too, with what it became. The comment itself carries its reason after ` -- ` (`// eslint-disable-next-line no-control-regex -- terminal colors start with the escape character`); `npm run lint` fails on a disable comment without one and on one that no longer silences anything. CI lists the same three things in the run summary of the `changes` job (`scripts/test-changes.mjs`), read from the changed lines, so a reviewer sees them whether or not the description names them. Never remove, skip or silence a test to get a run green.

One `Closes FLOW-<n>` line per delivered ticket, right under the `Linear:` line, so the merge closes it. Name follow-ups and partly delivered tickets without a closing word (`closes`, `fixes`, `resolves`, `completes`, `implements`) anywhere in the PR, so the merge leaves them open.

### 4.6 CI and hand-off
1. `gh pr checks <pr> --required --watch` (`--required` looks only at `ci-ok`, the run's result, §2)
2. On failure: Claude Code asks the **`ci-triage`** subagent (PR number or run id), including for CI auto-fix events, and works from the list it returns; never read `--log-failed` or job logs in the main conversation. Codex runs `node scripts/ci-failures.mjs --pr <number>` (or `--run <run id>`), which prints the same list. Fix, commit, run the pre-push check (§4.5), push once.
   - **Read a red `lane` first.** It runs only the spec files your branch adds or changes, answers in about three minutes, and retries nothing (`docs/development.md`, "The lane"). `gh pr checks <pr> --watch --fail-fast` ends as soon as it fails. Fix it and push without waiting for the other jobs: the push cancels the old run. A test that passed the first time and failed in a repeat is unsteady: make it wait for what it checks; never push again just to get a green run.
   - After 3 failed fix attempts, stop and report. When the developer has turned on CI auto-fix for the PR, the same limit applies to fixes you push on its events. The one exception is a combined PR (§5.2), which keeps fixing until the full suite passes.
3. To bring the branch up to date with `main`, `git merge origin/main` and push that merge on its own, with no other changes, so CI runs only the essentials (§2). The pre-push check (§4.5) runs for this push too. Never rebase.
4. When CI passes, report to the developer: PR link, CI result, follow-up tickets, manual checks. Then stop.

### 4.7 After hand-off
- Changes requested: same branch, same PR, then §4.6.
- Merged: automation moves the ticket to Done. Clean up (§4.8).
- Closed without merging: leave the tickets as they are unless the developer instructs. Clean up (§4.8), but keep the remote branch unless all its commits are in `main`.

### 4.8 Clean up
Do this as soon as you learn that one of your PRs merged or closed (a PR event, the developer telling you, or the check at the start of your next task, §4), from the main checkout or your own agent worktree (§1), never from the worktree you are removing. It never touches the permanent checkouts and branches in §1, or another agent's branches.
1. **Find your finished branches.** For each of your local ticket branches (`git branch --list "claude/*"`; Codex: `"codex/*"`), look up its PR: `gh api "repos/seethesy/Flowbase/pulls?state=all&head=seethesy:<branch>" --jq '.[0] | "\(.number) \(.state) \(.merged_at)"'`. Clean up only a branch whose PR is `closed`. A branch with an open PR, or with no PR and commits that are not on `origin`, stays.
2. **Remove its worktree**, if it has one (`git worktree list`): `git worktree remove <path>`, then `git worktree prune`. If git refuses because the worktree has changes, stop and report them; never add `--force`.
3. **Delete the local branch**: `git branch -D <branch>` (squash merges leave commits that `git branch -d` does not see as merged). For a PR that closed without merging, first check that `git log origin/<branch>..<branch>` prints nothing, so no unpushed work is lost; otherwise stop and report.
4. **Delete the remote branch** when the PR merged, or when it closed and `git merge-base --is-ancestor origin/<branch> origin/main` succeeds (all its commits are in `main`): `gh api -X DELETE repos/seethesy/Flowbase/git/refs/heads/<branch>`. The PR page can restore it. Otherwise keep it: the developer decides what happens to closed, unmerged work.
5. **Delete build and test output** you left in the checkout: `dist/`, `test-results/`, `playwright-report/`, `coverage/`, `e2e-timings/` and any `*.tar.gz`. Delete them by name (`rm -rf dist test-results`; PowerShell: `Remove-Item -Recurse -Force dist, test-results`), never with `git clean` (§3). `node_modules/`, `.env*` and `.dev.vars*` stay.
6. Run `git fetch --prune` so deleted remote branches drop out of `git branch -r`, and report in one line what you removed.

Cloud sessions have no worktree and lose their container, so only step 4 applies there.

## 5. Multiple tickets

Use one integration branch and one PR per requested scope. Use §5.2 only to consolidate already open PRs.

### 5.1 Batch PR

- With `implement-batch`, include only the requested batch even if it belongs to an epic. Match its full `batch-<slug>` title segment, including titles with an epic prefix. Respect an explicit list of ticket keys.
- With `implement-epic`, verify project membership and integrate all requested batches into one epic PR. Do not publish individual batch or worker PRs. Resume the same branch and PR on revisions.
- Resolve prerequisites from Dependencies and Linear relations (§8). Map each acceptance criterion to the tests that demonstrate it, including any existing tests affected by the change. Use that evidence in the PR's Tests section.

- Branch: lowest key, e.g. `claude/FLOW-12-short-slug`.
- PR title: every key, e.g. `FLOW-12, FLOW-13: <summary>`. Body: one `Closes` line per delivered ticket (§4.5) and one AC checklist per ticket.
- Commits: the key(s) each commit serves.
- Apply §4.4 to every ticket in scope. Check migrations and regenerate affected indexes and manifests from the combined sources. Follow the relevant project skill context for final checks.

### 5.2 Combined PR
When the developer asks to combine or stack open PRs into one PR (merged onto current `main`, conflicts and migration numbers fixed, the full suite green), use the `combine-prs` skill (`.agents/skills/combine-prs/`). A combined PR runs the full suite on every push, also a push that only merges, and is exempt from the 3-attempt limit in §4.6: keep fixing until CI is green.

## 6. Partial delivery

Allowed. Before opening the PR:
1. Create one follow-up ticket holding all undelivered ACs (several only if they are separate deliverables). Write it with the authoring rules (§8): the description template, the original's batch, labels and project, summary `<summary> (follow-up to FLOW-123)`, and a "related" relation to FLOW-123. Copy the context it needs; do not just point back.
2. In FLOW-123's description, append ` → moved to FLOW-130` to each moved AC. Never delete or reword the original AC.
3. Redirect unmet prerequisites to the follow-up under §8. Retain an original dependency only when the original still supplies required functionality.
4. List the follow-ups in the PR (§4.5), without a closing word.

## 7. Working efficiently

- Run independent commands and file reads together in one step, not one per step.
- Grep first, then read only the line range you need. Never re-read a file you just edited.
- Use quiet reporters that print only failures: `npx vitest run --reporter=dot <files>`.
- Read CI logs only through the `ci-triage` subagent (Codex: `node scripts/ci-failures.mjs`), or filtered to the error lines; never a whole job log.
- Run `npm run verify` instead of separate typecheck, lint, link and test commands.
- **Finding code and docs.** Start from `REPO_MAP.md`, or from the doc links the task gives you. Read only the feature, shared-capability and architecture docs the change touches; never load all of `docs/` or the whole `docs/repo-index.md` (grep it). Docs can lag: check a doc's claim against the code and tests before relying on it, and fix the doc in the same PR when they disagree. Use the shared implementation the map names instead of writing a local copy. The map lists no consumers: grep for a file's importers to see what a change affects, and remember runtime links (Realtime areas, jobs, `X-Changed-Areas`) that imports don't show.

## 8. Creating and updating Linear issues

Use `create-issues` for all issue work, including §6 follow-ups. Read [Flowbase conventions](../.agents/skill-context/create-issues.md). Reference actual Linear keys, using descriptive titles until a new issue has a key. Resolve open decisions in chat through `refine-decision` before filing. Record answers in Requirements. Omit question sections, sequence tables and implementation plans. For visual choices let the developer choose directly in the preview. Attach actual PNGs of current screens and selected mockups or prototype states to relevant issues. Include links only as supplements.

Group compatible feature issues by module ownership. Prefer grouping related batches from a common Linear project into an epic when they ship together. Keep numbered feature areas distinct from dedicated epic projects (§1). Use the same priority on every issue in the batch. Map `comp-1` to No priority, `comp-2` to Low, `comp-3` to Medium, `comp-4` to High and `comp-5` to Urgent. Reassess the entire batch when scope or membership changes. Rate each epic separately with a project label.

- In Dependencies, name the actual prerequisite, its Linear key and what it provides. Within one batch write “Requires <key> in this batch for <reason>” on the dependent issue. Do not create a native blocker between batch members.
- Across batches, each actual supplier blocks every active issue in the consuming batch, including across epics. Its siblings gain no links unless they supply their own prerequisite. Identify the direct consumer in the peers' Dependencies notes. Use Related for coordination alone.
- Exclude transitive-only links, shared files, preferred order and open questions. Check issue and batch graphs for cycles. Recheck both sides on membership changes, splits, completion or partial delivery. Redirect work to the true supplier. Remove an obsolete relation only after verifying no remaining prerequisite requires it. Read back changes and respect exclusions.

## 9. Agent skills

See [skill routing](../AGENTS.md#skill-routing) for commands, including `testing-audit` for testing and CI reviews of this repository.

Both clients load the current checkout's `.agents/skills/<name>/SKILL.md` and apply `.agents/skill-context/<name>.md` when present. The `.claude/skills` symlink points to that same tree. Ignore other installations of these skills during project work. The local copy works without access to the private source.

For skill creation or maintenance use `create-skill` from any chat. Edit the private `seethesy/agent-skills` source for shared skills, project-specific skills managed there and common workflow guides. Include related documentation. Keep project-specific overrides here, outside the synchronized directories. Never edit managed copies directly. The sync workflow opens or updates a review PR and never merges it. Skill work and scheduled documentation maintenance require no ticket, synthetic key, status change or closing reference. Keep public copies free of private material.

For planning and delivery follow [parallel development](agent-guides/parallel-development.md). Keep issues feature-based. Forecast source, test, configuration, migration, generated and documentation writes across modules, open PRs and active assignments before grouping or dispatching work. Assign one owner per overlapping change. Use isolated subagents for independent research, implementation or verification when helpful, including within a batch. The coordinator integrates and validates the combined result. Only the coordinator pushes and opens the PR. Recheck ownership when the scope changes.

Keep required feature docs, maps and generated outputs with their implementation. For optional cleanup add a Docs follow-up note to the PR with the path, section and behaviour to check. [Documentation maintenance](agent-guides/documentation-maintenance.md) covers the scheduled review and a single docs PR per repository.

For a ticket-free project PR, use a descriptive branch and title, summarize the changes and report verification. No tracker transitions apply. Respect §§3 and 4.5. When adding, removing or renaming skills, keep local routing, maps and references current.
