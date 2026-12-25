# Parallel development

## Plan by module

Keep each issue focused on a feature outcome, including tests. Before assigning a batch, trace the affected modules in the repository map, callers, shared interfaces and generation commands. Group compatible work that changes the same module under one owner. Prefer an epic for related batches in one Linear project. Keep independent release boundaries intact.

Internally record each batch's owner, base commit, likely and uncertain write paths, shared contracts, prerequisites, and validation. Distinguish read-only references from edits. Keep the assignment list in a shared coordinator's brief outside tracked files. Agents in different chats need the current reservations in their briefs, including unpublished edits. An absent PR does not mean a path is free. Omit sequencing tables and implementation plans from issue creation replies.

## Detect collisions

- Compare proposed writes across batches, open PRs targeting the same base (including drafts and bots), and active assignments. Include generated paths, both sides of renames, central tests, registries, documentation, migrations and lockfiles. Flag incomplete visibility.
- Use recent history as a candidate list. In a POSIX shell run `git log -100 --no-merges --format= --name-only origin/main | sed '/^$/d' | sort | uniq -c | sort -rn | head -20`. Check which symbols or sections change. Frequent edits are a signal, not proof.
- For each open PR obtain the complete changed-file list through GitHub or `gh pr diff NUMBER --name-only`. A path shared by independent readers is safe. Sequence competing edits to a function, contract, migration number, generated output or document section. Assign one owner to regenerate outputs from the integrated sources. Avoid copying one branch's generated output over the other.
- Separate real prerequisites from scheduling. Record within-batch dependencies in issue text. A direct external prerequisite issue blocks every issue in the dependent batch. Never expand to the prerequisite's siblings merely because they share its batch.

## Implement and integrate

Use one coordinating owner and one delivery branch per requested scope. An epic yields one PR per repo, a standalone batch one PR for that batch, and a single issue one PR. Never split a requested scope into worker PRs. Worktrees isolate local edits, while the assignment list coordinates ownership across them.

Delegate independent research, implementation or tests when helpful and available. Give each writer its own worktree, base revision, paths, tests and return format. Workers return changes and evidence to the lead. They do not publish, mutate the tracker or touch another worker's checkout. When a new write overlaps another reservation, pause that edit and agree on ownership. Continue independent work.

Compare actual paths with the forecast using `git diff --name-only origin/main...HEAD` and `git status --short`. Repeat the overlap check before handoff and after integration. Preserve both behaviors on a shared change. Rebuild generated outputs and check migration order, contracts and affected consumers. Run project verification on the combined state. For overlapping open PRs, the developer merges one at a time, then the next owner incorporates current main, regenerates and rechecks. Release reservations after integration or explicit handoff.
