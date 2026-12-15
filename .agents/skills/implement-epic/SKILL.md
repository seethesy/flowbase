---
name: implement-epic
description: Implement the eligible unfinished coding issues in a Linear project, or in a named set of batches or issues, as one coordinated epic. An orchestrator builds a dependency graph, runs subagent workers in parallel isolated worktrees where safe, integrates their work in graph order on one branch, verifies acceptance criteria, delivers a single PR, and reports incomplete work. Use when asked to implement, execute, or resume a Linear project, an epic, or a list of batches; not for planning-only requests, single-issue work, audits, or unspecified projects.
---

Read `.claude/skills/implement-epic/SKILL.md` and follow it, with `.claude/skills/implement-epic/references/flowbase.md`, which maps it onto `docs/agents-workflow.md` and wins where they differ. The epic is the Linear project, or the list of batches, in the developer's request. Codex and Claude Code share that one copy; where it names the `ci-triage` subagent, run `node scripts/ci-failures.mjs --pr <number>` yourself, and run batches one after another instead of in parallel workers.
