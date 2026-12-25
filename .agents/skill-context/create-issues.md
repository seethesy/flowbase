# Flowbase issue conventions

Read [the project workflow](../../docs/agents-workflow.md) for team identity, status handling and delivery. Verify current Linear values in team `FLOW`. Jira is a read-only historical record.

## Grouping and fields

- Group compatible batches from the same feature area into an epic when they belong in one delivery. An epic has its own Linear project. Use the relevant numbered feature-area project for a standalone batch. Keep hierarchy in projects and batches. Avoid parent issues or sub-issues. Put shared design in one issue or linked Linear document.
- Prefix titles with `epic-<slug> batch-<slug>` or `batch-<slug>` followed by a space and the plain product outcome. Use two to four lower-case slug words. Begin verb-led titles in lower case. Use “(server)” for server-only work, “(manual)” for developer work and “(follow-up to <actual key>)” for partial delivery. For a follow-up, relate the original, preserve its history, and redirect unmet prerequisites as required.
- Set only existing `batch`, applicable `epic`, and one batch complexity label from `comp-1` to `comp-5`. Apply the matching priority to each member. Use the epic's own complexity label on the project. Never create labels or add type, status, topic or manual labels.
- New actionable issues start in Todo, unassigned and without a delegate. The GitHub integration handles subsequent status changes. Assign manual work to the developer after verifying the account. Write numbered Windows PowerShell or dashboard steps, exact locations and a completion check.

## Draft and publish

Show the developer affected issues in a short draft before filing unless already approved. Use one line per issue with its prefixed title and the proposed change for existing work. Handle questions through `refine-decision`, and show requested visuals separately for direct selection. Omit sequence tables. Publish confirmed work only. Preserve the choice and any existing question reference beside the affected requirement. Include no unresolved questions or separate assumptions section. Batch names in titles determine membership. For ordering constraints, use Dependencies.

Use the least expensive effective test. Vitest covers rules, calculations, permissions, endpoints and component output. Extend a browser test only for real browser behaviour, such as layout, navigation, drag, focus, print or offline use. Include the 1280×800 editor-open `expectNoCrowding` check when changing layout. Keep tracking keys and criterion or question numbers out of repository files.

## Screens and data

- Include Screens for UI changes. Attach a PNG for each affected current screen and approved mockup, and one per selected key prototype state. For new pages without a mockup show the closest existing entry point. Server-only work may point to the actual issue with the screen. A prototype URL supplements the attached files.
- Use `gen-ui-ux` for requested designs and the local development seed described in [development](../../docs/development.md) for current screens. Default to 1280×800 unless another size is material. Label the screen and state on each image attachment. Keep images outside the repository.
- This project and synced issues are public. Never include production screenshots, personal records, secrets or genuine business data. Refer to external private source files by path only when necessary.
