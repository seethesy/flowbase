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
- **Email:** in-app is always on. Unless the person turned email off for that type (`notification_preferences`; no row means on), each notification queues its own `notification.email` job in the same transaction. That job sends through the `EmailProvider` interface (`worker/notifications/email.ts`; Resend's free tier) with the job's key as Resend's `Idempotency-Key`, so a retry after a successful send emails nobody twice. A failed send logs `notification_email_failed` (no recipient address) and is retried by the jobs system with its usual backoff; preferences are checked again at send time. Without `EMAIL_API_KEY` and `EMAIL_FROM` emails are skipped and logged (`notification_email_skipped`), which is the case in local runs and CI.
- **Urgent:** business settings mark types as urgent (Settings → Defaults, one checkbox per type); the SMS channel reads that flag.
- **In the app:** the header bell shows the unread count and the 50 newest notifications; opening one marks it read and goes to its record. The bell checks every minute while the page is visible, because the cron sends no "changed" ping. Reading notifications and changing preferences send no ping either (`worker/realtime.ts`). Email settings are on the profile page.

| Route | Purpose |
| --- | --- |
| `GET /api/notifications` | `{unreadCount, notifications}` for the caller |
| `POST /api/notifications/<id>/read`, `POST /api/notifications/read-all` | Mark one or all read |
| `GET /api/notifications/preferences`, `PUT …` `{email: {<type>: boolean}}` | Email on or off per type, with the urgent flag |

**Links:** a notification's `link` is an app path; its email opens `${APP_URL}/#<link>` (`notificationEmail` in `worker/notifications/email.ts`), so no email template stores an address of its own. Migration 0149 moved stored notification and approval links, and saved Button page links in page layouts, off the removed old addresses onto the page each forwarded to.

**Email to clients** doesn't go through Resend: invoices are sent from the business Gmail through the same `EmailProvider` interface (`worker/notifications/gmail.ts`; [Sending an invoice](printable-documents.md)).

**Email setup (production):** `npx wrangler secret put EMAIL_API_KEY --env production` (the Resend API key), and set `EMAIL_FROM` (the verified sender, e.g. `notifications@notifications.eventsbydmvcater.com`; a display name in it is ignored) as a production var in `wrangler.jsonc` or a secret. `APP_URL` must be set for emails to link into the app. These emails show the [CRM Name](business-settings.md) as their sender (`senderAddress` in `shared/crm-name.ts`) and name the CRM in their text, read when they are sent.
- **Bell and Email settings:** the bell has no Email settings button. Its notifications hide their date and time until **View date & time** (which becomes **Hide date & time**); they are hidden again each time the bell opens. Settings has an **Email settings** card (`EmailSettings` in `src/features/home/notifications.tsx`, folding like the other Settings cards) with each person's own email and SMS choices; the profile page keeps the same preferences.

- **System health:** active Admin accounts receive `system_health` notices for terminal job failures, missed nightly backups and failed restore checks, linked to Company settings › Connections. In-app is always on; email defaults on for this type only and respects its preference again at send time. Other types retain their existing defaults. A demoted Admin is not emailed a queued system-health notice.

## Client emails

Emails the app sends to a client by itself or at a person's press (`shared/client-emails.ts`, table `client_emails`, `worker/records/sales/client-emails.ts`, setup in `worker/records/sales/client-email-setup.ts`). Staff notifications above are a different thing: they go to staff, about the app.

| Email | When | Code |
| --- | --- | --- |
| **We got your inquiry** (`inquiry_received`) | Once, when an inquiry from a switched-on source makes a new lead with an email address | `worker/records/leads/inquiry-acknowledgment.ts`, called by the intake processors in the lead's own transaction |
| **Proposal sent** (`proposal_sent`) | Only when a person presses **Send proposal** (or **Send again…**) on a proposal page | `worker/records/sales/proposal-send.ts` |

- **Once each:** every email has an identity (`client_emails.identity`, unique): the ingest receipt for an acknowledgment, the proposal version for a proposal. Asking for the same identity again returns the first email and sends nothing. The identity is also the provider's `Idempotency-Key`, so a retried send can't deliver twice. A deliberate second email (Send again…, Fix and resend) gets an identity of its own that carries the press's request id.
- **How it is addressed:** From is the address of `EMAIL_FROM` under the company's name (the name `EMAIL_FROM` carries when the company has none), Reply-To is the lead's salesperson (the shared inbox when the lead has none), and the shared inbox `EMAIL_COPY_TO` gets a blind copy. The message is plain text and the same text as HTML paragraphs.
- **Sending:** queuing writes the row as Queued with a `client_email.send` job in the same transaction as what caused it, then tries once at once; the job retries a temporary failure (the service unreachable, a 5xx, a rate limit) with the jobs system's backoff. After the last try, or at once when the service refuses the email, the row is **Failed** with the reason. A send in progress is claimed (`sending_at`), so two workers can't send the same row.
- **Status:** Queued, Sent, Delivered, Bounced, Complained, Failed, and Skipped (an acknowledgment that was not sent, with why). Sent to Delivered, Bounced or Complained comes from the provider's signed delivery reports at `POST /api/ingest/email-events` (`worker/ingest/email-events.ts`): the signature is checked against `EMAIL_WEBHOOK_SECRET` (several, comma-separated, while a secret is being changed) and a report older or newer than five minutes is refused; an unsigned or wrongly signed report answers 401 and changes nothing. A report is matched by the provider's message id, else by the row id the email was tagged with; one that arrives late or twice never moves a status backwards (`movesEmailForward`).
- **Stops:** an address with a permanent bounce or a complaint is not emailed again (`blocks_address`); at most five emails go to one address and a hundred in all per 24 hours (`EMAIL_RECIPIENT_DAILY_CAP`, `EMAIL_DAILY_CAP`). An automatic email that hits a stop becomes a Failed row with the reason; a person's send is refused with the reason and nothing is recorded or marked.
- **Test mode:** on unless `EMAIL_TEST_MODE` is `off` **and** the Worker runs in production (`APP_ENV` is `production`, set in `wrangler.jsonc`), so a preview or a local Worker can never email a client. In test mode an email goes to the shared inbox only, its subject starts "[TEST] " and its first line says who it would have gone to; the row is marked Test. **Send me a test** (Company settings › Templates › Automated emails) always goes to the signed-in person's own address and writes no row.
- **Fix and resend:** a Bounced or Failed email can be sent again to a corrected address by whoever may change the lead (`POST /api/leads/<id>/emails/<email id>/resend` `{to, saveToClient, requestId}`). It is a new row linked to the old one (`resend_of_id`); the old row keeps its status. `saveToClient` also saves the address to the client's point of contact (the lead itself when it has no client).
- **Audit:** each email queued, and each status a report changes, is audited as `client_email` without the message body.
- **Wording:** both emails use a company template of Email templates (seed keys `inquiry-received` and `proposal-sent`), so the company edits them there; neither can be deleted, made personal or moved to another audience while the app uses it (409 `TEMPLATE_IN_USE`). An acknowledgment is filled with nobody to check it (`fillAutomatically`): a field with no value reads as plain wording ("there", "your event", "the date you have in mind", "a member of our team") and no blank, token or marker is left.

| Route | Purpose |
| --- | --- |
| `GET /api/leads/<id>/emails` | The lead's emails, newest first (`leads.read`) |
| `POST /api/leads/<id>/emails/<email id>/resend` | Fix and resend (`leads.update`) |
| `GET /api/proposals/<id>/send`, `POST /api/proposals/<id>/send/pdf`, `POST /api/proposals/<id>/send` | The Send proposal dialog's data, a place for the PDF the browser made, and the send (`proposals.write`) |
| `GET /api/automated-emails`, `PUT /api/automated-emails`, `POST /api/automated-emails/<kind>/test` | The switches, and Send me a test (`email_templates.manage`) |
| `POST /api/ingest/email-events` | The provider's signed delivery reports |

## Client email setup

Client emails are off until all of this is in place; until then Company settings › Templates › Automated emails says **Not set up yet** and nothing is sent.

1. **Sender:** in Resend, verify the domain the emails come from. Notifications already use Resend, so `EMAIL_API_KEY` may already be set.
2. **Secrets and vars** (production: `npx wrangler secret put <NAME> --env production`):

   | Name | What it is |
   | --- | --- |
   | `EMAIL_API_KEY` | The Resend API key (shared with staff notifications) |
   | `EMAIL_FROM` | The sender's address, e.g. `hello@your-domain.example` (shared with staff notifications; clients see the company's name beside it) |
   | `EMAIL_COPY_TO` | The shared inbox that gets a blind copy of every client email, and every email while in test mode |
   | `EMAIL_WEBHOOK_SECRET` | The signing secret of the Resend webhook below (`whsec_…`) |
   | `EMAIL_TEST_MODE` | Leave unset to start in test mode; set it to `off` to email clients |
   | `EMAIL_RECIPIENT_DAILY_CAP`, `EMAIL_DAILY_CAP` | Optional: emails per address and in all per 24 hours (5 and 100 when unset) |

   `APP_ENV` is `production` in `wrangler.jsonc`'s production vars and nowhere else; without it test mode can't be turned off.
3. **Delivery reports:** in Resend, add a webhook to `https://<the app's address>/api/ingest/email-events` for the events `email.sent`, `email.delivered`, `email.bounced` and `email.complained`, and save its signing secret as `EMAIL_WEBHOOK_SECRET`.
4. **Check:** Automated emails then reads "Test mode: emails go only to the shared inbox". **Send me a test** arrives in your own mailbox. Send a proposal from a test lead: it arrives in the shared inbox with "[TEST] " in the subject, and the lead's Emails card shows it Sent, then Delivered.
5. **Go live:** set `EMAIL_TEST_MODE` to `off`. The status line reads "Sending from … · copies to …".

