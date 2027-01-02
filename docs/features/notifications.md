## Notifications

In-app, email and text notifications (ADR-12; catalog in `shared/notifications.ts`, fan-out in `worker/notifications/fanout.ts`, who may be told in `worker/notifications/audience.ts`, API `worker/routes/home/notifications.ts`). Each notification type subscribes to one domain event through the job registry:

| Type | Domain event | Who is told |
| --- | --- | --- |
| `task_assigned` | `task.assigned` | People added as assignees, and people taken off ("Task reassigned"), except whoever made the change |
| `task_due_soon` | `task.due_soon` | The task's assignees, while it is still open |
| `task_due` | `task.due` | "Task Overdue": the task's assignees and active managers, while it is still open |
| `task_completed` | `task.completed` | The task's active managers and creator, except whoever completed it |
| `staff_assigned` | `event.staff_assigned` (the `schedule_notices` cron sweep, 10 minutes after a person's last change) | Each person with new, changed or removed shifts: one notice listing them |
| `staff_unassigned` | `event.staff_unassigned` | The person taken off a shift, when whoever did it chose to tell them |
| `lead_assigned` | `lead.assigned` | Each salesperson newly added to a lead, also one it arrives with |
| `inquiry_received` | `lead.inquiries_received` (the `inquiry_notices` cron sweep) | Everyone in its audience, except about a lead they are a salesperson of |
| `proposal_answered` | `proposal.answered` | Every salesperson of the lead, once per signature request the client signs or declines |
| `payment_received` | `payment.recorded` | Every salesperson of the event except whoever recorded it: all of them for a payment Square reports |
| `addendum_reminder` | `addendum.reminder` (hourly) | The event's salesperson, once per addendum still unsigned after the set number of days |
| `pickup_ready` | `marketing.pickup_ready` | The person named as Pickup By on a Marketing order, when its status becomes Ready for Pickup (linked to `/marketing/orders?order=<id>`) |
| `hours_confirm` | `hours.confirm` (every 15 minutes) | Each person assigned on an event that is finished, once per event, linked to Hours |
| `hours_due` | `hours.due` (hourly, 8 AM to 10 PM) | People with hours they haven't sent or confirmed, on the day the period's hours are due |
| `hours_waiting` | `hours.waiting` (hourly, 8 AM to 10 PM) | Whoever approves hours that wait, once a day at most |
| `hours_changed` | `hours.changed` | The person whose hours someone else changed or sent back: one notice per save, with the old and new times. It is in no one's settings |
| `payroll_approved` | `payroll.approved` | Everyone with a paycheck in the payroll an Admin approved, with the paycheck's date |
| `account_email_changed` | `user.email_changed` | The person whose account email an Admin changed: always emailed, to the old and the new address, and in no one's settings |
| `announcement` | `messages.announcement_posted` (see [Messages](messages.md)) | Every active user except the posting Admin: the first line of the announcement, linking to the channel |
| `collector_failure`, `system_health` | `collector.failed`, `system.health_alert` | Active Software Engineers |
| `approval_requested`, `approval_decided`, `inventory_conflict`, `production_alert`, `payment_due`, `payment_overdue` | `approval.requested`, `approval.decided`, `inventory.conflict_detected`, `production.alert_raised`, `payment.due`, `payment.overdue` | The producing module decides: its event's data carries `recipientIds`, `title`, `body` and an in-app `link` (`notifyPayloadSchema`). A payload without them fails the job so an admin sees it |

- **Exactly once:** each notification stores its event job's idempotency key, and `(source_key, user_id)` is unique, so a retried or reclaimed job notifies nobody twice. Only active staff are notified.
- **New inquiries, grouped:** a lead that comes in from outside (the public form, a marketplace webhook, the lead collector with the lead mailbox it reads) is marked `leads.notice_waiting_since` by `createLead`; one typed or imported in the app, the one-time import of past lead emails, and an update to a stored lead are not. Right after the job batch, which is what makes the leads, each cron run looks at the waiting ones (`sendInquiryNotices` in `worker/records/leads/inquiry-notices.ts`): once the newest has waited 3 minutes, so a run brought no other, or the oldest 15 minutes, all of them go out as one notice. One inquiry names the person and source and opens the lead; several say how many, name the first ten and open Leads. So one inquiry is told about on the run after the one that made its lead, 5 minutes later, and inquiries that keep coming are told about every 15 minutes. A lead deleted or merged while it waits isn't counted. Someone already assigned to it has Lead Assigned instead and doesn't get it counted.
- **Client answers and payments:** `proposal.answered` is emitted in the transaction that moves a signature request to Signed or Declined, with the request as its key, so a repeated or late DocuSign message tells nobody again, and a later version sent and signed is a notice of its own. `payment.recorded` is emitted by `insertPayment`, the one way a payment is recorded. Both read the record when they run (`worker/notifications/sales.ts`): a payment taken back, or a lead, proposal or event deleted in the meantime tells nobody.
- **Who may be told:** each type has an audience, a rule on the person's role and permissions (`notificationAudience`), so a custom role follows its base role and its own levels. A person outside it finds no such row in their settings, can't save a choice for it (403), and is never told, emailed or texted about it, whatever they ticked before; the audience is checked again when a queued email goes out. The one exception is in the app: an event's own salesperson and Production Leads read its inventory conflicts and production alerts in the bell whatever their role is (`toldInAppAnyway`). The Developer types also leave the bell of someone who stops being a Software Engineer.

| Settings section | Notifications | Whose settings list them |
| --- | --- | --- |
| Tasks | Task Assigned, Task Due Soon, Task Overdue, Task Completed | Everyone |
| My Schedule | Event Staff Assignment, Removed From Event Staff | Everyone |
| Hours and Pay | Confirm Your Event Hours, Hours Due, Hours to Approve, Paycheck Approved | Everyone |
| Sales | Lead Assigned | Roles that can be a salesperson and read leads |
| | New Inquiry Received | Admin and Sales Manager roles that see every lead |
| | Proposal Signed or Declined, Unsigned Addendum | Roles that can be a salesperson and read proposals |
| | Payment Due, Payment Overdue, Payment Received | Roles that can be a salesperson and see their events' payments |
| Operations | Approval Decided, Order Ready for Pickup | Everyone |
| | Approval Requested | Admin and Sales Manager |
| | Inventory Conflict | Roles that change inventory (`inventory.write`) |
| | Production Alert | Roles that see every production list, and Kitchen Lead |
| Messages | Announcement | Everyone |
| Developer | Lead Collector Failure, System Health | Software Engineer (`developer.read`) |

- **Email:** the in-app notice is always on; email goes to a person who ticked it for that type (`notification_preferences`; no row means the type's default, `emailDefault` in the catalog: on for New Inquiry Received, Proposal Signed or Declined and System Health, off for the rest). Each notification to email queues its own `notification.email` job in the same transaction. That job sends through the `EmailProvider` interface (`worker/notifications/email.ts`; Resend's free tier) with the job's key as Resend's `Idempotency-Key`, so a retry after a successful send emails nobody twice. A failed send logs `notification_email_failed` (no recipient address) and is retried by the jobs system with its usual backoff; the choice is checked again at send time. Without `EMAIL_API_KEY` and `EMAIL_FROM` emails are skipped and logged (`notification_email_skipped`), which is the case in local runs and CI. `account_email_changed` is the one type nobody chooses: each address gets its own email job.
- **Retired types:** `retiredTypes` in the catalog file lists types that nothing sends or offers any more. A stored notice of one still shows in the bell and opens its record.
- **Text:** a text goes out when the person ticked Text for the type, has a mobile number, opted in to work texts on their profile, and the company marks the type for texts (Company Settings › Company › Text Messages, where such a type is called urgent). Over the Monthly Text Limit (Developer › Connections › SMS Outbox) it falls back to email. The provider is a stub that records the text in the SMS Outbox.
- **Settings:** the **My Notifications** card on Settings, and the same choices as the Notification Preferences card of the person's own profile (`EmailSettings` in `src/features/home/notification-settings.tsx`), list the person's types by section, each with its description, an **Urgent** marker when the company texts it, and an Email and a Text box. A section with nothing in it isn't drawn. There is no Save: a press saves at once and a toast says Saved; one that can't be saved goes back, with the reason on its row. **Select All Email**, **Unselect All Email**, **Select All Text** and **Unselect All Text** change every box in that column. The Text column is unavailable, with the reason, while the person has no mobile number or the company sends no texts (a cap of 0, or no type marked).
- **In the app:** the header bell shows the unread count and the 50 newest notifications; opening one marks it read and goes to its record. The bell checks every minute while the page is visible, because the cron sends no "changed" ping. Reading notifications and changing preferences send no ping either (`worker/realtime.ts`).

| Route | Purpose |
| --- | --- |
| `GET /api/notifications` | `{unreadCount, notifications}` for the caller |
| `POST /api/notifications/<id>/read`, `POST /api/notifications/read-all` | Mark one or all read |
| `GET /api/notifications/preferences` | `{textsOff, preferences}`: why texts are unavailable (`no_mobile`, `company` or null), and the person's types with their section, choices and urgent flag |
| `PUT /api/notifications/preferences` `{email: {<type>: boolean}, sms: {<type>: boolean}}` | Changes only the boxes sent; 403 when one is for a type the person isn't told about |

**Links:** a notification's `link` is an app path; its email opens `${APP_URL}/#<link>` (`notificationEmail` in `worker/notifications/email.ts`), so no email template stores an address of its own.

**Email to clients** doesn't go through Resend: invoices are sent from the business Gmail through the same `EmailProvider` interface (`worker/notifications/gmail.ts`; [Sending an invoice](printable-documents.md)).

**Email setup (production):** `npx wrangler secret put EMAIL_API_KEY --env production` (the Resend API key), and set `EMAIL_FROM` (the verified sender, e.g. `notifications@notifications.eventsbydmvcater.com`; a display name in it is ignored) as a production var in `wrangler.jsonc` or a secret. `APP_URL` must be set for emails to link into the app. These emails show the [CRM Name](business-settings.md) as their sender (`senderAddress` in `shared/crm-name.ts`) and name the CRM in their text, read when they are sent.
- **Bell:** its notifications hide their date and time until **View Date & Time** (which becomes **Hide Date & Time**); they are hidden again each time the bell opens. **Notification Settings** beside them closes the bell and opens the person's profile at its Notification Preferences card, or shows the settings on their own there when the Admin removed the card.

- **System health:** active Software Engineers receive `system_health` notices for terminal job failures, missed nightly backups and failed restore checks, linked to Developer › Connections. Email is on until they untick it.

## Client emails

Emails the app sends to a client by itself or at a person's press (`shared/client-emails.ts`, table `client_emails`, `worker/records/sales/client-emails.ts`, setup in `worker/records/sales/client-email-setup.ts`). Staff notifications above are a different thing: they go to staff, about the app.

| Email | When | Code |
| --- | --- | --- |
| **We got your inquiry** (`inquiry_received`) | Once, when an inquiry from a switched-on source makes a new lead with an email address | `worker/records/leads/inquiry-acknowledgment.ts`, called by the intake processors in the lead's own transaction |
| **Proposal sent** (`proposal_sent`) | Only when a person presses **Send Proposal** (or **Send Again…**) on a proposal page | `worker/records/sales/proposal-send.ts` |

- **Once each:** every email has an identity (`client_emails.identity`, unique): the ingest receipt for an acknowledgment, the proposal version for a proposal. Asking for the same identity again returns the first email and sends nothing. The identity is also the provider's `Idempotency-Key`, so a retried send can't deliver twice. A deliberate second email (Send Again…, Fix and Resend) gets an identity of its own that carries the press's request id.
- **How it is addressed:** From is the address of `EMAIL_FROM` under the company's name (the name `EMAIL_FROM` carries when the company has none), Reply-To is the lead's salesperson (the shared inbox when the lead has none), and the shared inbox `EMAIL_COPY_TO` gets a blind copy. The message is plain text and the same text as HTML paragraphs.
- **Sending:** queuing writes the row as Queued with a `client_email.send` job in the same transaction as what caused it, then tries once at once; the job retries a temporary failure (the service unreachable, a 5xx, a rate limit) with the jobs system's backoff. After the last try, or at once when the service refuses the email, the row is **Failed** with the reason. A send in progress is claimed (`sending_at`), so two workers can't send the same row.
- **Status:** Queued, Sent, Delivered, Bounced, Complained, Failed, and Skipped (an acknowledgment that was not sent, with why). Sent to Delivered, Bounced or Complained comes from the provider's signed delivery reports at `POST /api/ingest/email-events` (`worker/ingest/email-events.ts`): the signature is checked against `EMAIL_WEBHOOK_SECRET` (several, comma-separated, while a secret is being changed) and a report older or newer than five minutes is refused; an unsigned or wrongly signed report answers 401 and changes nothing. A report is matched by the provider's message id, else by the row id the email was tagged with; one that arrives late or twice never moves a status backwards (`movesEmailForward`).
- **Stops:** an address with a permanent bounce or a complaint is not emailed again (`blocks_address`); at most five emails go to one address and a hundred in all per 24 hours (`EMAIL_RECIPIENT_DAILY_CAP`, `EMAIL_DAILY_CAP`). An automatic email that hits a stop becomes a Failed row with the reason; a person's send is refused with the reason and nothing is recorded or marked.
- **Test mode:** on unless `EMAIL_TEST_MODE` is `off` **and** the Worker runs in production (`APP_ENV` is `production`, set in `wrangler.jsonc`), so a preview or a local Worker can never email a client. In test mode an email goes to the shared inbox only, its subject starts "[TEST] " and its first line says who it would have gone to; the row is marked Test. **Send Me a Test** (Company Settings › Company › Templates › Automated Emails) always goes to the signed-in person's own address and writes no row.
- **Fix and Resend:** a Bounced or Failed email can be sent again to a corrected address by whoever may change the lead (`POST /api/leads/<id>/emails/<email id>/resend` `{to, saveToClient, requestId}`). It is a new row linked to the old one (`resend_of_id`); the old row keeps its status. `saveToClient` also saves the address to the client's point of contact (the lead itself when it has no client).
- **Audit:** each email queued, and each status a report changes, is audited as `client_email` without the message body.
- **Wording:** both emails use a company template of Email templates (seed keys `inquiry-received` and `proposal-sent`), so the company edits them there; neither can be deleted, made personal or moved to another audience while the app uses it (409 `TEMPLATE_IN_USE`). An acknowledgment is filled with nobody to check it (`fillAutomatically`): a field with no value reads as plain wording ("there", "your event", "the date you have in mind", "a member of our team") and no blank, token or marker is left.

| Route | Purpose |
| --- | --- |
| `GET /api/leads/<id>/emails` | The lead's emails, newest first (`leads.read`) |
| `POST /api/leads/<id>/emails/<email id>/resend` | Fix and Resend (`leads.update`) |
| `GET /api/proposals/<id>/send`, `POST /api/proposals/<id>/send/pdf`, `POST /api/proposals/<id>/send` | The Send Proposal dialog's data, a place for the PDF the browser made, and the send (`proposals.write`) |
| `GET /api/automated-emails`, `PUT /api/automated-emails`, `POST /api/automated-emails/<kind>/test` | The switches, and Send Me a Test (`email_templates.manage`) |
| `POST /api/ingest/email-events` | The provider's signed delivery reports |

## Client Email Setup

Client emails are off until all of this is in place; until then Company Settings › Company › Templates › Automated Emails says **Not set up yet** and nothing is sent.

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
4. **Check:** Automated Emails then reads "Test mode: emails go only to the shared inbox". **Send Me a Test** arrives in your own mailbox. Send a proposal from a test lead: it arrives in the shared inbox with "[TEST] " in the subject, and the lead's Emails card shows it Sent, then Delivered.
5. **Go live:** set `EMAIL_TEST_MODE` to `off`. The status line reads "Sending from … · copies to …".
