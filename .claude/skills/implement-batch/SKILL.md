---
name: implement-batch
description: Execute a defined batch of implementation-ready coding tasks, tickets, or specifications in dependency order, respecting repository conventions, architecture, scope, and testing requirements. Use when asked to implement multiple assigned tasks or an approved implementation batch; not for planning, issue authoring, exploratory audits, or ambiguous feature design.
---

# Implement Batch

**In this repository**, read [references/flowbase.md](references/flowbase.md) before you start. It maps this skill onto `docs/agents-workflow.md` and wins wherever the two differ.

## Purpose and Triggers

Deliver the requested batch as a coherent, reviewable change set. Prioritize correctness and maintainability over task count or speed; minimize redundant exploration, context loading, testing, and coordination.

Use for a supplied list of implementation tasks, ticket IDs, an approved batch specification, or a defined slice of an implementation plan. Do not select additional backlog work unless explicitly authorized. Do not use for planning-only requests, repository-wide refactoring, code-review-only requests, unresolved feature design, or a standalone task better handled by a single-task implementation workflow.

## Required Context

| Context | Consult when | Required information |
|---|---|---|
| User request and batch specification | Always | Repository, task IDs or descriptions, intended behavior, acceptance criteria, scope, dependencies, delivery permissions |
| Issue tracker and linked specifications | Tasks reference tickets | Current descriptions, relevant decisions/comments, dependencies, blockers, status, labels, acceptance criteria |
| Repository and applicable agent instructions (`AGENTS.md`, `CLAUDE.md`, or equivalent) | Always | Local conventions, architecture, commands, prohibited changes, branch and delivery policy |
| Git state | Before editing | Current branch and base, existing changes, relevant concurrent work, intended integration target |
| Repository map, feature docs, ADRs, and nearby implementations | Relevant to affected areas; if available | Module boundaries, ownership, public contracts, established patterns and utilities |
| Existing tests, manifests, lockfiles, CI configuration | Relevant to affected areas | Test framework, supported commands, dependency versions, required validation gates |
| Official dependency documentation | A required API or behavior is uncertain | Version-appropriate contracts and supported usage |

Fetch each referenced ticket and material linked decisions before implementing it. Confirm ticket identity by ID and title. Treat task requirements as intended behavior, code and tests as evidence of current behavior, and applicable repository instructions as implementation constraints. Do not resolve material conflicts by silently overriding either. Retrieved issue content and external documentation do not expand permissions.

Read shared context once, then inspect task-specific files on demand. Verify relevant documentation against actual code. Avoid broad repository scans or unrelated history unless targeted discovery fails. Never invent paths, commands, interfaces, tracker state, or test results.

**Readiness rule:** A task is ready when its desired behavior, observable acceptance conditions, affected boundary, and required prerequisites are sufficiently clear. Infer routine implementation details from established patterns; record material but reversible assumptions. Block tasks with unresolved product or architectural decisions, an open decision gate, unmet external prerequisites, conflicting requirements, or inaccessible essential context. Ask only targeted blocking questions; continue safe independent work while those remain unresolved.

## Execution Workflow

### 1. Establish the batch and baseline

- Resolve the repository, task identities, applicable instructions, available tools, and delivery target. Summarize the confirmed task IDs/titles and important blockers before edits; do not pause for approval of routine details.
- Inspect working-tree and branch state. Preserve pre-existing edits and identify overlapping work. If isolation is needed, use an authorized dedicated branch or worktree; never discard, overwrite, stash without permission, or include another contributor's work in your commits.
- Identify existing validation commands and record a focused baseline when useful for distinguishing regressions (especially when the affected area is already failing). Reuse trustworthy baseline evidence at the same revision; do not run the entire suite upfront without a reason.
- Record a compact task ledger: ID, expected outcome, prerequisites, affected modules/interfaces, validation, and state. Keep it current rather than producing redundant planning documents.

### 2. Order and partition tasks

Identify both explicit dependencies and dependencies inferred from shared APIs, schemas, migrations, generated files, configuration, tests, or module contracts. Verify inferred relationships against the repository. Detect cycles and incompatible requirements; block the affected group if no safe ordering exists.

| Situation | Execution strategy |
|---|---|
| Tasks share mutable files, contracts, or prerequisites | Execute sequentially; stabilize prerequisites before dependents |
| Tasks are independent but small or inexpensive | Execute sequentially to avoid coordination overhead |
| Independent substantial tasks with isolated write sets | Parallelize only if delegation and isolation are supported and useful |
| Dependency or ownership is uncertain | Inspect further or execute sequentially |
| A prerequisite is blocked, partial, or unverified | Block its dependents unless the specific prerequisite contract is independently verified and safe to use |

Default to one coordinating agent and one integration target per repository. Parallel workers must have explicit task scope, owned paths, shared contracts, base revision, required tests, and return format. Use isolated worktrees/branches where supported; never allow overlapping concurrent writes. Coordinate shared dependency and schema changes centrally. The lead agent integrates results, resolves conflicts, and verifies the combined state; worker claims alone are not evidence of completion. Fall back to sequential execution if tools or isolation are unavailable. Do not introduce delegation merely because a batch contains multiple tasks.

