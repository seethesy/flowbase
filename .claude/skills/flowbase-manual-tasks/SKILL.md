---
name: flowbase-manual-tasks
description: Review the developer's manual FLOW issues in Linear - check each against GitHub, Supabase, the live site and Linear for what is really done, rank the open ones by urgency and what they block, and write step-by-step Windows PowerShell instructions for each. Use when asked to review, triage, prioritize or write instructions for manual, setup or developer-only issues.
argument-hint: <optional: issue keys, or "all manual issues">
---

Review these manual issues: $ARGUMENTS (none named: all of them).

Manual issues are work only the developer does: setup, secrets, external configuration, manual checks (`docs/agents-workflow.md` §1, "Manual tasks"). Agents never do them, and this skill never changes their status: it finds out where each one stands and tells the developer exactly what to do. Read `docs/agents-workflow.md` §1 and §3 first. How to check each kind of setting, and what can't be checked from a cloud session, is in [checks.md](checks.md) in this folder (`.claude/skills/flowbase-manual-tasks/checks.md`); the reusable PowerShell setup block is in [step-a.md](step-a.md).

Never:
- set an issue Done, Canceled or any other status, or edit its description, unless the developer asks in this conversation for that issue;
- write to Jira (it is a read-only archive);
- read production data with SQL (only advisors, logs and public pages; ask the developer to look instead);
- paste or ask for a secret value: names only, in Linear, PRs, docs and chat.

## 1. Collect the issues
1. Linear team Flowbase (`FLOW`), every issue whose title ends with "(manual)", including Done ones (`list_issues` with `query: "(manual)"`, `includeArchived: true`, limit 100; keep only titles that end with it). Older Done issues may carry the retired `manual-task` label instead; include those too (`label: manual-task`). Note how many are Done and how many open.
2. Add open issues that are manual but not marked: the retired `setup` and `manual-task` labels, and open issues assigned to the developer whose description says developer-only, needs the PC, or lists dashboard steps (search `list_issues` for "Developer-only" and "manual"). Name each extra one and why it counts; offer, don't apply, the "(manual)" title suffix.
3. For each open issue read the description, the comments (`list_comments`) and the relations (`includeRelations`). Read the status of every issue it names as blocked by, blocking or needed first (`get_issue` with `fields: ["title","status","completedAt"]`).
4. Read project memory for each key (earlier threads record what the developer already did, decisions and exact names). Treat it as a lead to verify, not proof.

## 2. Check each one
For every open issue, look for evidence that each step happened, using checks.md. Record, per issue: **Done**, **Partly done** (which steps), **Not done**, **Unknown** (nothing a cloud session can read), or **Waiting** (on a code issue, a date or another manual issue), and the evidence with its date and time in the developer's time zone (Eastern). Look for:
- a step done for a dependency that has since merged (the issue may be unblocked now);
- a step that was done wrong (for example an `ops tags` ruleset created as a branch ruleset, so the tag stayed unprotected);
- an issue made obsolete by later work (screens rebuilt, a decision that removed a step): recommend Cancel, never apply it.

When a fact can only be seen by the developer, write the one-minute check that settles it (which page, what to look for) instead of guessing.

## 3. Rank the open ones
Order by, in this order:
1. Broken for people now (staff can't sign in or be invited, leads not arriving, emails failing).
2. Risk of losing data or a security gap that is open today (no off-site backup, unencrypted dumps, a public form without its check).
3. Unblocks other issues or ends a freeze (count what it unblocks).
4. Shipped code that does nothing until the setting exists.
5. Prepares code that isn't scheduled yet.
6. Close-outs (done in practice, needs only a comment and Done) and cancellations.

Issues that must wait go last with what they wait for and the earliest date. Within a level, the quicker one first. Give each an estimate in minutes.

## 4. Write the instructions
One Claude Doc (or a `.md` file in the project files if Docs is unavailable) with these sections, filled one at a time:
1. **Summary**: done vs open counts, the biggest finding, and a table: #, issue, why now, time, waits for.
2. **What was checked**: a table: issue, found, evidence; plus one line on what couldn't be read.
3. **Step A**: copy [step-a.md](step-a.md) (PC setup, `Set-Secret`, tokens, Worker and ops secrets, running ops workflows, closing in Linear). Edit it only where the repo changed (Node version from `package.json` `engines`, paths).
4. **Instructions, in priority order**: one `###` per issue: "Waits for:" line, then numbered steps.
5. **What to tell the project after each one**: issue, the line to post, what it unblocks.

Rules for every step (the developer's standing preference):
- Start each action with **Where:** and the exact place: "Browser, <site> → <menu> → <menu>", "PowerShell (any folder)", or "PowerShell (Flowbase folder)" = `C:\Coding-Projects\Flowbase-Repo\Flowbase`, or another named folder such as `...\Flowbase-Claude`.
- Windows PowerShell only: `curl.exe` not `curl`, `Resolve-DnsName` not `dig`, `notepad` for files, `winget` installs, `$HOME` and `$env:` paths.
- Secrets go through `Set-Secret` or the `wrangler secret put` prompt, never typed into a command line. Exact secret and variable names, copied from the code or docs (grep `worker/bindings.ts`, `ops-templates/*.yml`, `collector/README.md`, `docs/restore.md`), never invented.
- Every step that can fail ends with "You should see …" and what to do on failure (paste the red lines into the project; never a secret).
- Exact button and menu names. For app screens, read the screen's `<T id>` text in `src/` instead of guessing. For outside dashboards (Google Cloud, Cloudflare, Supabase, GitHub, Linear, Resend, Square), search the web for the current path when unsure: these move.
- A pinned commit for the ops repo: the newest `main` commit whose `ci-ok` check passed (checks.md; there is no `promote` job any more), written out in full.
- The last step: comment in Linear (names and pass/fail only) and set the status. The developer does this, not the agent.

## 5. Report
Reply in the thread with: counts (done, open, close-now, waiting), the top three in order with one line each, the doc link, and an offer to set statuses or labels once the developer confirms which. Save to project memory what a later review needs: each issue's state and evidence date, and any decision the developer gives.
