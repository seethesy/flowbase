# Google sign-in and staff access

use Supabase Auth for Google OAuth (PKCE) and `public.users` as the
invite-only allowlist. The browser obtains public Auth configuration from
`GET /api/auth/config`; no additional Vite build variables are needed. The Worker
verifies issuer, audience, expiry, signature and Google OAuth authentication,
then reads the current role, employment type and status from Postgres on every
request. Role claims supplied by the browser are never used for authorization.

Live configuration and completion checks are a manual task for the developer.

Only `GET /api/health`, public Auth configuration, and machine ingestion are
outside staff authentication. Ingestion retains its service-token/webhook
authentication. The dev database-check route requires staff authentication too. Health and configuration contain no staff data.

## Public home page

Signed out, the root address shows a home page that says what Ace CRM is for,
with Sign In, Privacy Policy and Terms of Service. Google's branding check reads
it without signing in or running the app, so its text is in the HTML the server
sends (`#home` in `index.html`) and works with JavaScript off. `AuthGate`
(`src/app/auth.tsx`, with `src/app/home-page.ts`) takes it off the page for everyone else:

- Sign In opens the sign-in page at its own address, `#/sign-in`, which links
  back. Signed in, that address opens the first page.
- A link into the app (`#/events/…`) goes to the sign-in page, then to its page.
- An ended session, a refused account, signing out and an invitation email's
  link go to the sign-in page, which says why; they never land on the home page.

The home page, `public/privacy.html` and `public/terms.html` are static and say
"Ace CRM", exactly the app name on Google's consent screen, whatever the
[CRM Name](features/business-settings.md) is; the sign-in page says the CRM Name.
Change them together.
The repository is public: no business name, logo, client name or photo on the
home page.

## Developer setup

Perform these steps separately for each enabled environment. Never add real
credentials to this repo or its GitHub Actions. Keep non-production branch builds
disabled.

1. Apply the committed Drizzle migrations to the intended database. Production
   Workers Builds does this before deployment; dev migrations remain manual.
   `0017` adds the RLS-protected `users` table; the custom Drizzle migration `0018`
   installs `public.flowbase_before_user_created(jsonb)`; `0143` leaves
   EXECUTE on it to `supabase_auth_admin` only, so `anon` and `authenticated` can't
   call it through `/rest/v1/rpc`. Do not paste schema SQL
   into the Supabase editor or change generated migrations.
2. In Supabase Authentication → Hooks, enable **Before User Created** and select
   `public.flowbase_before_user_created`. The hook rejects creation unless the
   email has a pending, unarchived invitation. It accepts the Google provider and
   Supabase's Admin invitation records (`provider=email`), which do not activate
   the Flowbase account. Every other provider is rejected. This hook must be
   enabled before exposing sign-in; the Worker also independently denies accounts
   absent from the allowlist. See the [Supabase hook documentation](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook).
3. Enable **Google only** in Sign In / Providers; disable the Email, Phone,
   Anonymous and other sign-in providers. Leave **Allow new users to sign up** on
   so invited Google accounts can be created; the hook enforces the allowlist.
   Keep email auto-confirm disabled. The Worker requires a Google OAuth session,
   so invitation-confirmation email sessions cannot access the app.
4. Configure Supabase's Site URL and Redirect URLs for the exact app origin
   (production: Site URL `https://acecrm.cloud` and Redirect URL
   `https://acecrm.cloud/**`; localhost for dev). Google consent and provider
   credentials are configured. No Google client secret is consumed
   by this app. Configure an asymmetric JWT signing key for cached JWKS
   verification; legacy HS256 keys are verified through Supabase's Auth server.
