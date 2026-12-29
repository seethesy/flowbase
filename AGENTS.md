# Flowbase agent instructions

`docs/agents-workflow.md` is the single source of truth for implementing FLOW tickets, creating or updating Linear issues, branches, PRs, and testing. Read it in full before you implement a ticket, change the repo or touch Linear, and follow it exactly. A question you can answer without doing any of those needs no read. Do not add workflow rules to this file; change that document instead.

**Hard rule:** code, comments, test names, docs and skills describe how the app works now and never cite FLOW keys, AC or Q numbers, PR numbers, batch names or dated decisions (`docs/agents-workflow.md` §4.3, "No tracking history in the repository"). `npm run verify` and CI fail on a FLOW key.

To find a feature's code, docs and tests, start at `REPO_MAP.md`; read only the docs it points you to.

Before you write or change any frontend code (screens, components, stylesheets), read `docs/design-standards.md` and follow it.

## Skill routing

Both clients use `.agents/skills/<name>/SKILL.md` in this checkout. Claude Code's `.claude/skills` points there. Read the matching `.agents/skill-context/<name>.md` when present. Ignore other installed copies of these skills.

- Use `create-skill` to create or edit a shared or project-specific skill and its documentation in the private `seethesy/agent-skills` repository. Skill maintenance needs no Linear ticket. Use the synced files here for normal work.
- Use `refine-decision` for open decisions, `gen-ui-ux` for mockups and prototypes, and `create-issues` for Linear issue drafting, updates or audits.
- Use `implement-batch` for one batch, `implement-epic` for one epic, `combine-prs` to consolidate open PRs and `manual-tasks` for the manual work guide.
- Use `repo-audit` for repository health, `ui-audit` for live interface checks and `testing-audit` for test quality and CI speed.
- For new or revised original visual artwork, use `quiver-design` and QuiverAI MCP by default, including during frontend implementation. Reuse approved assets and standard icons; keep UI/UX, layout, accessibility, and code with the coding agent. If Quiver cannot perform the operation, report the limitation instead of silently substituting another generator. Do not send private data or secrets to Quiver.
