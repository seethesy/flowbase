# Implement Epic in Flowbase

`docs/agents-workflow.md` is the source of truth for implementing FLOW issues (CLAUDE.md, AGENTS.md). Read it in full first. This file says where the generic skill maps onto it and where Flowbase is stricter. Where they differ, the workflow and this file win. Everything in `.claude/skills/implement-batch/references/flowbase.md` (readiness, validation, CI limit, PR body, changelog, partial delivery, reporting) applies to every batch of the epic too; read it as well.

## Scope

- An epic is a Linear project in team `FLOW` whose issues carry the `epic` label and an `epic-<slug>` title prefix, a numbered feature-area project (`E00 Platform Foundation` onwards) the developer names, or the list of batches or keys the developer names, which may span several projects. A named list is the whole scope. The repository is `seethesy/Flowbase` unless the developer names `flowbase-ops`; `Flowbase-Data` is private real data and read-only (§1).
- Leave out Done, Canceled and Duplicate issues, issues whose title ends with "(manual)" (the developer's), and issues with an unanswered question (§4.1). List each in the report with its reason.
- Issues have no parents or sub-issues here; the project is the grouping.

## Units of delivery

- The batch is the unit: issues whose title carries `batch-<slug>`, in their `Batch: n of m` order (§5.1). Order batches by their "blocks" relations, then by key. An issue with no batch prefix is a batch of one.
- Default: **one epic PR** holding every batch, on one branch: the branch a cloud session assigns, or locally `claude/FLOW-<lowest key>-<slug>` from your base branch (§4.2). One `Closes FLOW-<n>` line and one AC checklist per delivered issue, issue-scoped commits, and the batch graph in the Summary. Open one Batch PR per batch instead (§5.1) only when the developer asks; then a batch that depends on an unmerged batch waits, because an open PR does not satisfy a blocker.
- Open the PR **ready for review**, not as a draft (§4.5). Never merge. Its pushes run every suite the changes can affect, each one whole (§2); dispatch the full suite on the branch only after a push that merely merged `main` into a large epic.

## Orchestrator and workers

- Claude Code runs the epic as the skill's orchestrator: one worker subagent per batch, never one batch split across workers (§4.3). Codex has no subagents: it runs the batches itself, one after another, in graph order.
- Each worker gets its own worktree and local branch (`epic/<batch-slug>`) cut from the integration branch's current tip, outside the main checkout (§1), for example `../wt/<batch-slug>`. Copy `node_modules` into it as hard links (`cp -al <checkout>/node_modules <worktree>/node_modules`), not a symlink: with a symlink, Vite refuses files outside the worktree root and some Vitest suites fail.
- Keep the brief and the ledger in `.git/flowbase-epic/` of the integration checkout (`worker-brief.md`, `<scope-slug>.md`). The brief points workers at this file, `docs/agents-workflow.md` and the `implement-batch` reference, forbids pushing, PRs, GitHub comments and Linear writes, and asks for `npm run verify` on the worker branch before the report.
- A worker whose batch changes frontend code reads the parts of `docs/design-standards.md` it touches before writing it (§4.3, "Frontend code"); name the doc in its brief.
- Batches that add Drizzle migrations take the next free number in their own worktree; the orchestrator renumbers clashes when it merges them: `npm run db:renumber` in the middle of the merge, then the lines it lists that still name an old number (tests, docs). When it stops, renumber by hand as the `combine-prs` skill describes (§3).
- After each merge run `npm run live-edit:keys` and `npm run repo-map` if the merged batches touched wording keys or added, moved or removed files, then `npm run verify` on the integration branch before the next merge that depends on it. After the last merge, run both whatever the batches touched, and commit what they change: git joins both sides' lines in the two generated lists, which can leave them out of order.
- Remove each worker worktree once its branch is merged and the PR is open (`git worktree remove`, then `git branch -D epic/<slug>`).

## Baseline and checks

- The baseline is `main`'s CI state, not a local full run: never run Playwright, the full suite, the DB tests or `npm run build` locally (§3). If `main` is red (the issue "CI notice: main is red" is open; the same issue titled "main is green" is only a warning), fix that first (§2).
- Each batch passes `npm run verify` before its push; CI on its PR is the check. After 3 failed CI fix attempts on one PR, stop that batch and report it (§4.6); go on with batches that don't depend on it.

## Ledger and resume

Keep the ledger outside tracked files: `.git/flowbase-epic/<scope-slug>.md` in the integration checkout. A cloud session's container is lost when it ends, so also put the next ready frontier and the blocked issues in the last PR's Follow-ups section and the final report.

## Report

Use FLOW keys. Give the run order of the remaining batches and which batch blocks which, the PR links with CI results, and any manual checks as Windows PowerShell steps that say exactly where each runs.
