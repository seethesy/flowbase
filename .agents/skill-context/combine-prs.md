# Combining PRs in Flowbase

Read `docs/agents-workflow.md` first. Start from the updated agent base on `claude/combine-<first>-<last>` or `codex/combine-<first>-<last>` or use the assigned cloud branch. Do not change the originals.

- Keep all unique entries sorted within their sections of `shared/live-edit-renames.ts`. Rewrite current rules in feature and page layout docs. Reconcile package dependencies from the target lockfile with `npm install --package-lock-only` after merging the manifest.
- After the final merge run `npm run live-edit:keys` and `npm run repo-map`. Commit any resulting changes. The union merge driver can leave generated lists out of order even when Git reports no conflicts.

## Renumber clashing migrations

1. Resolve conflicts outside `drizzle/` first. Run `npm run db:renumber` during a conflicting merge. It stages migration filenames, journal and snapshot. Inspect tables changed by both inputs and update every remaining reference it reports. Complete the merge and run `npm run db:check`. For a previously committed merge, commit the repair separately.
2. If the tool stops, resolve its stated cause first. If manual repair is needed, preserve migrations already on the target. Keep the first new migration at its number where possible. Use `git mv` to give each later unpublished collision the next available number without changing its SQL.
3. Align `drizzle/meta/_journal.json` with one ordered entry per file, updated `idx` and `tag`, and strictly increasing `when` values so Drizzle applies every change.
4. Keep only the newest snapshot under the final number. Preserve its ID, set its preceding ID from the prior migration's snapshot in the original branch and ensure its tables represent both changes. Update old filenames and tags in tests, docs, worker and scripts. Run `npm run db:check` for all migration changes. Generation must show no pending schema change and produce no file.

## Check, publish and monitor

- Never run Playwright or full suites locally. Run `npm run verify` before each push. Use all applicable issue keys followed by “combine PRs” and the PR numbers in the title. Put required cloud attribution first, then original Linear links and only the originals' fully delivered `Closes` lines.
- Dispatch the **full suite on every push**, including merge-only updates, via `gh workflow run ci.yml --ref <branch>` or the equivalent Actions API. Verify the dispatched branch and head with `gh run list --workflow ci.yml --event workflow_dispatch --branch <branch> --json databaseId,headSha,status,url`. In a cloud thread subscribe to PR activity where available.
- Confirm the full run's `ci-ok` job passed at the current head even when the overall run indicator differs. Diagnose failed jobs with the Claude `ci-triage` subagent or `node scripts/ci-failures.mjs --run <run-id>` in Codex. The three-attempt CI cap does not apply to combined PRs. Fix verified problems, run verification and dispatch again after each push.
- Report the full run link and remind the developer to use a merge commit to preserve ancestry. Apply project cleanup rules to owned branches only after confirming merge and checking for later pushes.
