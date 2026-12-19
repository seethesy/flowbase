# Flowbase agent instructions

`docs/agents-workflow.md` is the single source of truth for implementing FLOW tickets, creating or updating Linear issues, branches, PRs, and testing. Read it in full before you implement a ticket, change the repo or touch Linear, and follow it exactly. A question you can answer without doing any of those needs no read. Do not add workflow rules to this file; change that document instead.

**Hard rule:** code, comments, test names, docs and skills describe how the app works now and never cite FLOW keys, AC or Q numbers, PR numbers, batch names or dated decisions (`docs/agents-workflow.md` §4.3, "No tracking history in the repository"). `npm run verify` and CI fail on a FLOW key.

To find a feature's code, docs and tests, start at `REPO_MAP.md`; read only the docs it points you to.

Before you write or change any frontend code (screens, components, stylesheets), read `docs/design-standards.md` and follow it.

To write, split or audit FLOW issues in Linear, use the `create-issues` skill (`.claude/skills/create-issues/`, `.agents/skills/create-issues/` for Codex).

To implement a batch of FLOW issues, use the `implement-batch` skill; to implement a whole Linear project (epic), use the `implement-epic` skill (`.claude/skills/<name>/`, `.agents/skills/<name>/` for Codex).

To pressure-test a plan and settle its open decisions by asking the developer researched questions, use the `refine-decision` skill; to audit the running app's UI and UX, use the `ui-audit` skill; to make a UI mockup or prototype before building, use the `gen-ui-ux` skill; to audit the codebase's health, use the `repo-audit` skill (`.claude/skills/<name>/`, `.agents/skills/<name>/` for Codex).

To combine several open PRs into one PR (conflicts and migration numbers fixed, full CI suite green), use the `combine-prs` skill (`.claude/skills/combine-prs/`, `.agents/skills/combine-prs/` for Codex).

To review the developer's manual issues in Linear (what is really done, priority, step-by-step PowerShell instructions), use the `flowbase-manual-tasks` skill (`.claude/skills/flowbase-manual-tasks/`, `.agents/skills/flowbase-manual-tasks/` for Codex).

To produce a prioritized, step-by-step guide for every assigned issue in a Linear team, in dependency order, use the `manual-tasks` skill (`.claude/skills/manual-tasks/`, `.agents/skills/manual-tasks/` for Codex).