5. In Cloudflare Worker runtime variables/secrets, set:

   | Name | Type | Value source |
   | --- | --- | --- |
   | `SUPABASE_URL` | Text | Project URL for the same database bound by Hyperdrive |
   | `SUPABASE_PUBLISHABLE_KEY` | Text | Supabase publishable key (legacy anon key also works) |
   | `SUPABASE_SECRET_KEY` | Secret | Supabase secret key (legacy service-role key also works); server only, used to send Admin invitations and the Realtime "changed" pings |
   | `APP_URL` | Secret | This environment's app origin, with no route/query or trailing slash (production: `https://acecrm.cloud`). A secret, because a deploy removes plain dashboard variables that `wrangler.jsonc` doesn't list. In production it also decides which host the app lives at: pages on the other hosts redirect there ([Custom domain](development.md#custom-domain)) |

   The production Supabase project is `lfsznrmrzxiohzydetbd`; dev is
   `qlnjdckcrawrcgcoecpl`. Keep the URL, keys and Hyperdrive database from the same
   project. For local development, use ignored `.dev.vars`.
6. Invitations go through the notification email provider
   (`EMAIL_API_KEY`/`EMAIL_FROM`) when it is set up: the Worker asks Supabase for
   the invitation link (`generateLink`) and sends its own email, which names the
   CRM (CRM Name in Company settings) as the sender and in its text. Without that
   provider Supabase sends its own invitation, whose sender and words are the
   dashboard's; its template can name the CRM with `{{ .Data.crm_name }}`. For
   that case configure email delivery in Supabase Authentication. Its default
   mail service restricts recipients to project team members and is unsuitable
   for staff invitations; use the free SMTP provider selected under ADR-12 and
   verify a sender. Configure the invitation template to explain that staff must
   use **Continue with Google** with the invited email after confirmation. Use
   the supported Supabase confirmation URL in the template. App access is only
   activated after Google OAuth; an emailed invitation token grants no Flowbase
   access. See [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp).
   When Supabase can't send, the Worker logs `invite_delivery_failed`
   with the request id and Supabase's status, code and message (no address). A
   mail-server refusal (Supabase 5xx or an SMTP error, such as `535 Invalid
   username` from a wrong SMTP username) answers `INVITE_MAIL_SETTINGS`: the
   invitation is saved and an Admin must fix the SMTP settings here (or
   `EMAIL_API_KEY`/`EMAIL_FROM`, when the app's own provider refused). When the
   person already has a sign-in (`email_exists`), invite and Resend invite send
   a sign-in link to the app instead (through the notification email provider,
   `EMAIL_API_KEY`/`EMAIL_FROM`, when set; otherwise a Supabase magic link) and
   say so. Any other error answers
   `INVITE_DELIVERY_FAILED` with "Use Resend invite to retry".
7. Bootstrap the first Admin once. In your own shell set `DATABASE_URL` to the
   intended database, `FLOWBASE_ADMIN_EMAIL` to your Google email and
   `FLOWBASE_ADMIN_MOBILE` to your mobile. Run `node scripts/bootstrap-admin.mjs`,
   then clear those shell variables. The script uses Drizzle for the data write
   and refuses if a pending/active Admin exists. It creates a pending allowlist
   entry only; sign in with Google to activate it. The script sends no email.

   Give the first Software Engineer their role the same way, once their account
   exists: set `DATABASE_URL` and `FLOWBASE_ENGINEER_EMAIL` to their account's
   email, and run `node scripts/bootstrap-software-engineer.mjs`. It prints
   `1 account updated`, or says no account has that address and changes nothing.
   From then on a Software Engineer gives the role in the app; an Admin can't.
8. Live updates (ADR-11): in Supabase **Realtime → Settings**,
   turn **Allow public access** off once migration `0142_flow_644_private_realtime`
   has run on the project. Flowbase pings the **private** broadcast
   channel `flowbase-changes` after each saved change; the ping carries no record
   data. A browser joins with the signed-in staff member's access token, and the
   policy on `realtime.messages` lets only active staff listen; nobody but the
   Worker (secret key) can send. The app works with the setting on or off; with
   it off, a client holding only the publishable key can't join or send. If
   Realtime is unreachable, open screens still update through the 30-second
   polling fallback, just more slowly.

## Manual completion check

1. Sign in with the first invited Google account, including a personal Gmail
   account. Confirm its actual profile name and role appear, then open Company
   settings › Staff. Invite a second account with role, employment type and mobile.
2. Check receipt of the invitation and a resent invitation, sign in with Google,
   and confirm the entry changes from Pending to Active. Confirm identity linking
   also works if the invited user signs in directly before opening the email.
3. Try an uninvited Google account. Confirm the clear refusal and check Supabase
   Authentication → Users to verify no Auth user was created. No application user
   should have been created either. Revoke a pending invite and repeat.
4. Deactivate the second account while it has an open session. Its next API
   request must be refused. Confirm its stored name and audit/time-report history
   remain visible. Reactivate and sign in again; the staff id/history must match.
5. Call `/api/admin/users` as a non-Admin (403) and without a token (401).
6. Sign out and verify workspace content disappears, including after refresh.
   Expire/revoke a refresh session on a filtered record route; confirm sign-in
   retains that route and returns to it after Google OAuth.

Invitations use Supabase's built-in Admin invitation API; this adds no paid
service or separate mail integration. Failed delivery leaves the pending entry
visible and reports an actionable Resend error. Resend is limited by Supabase's
email rate limits. Revocation and deactivation never delete Auth or application
records, and history resolves names without filtering inactive users.
