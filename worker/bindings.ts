export type Bindings = {
  ASSETS: { fetch: typeof fetch };
  SENTRY_DSN?: string;
  APP_VERSION?: string;
  CF_VERSION_METADATA?: { id: string; timestamp: string };
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  APP_URL?: string;
  HYPERDRIVE?: { connectionString: string };
  // Ingestion secrets (Worker secrets). Comma-separate several to rotate.
  INGEST_TOKEN_LEADS?: string;
  INGEST_TOKEN_COLLECTOR?: string;
  INGEST_TOKEN_USAGE?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  INGEST_TOKEN_THUMBTACK?: string;
  // Nightly backup job reports; only this token opens backup-runs.
  INGEST_TOKEN_BACKUP?: string;
  // File storage: files live in the STORAGE_BUCKET bucket
  // on the project's Supabase Storage S3 endpoint. SUPABASE_S3_ENDPOINT and
  // SUPABASE_S3_REGION are vars per environment; the key pair are Worker
  // secrets used to sign upload/download URLs.
  STORAGE_BUCKET?: string;
  SUPABASE_S3_ENDPOINT?: string;
  SUPABASE_S3_REGION?: string;
  SUPABASE_S3_ACCESS_KEY_ID?: string;
  SUPABASE_S3_SECRET_ACCESS_KEY?: string;
  // Notification email: the Resend API key (Worker
  // secret) and the verified sender, e.g. "Flowbase <notifications@…>". Without
  // both, notifications stay in the app and emails are skipped.
  EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
  // Emails the app sends to clients (worker/records/sales/client-email-setup.ts):
  // EMAIL_COPY_TO is the shared inbox every one is copied to; until it,
  // EMAIL_API_KEY and EMAIL_FROM are all set, nothing is sent to a client.
  // EMAIL_TEST_MODE "off" sends to clients, and only where APP_ENV is
  // "production"; anything else sends to the shared inbox only.
  // EMAIL_WEBHOOK_SECRET (Worker secret) signs Resend's delivery reports.
  // The two caps bound how many go to one address, and in all, in 24 hours.
  // EMAIL_ENGINE "test" answers without calling Resend.
  EMAIL_COPY_TO?: string;
  EMAIL_TEST_MODE?: string;
  EMAIL_WEBHOOK_SECRET?: string;
  EMAIL_RECIPIENT_DAILY_CAP?: string;
  EMAIL_DAILY_CAP?: string;
  EMAIL_ENGINE?: string;
  // "production" only in the production environment.
  APP_ENV?: string;
  // Per-user Google Calendar sync: the OAuth client (Worker secrets)
  // and GOOGLE_TOKEN_KEY, 32 random bytes in base64 that encrypt refresh tokens.
  // Without all three, Calendar shows Google Calendar as not set up.
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_TOKEN_KEY?: string;
  // Address autofill: a Places API (New) key
  // (Worker secret) the Worker uses to proxy /api/places. Without it, address
  // boxes are plain text boxes.
  GOOGLE_MAPS_API_KEY?: string;
  // Usage figures from Cloudflare: an account-scoped API token with
  // Account Analytics: Read only (Worker secret), the account id, the Worker's
  // script name and the Hyperdrive config id (vars). Without the token and the
  // account id, request and query counts are estimated in the isolate.
  CF_ANALYTICS_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  CF_WORKER_NAME?: string;
  CF_HYPERDRIVE_ID?: string;
  // Speech to text (/api/transcribe): the Workers AI binding, which engine
  // runs ("workers-ai" by default, "test" for a fixed answer with no AI), and
  // the per-person limits (clips a minute, clips a day). Without the
  // binding the default engine can't run and the route answers 503.
  AI?: { run: (model: string, input: Record<string, unknown>) => Promise<unknown> };
  TRANSCRIBE_ENGINE?: string;
  TRANSCRIBE_PER_MINUTE?: string;
  TRANSCRIBE_PER_DAY?: string;
  // App usage analytics: the secret (Worker secret) that turns person and
  // record ids into codes. While it is not set nothing is collected; a new
  // value starts new codes and cuts the link to the old ones.
  USAGE_CODE_SECRET?: string;
  // Proposals sent for signature with DocuSign (worker/signing/docusign.ts): the
  // app's integration key and RSA private key, the user it acts as, the account
  // and its base URI, and the Connect key(s) that sign its webhooks (Worker
  // secrets). Without all of them the action isn't shown. DOCUSIGN_ENGINE "test"
  // answers without calling DocuSign.
  DOCUSIGN_INTEGRATION_KEY?: string;
  DOCUSIGN_USER_ID?: string;
  DOCUSIGN_ACCOUNT_ID?: string;
  DOCUSIGN_BASE_URI?: string;
  DOCUSIGN_PRIVATE_KEY?: string;
  DOCUSIGN_CONNECT_HMAC_KEY?: string;
  DOCUSIGN_ENGINE?: string;
  // Invoices emailed from the business Gmail (worker/notifications/gmail.ts):
  // the OAuth client, the refresh token of the account that sends, and the
  // address they come from (Worker secrets). Without all four, invoices can't
  // be emailed.
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_REFRESH_TOKEN?: string;
  GMAIL_SENDER?: string;
  // Card invoices (worker/payments/square.ts): the access token, the location
  // that bills, the key(s) that sign Square's webhooks (Worker secrets), and
  // SQUARE_ENV, "production" or "sandbox", which picks Square's host. Without
  // all four, card invoices can't be sent.
  SQUARE_ACCESS_TOKEN?: string;
  SQUARE_LOCATION_ID?: string;
  SQUARE_WEBHOOK_SIGNATURE_KEY?: string;
  SQUARE_ENV?: string;
  // "test" stands in for Gmail and Square: nothing leaves the machine.
  INVOICE_DELIVERY_ENGINE?: string;
  // The file store (withFileStorage, worker/attachments/s3.ts): confirms uploads
  // arrived and removes abandoned or long-archived files. Absent when
  // Supabase Storage isn't configured, and in tests that don't need it.
  FILES?: FileStore;
};

// Server-side operations on the files bucket, backed by Supabase
// Storage's S3 endpoint (supabaseFiles in worker/attachments/s3.ts).
export type FileStore = {
  head: (key: string) => Promise<{ size: number } | null>;
  delete: (keys: string | string[]) => Promise<void>;
  // Used to copy a layout's images to new keys. Absent in tests that
  // don't exercise copying; without them images are not copied.
  get?: (key: string) => Promise<{
    arrayBuffer: () => Promise<ArrayBuffer>;
    httpMetadata?: { contentType?: string };
  } | null>;
  put?: (
    key: string,
    value: ArrayBuffer,
    options?: { httpMetadata?: { contentType?: string } },
  ) => Promise<unknown>;
};
