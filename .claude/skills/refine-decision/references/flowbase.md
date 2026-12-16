# Refine Decision in Flowbase

Where Flowbase's facts and past decisions live, so you read them before asking. Where this differs from SKILL.md, this wins.

## Read before asking

- **Binding decisions:** the ADR table in `docs/architecture.md` ("binding for every FLOW issue"). A plan that breaks an ADR is raised once in the opening, with the ADR number; never asked as if it were open.
- **Current behaviour:** `docs/features/<area>.md` for the area the plan touches, `docs/page-layouts.md` and `docs/live-text-editing.md` for screens, then the code and tests they point to. Read only the area the plan needs (`docs/agents-workflow.md` §3).
- **Earlier decisions and planned work:** search the FLOW team in Linear for issues on the same feature. Their Requirements cite answers as "(Q7 A)"; don't ask a settled question again, and name an issue the plan overlaps or reverses.
- Never read or quote real business data from `Flowbase-Data` to frame a question (ADR-27).

## Asking

- The developer is Art. Number questions Q1, Q2, ... with lettered options and one recommendation each, as SKILL.md says; that is also the format `create-issues` expects.
- Never ask the developer to look something up in the code or docs; read it yourself. Questions about running something locally belong to you too: never run Playwright, the full suite, the DB tests or `npm run build` to answer one (§3).
- Anything the developer has to check or do by hand is written as Windows PowerShell steps that say exactly where each runs.

## Mockups and prototypes

- A mockup is a static PNG of the screen; a prototype is a live, interactive page (published as an artifact in Claude projects). Make one only when the developer asks for it, or after a yes to your offer, and only the kind asked.
- Make it with the `gen-ui-ux` skill (`.claude/skills/gen-ui-ux/`): it holds Flowbase's design standards and how to build, render and deliver mockups. Draw each option of the question it illustrates, labelled with the question's letters, and attach the PNGs (and a prototype's link) to the round that asks it.
- Never commit them; the repository is public.

## Hand-off

- This skill never writes to Linear, the repository or production. When the developer wants issues, hand the consolidated outcome to the `create-issues` skill: its plan message must still settle every open item before filing, because new FLOW issues carry no Developer Questions.
- When the developer asks to keep the outcome, save it as a document they can open; don't commit it to the repository, which is public.
