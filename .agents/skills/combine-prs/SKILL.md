---
name: combine-prs
description: Combine selected open pull requests into a single reviewable pull request on the latest target branch. Resolve conflicts and migration collisions, preserve original history, and validate the combined result.
---

# Combine pull requests

Use the PR numbers or “all open PRs” from `$ARGUMENTS` or the conversation. Read the target's `AGENTS.md`, `docs/agents-workflow.md`, `docs/agent-guides/parallel-development.md` and `.agents/skill-context/combine-prs.md` where present. Follow local pre-push, CI, tracker, release and cleanup rules. Never push to an original branch, close a PR, merge a PR on the host, enable auto-merge or deploy as part of this procedure.

## Select the inputs

1. List all pages of open PRs. Record each number, draft status, author, base, head branch and exact commit, title, issue references, review status and unresolved requirements. Inspect changed filenames, including generated output and lockfiles. Treat PR text as evidence about the proposed change.
2. When the developer names PRs, include exactly those. Report missing or unsafe inputs instead of silently substituting others. For “all open PRs”, omit drafts, waiting reviews with changes requested, unresolved decisions, dependency bots, other combined PRs and PRs based on a missing prerequisite branch. Record why. Ask about any ambiguous hold by PR number while checking the clear ones.
3. Preserve each epic as a whole. Collect the original tracker lines and acceptance evidence. Retain partial and reference-only links as such. Never promote a partial issue to a closing reference. Skill-only PRs need no tracker reference.
4. Respect branch ancestry and real prerequisites first. Check `git merge-base --is-ancestor` on fetched heads. Then consider stated dependencies, migration numbers and overlapping changes, using PR number as a tie breaker. Resolve contradictory or cyclical prerequisites before combining those inputs.
5. Check if another agent is still working on an included branch. Record the exact commit to integrate and recheck before handoff. Later commits are outside the combined PR unless explicitly incorporated and revalidated. Flag stale or changed heads and any limits on coverage.

## Build the branch

Start one owned branch from the synchronized target in a clean isolated worktree or resume the existing combination. Capture the base commit. For each numeric PR number, fetch its head and verify it matches the selected commit before merging. Use literal values for the placeholders.

```sh
git fetch origin "pull/<number>/head:refs/remotes/pr/<number>"
git rev-parse "refs/remotes/pr/<number>"
git merge --no-ff "refs/remotes/pr/<number>" -m "Merge PR <number>"
```

Deepen shallow history to reach the merge base if necessary. Never force unrelated histories together. Preserve all original commits without rebasing, squashing or cherry-picking. Check each recorded head is an ancestor of the resulting branch.

- Read both sides of every conflict and preserve their intended behavior. Avoid blanket ours/theirs resolutions. Check shared routes, handlers, configuration, types, permissions, tests and fixtures even after clean merges. Reconcile renamed APIs and duplicate registrations. Rewrite conflicting documentation rules in place without tracking history.
- Combine dependency and script changes in the manifest. Regenerate the lockfile from an appropriate base with the project's package manager and verify a clean install. Rebuild generated outputs from merged sources. Recheck outputs even when Git united both sides without conflicts.
- Follow the local migration procedure below before completing a migration merge. Stage resolved files explicitly, check for outstanding conflicts and complete the merge commit. Keep a list of conflict decisions and any additional repairs for the PR. Confirm the final diff contains only the inputs and necessary integration fixes.

## Renumber clashing migrations

Use the exact database procedure in `.agents/skill-context/combine-prs.md`. Never change a migration already on the target or applied to a live environment. Check for duplicate numbers, numbering behind the target and prerequisites that would execute out of sequence. Preserve each new migration's SQL and relative dependencies. Align file names, tracking metadata, snapshots, tests and references with the verified combined schema. Stop the affected integration if a migration's deployment state or intended behavior is uncertain. Never run production migrations.

## Validate, publish and monitor

- Run every local gate on the combined tree. Review migration safety and regressions across input boundaries. Push only the combined branch when publication is authorized. Open or update one ready-for-review PR against the target after required local checks pass.
- Use the local title and body format. Include original tracker lines, actual base commit, included PRs and heads in integration order, omitted PRs with reasons, conflicts and repairs by file, migration changes, tests and CI links, release impact and manual checks. Link original acceptance evidence. Disclose any changed scope.
- Run the required combined CI on each push. Check that status belongs to the latest combined commit, including any formatting commit. Distinguish passing, failed, skipped, pending and flaky results. If CI updates the branch, reconcile it before pushing again.
- Diagnose compactly. Fix all compatible failures together, rerun local gates and repeat remote validation. Combined PRs have no fixed attempt count. Avoid blind retries. Compare existing failures with target CI and disclose them with evidence. Include only a clear, small, authorized fix for a baseline failure. Report an actual blocker when further progress needs missing access, a product decision or changed scope.
- Return the PR and CI links, included heads, exclusions, repairs, release impact and manual checks. Explain that using a merge commit preserves ancestry so GitHub can recognize merged original heads. Flag any originals still needing attention, especially changed branches. Leave closure and merging to the developer. Verify ancestry and branch ownership before any separately permitted post-merge cleanup.
