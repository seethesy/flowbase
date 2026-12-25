# Publish and update Linear issues

## Before writing

Read the target project's `.agents/skill-context/create-issues.md`. Verify team, project, active statuses, existing labels and assignment rules. Look up both workspace and team labels. Create a new project or other workspace structure only when authorized. Use compatible parts of existing templates. Resolve material questions in chat through `refine-decision`. Keep unresolved work in draft.

Read the current issues, comments, attachments, direct and inverse relations, and all pages of affected batch membership. Respect exclusions by project identity and title, including links with an excluded endpoint. Defer any operation that would edit an excluded issue or its relations. Check both old and proposed memberships for changes.

## Reconcile dependencies

1. Identify true supplier and consumer pairs from requirements, comments, feature contracts and Dependencies text. Separate required work from links generated for batch membership alone. Historical all-to-all edges are insufficient evidence of a direct prerequisite. When ambiguous, keep the link and flag the uncertainty.
2. Test the direct dependency graph, the graph between batches, and the result of expanding supplier links for cycles. If grouping introduces a cycle, correct the grouping within scope or hold the affected changes for resolution.
3. Preserve same-batch prerequisites as text on the actual consumer. For each cross-batch supplier link it to every active member of the receiving batch. Deduplicate. For a moved requirement, use the issue now delivering it. When an issue splits, relate the follow-up to the original and preserve history.
4. Diff desired links against current ones. Add missing pairs only. Preserve unrelated links, completed history and genuine prerequisites. Remove obsolete links only with authorized scope and evidence. Before removing a same-batch native link, verify the prerequisite was recorded in the description.
5. Recheck both ends after every membership, scope or dependency change, including follow-ups. Verify the supplier's blocks and each consumer's blocked-by views. Check for cycles again.

### Optional deterministic check

For nontrivial batches, run `python3 scripts/check_batches.py` from the skill directory with a JSON object on stdin. Supply all active issues in the affected batches, using actual keys or descriptive unpublished titles. Use unique batch names qualified by project when necessary. The helper reports desired priorities and relationships without writing to Linear. Send only verified direct prerequisites. Keep the output internal.

```json
{
  "complexity": {"Calendar": 3, "Reminders": 2},
  "issues": {"Expose date": "Calendar", "Save time": "Reminders", "Send alert": "Reminders"},
  "requires": {"Save time": ["Expose date"], "Send alert": ["Save time"]}
}
```

Here the date issue blocks both reminder issues. The dependency between reminder issues goes only into the alert description.

## Save and verify

- Create or update only requested changes. Preserve status on existing work, unrelated labels, assignees, estimates, cycles, dates, attachments and human edits. Apply label deltas individually. Re-read before a full-description replacement to avoid overwriting concurrent changes.
- Set the batch's complexity label and corresponding priority on every affected member. Keep the epic's rating on the project. Use the project's assignment defaults. Leave delegation empty unless explicitly requested for ready work.
- Create the necessary issues, capture their real keys, then resolve references in the descriptions. Use the native relation operations with the directions above. Put settled decisions from older question sections into Requirements on authorized rewrites. Preserve unresolved source material until answered.
- Attach each relevant approved mockup or prototype state as an actual PNG to each issue it illustrates. Use sanitized mock data. Label the screen and state and verify the file renders. Use Linear's available upload mechanism, sending raw bytes with the signed headers if requested, then associate the uploaded file with the issue. An artifact or prototype URL alone does not count. Keep any useful interactive link supplementary. Keep assets outside the Git repository.
- Read back fields, labels, project, actual keys, attachment records and both directions of relations. Report only verified writes. On partial failure, reconcile created records by key or precise title before retrying. Avoid duplicate issues, files or links. State unresolved gaps and finish independent authorized work.
