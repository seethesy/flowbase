# Repository Audit in Flowbase

Rules for auditing Flowbase's repositories. Where they differ from SKILL.md, these win. `docs/agents-workflow.md` §3 hard rules apply.

## Scope and sources

- Repositories: `seethesy/Flowbase` (the app), `seethesy/flowbase-ops` (scheduled ops and collector workflows). `seethesy/Flowbase-Data` is private real business data: read it only when the scope needs a file's layout, and never quote its contents.
- Intended architecture: the ADR table in `docs/architecture.md` ("binding for every FLOW issue"). Judge design against it, and flag an ADR you think should change as a proposal, not a finding. Feature rules: `docs/features/<area>.md`; build, CI and deploy: `docs/development.md`.
- Known work: search the FLOW team in Linear for open issues before reporting something as new.

## Checks you may run

- `npm run verify` and single checks (`npm run typecheck`, `npx eslint <files>`, `npx vitest run <files>`).
- Never run Playwright, the full suite, the DB tests or `npm run build` locally (§3). For test health, read CI results on `main` instead (`gh api repos/seethesy/Flowbase/actions/runs?branch=main`), through the `ci-triage` subagent for failures.
- Never query production (Supabase, Cloudflare) unless the developer asks in this conversation, and then read-only.
- Delete any output folder you create (§4.8).

## Files that conflict most

For a full repository audit, use the following check in a disposable clone with complete history to identify conflicting paths in recent two-parent merges. Verify why the top paths overlap before calling out a coordination problem. A shallow checkout or unsupported merge command is a gap in evidence.
```sh
git log --all --merges --max-parents=2 --since=7.days --format=%P |
while read -r a b; do
  git merge-tree --write-tree --name-only --no-messages "$a" "$b" | sed 1d | sort -u
done | sort | uniq -c | sort -rn | head
```

## Output

- The repository and Linear issues (synced to public GitHub issues) are public (ADR-27). A security finding that could be exploited goes only in the private report to the developer, never in a commit, PR, issue or public page; describe it in an issue only in general terms, if at all, after asking.
- Deliver the report as a document or page the developer can open; don't commit it. File issues only when asked, with the `create-issues` skill (resolve open decisions through `refine-decision` first).
- Use FLOW keys when naming existing work, and write any step the developer must do as Windows PowerShell that says exactly where it runs.
