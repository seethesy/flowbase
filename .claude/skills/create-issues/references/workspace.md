# Workspace conventions: Flowbase

Read from the Linear workspace. Lines marked *(inferred)* come from the pattern in recent issues, not from a stated rule; confirm them with the user if they matter to the task. Look values up again before writing, since statuses and labels change.

The developer (Art in chat, Sean in Linear) set the rules under "Flowbase rules" below. They win over SKILL.md and `publishing.md` wherever those differ. `docs/agents-workflow.md` §1 has the workspace, the developer's Linear user id and the history (every FLOW key from before the move to Linear came from Jira with the same key; Jira is a read-only archive, never write to it), and its §3 hard rules apply here too.

## Where issues go

- **Team:** Flowbase (key `FLOW`). Issue `FLOW-123` is `https://linear.app/sybertechlabs/issue/FLOW-123`.
- **Projects:** numbered feature areas, `E00 Platform Foundation` onwards. Put each issue in the area it belongs to, unless it is in an epic (see "Batches and epics"); then it goes in the epic's project. No parent issues and no sub-issues: the project is the grouping, so SKILL.md's "Parent with sub-issues" tier does not apply here; write the shared design in the first issue of the batch, or a Linear document linked from each issue.
- **Statuses:** Triage, Backlog, Todo, In Progress, In Review, Done, Canceled, Duplicate. New actionable issues start in **Todo**. The Linear GitHub app moves issues after that; never set a status by hand.

## Labels

Use only these labels; never create a label and never apply any other (no type labels such as `Story`, `Task` or `Bug`, no `batch-*`, `epic-*`, `needs-decision`, `manual-task` or topic labels):

- **`batch`** (a workspace label) on every issue.
- **`epic`** on every issue in an epic.
- **`comp-1` to `comp-5`**: the complexity of the issue's batch, 1 trivial to 5 very large or risky. Every issue in a batch carries the same one. An epic's complexity is the project label `comp-1` to `comp-5` on its project.

When an issue joins or leaves a batch, re-rate the batch (and its epic) and update the `comp-*` label on every issue in it.

## Batches and epics

Every issue belongs to exactly one **batch**. Aim for **at least 2 related issues** (usually 2–5) that one agent can deliver in one PR (`docs/agents-workflow.md` §5.1). Look for a compatible open batch first. Keep an issue alone only when it has no coherent partner or needs a separate release or approval. Never split one deliverable or bundle unrelated work just to reach two.

An **epic** is a dedicated Linear project with **at least 2 distinct batches** delivered together in one PR (`implement-epic`). Create one when requested or when the batches need to ship together. Keep a single batch in its numbered feature-area project. When planning or auditing, check the full membership before flagging a small group. A batch or epic can have just one unfinished member.

- **Names:** `batch-<slug>` and `epic-<slug>`, 2–4 lowercase words.
- **Title:** `epic-<slug> batch-<slug> <title>`, with the epic part only for issues in an epic, and no colon after the prefix.
- The description ends with a `## Batch` section: ``Batch: `batch-<slug>`, 1 of 2.`` Order prerequisites first. When membership changes, refresh the order and totals in each affected batch and recheck its incoming and outgoing blockers.

## Titles

Plain words describing the outcome as a user of the product would, often listing the visible pieces: "Messages page: chats on the left, the conversation on the right, New message to people or a whole role". Server-only work is marked "(server)". Titles here do not need to start with a verb; when one does, it starts lower-case after the prefix. A manual task ends with "(manual)". A follow-up from partial delivery is titled `<summary> (follow-up to FLOW-123)` (`docs/agents-workflow.md` §6).

## Description sections in use

Objective, Requirements, Acceptance Criteria (numbered `AC1:`, `AC2:`, ...), Technical Context, Screens, Verification, Dependencies, Batch, in that order; leave out empty ones. No Developer Questions section and no Assumptions section on new issues: answers and chosen defaults go into Requirements.

