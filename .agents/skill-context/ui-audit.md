# UI Audit in Flowbase

Rules for auditing Flowbase's UI. Where they differ from SKILL.md, these win. `docs/agents-workflow.md` §3 hard rules apply.

## Which app to audit

- The app running locally on the development seed (`npm run db:seed`, `docs/development.md`), whose records are invented. Never audit production or any screen with real business data, and never screenshot one (ADR-27, `docs/architecture.md`). Audit another environment only when the developer names it, and then read-only.
- Record the commit of `main` you audited.

## Running it without the Playwright suite

Never run the Playwright test suite locally (`npm run verify:e2e`, `npx playwright test`, `npm run test:e2e*`; §3). An audit drives the browser from a scratch script instead. A recipe that worked in cloud sessions:

1. Start Postgres and prepare the test database by running `tests/db/global-setup.ts` with `tsx`.
2. Build the app once (`vite build`; `dist/` is gitignored, delete it when done, §4.8) and serve it with `wrangler dev --config tests/e2e/wrangler.jsonc --local`. Rebuild after each code change.
3. Drive it with a scratch `tsx` script **outside the repo** that imports `mockBrowserAuth` from `tests/e2e/auth-fixture.ts` and launches Chromium (cloud sessions: `/opt/pw-browsers/chromium`). Never commit the script.

Gotchas:
- The e2e `test` fixture signs in as Admin. For another role, use `databaseTest` with `mockBrowserAuth({ userId })`; a second `mockBrowserAuth` in an Admin test is ignored.
- Live editing stays on once opened, so later clicks land in the editor: take live-edit screens last.
- Full-page screenshots leave the fixed sidebar short. Content "under the sidebar" in those shots is an artifact, not a bug.

## Standards baseline

- Design standards: `docs/design-standards.md` (how screens should look and behave; a screen that breaks it is a consistency finding). Design tokens: `src/styles/tokens.css`. Shared UI building blocks: the table in `docs/design-standards.md`, "Shared building blocks in code" (`Dialog`, `ColorField`, `SizePick`, `expectNoCrowding`, …); a one-off where a building block exists is a consistency finding.
- Page layouts and live editing: `docs/page-layouts.md`, `docs/live-text-editing.md`; feature rules in `docs/features/<area>.md`.
- Viewports: 1280×800 with the editor open (the size every UI change is checked at, §4.3), 1440 wide, and phone at 390 (the phone layout switches at 640px, `src/components/shared/use-phone.ts`).
- Roles: check each role the scope touches; a page showing a role nothing it may use is a finding.
- Settled decisions, not findings: status colours stay as they are (the developer's decision).

## Output

- Deliver the report as a page the developer can open (in Claude projects, a published artifact) with the screenshots in it. Screenshots and scripts never go into the repo; it is public.
- File no issues unless asked. When asked, use the `create-issues` skill (resolve open decisions through `refine-decision` first), attaching the audit's screenshots as the issues' current screens.
