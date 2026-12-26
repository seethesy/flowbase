---
name: refine-decision
description: Pressure-test an idea, design or technical proposal, research uncertainties and settle consequential choices with the user. Run for all questions during issue creation and when asked to interview, refine decisions or prepare a handoff.
---

# Refine a decision

Read `.agents/skill-context/refine-decision.md` from the target project when present, even when the skill loads from a shared installation. Follow local instructions for evidence, privacy and verification. End with a decision record. This skill does not implement work, publish tickets or order batches.

## Resolve what you can

- Establish the objective, constraints, prior selections and next deliverable from the conversation and supplied context. Reuse verified discovery from the calling skill.
- Check relevant source, tests, docs, approved decisions and existing tickets. If useful for speed, spawn subagents to investigate independent modules, conflicts or alternatives. Have one lead reconcile the evidence and ask the questions. Distinguish verified facts, stale evidence, assumptions, user preferences and decisions.
- Resolve routine implementation details by convention. Keep a private map of unresolved decisions, dependencies, cost of reversal and likely impact. Ask the decisions that unblock the most others first. Defer questions whose answers depend on unresolved choices.
- For issue work, keep outcomes feature-based and forecast which modules, tests and shared files change. Hand this evidence to `create-issues` for grouping by module and project. Batch complexity determines priority automatically. In ascending complexity order the priorities are No priority, Low, Medium, High and Urgent. Never ask for a separate urgency rating. For references to existing issues, use only their actual Linear keys. Use descriptive titles before creation.
- Record true prerequisites for the handoff. A prerequisite inside the same batch goes in Dependencies text. A supplier outside a batch blocks all active members of the receiving batch. Only supplying issues get those outbound links. Pass the specific supplier, actual consumer and reason to `create-issues`. File overlap alone is coordination.

## Handle visual choices once

Use `gen-ui-ux` when the user requests mockups or prototypes. When a visual is needed but not requested, offer one if project policy allows. Respect the requested medium and accepted design choices. Keep alternatives together for direct selection in the prototype, with chips for each variable. Present the requested preview separately. **Leave choices made through the preview out of the question set**, including the choice of whether to create a requested visual. Do not force a textual vote or interpret a default chip as approval.

Save the user's chosen states as actual PNGs outside the repository along with relevant settings, source links and any media selections. Carry those forward as settled decisions and remove them from later alternatives. Hand the selected PNGs to `create-issues` for upload to each relevant ticket. A link alone is insufficient. If a required selection is outstanding, leave only the affected work pending and continue independent research.

## Ask focused questions

Start with the first unresolved decision. If evidence suggests the objective is inconsistent or there is a materially simpler route, explain it briefly once. Respect a confirmed direction. Skip the interview when no decision remains.

- For low-risk requests, one or two decisions usually suffice. For larger changes consider scope, edge cases, failure handling and acceptance. For high-risk changes also consider compatibility, security, data preservation, migration, performance, operations and rollback. Raise only points that affect what gets built.
- Ask a few independent questions per round. Number them continuously and letter options so the user can answer “Q4 B”. These are interview references only. Keep each question about one decision, explain the consequence and trade-offs, and recommend an option with a short reason when grounded. Allow alternatives. For pure preferences say who decides without inventing evidence.
- Use a structured question tool where available for clear options, recommended choice first. Otherwise use numbered text. Leave out recaps and process reports. Accept partial replies and check them against earlier decisions. Reopen a choice only when new information or a changed preference warrants it, explaining why.
- When the user delegates a choice, select a reasonable default and record your reason, especially for costly reversals. Avoid silent assumptions about blocking decisions. If several rounds leave consequential issues unresolved, offer to consolidate with open items. Stop once the intended next step is clear.

## Hand off

Keep one record with the applicable items below.

- **Objective and scope** with exclusions.
- **Decisions and requirements** with chosen options, reasoning where useful, observable success criteria and selected visuals.
- **Rejected options** that might otherwise be revisited.
- **Verified context** with source references and remaining uncertainty.
- **Assumptions and defaults** identifying who made each decision.
- **Open items** with affected scope, explicit deferrals and what would reopen them.
- **Readiness** as Ready, Ready with caveats or Decision-pending, with the reason.

When called by `create-issues`, pass this record directly. Put settled answers in Requirements, keep unresolved decisions out of filed issue descriptions, and avoid repeating discovery. Hold any draft depending on an unanswered material choice. Skip separate handoff output unless requested.

For a standalone request, save the record in a user-accessible document outside the code repository. Return the link, a concise table of decisions and choices, and any consequential questions remaining. Mark agent-chosen defaults and open items. Readiness does not authorize external actions.
