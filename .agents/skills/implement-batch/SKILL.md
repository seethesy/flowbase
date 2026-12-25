---
name: implement-batch
description: Implement or resume one named Linear batch or an explicit set of related tasks as one verified change and one pull request per repository. Use for batch execution, including a batch within an epic.
---

# Implement a batch

Use the target checkout's instructions, `docs/agents-workflow.md`, `docs/agent-guides/parallel-development.md` and `.agents/skill-context/implement-batch.md` where present. Follow [the delivery procedure](references/delivery.md) for all implementation, verification and handoff steps.

1. Resolve the exact team, project and batch. Find all pages of matching issues, verifying the full batch name in titles even when preceded by an epic name. Check the project, labels, descriptions and linked PRs for mismatches. Distinguish multiple batches with the same name. A supplied key list defines the entire requested scope. A named batch inside an epic stays one batch unless the user requests the epic.
2. Check incoming prerequisites across the **whole batch** and read each issue's Dependencies notes for local implementation prerequisites. Do not infer dependencies from numbering. A required change outside this run must already be available on the target. Avoid duplicating code already assigned to an active epic run.
3. Give the requested batch **one integration branch and one PR per repository**. Resume its owned branch and PR when available. Use subagents for independent modules, tests, investigation or review when they increase speed. Even with multiple workers, only the coordinator publishes. When invoked inside an epic, integrate into that epic's branch and leave publication to the epic coordinator.
4. Account for each requested issue and its verification, incomplete work and follow-ups. Return the concise handoff in the delivery procedure. A planning request by itself authorizes no implementation.

For an entire epic, use `implement-epic`. For skill creation and maintenance, use `create-skill` directly without a ticket.
