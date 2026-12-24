# Changelog entries

Staff read what changed in Help › What's new. Every PR that changes something a user can see adds **one new file** here, in `changelog/unreleased/`, named after its keys (`flow-123-short-slug.json`). One file per PR means parallel PRs never edit the same lines. The rule, with examples, is in [docs/agents-workflow.md](../docs/agents-workflow.md) §4.3.

A file holds one entry, or a list of entries when a batch PR delivers several visible changes:

```json
{ "kind": "Improved", "text": "The staffing person picker shows who is free that day.", "area": "Staffing", "link": "/staffing/schedule", "keys": ["FLOW-123"] }
```

| Field | Value |
| --- | --- |
| `kind` | `New`, `Improved` or `Fixed` |
| `text` | One plain-words sentence for staff. No ticket keys, no code, at most 200 characters. The app's name is written `{crmName}`, which shows what the app is called in Company settings. |
| `area` | `Leads`, `Events`, `Staffing`, `Inventory`, `Kitchen`, `Marketing`, `Documents`, `Settings`, `Help` or `Other` |
| `link` | Optional app path to the page, such as `/events/overview` |
| `keys` | The FLOW keys behind it. Kept for agents, never shown to staff. |

The schema is `unreleasedFileSchema` in [shared/changelog.ts](../shared/changelog.ts); `tests/core/changelog.test.ts` checks every file here, and CI's `static` job checks the files a PR adds.

A PR that changes nothing a user can see (tests, CI, docs, refactors) adds no file. If it touches `src/` or `worker/routes/`, give it the `no-changelog` label so the check passes.

The Release workflow (GitHub › Actions › Release) moves every entry here under the new version in [shared/changelog.json](../shared/changelog.json), which the app shows, and deletes these files. Never edit released versions by hand except to fix a typo.
