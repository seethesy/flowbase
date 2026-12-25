# Implement Batch in Flowbase

`docs/agents-workflow.md` is the source of truth for implementing FLOW issues (CLAUDE.md, AGENTS.md). Read it in full first. This file says where the generic skill maps onto it and where Flowbase is stricter. Where they differ, the workflow and this file win.

## Finding and checking the batch

- Issues live in Linear, team `FLOW`. A batch is the issues whose title carries `batch-<slug>` (after `epic-<slug>` when the batch is in an epic); implement them in the order of each issue's `Batch: n of m` line and their "blocks" relations (§5.1). Keys the developer names in the request are the whole scope: never pick up other backlog work.
- Read every issue with its comments, labels and relations (§4.1). Every "blocked by" issue must be Done (merged into `main`) unless it is in the same batch; otherwise stop and report which blocker is not Done.
- Issues whose title ends with "(manual)" are the developer's. Never implement them; say so in the task table.
- New issues carry no open questions. An older issue may still have a Developer Questions section with an unanswered Q: ask each unanswered Q in chat by number, implement only what it does not affect, and write the answer into the issue as `A#:` (§4.1).

## Branch and parallel work

- One Batch PR for the whole batch (§5): branch from the lowest key (`claude/FLOW-12-short-slug`; Codex `codex/…`), or the branch a cloud session assigns. Start clean from your base branch brought up to date (§4.2); never stash, reset, rebase or force-push (§3).
- The code for one batch is never split across subagents (§4.3). Subagents may only run independent side jobs, such as researching the next issue. Ignore the skill's parallel-worker option for code.

## Validation

- Before coding, write the AC-to-test map (§5.1): for each AC the test that proves it, and existing tests the change will break. It becomes the PR body's Tests section.
- Locally you run only single checks while coding (`npm run typecheck`, `npx eslint <files>`, `npx vitest run --reporter=dot <files>`) and `npm run verify` before every push (§4.5). **Never run Playwright locally**, not even one spec, and never the full suite, the DB tests or `npm run build` (§3). Write and update Playwright specs, push, and let CI run them.
- So the skill's "full test suite against the final combined state" is **CI** on the PR: it runs the tests the change affects (§2). For a risky cross-cutting change, dispatch the full suite on the PR (§2). CI is the only test authority; a check that only CI can run is `Pending` until CI reports it.
- Frontend changes follow `docs/design-standards.md` (§4.3, "Frontend code"): read the parts the change touches before writing it.
- Test each AC at the cheapest level that proves it: a browser test only for what only a real browser shows, and a change to a screen extends the test it already has (§4.3). The 1280×800 editor-open layout check with `expectNoCrowding` joins the screen's existing layout test when there is one. Grep tests for old labels, routes and ids before committing a wording or behaviour change (§4.3, "Stale tests").

## Failures

- Read CI failures only through the `ci-triage` subagent (Codex: `node scripts/ci-failures.mjs --pr <n>`), never whole logs (§4.6, §7).
- **After 3 failed CI fix attempts, stop and report** (§4.6), also when the developer has turned on CI auto-fix for the PR. The skill's "two materially different attempts" rule is for a local blocker; the CI limit is the workflow's.

## Delivery

- Push once when all commits are ready; open the PR **ready for review**, never a draft (§4.5). Title: every key (`FLOW-12, FLOW-13: <summary>`). Body as §4.5 and §5.1: one `Closes FLOW-<n>` line per delivered issue under the `Linear:` line, one AC checklist per issue, Tests, Changelog, Manual checks, Follow-ups. Cloud sessions put their attribution lines first.
- Changelog: a user-visible change adds one file in `changelog/unreleased/`; a change to `src/` or `worker/routes/` with nothing visible gets the `no-changelog` label (§4.3).
- Never merge, and never move a Linear status: merging is the developer's, and the Linear GitHub app moves issues (§2).
- Partial delivery (§6): one follow-up issue for the undelivered ACs, written with the `create-issues` skill and its `references/workspace.md`, "related" to the original (not "blocks" it); ` → moved to FLOW-n` after each moved AC; name partly delivered issues without a closing word.
- No tracking history in the repository (§4.3, "No tracking history in the repository"): docs, comments, test names and skills describe the behaviour and cite no FLOW keys, AC or Q numbers, PR numbers, batch names or dated decisions; `npm run verify` fails on a FLOW key. Keys go in branches, commits, the PR, Linear and changelog `keys`.
- After the PR merges or closes, clean up (§4.8).

## Reporting to the developer

Use FLOW keys, give the PR link and CI result, and write manual checks as Windows PowerShell steps that say exactly where each one runs (which folder and terminal, or which site and page).
