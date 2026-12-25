---
name: combine-prs
description: Combine several open Flowbase PRs into one combined (stacked) PR on current main - merge them, fix conflicts, renumber clashing migrations, run the full CI suite and keep fixing until green. Use when asked to combine, stack or bundle open PRs so they merge once.
argument-hint: <PR numbers, or "all open PRs">
---

Combine these open PRs into one PR: $ARGUMENTS

Read `docs/agents-workflow.md` first (§3 hard rules, §4.5 pre-push check and PR body, §4.6 CI, §4.8 clean up, §5.2). Everything there applies, with two differences: this PR runs the **full** CI suite on every push, also on one that only merges branches in (which CI would give the essentials), and the 3-attempt limit in §4.6 does **not** apply. Past combined PRs to copy the shape from: #265, #271, #280, #291.

Never push to, close or merge the original PRs; closing and merging is the developer's (§2). Never run Playwright locally (§3); CI is the e2e check.

## 1. Pick the PRs
1. List the open PRs: `gh api "repos/seethesy/Flowbase/pulls?state=open&per_page=100" --jq '.[] | "\(.number) \(.draft) \(.user.login) \(.base.ref) \(.head.ref) \(.title)"'`. When the developer named PRs, take exactly those.
2. For "all open PRs", **leave out** any PR that is waiting on something, and say why:
   - a draft, or a PR whose body, review or comments say it waits on something ("merge after FLOW-123", "do not merge yet", changes requested, a question to the developer still open);
   - a ticket in it that still has an unanswered Q in Linear;
   - Dependabot PRs and other combined PRs (they go in their own PR unless the developer asks);
   - a PR based on another branch than `main` whose base PR is not in the set.
3. When you can't tell whether a PR is waiting on something, ask the developer about that PR, by number, and go on with the clear ones.
4. **Order**: a PR that another PR is built on goes first (fetch both heads as in §2, then `git merge-base --is-ancestor pr/<a> pr/<b>` succeeds). Then put PRs that add migrations in the order their migration numbers already have, and the rest by PR number.
5. Collect each PR's tickets and its `Closes FLOW-<n>` lines from its body (§4.5). Copy only those lines: a ticket an original PR delivers only partly stays without a closing word.

## 2. Build the branch
Cloud sessions use the branch the session assigns. Locally, start from your base branch brought up to date, as §4.2 says, and name the branch `claude/combine-<first PR>-<last PR>` (Codex: `codex/…`).

For each PR, in order:
```sh
git fetch origin "pull/<n>/head:refs/remotes/pr/<n>"
git merge --no-ff pr/<n> -m "Merge PR #<n>: <title>"
```
Never rebase, squash or cherry-pick the PRs; merge them, so GitHub can mark each original as merged.

**Conflicts**: read both sides and keep what each PR meant to do. Never take one side wholesale (`-X ours`, `-X theirs`, `--ours`, `--theirs`) on source, tests or docs. Note every conflicted file and how you resolved it for the PR body. Then `git add <files>` and `git commit --no-edit`.
- `shared/live-edit-renames.ts`: keep every entry from both sides, each part sorted and every name once.
- `shared/generated/live-edit-keys.json` and `docs/repo-index.md`: git joins both sides' lines (`merge=union` in `.gitattributes`), so they rarely conflict but may need repair. After the last merge, run `npm run live-edit:keys` and `npm run repo-map` and commit what they change; never fix either file by hand.
- `package-lock.json`: when both sides changed dependencies, take `main`'s version, keep both sides' entries in `package.json`, and run `npm install --package-lock-only`.
- `docs/features/*.md`, `docs/page-layouts.md`: keep both rules, rewritten in place (§4.3), never as "previously" notes.
- Migrations: see §3 below.

## 3. Renumber clashing migrations
Flowbase's database migrations are Drizzle files in `drizzle/` (`NNNN_<name>.sql`), listed in `drizzle/meta/_journal.json`, with only the newest snapshot kept (`drizzle/meta/NNNN_snapshot.json`). A clash is two PRs adding the same number. Never renumber a migration that is already on `main`.

**Run `npm run db:renumber`** in the middle of each merge that conflicts in `drizzle/`, once every conflict outside `drizzle/` is solved. It writes the list, the SQL files' names and the snapshot, and stages them. Then update every line it prints that still names an old number, look at the tables it says both sides change, commit the merge and run `npm run db:check`. For a merge you already committed, run it afterwards and commit its result on its own.

