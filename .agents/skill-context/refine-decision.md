# Flowbase decision context

- Check applicable binding decisions in [architecture](../../docs/architecture.md) first. Identify an ADR conflict once before proceeding. Check relevant feature notes, page layouts, live text editing rules, source, tests and prior decisions in team `FLOW`. Preserve settled choices and identify overlaps by actual issue key. Keep private business data out of questions and examples.
- Follow [the project workflow](../../docs/agents-workflow.md) for local checks. Never run Playwright, full suites, database tests or a production build locally to answer a question. If a manual action is needed, give Windows PowerShell steps and specify where each runs.
- Use `gen-ui-ux` for requested previews. Keep visual alternatives in the review artifact and save approved views as PNGs for `create-issues`. Keep the record and visuals outside the public repository. The developer's answers belong directly in Requirements on publication.
