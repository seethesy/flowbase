# Repository map

Where things are in Flowbase, and which doc owns each subject. Read the row you need, then only the doc and files it names; don't read all of `docs/`. File-level lookups (every API mount, every page path, each area's files) are in the generated [repo index](docs/repo-index.md).

## Start here

- **Agents:** [AGENTS.md](AGENTS.md) (same text as [CLAUDE.md](CLAUDE.md)) → [docs/agents-workflow.md](docs/agents-workflow.md): tickets, branches, PRs, tests, the hard rules and the shared building blocks.
- **How it fits together:** [docs/architecture.md](docs/architecture.md#system-layout-and-request-path) (layers, request path, ADRs, policy, freshness).
- **Screens and styling:** [docs/design-standards.md](docs/design-standards.md): how every screen looks and behaves, and the token rules. Read it before any frontend change.
- **Build, database, CI, deploy:** [docs/development.md](docs/development.md). Setup and the feature tour: [README.md](README.md).
- **Agent skills** in `.claude/skills/` (Codex: `.agents/skills/`; layout in [agents workflow §9](docs/agents-workflow.md#9-agent-skills)): `refine-decision` (settle a plan's decisions), `create-issues` (Linear issues), `implement-batch` and `implement-epic`, `combine-prs`, `ui-audit`, `gen-ui-ux` (mockups and prototypes), `repo-audit`, `manual-tasks` (assigned-issue guide).

## System layout

Each **area** (the keys of `tests/e2e/areas.json`) uses the same folder name in every layer. An area's files outside those folders (`shared/`, `src/services/`) are listed in its `paths` there and in the [repo index](docs/repo-index.md#areas).

| Path | Responsibility |
| --- | --- |
| `src/features/<area>/` | Screens and their CSS; `src/features/common/` holds screen pieces several areas use |
| `src/app/` | Router, sign-in, permissions, query cache, live updates; `src/app/live-edit/` is the page layout and wording editor |
| `src/components/` | Shared screen components (`shared/`, `ui/`, `print/`, `rich-text/`, layout tables and cards) |
| `src/services/` | Typed API clients, one file per resource |
| `src/offline/` | Offline BEO cache |
| `shared/` | Zod schemas, types and rules used by both the app and the Worker, and the code both run: the document model, layout and PDF renderer (`doc-model.ts`, `doc-layout.ts`, `doc-pdf.ts`), the invoice model and the development seed's sample records; `shared/generated/` is generated |
| `worker/app.ts`, `worker/routes/<area>/` | API middleware and mounts; HTTP handlers |
| `worker/records/<area>/` | Business rules, row scope and queries |
| `worker/db/schema/`, `drizzle/` | Tables (`<area>.ts` plus shared files, re-exported by `worker/db/schema/index.ts`); generated migrations (never edit them by hand) |
| `worker/jobs/`, `worker/notifications/`, `worker/ingest/`, `worker/attachments/` | Cron and outbox, notifications, lead webhooks, file storage |
| `tests/<area>/`, `tests/db/<area>/`, `tests/e2e/<area>/` | Vitest (app), Vitest against Postgres, Playwright (CI only); `tests/core/` and `tests/worker/` are app-wide |
| `collector/` | Lead collector, run on a schedule from the private ops repo ([collector/README.md](collector/README.md)) |
| `scripts/` | CI, verify, release, backup and generator scripts |
| `ops-templates/` | Workflows the developer copies into the ops repo |
| `changelog/` | Changelog entries, waiting in `changelog/unreleased/` until a Release ([changelog/README.md](changelog/README.md)) |

## Feature index

Docs in `docs/features/` describe current behaviour. Tests for a feature are in its area's three test folders; the files named here are the main ones.

| Feature | Area | Entry points | Docs | Main tests |
| --- | --- | --- | --- | --- |
| Leads: inbox, dashboard, contracts and payment lists | `leads` | `src/features/leads/`, `worker/routes/leads/leads.ts` | [Leads](docs/features/leads.md) | `tests/e2e/leads/leads.spec.ts`, `tests/db/leads/leads.test.ts` |
| Lead page (`/leads/:id`): cards, status picker, proposal card, event banner | `leads` | `src/features/leads/lead-detail.tsx`, `src/features/leads/lead-cards.tsx`, `src/features/leads/lead-status-change.tsx` | [Leads](docs/features/leads.md) | `tests/e2e/leads/lead-page.spec.ts`, `tests/leads/lead-page.test.tsx` |
| Lead statuses, and the event and BEO a lead gets at Closing or Closed | `leads` | `worker/records/leads/lead-status.ts`, `worker/records/leads/lead-event.ts`, `worker/records/sales/proposal-lead.ts`, `shared/leads.ts` | [Leads](docs/features/leads.md), [Core records](docs/features/core-records.md) | `tests/db/leads/lead-event.test.ts`, `tests/db/leads/lead-event-split-migration.test.ts`, `tests/db/sales/pipeline-sync.test.ts` |
| Lead intake: webhooks, website form, collector | `leads` | `worker/routes/leads/ingest.ts`, `worker/ingest/`, `collector/` | [Machine ingestion](docs/features/machine-ingestion.md), [collector](collector/README.md) | `tests/db/leads/ingest.test.ts`, `tests/leads/collector.test.ts` |
| Event page: layout, At a glance, Edit, History, tabs, Staffing and Financials cards | `events` | `src/features/events/event-detail.tsx`, `shared/page-layout-defaults.ts`, `src/features/events/event-tabs.tsx`, `src/features/events/event-staff.tsx`, `src/features/events/event-financials-card.tsx`, `worker/records/events/event-activity.ts` | [Core records](docs/features/core-records.md) | `tests/e2e/events/event-page.spec.ts`, `tests/e2e/events/event-history.spec.ts`, `tests/events/event-staff-card.test.tsx` |
| Clients, venues and events (records, lifecycle, internal events, salespeople) | `sales`, `events` | `worker/routes/core/records.ts`, `src/features/events/event-detail.tsx`, `src/features/sales/clients.tsx` | [Core records](docs/features/core-records.md) | `tests/e2e/events/event-page.spec.ts`, `tests/db/events/event-salespeople.test.ts` |
| Proposals, editor and proposal reading | `sales` | `src/features/sales/proposal-page.tsx`, `src/features/sales/structured-editor/`, `worker/routes/sales/proposals.ts` | [Core records](docs/features/core-records.md), [Leads: Proposal reading rules](docs/features/leads.md#proposal-reading-rules) | `tests/e2e/sales/structured-proposal.spec.ts`, `tests/db/sales/proposals.test.ts` |
| Signing a proposal with DocuSign | `sales` | `worker/records/sales/signatures.ts`, `worker/signing/docusign.ts`, `shared/signatures.ts`, `src/features/sales/signature-status.tsx` | [Leads: Signing a proposal](docs/features/leads.md#signing-a-proposal) | `tests/db/sales/signatures.test.ts`, `tests/e2e/sales/proposal-signature.spec.ts` |
| Sending an invoice by Gmail or Square | `sales` | `worker/records/sales/invoice-delivery.ts`, `worker/records/sales/square-invoices.ts`, `worker/notifications/gmail.ts`, `worker/payments/`, `shared/invoice-email.ts`, `src/features/sales/invoices/send-invoice.tsx` | [Printable documents](docs/features/printable-documents.md), [Machine ingestion](docs/features/machine-ingestion.md) | `tests/db/sales/invoice-sending.test.ts`, `tests/worker/gmail.test.ts`, `tests/worker/square.test.ts`, `tests/e2e/sales/invoices.spec.ts` |
| Sales overview, pipeline, payments, invoices, an event's financials | `sales` | `src/features/sales/sales-overview.tsx`, `src/features/sales/invoices/`, `src/features/events/event-financials.tsx`, `worker/routes/sales/` | [Core records](docs/features/core-records.md), [Printable documents](docs/features/printable-documents.md) | `tests/e2e/sales/invoices.spec.ts`, `tests/db/sales/sales-overview.test.ts` |
| Analytics: business figures, report cards and charts, the Analytics tabs, Vendor Price History, the Pricing Simulator | `analytics` | `src/features/analytics/`, `src/components/reports/`, `shared/analytics.ts`, `shared/analytics-clients.ts`, `shared/analytics-partners.ts`, `shared/sales-reports.ts`, `shared/lead-journey.ts`, `shared/vendor-prices.ts`, `shared/pricing-simulator.ts`, `worker/records/analytics/`, `worker/routes/analytics/analytics.ts` | [Analytics](docs/features/analytics.md), [Charts and Reports](docs/design-standards.md#charts-and-reports) | `tests/analytics/figures.test.ts`, `tests/analytics/sales-reports.test.ts`, `tests/analytics/report-card.test.tsx`, `tests/analytics/vendor-prices.test.ts`, `tests/analytics/pricing-simulator.test.ts`, `tests/db/analytics/figures.test.ts`, `tests/db/analytics/clients.test.ts`, `tests/db/analytics/sales-reports.test.ts`, `tests/e2e/analytics/analytics-page.spec.ts`, `tests/e2e/analytics/clients-venues.spec.ts`, `tests/e2e/analytics/sales-reports.spec.ts` |
| Analytics › Overview: the scorecard and its yearly targets, Revenue Forecast, Cash Flow | `analytics` | `shared/scorecard.ts`, `shared/analytics-targets.ts`, `shared/revenue-forecast.ts`, `shared/cash-flow.ts`, `src/features/analytics/scorecard.tsx`, `src/features/analytics/targets-form.tsx`, `src/features/analytics/revenue-forecast.tsx`, `src/features/analytics/cash-flow.tsx`, `src/services/analytics.ts` | [Analytics](docs/features/analytics.md#the-scorecard) | `tests/analytics/scorecard.test.ts`, `tests/analytics/scorecard-card.test.tsx`, `tests/analytics/targets.test.ts`, `tests/analytics/revenue-forecast.test.ts`, `tests/analytics/cash-flow.test.ts`, `tests/db/analytics/scorecard.test.ts`, `tests/db/analytics/revenue-forecast.test.ts`, `tests/db/analytics/cash-flow.test.ts`, `tests/e2e/analytics/scorecard.spec.ts`, `tests/e2e/analytics/revenue-forecast.spec.ts`, `tests/e2e/analytics/cash-flow.spec.ts` |
| Pricing and drink packages | `sales` | `src/features/sales/pricing.tsx`, `worker/routes/sales/pricing.ts` | [Pricing](docs/features/pricing.md) | `tests/e2e/sales/pricing.spec.ts` |
| Guest restrictions: allergies and dietary needs on the event page, kitchen menu page and BEO | `events`, `kitchen`, `beo` | `shared/guest-restrictions.ts`, `src/features/events/guest-restrictions-card.tsx`, `src/features/common/guest-restrictions.tsx` | [Core records](docs/features/core-records.md), [Kitchen](docs/features/kitchen.md) | `tests/events/guest-restrictions.test.tsx`, `tests/db/events/guest-restrictions.test.ts`, `tests/e2e/events/guest-restrictions.spec.ts` |
| Calendar, Google Calendar and the calendar feed | `events` | `src/features/events/calendar.tsx`, `worker/routes/events/calendar.ts`, `worker/records/events/calendar-feed.ts` | [Calendar](docs/features/calendar.md) | `tests/events/calendar.test.ts`, `tests/events/calendar-days.test.ts`, `tests/worker/calendar-feed.test.ts`, `tests/db/events/calendar-feed.test.ts`, `tests/e2e/events/calendar.spec.ts`, `tests/e2e/events/calendar-phone.spec.ts` |
| Event prep: preparation, menu, pull list, production, trucks, timeline | `events` | `src/features/events/event-preparation.tsx`, `src/features/events/event-menu-card.tsx`, `src/features/events/event-pull-list.tsx`, `worker/records/events/pull-list.ts`, `worker/routes/events/production.ts` | [Core records](docs/features/core-records.md), [Inventory](docs/features/inventory.md) | `tests/events/pull-list.test.ts`, `tests/e2e/events/event-prep.spec.ts` |
| Closeout and returns | `events` | `src/features/events/event-closeout.tsx`, `worker/records/events/closeout.ts` | [Closeout](docs/features/closeout.md) | `tests/db/events/closeout.test.ts` |
| BEOs: editor, print, offline | `beo` | `src/features/beo/`, `src/offline/`, `worker/routes/beo/beo.ts` | [BEO print and offline](docs/features/beo-print-and-offline-reading.md), [Printable documents](docs/features/printable-documents.md) | `tests/e2e/beo/structured-beo.spec.ts`, `tests/e2e/beo/offline.spec.ts` |
| Inventory: items, stock ledger, counts, orders | `inventory` | `src/features/inventory/`, `worker/routes/inventory/inventory.ts` | [Inventory](docs/features/inventory.md) | `tests/db/inventory/inventory.test.ts`, `tests/e2e/inventory/counts.spec.ts` |
| Vendors (and Marketing partners) | `inventory` | `src/features/inventory/vendors.tsx`, `worker/routes/inventory/vendors.ts` | [Vendors](docs/features/vendors.md) | `tests/db/inventory/vendors.test.ts` |
| Approvals | `inventory` | `src/features/inventory/approval-queue.tsx`, `worker/routes/inventory/approvals.ts` | [Approvals](docs/features/approvals.md) | `tests/db/inventory/approvals.test.ts` |
| Kitchen overview and menus | `kitchen` | `src/features/kitchen/kitchen-screen.tsx`, `worker/routes/kitchen/kitchen.ts` | [Kitchen](docs/features/kitchen.md) | `tests/e2e/kitchen/kitchen-screen.spec.ts` |
| Food and drink packages | `kitchen` | `src/features/kitchen/packages.tsx`, `worker/routes/inventory/food-packages.ts`, `worker/routes/inventory/drink-packages.ts` | [Kitchen](docs/features/kitchen.md), [Inventory](docs/features/inventory.md) | `tests/e2e/kitchen/packages.spec.ts` |
| Recipe book | `kitchen` | `src/features/kitchen/recipe-list.tsx`, `worker/routes/kitchen/recipes.ts` | [Recipe book](docs/features/recipe-book.md) | `tests/db/kitchen/recipes.test.ts` |
| Tasks and SOPs | `tasks` | `src/features/tasks/`, `worker/routes/tasks/tasks.ts` | [Tasks](docs/features/tasks.md) | `tests/db/tasks/tasks.test.ts`, `tests/e2e/tasks/tasks.spec.ts` |
| Staff directory, schedule, availability, skills, payroll | `staff` | `src/features/staff/`, `worker/routes/staff/` | [Staff directory](docs/features/staff-directory.md) | `tests/db/staff/schedule.test.ts`, `tests/e2e/staff/schedule.spec.ts` |
| Time tracking | `staff` | `src/features/staff/time-tracking.tsx`, `worker/routes/staff/time-tracking.ts` | [Time tracking](docs/features/time-tracking.md) | `tests/db/staff/time-tracking.test.ts`, `tests/staff/time-reports.test.ts`, `tests/e2e/staff/time-views.spec.ts` |
| Attachments, documents, photos, content library | `documents` | `src/features/documents/`, `src/features/home/content-library.tsx`, `worker/routes/documents/` | [Attachments](docs/features/attachments.md), [Printable documents](docs/features/printable-documents.md) | `tests/db/documents/content.test.ts`, `tests/e2e/documents/attachments.spec.ts` |
| Notes (Company and personal, on pages, events and leads) and area notes | `documents` | `src/features/notes/`, `worker/routes/notes.ts`, `worker/records/notes/` | [Notes](docs/features/notes.md) | `tests/db/notes/note-spaces.test.ts`, `tests/notes/notes-card.test.tsx`, `tests/e2e/documents/notes.spec.ts`, `tests/e2e/events/event-notes.spec.ts`, `tests/e2e/leads/lead-notes.spec.ts` |
| Marketing: socials, influencers, partners, events, orders, Canva | `home` | `src/features/home/heading-overview.tsx`, `src/features/home/influencers.tsx`, `worker/routes/home/marketing.ts` | [Marketing](docs/features/marketing.md) | `tests/db/home/influencers.test.ts`, `tests/e2e/home/marketing-lists.spec.ts` |
| Dashboard, global search, operational reports | `home` | `src/features/home/dashboard.tsx`, `src/features/home/search.tsx`, `worker/routes/home/` | [Home Dashboard](docs/features/home-dashboard.md), [Global search](docs/features/global-search.md), [Time tracking](docs/features/time-tracking.md) (reports) | `tests/db/home/search.test.ts`, `tests/db/home/dashboard-layout.test.ts`, `tests/e2e/home/home-reports.spec.ts`, `tests/e2e/home/personal-dashboard.spec.ts`, `tests/e2e/home/dashboard-card-library.spec.ts` |
| Action bar, Taskify, pinned lead or event, Dictate (switched off) and speech to text | `home` | `src/features/home/action-bar.tsx`, `src/features/home/taskify.tsx`, `src/features/home/selected-text.ts`, `src/features/tasks/taskify-split.ts`, `src/features/home/pinned-record.tsx`, `src/features/home/pin-event-tabs.tsx`, `src/features/home/action-popup.tsx`, `src/features/home/dictate.tsx`, `src/features/home/dictate-switch.ts`, `src/features/home/voice-capture.ts`, `src/features/home/voice-panel.tsx`, `worker/records/home/action-bar-pin.ts`, `worker/routes/home/transcribe.ts`, `worker/records/home/transcription.ts`, `shared/action-bar-pin.ts`, `shared/transcription.ts` | [Action bar](docs/features/action-bar.md) | `tests/core/action-bar-pin.test.ts`, `tests/db/home/action-bar-pin.test.ts`, `tests/home/dictate.test.tsx`, `tests/home/taskify.test.tsx`, `tests/tasks/taskify-split.test.ts`, `tests/worker/transcribe-routes.test.ts`, `tests/home/pinned-record.test.tsx`, `tests/home/action-popups.test.tsx`, `tests/e2e/core/action-bar.spec.ts`, `tests/e2e/core/action-bar-event.spec.ts`, `tests/e2e/core/dictate.spec.ts`, `tests/e2e/tasks/taskify.spec.ts` |
| Notifications (bell, email, SMS) | `home` | `src/features/home/notifications.tsx`, `worker/notifications/fanout.ts` | [Notifications](docs/features/notifications.md) | `tests/db/home/notifications.test.ts` |
| Messages and announcements | `home` | `src/features/home/messages.tsx`, `worker/routes/home/messages.ts` | [Messages](docs/features/messages.md) | `tests/db/home/messages.test.ts`, `tests/e2e/home/messages.spec.ts` |
| Keyboard shortcuts, Show shortcuts, a person's own keys | `core` | `shared/shortcuts.ts`, `shared/shortcut-rules.ts`, `src/app/shortcuts.ts`, `src/app/shortcut-press.ts`, `src/app/shortcut-setting.ts`, `src/components/layout/shortcut-actions.tsx`, `src/components/shortcut-table.tsx`, `src/features/settings/tabs/keyboard-shortcuts.tsx` | [Keyboard shortcuts](docs/features/keyboard-shortcuts.md) | `tests/core/shortcuts.test.tsx`, `tests/settings/keyboard-shortcuts.test.tsx`, `tests/e2e/core/keyboard-shortcuts.spec.ts` |
| Help guides, What's new, changelog, releases | `home` | `src/features/help/`, `src/features/home/whats-new.tsx`, `changelog/` | [Help guides](docs/features/help-guides.md), [What's new](docs/features/whats-new.md) | `tests/e2e/home/help-guides.spec.ts`, `tests/core/changelog.test.ts` |
| Business settings, fields, connections, usage | `settings` | `src/features/settings/company-settings.tsx`, `src/features/settings/settings.tsx`, `src/features/settings/lists/`, `worker/routes/settings/settings.ts` | [Business settings](docs/features/business-settings.md) | `tests/db/settings/settings.test.ts`, `tests/settings/list-registry.test.ts`, `tests/e2e/settings/lists.spec.ts` |
| App analytics: usage recorder, reports, Company settings › App analytics | `settings` | `src/app/usage-recorder.ts`, `src/app/useUsageRecording.ts`, `src/features/settings/tabs/app-analytics.tsx`, `worker/routes/settings/app-usage.ts`, `worker/records/settings/app-usage.ts`, `worker/records/settings/app-usage-reports.ts`, `shared/app-usage.ts`, `shared/app-usage-reports.ts`, `scripts/eslint-usage.mjs` | [App analytics](docs/features/app-analytics.md) | `tests/core/usage-recorder.test.ts`, `tests/core/usage-lint.test.ts`, `tests/db/settings/app-usage.test.ts`, `tests/db/settings/app-usage-reports.test.ts`, `tests/worker/app-usage-routes.test.ts`, `tests/e2e/settings/app-analytics.spec.ts`, `tests/e2e/core/usage-recording.spec.ts` |
| Roles, permissions and users | `settings` | `src/app/roles-permissions.tsx`, `worker/routes/settings/permissions.ts`, `worker/routes/settings/users.ts` | [Roles and permissions](docs/features/roles-and-permissions.md), [Sign-in setup](docs/sign-in-setup.md) | `tests/worker/policy.test.ts`, `tests/db/settings/permissions.test.ts` |
| Data import | `settings` | `src/features/settings/imports.tsx`, `worker/routes/settings/imports.ts` | [Data import](docs/features/data-import.md) | `tests/db/settings/imports.test.ts` |
| Page layouts and navigation (the editor) | `settings` | `src/app/live-edit/`, `worker/routes/settings/layout.ts` | [Page layouts](docs/page-layouts.md) | `tests/e2e/settings/page-layouts.spec.ts`, `tests/settings/page-layout-coverage.test.ts` |
| Screen wording (live text) | `settings` | `src/app/copy.tsx`, `worker/routes/settings/copy.ts` | [Live text editing](docs/live-text-editing.md) | `tests/settings/copy-keys.test.ts` |

Not features but subjects with their own doc: [Background jobs](docs/features/background-jobs.md), [List export](docs/features/list-export.md), [Backups and restore](docs/restore.md).

## Shared capability index

Use these instead of writing a local copy. The building blocks the workflow requires (route helpers, `Dialog`, `FormDrawer`, inspector controls, design tokens) are listed with their rules in [agents-workflow §4.3](docs/agents-workflow.md#43-implement).

| Capability | Canonical implementation | Documentation |
| --- | --- | --- |
| Server data and caching | `src/app/useResource.ts`, `src/app/paging.tsx` (`usePagedList`), `src/app/queryClient.ts` | [Architecture › ADR-11 freshness](docs/architecture.md#adr-11-freshness) |
| Saves shown at once | `src/app/optimistic.ts` | [Architecture › ADR-11 freshness](docs/architecture.md#adr-11-freshness) |
| API client | `src/services/core.ts` | [Architecture › System layout](docs/architecture.md#system-layout-and-request-path) |
| Authorization (actions, row scope, field visibility) | `shared/policy.ts`, `shared/visibility.ts`, `src/app/permissions.tsx` | [Architecture › ADR-07](docs/architecture.md#adr-07-enforcement), [Roles and permissions](docs/features/roles-and-permissions.md) |
| Route helpers (`idParam`, `archiveRoutes`, `historyRoute`, `recordRunner`) | `worker/hono.ts` | [agents-workflow §4.3](docs/agents-workflow.md#43-implement) |
| Request database client, isolate caches | `worker/db/request.ts`, `worker/app.ts` | [Architecture › Request pipeline](docs/architecture.md#request-pipeline-and-isolate-caches) |
| Change pings (Realtime) | `worker/realtime.ts`, `src/app/liveUpdates.ts`, `src/app/queryAreas.ts` | [Architecture › ADR-11 freshness](docs/architecture.md#adr-11-freshness) |
| Audit history, version history | `worker/audit/log.ts`, `worker/audit/versions.ts`, `shared/version-history.ts` | [Core records](docs/features/core-records.md) (History), [Notes](docs/features/notes.md) (History) |
| Jobs outbox and cron | `worker/jobs/queue.ts`, `worker/jobs/cron.ts` | [Background jobs](docs/features/background-jobs.md) |
| Notifications fan-out | `worker/notifications/fanout.ts`, `shared/notifications.ts` | [Notifications](docs/features/notifications.md) |
| File storage (presigned uploads) | `worker/attachments/`, `src/services/attachments.ts` | [Attachments](docs/features/attachments.md) |
| Text search | `shared/text-search.ts`, `worker/records/core/text-search.ts` | [Global search](docs/features/global-search.md) |
| Page grid, blocks, page headers (record header rule: main action, Edit, Documents, More) | `src/app/live-edit/page-grid.tsx`, `src/app/live-edit/page-header.tsx`, `src/components/shared/record-header.tsx` | [Page layouts](docs/page-layouts.md) |
| Screen wording (`T`, `Plural`, `useCopy`) | `src/app/copy.tsx`, `shared/live-edit-renames.ts` | [Live text editing](docs/live-text-editing.md) |
| Tables (`DataTable`: search, paging, selection, columns, CSV) and the selection bar | `src/components/shared/index.tsx`, `src/components/shared/table-search.ts`, `src/components/shared/table-selection-ui.tsx`, `src/components/shared/selection-bar.tsx` | [Page layouts › Tables](docs/page-layouts.md#tables), [List export](docs/features/list-export.md) |
| Reports and charts (`ReportCard`, `StatTile`, `ReportTable`, `RecordTable`, number formats) | `src/components/reports/` | [Design standards › Charts and Reports](docs/design-standards.md#charts-and-reports), [Analytics](docs/features/analytics.md) |
| Business figures (revenue, profit, bookings) and report periods | `shared/analytics.ts`, `shared/report-periods.ts`, `worker/records/analytics/` | [Analytics](docs/features/analytics.md) |
| Drawers and forms (`FormDrawer`, `DetailDrawer`, `ErrorText`) | `src/components/shared/index.tsx`, `src/components/shared/error-text.tsx` | [agents-workflow §4.3](docs/agents-workflow.md#43-implement), [Page layouts](docs/page-layouts.md) |
| Dialogs and confirmations | `src/components/shared/dialog.tsx` | [agents-workflow §4.3](docs/agents-workflow.md#43-implement) |
| Sounds (`playSound`, Button `ownSound`, the Sound effects and Message sounds switches) | `src/app/sounds.ts`, `src/app/sound-cues.ts`, `src/app/sound-setting.ts`, `shared/sounds.ts` | [Design standards › Interaction and Motion](docs/design-standards.md#interaction-and-motion) |
| Record bubbles and pickers | `src/components/shared/record-bubble.tsx`, `src/components/record-picker.tsx`, `src/features/staff/person-picker.tsx`, `src/features/events/event-picker.tsx`, `src/features/events/event-salesperson.tsx` | [Staff directory](docs/features/staff-directory.md), [Core records](docs/features/core-records.md), [Page layouts](docs/page-layouts.md) |
| Uploads | `src/components/shared/upload-drop-zone.tsx` | [Page layouts](docs/page-layouts.md) |
| Phone layout | `src/components/shared/use-phone.ts` | [Core records](docs/features/core-records.md) |
| Print and PDF | `src/components/print/print-document.tsx`, `shared/doc-pdf.ts`, `shared/doc-layout.ts`, `shared/doc-model.ts` | [Printable documents](docs/features/printable-documents.md) |
| Rich text | `src/components/rich-text/` | [README › Architecture](README.md#architecture) |
| Email templates | `shared/email-templates.ts`, `worker/routes/settings/email-templates.ts` | [Business settings](docs/features/business-settings.md#company-settings--templates--email-templates) |
| Design tokens and z-index layers | `src/styles/tokens.css` | [Design standards › Tokens in code](docs/design-standards.md#tokens-in-code) |

## Architecture and cross-feature workflows

| Concern | Documentation |
| --- | --- |
| Layers, request path, dependency directions | [Architecture › System layout](docs/architecture.md#system-layout-and-request-path) |
| Decisions (ADR-01 to ADR-28), design principles, terms | [Architecture](docs/architecture.md#architecture-decisions-adrs--binding-for-every-flow-issue) |
| Lead → event → proposal → BEO → closeout | [Core records](docs/features/core-records.md), [Leads](docs/features/leads.md), [BEO](docs/features/beo-print-and-offline-reading.md), [Closeout](docs/features/closeout.md) |
| Sign-in and access setup | [Sign-in setup](docs/sign-in-setup.md) |
| Backups and restore | [Backups and restore](docs/restore.md) |
| Ticket, branch, PR and CI workflow | [agents-workflow](docs/agents-workflow.md) |

## Tooling and validation

- `npm run verify`: what CI's `static` and `unit` jobs run for your diff (typechecks, ESLint, doc links and paths, the FLOW key check, the loading-line check, the live-edit keys manifest, this map's index, affected Vitest). Playwright runs only in CI ([agents-workflow §3](docs/agents-workflow.md#3-hard-rules)). Details: [Development › CI and testing](docs/development.md#ci-and-testing).
- `npm run repo-map`: regenerates [docs/repo-index.md](docs/repo-index.md). Run it after adding, moving or removing a route file, a mounted router, a page path, an area folder or a flat `shared/` or `src/services/` file. `node scripts/repo-map.mjs --check` (part of `npm run verify` and CI) fails when the index is stale, when this map has no row for an area, or when a doc in `docs/` or `docs/features/` is not linked here.
- `npm run docs:check-links`: every relative link and every code path written in backticks in the README, this map, the agent files and `docs/` must exist.
- `npm run check:keys`: no FLOW issue key in code, comments, tests, docs or skills, except placeholder keys and the allowed paths in `scripts/check-tracking-keys.mjs` ([agents-workflow §4.3](docs/agents-workflow.md#43-implement)).
- `npm run check:loading`: no screen shows a bare "Loading…" line, a `LoadingIndicator` or a spinner in place of content, except the document and print views and buttons listed in `scripts/check-loading-lines.mjs` ([Page layouts › Loading](docs/page-layouts.md)).
- Finding an endpoint: the [repo index › API](docs/repo-index.md#api) gives the router file for a path; the handlers are the `routes.get(…)`, `routes.post(…)` calls in it.

**Keeping this map current.** In the same PR: a new area, feature or doc gets its row here; a moved file is fixed wherever the docs name it (`docs:check-links` finds them); a changed rule is rewritten in its feature doc (agents-workflow §4.3). A refactor that moves nothing needs no doc change.