When it stops, it says why and has changed nothing. Remove the reason if you can (solve the other conflicts, fetch `main`); otherwise, for example when both sides changed the same constraint or one side's snapshot is incomplete, renumber by hand:
1. Keep the PR merged first at its number. Move each later clashing migration to the next free number with `git mv`; its SQL does not change.
2. In `_journal.json`, keep one entry per migration, in number order: the moved migration gets its new `idx` and `tag`, and its `when` must be later than the entry before it (Drizzle skips a migration whose `when` is not newer than the last one applied).
3. Keep only the newest snapshot, renamed to the newest number. Its `id` stays its own; its `prevId` is the id of the migration before it (read that PR's snapshot with `git show pr/<n>:drizzle/meta/<NNNN>_snapshot.json`). Its tables must hold the combined schema: when both migrations change the schema (not data only), add the earlier one's change to it.
4. Grep `tests/`, `docs/`, `worker/` and `scripts/` for each old file name and tag, and update every hit (migration tests, feature notes).
5. `npm run db:check` must pass: it runs the order check and Drizzle's generation, which must report no schema changes and write no file.

## 4. Check, push, open the PR
1. `npm run verify` must pass on the combined tree (§4.5), plus `npm run db:check` when any PR adds a migration.
2. Push once and open the PR ready for review (§4.5). Title: every ticket key, then `combine PRs #a, #b, …`, e.g. `FLOW-12..14, FLOW-20: combine PRs #101, #102, #104-#106`. Body (cloud sessions put their attribution lines first):
   ```markdown
   Linear: [FLOW-12](https://linear.app/sybertechlabs/issue/FLOW-12), …
   Closes FLOW-12
   Closes FLOW-13

   ## Summary
   One PR holding <PRs>, merged onto `main` (<short sha>) in this order. Each original PR keeps its own AC checklist and tests; nothing changed beyond the merge fixes below.

   | Order | PR | Tickets |
   |---|---|---|
   | 1 | #101 <short title> | FLOW-12, FLOW-13 |

   **Not included:** #103 (<why it waits>).

   ## Merge fixes
   - **Migrations:** <old → new numbers, snapshot kept, files updated>
   - **<file>:** <what each side kept>

   ## Tests
   - `npm run verify` passed on the combined branch.
   - Full suite (dispatched): <run link and result>.

   ## Follow-ups
   - Merge with "Create a merge commit" so GitHub marks #a, #b, … as merged; close any of them that still shows open.
   ```
3. Run the **full suite** on the branch, on every push, because a push that only merges gets the essentials from CI:
   ```sh
   gh api -X POST repos/seethesy/Flowbase/actions/workflows/ci.yml/dispatches -f ref=<branch>
   gh api "repos/seethesy/Flowbase/actions/runs?branch=<branch>&event=workflow_dispatch&per_page=1" --jq '.workflow_runs[0] | "\(.id) \(.head_sha) \(.status) \(.conclusion) \(.html_url)"'
   ```
   The dispatched run checks the PR's head commit, so its jobs show on the PR. In a cloud thread, subscribe to the PR's activity to hear when it ends.

## 5. Fix until green
1. On a failure, get the list from the `ci-triage` subagent with the run id (Codex: `node scripts/ci-failures.mjs --run <run id>`).
2. Fix every failure on the list in one commit where you can, run `npm run verify`, push once, and dispatch the full suite again.
3. Repeat until `ci-ok` passes on a full run at the PR's latest commit. Read the job `ci-ok` (`gh api "repos/seethesy/Flowbase/actions/runs/<run id>/jobs?per_page=100" --jq '[.jobs[] | select(.name == "ci-ok")][0].conclusion'`), not the run's own result: a run whose failed browser tests passed their second look stays failed in GitHub's list with a green `ci-ok`, and `ci-failures.mjs` marks it "ci-ok passed". **There is no attempt limit for a combined PR**: keep fixing. A test that failed and passed on its retry is flaky, not failing; name it in the PR body.
4. A test that also fails on `main`'s latest full run is not caused by the PRs: fix it here too when the fix is clear, and say so in the PR body.
5. Stop and ask the developer only when a fix needs a product decision, or would change what one of the original PRs meant to deliver.

## 6. Report
When the full suite is green, send the developer: the PR link; the PRs included, in order, with their tickets; the PRs left out and why; the migration renumbering and conflicts fixed; the full-suite run link; and the original PRs to close after the merge (merging with a merge commit marks them as merged).

After the developer merges it, clean up (§4.8) the combined branch and the included PRs' branches: every commit in them is now in `main`.
