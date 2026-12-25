# Auditing issues

Read this when the user asks you to review an existing issue, a set of issues or a backlog. An audit judges issues someone else wrote (or that you wrote in an earlier session). For issues you just wrote in this conversation, use the fresh-reader test in SKILL.md instead. Grading your own fresh work mostly confirms what you already believed.

## Procedure

1. Read each issue with its comments and relations. Answers to open questions often sit in comments and never reach the description. That is a finding.
2. If you have the repository, spot-check the paths, symbols and behaviour the issue cites. Without it, mark Technical accuracy N/A and say the audit did not cover it.
3. Apply the review checks in SKILL.md. Classify each issue as Ready, Blocked, Decision-pending or Unverified. Check title prefixes, batch ownership, epic fit, complexity labels, matching priorities, PNGs, textual prerequisites and native supplier links in both directions.
4. Score with the rubric below.
5. Report. Do not edit any issue during an audit unless the user asked for fixes as well.

## Rubric

Rate each dimension 0–5. Mark a dimension N/A when it does not apply and drop its weight. Length earns nothing, and neither do claims you could not check.

| Dimension | Weight | A 5 looks like | A 1 looks like |
|---|---:|---|---|
| Requirement completeness | 20 | Explicit and implied behaviour, rules, error paths and compatibility are all stated | Only the happy path, or only a title |
| Acceptance criteria and testability | 20 | Every material requirement has a criterion a reviewer could check | "Works correctly", or criteria that restate the title |
| Technical accuracy | 15 | Cited paths, symbols and behaviour match the code | References that do not exist or describe old behaviour |
| Clarity | 15 | One reading with consistent terms | Two reasonable readers would build different things |
| Scope and atomicity | 10 | One coherent, independently acceptable deliverable | Several unrelated changes, or a fragment that cannot ship alone |
| Context efficiency | 10 | Only context that saves discovery or prevents a mistake | Repository tours, copied docs, generic advice |
| Dependency accuracy | 5 | Real prerequisites, right direction, no cycles | Missing or inverted blockers, or blockers used for priority |
| Verification strategy | 5 | Checks match the risk, including regressions | None for risky work, or a generic "add tests" |

Use 3 for "adequate, with gaps a careful implementer would have to ask about", 0 for missing or wrong.

**Score** = 100 × Σ(weight × rating ÷ 5) ÷ Σ(applicable weight).

Bands: 85 and above is in good shape. Scores from 70–84 need refinement. Below 70 needs substantial revision. Use these bands to prioritize editing effort. A high score never overrides a readiness state other than Ready.

## Report format

For one issue:

```markdown
### [Linear key] · [title]
Readiness: [Ready | Blocked | Decision-pending | Unverified]
Score: [n] ([band])

Gaps, most costly first:
1. [Gap]. [What goes wrong if it stays]. [Fix.]
2. ...

Not covered: [anything you could not check, and why]
```

For a set, lead with one table (issue, readiness, score, top gap), then per-issue detail only for issues below 85 or not Ready. Offer rewritten sections for the worst ones. Write them only if asked, and keep scores out of issue descriptions.
