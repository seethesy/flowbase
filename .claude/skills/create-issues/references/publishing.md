# Publishing and updating issues in Linear

Read this when the user has asked you to create or change issues. `references/workspace.md`, when present, gives this workspace's actual names and wins over the generic defaults here.

## Before the first write

Look up the real team, project, statuses and labels. Labels can live at team level, so list them with the team set; a workspace-level search can miss them. Use only values that exist. Creating a label, team, project, cycle or status needs the user's say-so, because those change the workspace for everyone.

If the team has an issue template that fits the work, keep its required sections and fit this skill's format inside it.

## Field defaults

| Field | Default |
|---|---|
| Team, project | From the request or established context |
| Status | The team's status for new actionable work (often "Todo"). Use Triage or Backlog only when asked or when project policy says so. On updates, leave status alone unless the change was requested |
| Assignee | Linear keeps a human assignee who owns the issue. Follow the workspace convention; otherwise leave empty. Name a specific developer only when the issue needs that person's action, such as a decision |
| Delegate (agent) | Empty. Linear treats the agent as a separate delegate alongside the human assignee. Set one only when the user asks and the issue is Ready |
| Labels | As `references/workspace.md` says. Where the workspace has no rule: its type label if it uses one, plus `needs-decision` on Decision-pending issues; keep unrelated existing labels |
| Priority, estimate, cycle, due date | Leave unset unless requested |
| Parent, relations | Native sub-issue hierarchy and real dependencies |

## Order of operations for new issues

1. Create parents before sub-issues, and prerequisites before the issues they block, so you have identifiers to link.
2. Create each issue, then add relations using the returned identifiers.
3. Read every issue back and confirm its identifier, labels, parent and relations. Check blocking direction from both ends: if A is blocked by B, then A lists B under "blocked by" and B lists A under "blocks". Direction errors are the commonest mistake and quietly invert the plan.
4. Replace placeholder references in descriptions ("the server issue") with the real identifiers.

## If a batch fails partway

Stop and report what was created and what was not. Before retrying, search for the titles you already created so the retry does not duplicate them. Finish linking for the issues that exist before creating more.

## Updating an existing issue

- Read the issue, its comments and its relations first. Comments often hold the developer's answers.
- Change only the sections the request touches. Prefer a targeted edit over resending the whole description, so a concurrent edit is not overwritten.
- Keep developer answers, content a person wrote, and unrelated metadata.
- Add or remove individual labels; do not replace the whole label set, which drops labels you did not mean to touch.
- If someone else may have edited the issue while you worked, read it again before writing.

## The decision gate

Mark every Decision-pending issue the way `references/workspace.md` says (a label such as `needs-decision`, or only its open Developer Questions). If the workspace names a label that does not exist, report that the gate is missing and ask before creating it.

A label does nothing by itself. What keeps an undecided issue away from a coding agent is whatever selects issues for agents: a filter, a view, an automation or a person. `references/workspace.md` should name it. Then:

- If you can confirm that mechanism excludes Decision-pending issues, unfinished prerequisites and other non-Ready issues, say so.
- If you cannot confirm it, say that exclusion is not guaranteed, and do not assign or delegate the issue to an agent.
- If the workspace has a status meant for work that must not start yet and project policy allows it, use it.

## What you never do when publishing

Mark an implementation issue Done (merge automation or a person owns that, and you should not assume the automation exists). Delegate work that is not Ready. Report a write you have not read back.
