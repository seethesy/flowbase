---
name: implement-epic
description: Implement or resume an entire Linear epic, project or explicitly named group of batches as one coordinated change with parallel workers and one pull request per repository.
---

# Implement an epic

Use the target checkout's instructions, `docs/agents-workflow.md`, `docs/agent-guides/parallel-development.md` and `.agents/skill-context/implement-epic.md` where present. Follow [the shared delivery procedure](../implement-batch/references/delivery.md) for execution, verification and handoff. Use `implement-batch` for a single requested batch and `create-skill` for ticket-free skill maintenance.

## Bound the work

- Resolve the exact project, team, repository and authorized base from the request and live data. Read the project description, relevant milestones and decisions. Page through all issues and any sub-issues, deduplicating by actual Linear key. A parent can simply describe its children. Count each deliverable once.
- A named subset or list of batches is the entire scope, even across projects. Include another repository only when explicitly in scope. Keep cross-repository dependencies and release compatibility visible in each relevant PR.
- Confirm batch membership and each issue's disposition, including excluded or already satisfied work. A project-level requirement needs evidence too. Reconcile additions and changes on resume and before publication. Avoid silently expanding scope after the initial snapshot.

## Coordinate one delivery

Create or resume **one epic branch and one PR per repository**. Keep each issue's changes traceable in commits and PR evidence. Do not open child, stacked or per-batch PRs for an epic run. If an existing branch policy prevents this, report the constraint before publishing.

1. Internally map prerequisites, module ownership, high-conflict files, open PRs and active work across epics. Model only actual supplying issues as prerequisites. Apply the delivery procedure's batch-wide incoming check before starting any work in a dependent batch.
2. Assign independent modules to workers when useful. A batch can span several workers. One worker can also cover closely coupled issues. Prefer ready work that unblocks other work. Use explicit milestones and stable Linear keys as tie breakers. Complexity-based priority describes effort, not an integration dependency.
3. Merge verified work onto the epic branch. Reassess readiness after each integration and launch newly independent workers from the updated commit while other workers continue. When the next batch depends on a change in this epic, verify it on this branch before starting consumers.
4. Keep clear checkpoints of the verified branch tip, unfinished work, blockers and outstanding checks outside tracked files. On resume, compare them with live issue revisions, PR heads and code. Reuse valid evidence. Repeat invalidated checks and complete outstanding requirements.
5. Review the final integrated tree and publish through the one epic PR. If only a verified independent subset can ship, mark its scope precisely, retain follow-ups and resume on that same PR. Report blockers and outstanding decisions. Omit implementation plans, dependency graphs and sequencing tables unless requested.
