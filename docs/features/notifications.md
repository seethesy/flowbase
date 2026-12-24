## Notifications

In-app and email notifications (ADR-12; catalog in `shared/notifications.ts`, fan-out in `worker/notifications/fanout.ts`, API `worker/routes/home/notifications.ts`). Each notification type subscribes to one domain event through the job registry:

| Type | Domain event | Who is told |
| --- | --- | --- |
| `task_assigned` | `task.assigned` | People added as assignees, and people taken off ("Task reassigned"), except whoever made the change |
| `task_claimed` | `task.claimed` | Every active task manager except the claimant |
| `task_due_soon` | `task.due_soon` | The task's assignees, while it is still open |
| `task_due` | `task.due` | "Task overdue": the task's assignees and active managers, while it is still open |
| `task_completed` | `task.completed` | The task's active managers and creator, except whoever completed it |
| `staff_assigned` | `event.staff_assigned` (the `schedule_notices` cron sweep, 10 minutes after a person's last change) | Each person with new, changed or removed shifts: one notice listing them |
| `pickup_assigned` | `marketing.pickup_assigned` | The person named as Pickup by on a Marketing order, when named ("You're picking up from <store>: <order>", linked to `/marketing/orders?order=<id>`) |
| `pickup_ready` | `marketing.pickup_ready` | The same person when the order's status becomes Ready for pickup |
| `availability_conflict` | `staff.unavailable_for_shift` (an Unavailable entry or usual-week change, `worker/records/staff/availability.ts`) | Admin and Sales Manager, except whoever made the change: one notice naming the person and the shifts they can't work (`notifyPayloadSchema`) |
| `announcement` | `messages.announcement_posted` (see [Messages](messages.md)) | Every active user except the posting Admin: the first line of the announcement, linking to the channel |
| `approval_requested`, `approval_decided`, `inventory_conflict`, `production_alert`, `payment_due`, `payment_overdue`, `collector_failure` | `approval.requested`, `approval.decided`, `inventory.conflict_detected`, `production.alert_raised`, `payment.due`, `payment.overdue`, `collector.failed` | The producing module decides: its event's data carries `recipientIds`, `title`, `body` and an in-app `link` (`notifyPayloadSchema`). A payload without them fails the job so an admin sees it |

- **Exactly once:** each notification stores its event job's idempotency key, and `(source_key, user_id)` is unique, so a retried or reclaimed job notifies nobody twice. Only active staff are notified.
- **Email:** in-app is always on. Unless the person turned email off for that type (`notification_preferences`; no row means on), each notification queues its own `notification.email` job in the same transaction. That job sends through the `EmailProvider` interface (`worker/notifications/email.ts`; Resend's free tier) with the job's key as Resend's `Idempotency-Key`, so a retry after a successful send emails nobody twice. A failed send logs `notification_email_failed` (no recipient address) and is retried by the jobs system with its usual backoff; preferences are checked again at send time. Without `EMAIL_API_KEY` and `EMAIL_FROM` emails are skipped and logged (`notification_email_skipped`), which is the case in dev and CI.
- **Urgent:** business settings mark types as urgent (Settings → Defaults, one checkbox per type); the SMS channel reads that flag.
- **In the app:** the header bell shows the unread count and the 50 newest notifications; opening one marks it read and goes to its record. The bell checks every minute while the page is visible, because the cron sends no "changed" ping. Reading notifications and changing preferences send no ping either (`worker/realtime.ts`). Email settings are on Settings, on its Settings and Profile tabs.

| Route | Purpose |
| --- | --- |
| `GET /api/notifications` | `{unreadCount, notifications}` for the caller |
| `POST /api/notifications/<id>/read`, `POST /api/notifications/read-all` | Mark one or all read |
| `GET /api/notifications/preferences`, `PUT …` `{email: {<type>: boolean}}` | Email on or off per type, with the urgent flag |

**Links:** a notification's `link` is an app path; its email opens `${APP_URL}/#<link>` (`notificationEmail` in `worker/notifications/email.ts`), so no email template stores an address of its own. Migration 0149 moved stored notification and approval links, and saved Button page links in page layouts, off the removed old addresses onto the page each forwarded to.

**Email to clients** doesn't go through Resend: invoices are sent from the business Gmail through the same `EmailProvider` interface (`worker/notifications/gmail.ts`; [Sending an invoice](printable-documents.md)).

**Email setup (production):** `npx wrangler secret put EMAIL_API_KEY --env production` (the Resend API key), and set `EMAIL_FROM` (the verified sender, e.g. `notifications@notifications.eventsbydmvcater.com`; a display name in it is ignored) as a production var in `wrangler.jsonc` or a secret. `APP_URL` must be set for emails to link into the app. These emails show the [CRM Name](business-settings.md) as their sender (`senderAddress` in `shared/crm-name.ts`) and name the CRM in their text, read when they are sent.
- **Bell and Email settings:** the bell has no Email settings button. Its notifications hide their date and time until **View date & time** (which becomes **Hide date & time**); they are hidden again each time the bell opens. Settings has an **Email settings** card (`EmailSettings` in `src/features/home/notifications.tsx`, folding like the other Settings cards) with each person's own email and SMS choices; the Profile tab keeps the same preferences.

- **System health:** active Admin and Software Engineer accounts receive `system_health` notices for terminal job failures, missed nightly backups and failed restore checks, linked to Developer › Connections, which only a Software Engineer opens. In-app is always on; email defaults on for this type only and respects its preference again at send time. Other types retain their existing defaults. A demoted Admin is not emailed a queued system-health notice.
