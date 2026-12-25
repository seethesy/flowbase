---
name: testing-audit
description: Audit the current project's main repository for test effectiveness, coverage, CI reliability, failure history and feedback speed. Report evidence and the likely quality and speed impact of fixes.
---

# Testing audit

Assess only the main application repository of the project where this skill was invoked. Never compare it with another project or include companion, data, operations or shared skills repositories. If the project is ambiguous, resolve it from the invocation or ask which project to use. This is a read-only audit. Leave code, issue trackers, workflows and deployment settings unchanged.

## Gather evidence

1. Read the repository's agent instructions, applicable testing documentation and `.agents/skill-context/testing-audit.md` if present. Record the default branch revision and the audit window. Inspect actual test entry points, fixtures, configuration, suite selection, CI workflows and release conditions. Respect local test restrictions. Use existing authorized results before considering any permitted, isolated checks.
2. Map each testing layer to its runner, scope, size, where and when it runs, and elapsed time. Trace a representative critical behavior through its assertions. Identify gaps in coverage, data isolation, realistic environments, regressions and failure reporting. State coverage denominators, excluded sources and differences between files loaded and all eligible files.
3. Verify merge and release requirements from accessible settings and actual runs. Compare required checks with workflow triggers, path filters, skipped jobs, reruns and deployment gates. A workflow comment alone cannot establish a required check.
4. Sample recent comparable CI runs, reporting the period, sample size and run types. For typical timings use successful first attempts, separating PRs, default-branch pushes and documentation-only runs. Use elapsed wall time for medians and ranges. Trace the longest dependent sequence in a representative run from timestamps, including queues, setup, slowest shard and report aggregation. Avoid double-counting jobs that overlap.
5. Include failures and cancellations when measuring reliability. Separate first attempts, retries and superseded runs. Check logs or artifacts before attributing failures. Distinguish product regressions, test defects, infrastructure failures and confirmed flakes. Look for waits, uneven sharding, repeated setup, weak assertions and gaps in browser, component, integration and unit coverage where applicable.
6. Authenticate each finding against a file, test, CI run, setting or measured result. Check counterexamples, deduplicate symptoms and redact sensitive data. Use concrete evidence inline. Distinguish observed timings from estimates. If data is unavailable, say so in the relevant baseline row or paragraph, and limit findings to supported claims. Never treat inaccessible settings as absent or guess values. If the main repository itself is unavailable, report that blocker without fabricating an audit.

## Required output

Deliver the report in Markdown, as a downloadable file when supported, outside the repository. Start on the very first line with `## How testing works today`. Use **exactly two top-level report sections**, both at heading level two. No separate title, introduction, author line, verdict, strengths section, improvement sections, roadmap, issue IDs, appendix or source list.

### First section

Under `## How testing works today`, briefly describe the current gates, revision and measured scope. Include the following table, then use the three subheadings below. Omit no material limitation.

| Layer | Tool | Size | Where it runs | Time in CI |
| --- | --- | --- | --- | --- |

- `### CI wall-clock time` — group runs in a table with Run type, Runs, Median and Range.
- `### Critical path` — break down a measured representative run by step and seconds. Name parallel jobs that finish earlier when they explain where time can be saved.
- `### Failure history` — summarize outcomes with counts, denominators and the observed causes of failure. If a metric is unavailable, state the gap where it belongs.

### Second section

Write `## Findings` immediately followed by this table, with no intermediate heading or prose. End the report at the table.

| Problem | Quality Effect | Speed Effect | Solution(s) |
| --- | ---: | ---: | --- |

- Each row covers one verified problem. Format the first cell as **finding - evidence**, with a literal space, hyphen and space between the concise claim and its specific proof. Include relevant paths, checks or measurements and direct links where useful. Never assign synthetic finding codes.
- Score the expected **change from fixing the problem**, relative to today's baseline, on two independent axes. Quality covers regression detection, coverage, reliability and confidence in shipping. Speed covers time to useful feedback, including reruns and critical-path effects. A gain is positive, a loss negative and negligible change zero.
- Each effect cell contains one integer only, from -4 to +4. Magnitudes 1, 2, 3 and 4 mean minor, moderate, significant and major respectively. Use a leading plus for gains. No words, units, ranges, icons or extra columns. Do not turn absent evidence into a zero. Investigate missing evidence or describe the limitation in the baseline.
- Choose one effective, specific remedy by default. Add an alternative only if its expected effectiveness and effect scores are comparable. Distinguish material trade-offs in the solution cell. Do not inflate scores based on a preferred tool or number of options. Preserve quality safeguards when explaining speed gains.
- If no problems are substantiated, leave the findings table without data rows and state the assessed scope and limitations in the first section. Verify headers, cell counts, score signs, evidence and repository scope before delivery.