- **Screens** appears on every issue that changes or adds UI: one line per attached PNG saying what it shows and whether it is the current screen, a mockup or a prototype (with the prototype's link). A server-only issue says "None of its own" and points to the issue that has the page.
- **Verification** names the tests to add, each at the cheapest level that proves the criterion, and manual checks; it does not restate the CI pipeline. Vitest (`tests/`) covers rules, calculations, formatting, permissions, endpoints and what a component shows. Ask for a browser test (Playwright, `tests/e2e/`) only for what only a real browser shows: a new page, a new flow across pages, layout, drag and drop, focus and keyboard, print, offline. For a screen that already has a browser test, name that test and what to add to it. An issue that changes a screen's layout adds its controls to the screen's 1280×800 editor-open layout check with `expectNoCrowding` (`docs/agents-workflow.md` §4.3).
- **Dependencies** names the blocking batch and the specific issue that supplies the prerequisite. Explain what it provides once, even when the whole batch blocks this issue.
- Decisions settled in a question round are cited inline by question number and chosen option, for example "(Q7 A)". Keep doing this so a reader can trace a requirement to the answer behind it.
- Refer to other issues by identifier (`FLOW-123`); Linear turns them into links.
- Issue keys, AC and Q numbers belong in Linear, never in the code. Don't ask the implementer to cite them in comments, test names or docs (`docs/agents-workflow.md` §4.3, "No tracking history in the repository").
- Write in plain product language, using the names people see in the app (README, UI labels, type names).
- Rules already in `docs/agents-workflow.md` (branches, tests to run, changelog, PR format) are not repeated in issues.

## People and agents

- New issues for a coding agent to implement have no assignee and no agent delegate. Only a manual issue (title ending "(manual)") is assigned to the developer (Sean in Linear).
- **What hands issues to coding agents:** the developer, by naming issue keys or a batch in a request (`docs/agents-workflow.md` §4). No view or automation delegates work. Agents check blockers and unanswered questions themselves (§4.1). The decision gate is an unanswered question under Developer Questions on an older issue; no label marks it.

## Code hosting

Issues are linked to GitHub issues and pull requests in `seethesy/Flowbase`, and Linear syncs issues to that **public** repository's issues. Do not set Done by hand.

# Flowbase rules

## Plan, ask, then file

1. **Research** as SKILL.md says, and also find existing issues the new work contradicts or supersedes. Update an existing issue instead of filing a near-duplicate.
2. **Mockups and prototypes only on request.** A mockup is a static PNG screenshot of the UI; a prototype is a live, interactive page (for example an HTML page published as an artifact) showing clicks, states and flows. Make one only for the items the developer asks for, and only the kind asked ("mock up the Schedule page" is a mockup, "prototype it" is a prototype), with invented data. Make every mockup and prototype with the `gen-ui-ux` skill (`.claude/skills/gen-ui-ux/`), which holds Flowbase's design standards and how to render and deliver them; give it the screens, states and options from your plan. For everything else, describe the UI in Requirements. You may offer one as a question when a layout is hard to settle in words; make it only after a yes. Never commit them.
3. **Plan message, then stop.** Draft mode always comes first. Post one message that holds only: every question; the issues to create and to update, one line each (the title with its epic and batch names, and for an update or a conflicting issue the change you propose); and the recommended sequence table from SKILL.md's Delivery (`Order | Batch | Epic | Blocked by`). Put the link to a requested mockup or prototype beside the issue or question it belongs to. Complexity, project, scope, single relations and the PNG screens you will attach stay in your plan and go into the issues, not into the message. Create or change nothing in Linear until the developer has answered and confirmed. When the request needs refine-decision (SKILL.md, "When to run refine-decision"), run it first: its questions, with options and recommendations, are the questions in this message.
4. **Publish** the confirmed issues (`publishing.md`), attach the screens and apply only the confirmed changes to conflicting issues. Then reply as SKILL.md's Delivery says: only questions, the issues filed or changed and the recommended sequence table. Never describe what you did.

## Questions before filing

- Ask every material question in the plan message, numbered Q1, Q2, ..., each with its context, options and a recommendation. Routine implementation choices belong to the implementer; don't ask about them.
- Write each answer into the Requirements of the issues it affects, cited as "(Q3 B)". When the developer confirms without answering a question (for example "proceed"), use your recommendation and write it as the decision.
- So every issue you publish is Ready, Blocked or Unverified, never Decision-pending. A question that comes up after filing is asked in chat, and its answer is written into the issue's Requirements.

## Screens (PNG attachments)

Every issue that changes or adds UI gets PNG attachments of the screens it concerns, so the implementer sees them without opening the app.

- **What:** a screenshot of each current screen the issue changes, plus any approved mockup PNGs. For a prototype, a PNG of each key state, with its link in Screens. Mockups, prototypes and their state PNGs come from the `gen-ui-ux` skill. A new screen with no mockup gets a screenshot of the nearest existing screen it joins.
- **From where:** the app running locally on the development seed (`npm run db:seed`, `docs/development.md`), whose records are invented. Never screenshot production or any screen with real business data. Capture only the part that matters, at 1280×800 unless the issue is about another size.
- **How:** as Linear issue attachments (Resources): `prepare_attachment_upload`, PUT the raw bytes with the signed headers exactly as returned, then `create_attachment_from_upload`, one file at a time (the signed URL expires within a minute). Title each `<screen> (current)`, `<screen> (mockup)` or `<screen> (prototype)`. Keep the PNGs out of the repo.

## Manual tasks

Work only the developer can do (account setup, secrets, external configuration, manual checks) is a separate issue whose title ends with "(manual)", assigned to the developer, with numbered steps and a completion check. Write every step for the developer's Windows PC: PowerShell commands, and say exactly where each step runs (which site and page, or which folder and terminal, such as `C:\Coding-Projects\Flowbase-Repo\Flowbase`). Never use "manual setup" or "developer setup" naming. The `manual-tasks` skill lists these issues later.

## Relations

- A blocker is a required prerequisite. Across PRs it must be merged into `main` first. In one PR, implement and verify it before the dependent work. Use "related" for coordination.
- **Within a batch**, link only direct prerequisites. A preferred order alone never creates a blocker.
- **Between batches**, if any issue in A directly blocks any issue in B, every open issue in A must block every open issue in B, including across epics. For example, 3 upstream issues and 2 downstream issues require 6 native Linear "blocks" links. A chain from A through B to C alone adds no A-to-C links.
- Before writing, check both the issue and batch graphs for cycles. If grouping creates a cycle, revise the grouping before expanding links. Never link an issue to itself or expand a dependency within a batch.
- On creation, moves, splits, scope or dependency changes, check both sides of each affected batch using the underlying prerequisites. Add missing pairs only. Preserve existing links to Done issues and unrelated work. Remove obsolete links only when the dependency has ended and the change is approved.
- After writing, read back both ends. Verify all expected pairs appear under "blocks" upstream and "blocked by" downstream, then check both graphs again for cycles.
- For partial delivery, relate the follow-up to the original. Apply the same rules to the issues that need the moved work and keep the original blocker links (`docs/agents-workflow.md` §6).

## Private data

The repository and its synced GitHub issues are public (ADR-27, `docs/architecture.md`). Never put real business data, client or contact details, or secrets in an issue, its attachments or its screenshots. Refer to real source files by their path in the private `Flowbase-Data` repository, never as files in Flowbase, and never quote client or contact details from them.

## After refine-decision

When a `refine-decision` outcome is in the conversation, its numbered questions and the developer's answers are the question round: carry the "(Q4 B)" references into Requirements. Its open items still have to be asked and answered in the plan message before anything is filed, because new issues carry no Developer Questions.