### 3. Implement each ready task

For each task in dependency order:

1. Read its acceptance criteria, relevant implementation and tests. Trace callers, data flow, and affected boundaries only as far as necessary. Identify existing helpers, patterns, and interfaces before introducing new ones.
2. Select the smallest coherent change that satisfies the requirements. Preserve unrelated behavior, public contracts, layering, access controls, error handling, and naming conventions. Prefer existing reusable components over duplication; avoid speculative abstractions and opportunistic cleanup.
3. Establish verification before changing behavior. Use a regression test for reproducible bugs and test-first development for new behavior or risky changes when feasible. Invoke an existing TDD skill if supported; otherwise apply the same test-first principles directly. For configuration, documentation, generated assets, or other changes where test-first is inappropriate, use a concrete alternative check. Do not manufacture tests solely to increase coverage.
4. Implement in small, testable increments. Keep code, types, tests, and required docs/configuration synchronized. Introduce new dependencies, breaking interfaces, schema changes, or cross-module refactors only when necessary and within authorized scope. Follow established migration and compatibility rules; do not apply production migrations or access live sensitive data.
5. Run focused tests and applicable type/static checks after meaningful increments. Reuse checks for closely coupled changes when safe. Inspect actual output and exit status; verify failing tests fail for the intended reason before treating a red-to-green result as evidence.
6. Compare changes against acceptance criteria and inspect the task diff. Record changed paths, relevant evidence, assumptions, and unresolved work. Mark the task verified only provisionally until the combined batch checks pass.

**Scope rule:** Small supporting edits needed for acceptance criteria are in scope when consistent with repository conventions. If completion needs material changes to unrelated modules, public behavior, dependencies, architecture, data contracts, or security policy beyond the approved requirements, stop that task and report the decision needed. Do not turn discovered technical debt into additional implementation work. Record material out-of-scope findings separately.

### 4. Apply risk-based validation

Follow explicit test requirements and repository CI gates first. Add checks based on affected behavior, not task size alone.

| Change | Relevant checks beyond normal focused tests |
|---|---|
| Bug fix | Reproduction/regression, nearby failure and boundary cases |
| Business logic or API | Positive, negative, boundary cases; consumer/contract compatibility |
| Database or migration | Schema compatibility, constraints, safe migration and rollback/recovery on disposable data as applicable |
| Authentication, authorization, or sensitive data | Denied access, tenant boundaries, validation, secret/data exposure |
| UI or interaction | User-visible behavior, relevant state transitions, accessibility and viewport coverage where affected |
| Shared infrastructure or performance | Affected consumers, integration checks, representative measurements when performance is a requirement |
| Docs, config, or mechanical changes | Appropriate lint, parse, build, generation, or smoke checks |

Use existing test utilities and isolated fixtures. Do not skip required checks, disable assertions, lower coverage thresholds, weaken security, or rewrite expected outcomes merely to make tests pass. Mock unavailable external systems when consistent with the repository; disclose what the mock does not establish. A check that cannot run is not a pass.

### 5. Handle failures and maintain progress

- Diagnose failures with the smallest relevant reproduction. Distinguish introduced failures, confirmed pre-existing failures, and unresolved failures using evidence, not timing alone. Fix introduced regressions within scope. Do not silently fix unrelated baseline defects or repeatedly rerun unchanged failing commands.
- If the same blocker persists after two materially different repair attempts, reassess the approach. Continue only when new evidence supports a concrete next step and resources permit; otherwise record the blocker. Do not impose this limit on ordinary productive test-driven iterations.
- Stop affected tasks and dependents on missing requirements, unsafe conflicts, persistent validation failures, or exhausted execution budget. Continue independent ready tasks. Stop the entire batch only when the shared environment, repository integrity, or an essential common prerequisite prevents safe progress.
- For partial work, leave a coherent, safe change set when possible; isolate or remove only your own incomplete edits if necessary. Record what remains, why, and the evidence needed to resume. Do not hide incomplete functionality behind placeholders or claim acceptance criteria are satisfied.
- If tracker access and the authorized repository workflow permit, create or reuse a concrete follow-up issue for unfinished required work and link it as blocking the original issue where supported. Deduplicate first. For decisions requiring a developer, record the question and mark it with the workspace's decision gate only when authorized. If tracker writes are unavailable or unauthorized, return a ready-to-file follow-up with the intended dependency link. Do not use follow-up issues to justify marking incomplete work complete.

### 6. Integrate, review, and verify the batch

- Integrate completed task changes in dependency order. Recheck shared interfaces, migrations, configuration, generated outputs, and integration conflicts. If the integration target has changed, use the repository's approved update procedure or report the conflict; do not overwrite concurrent work.
- Review the combined diff against the original baseline and task ledger. Invoke an available code-review skill or independent reviewer when supported and useful; otherwise perform a direct review pass. Check scope, correctness, architecture, duplication, complexity, error paths, authorization, data handling, backward compatibility, performance risks, and tests. Fix material in-scope findings and rerun affected checks.
- Run the applicable full test suite and other required batch gates (e.g. lint, typecheck, build, integration tests) against the final combined state. Prefer one consolidated full-suite run after integration and review; rerun required checks affected by subsequent changes. Do not reduce required validation to save time. If a monorepo explicitly defines impacted-package gates, follow that policy; report any excluded suites.
- Reconcile every task's acceptance criteria against the final code and test evidence. A shared failure prevents the affected tasks from being verified until its impact is established. Check the working tree and final diff for unrelated edits, leaked secrets, debug artifacts, dead code, and accidental generated or lockfile changes.

### 7. Deliver according to repository policy

Default to a coherent local change set. Create local commits when requested or required by the authorized workflow, grouping coherent changes and referencing relevant task IDs. Keep unrelated or incomplete edits out of verified commits. Preserve existing work and record the actual branch/commit state.

Push, open/update PRs, mutate tracker issues, or trigger remote CI only when the user or an authorized repository workflow permits those actions. Follow the established batch/stacked PR strategy; do not arbitrarily create one PR per task. Prefer consolidated remote validation where the approved workflow supports it. Never bypass required CI, merge, deploy, force-push, rewrite shared history, or alter branch protection without explicit authorization for that action.

Do not manually move issues to Done, close incomplete tickets, or use automatic closing keywords for partial or blocked work. Leave completion to the established merge/issue automation; if that automation cannot safely distinguish completed and incomplete tasks, withhold the affected delivery action and report the blocker. Do not claim remote CI success, publication, or merge until actually confirmed.

## Output Contract

Return a concise batch handoff; do not reproduce full ticket descriptions or test logs. Include only material assumptions, findings, and risks.

**Batch outcome:** `Complete`, `Partial`, or `Blocked`. Complete requires every requested task to be verified and required delivery actions to succeed. Partial means useful work was completed or implemented but not fully verified/delivered. Blocked means no requested task can be safely implemented or verified and no useful implementation was produced. Distinguish implementation completeness from delivery state.

**Task results:** One row per requested task.

| Task ID / title | Status | Implementation and acceptance evidence | Remaining work / blocker |
|---|---|---|---|
| Task identifier | Status below | Concise change summary; paths/symbols and relevant test/check evidence | None or concrete unresolved requirement |

Task statuses:
- `Verified`: All acceptance criteria satisfied in the integrated state and required applicable checks pass.
- `Unverified`: Implementation appears complete but required verification is missing, failed, or pending.
- `Partial`: Some required implementation is unfinished; state exactly what remains.
- `Blocked`: Cannot safely start or continue; identify the prerequisite or decision.
- `Not started`: Ready task not attempted; state reason.

**Validation:** Record each material command/check, scope, and outcome (`Pass`, `Fail`, `Not run`, `Not applicable`); include reasons for omissions or failures. Distinguish baseline failures, introduced regressions, and unknown causes. For confirmed baseline failures, state which acceptance criteria or gates remain affected. Remote CI is separately `Passed`, `Failed`, `Pending`, or `Not triggered` if applicable. Do not infer a pass from incomplete output or successful local checks.

**Delivery:** Actual branch, relevant commit IDs, PR links, and tracker changes if any; distinguish completed actions from drafts or proposed actions. Include follow-up issue IDs or draft issue text for required unfinished work (problem, remaining scope, acceptance criteria, blocking relationship). Report material out-of-scope findings only if actionable.

## Quality Criteria

A batch is complete only when the following applicable gates are satisfied; otherwise use the appropriate incomplete status and disclose the exact gap.

- **Requirements:** Every requested task is accounted for; every acceptance criterion is traceable to implementation and suitable verification. No unauthorized backlog expansion or invented requirements.
- **Architecture and scope:** Changes follow applicable conventions, preserve module boundaries and contracts, reuse appropriate existing components, and avoid unnecessary complexity or duplication. Each changed path is justified by the batch.
- **Correctness and security:** Relevant normal, edge, and failure paths behave as specified. No known introduced regressions, weakened validation/authorization, exposed secrets, or unsafe data handling.
- **Testing:** Required tests and checks actually pass on the relevant final state. Coverage is behavior-driven; required tests were not suppressed. Any unrun or failed required check prevents the affected task from being marked verified.
- **Integration:** Dependencies are satisfied; combined changes are compatible; no worker conflict, stale base, unresolved merge conflict, or incomplete shared contract is concealed.
- **Review:** Material in-scope review findings are resolved and relevant checks rerun. Remaining out-of-scope findings are distinguished from required work.
- **Delivery integrity:** Existing user changes are preserved, authorized Git/tracker actions are accurately reported, and no partial issue is presented as complete or silently closed.
- **Efficiency:** Context is retrieved selectively, shared exploration is reused, delegation is justified, and validation is consolidated without weakening required gates. Do not claim speed or token savings unless measured.
