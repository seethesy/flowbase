import { z } from "zod";

// Company settings › Connections: which outside services are set up, from
// the Worker secrets each one needs. Only secret names leave the Worker, never
// their values. Setup stays in Cloudflare (Worker secrets) and the ops
// repository's GitHub secrets: there is no connect or disconnect here.
export const connectionServices = ["docusign", "square", "eventbrite", "bark", "eventective", "zoominfo", "lead-mailbox"] as const;
export type ConnectionService = (typeof connectionServices)[number];

// The Worker secrets each service needs. Square's come with its own setup. DocuSign,
// Eventbrite and ZoomInfo's setup tickets leave
// the names to their implementation tickets,
// which use these. Bark, Eventective and the lead mailbox come in through the
// lead collector, which posts with INGEST_TOKEN_LEADS; its Gmail secrets are
// in the ops repository, where the Worker can't see them.
export const connectionSecrets = {
  docusign: [
    "DOCUSIGN_INTEGRATION_KEY",
    "DOCUSIGN_USER_ID",
    "DOCUSIGN_ACCOUNT_ID",
    "DOCUSIGN_BASE_URI",
    "DOCUSIGN_PRIVATE_KEY",
    "DOCUSIGN_CONNECT_HMAC_KEY",
  ],
  square: ["SQUARE_ACCESS_TOKEN", "SQUARE_LOCATION_ID", "SQUARE_WEBHOOK_SIGNATURE_KEY", "SQUARE_ENV"],
  eventbrite: ["EVENTBRITE_PRIVATE_TOKEN", "EVENTBRITE_ORGANIZATION_ID"],
  bark: ["INGEST_TOKEN_LEADS"],
  eventective: ["INGEST_TOKEN_LEADS"],
  zoominfo: ["ZOOMINFO_CLIENT_ID", "ZOOMINFO_PRIVATE_KEY"],
  "lead-mailbox": ["INGEST_TOKEN_LEADS"],
} as const satisfies Record<ConnectionService, readonly string[]>;
export type ConnectionSecret = (typeof connectionSecrets)[ConnectionService][number];

// The ingest source a service's webhooks are stored under (ingest_receipts.source).
export const connectionWebhookSources: Partial<Record<ConnectionService, string>> = {
  docusign: "docusign",
  square: "square",
  eventbrite: "eventbrite",
};
// Services whose activity is the lead collector's Gmail run.
export const mailboxServices: readonly ConnectionService[] = ["bark", "eventective", "lead-mailbox"];

export const connectionStatusSchema = z.enum(["connected", "not_set_up", "problem"]);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

// The latest webhook received or collector run: when, and how it went.
export const connectionActivitySchema = z.object({
  at: z.string(),
  ok: z.boolean(),
  // A short result ("Processed", "Needs login"), never a payload.
  result: z.string().max(200),
  // The lead collector's counts for that run, when it reported them.
  counts: z.object({ read: z.number().int().min(0), imported: z.number().int().min(0), unrecognized: z.number().int().min(0) }).nullable(),
});
export type ConnectionActivity = z.infer<typeof connectionActivitySchema>;

export const connectionSchema = z.object({
  service: z.enum(connectionServices),
  status: connectionStatusSchema,
  // Names of the secrets that aren't set (never values).
  missing: z.array(z.string()),
  last: connectionActivitySchema.nullable(),
});
export type Connection = z.infer<typeof connectionSchema>;
export const connectionsSchema = z.array(connectionSchema);

// What the Worker read from the database: the latest webhook per source and
// the lead mailbox's latest run.
export type ConnectionActivityInput = {
  webhooks: Partial<Record<string, ConnectionActivity>>;
  mailbox: ConnectionActivity | null;
};

// Each service's status: no secret set is Not set up; some but not all, or a
// failed latest webhook or run, is a Problem; otherwise Connected.
export function connectionStatuses(
  env: Readonly<Partial<Record<string, unknown>>>,
  activity: ConnectionActivityInput,
): Connection[] {
  return connectionServices.map((service) => {
    const names: readonly string[] = connectionSecrets[service];
    const missing = names.filter((name) => {
      const value = env[name];
      return typeof value !== "string" || !value.trim();
    });
    const source = connectionWebhookSources[service];
    const last = mailboxServices.includes(service) ? activity.mailbox : source ? activity.webhooks[source] ?? null : null;
    const status: ConnectionStatus =
      missing.length === names.length ? "not_set_up" : missing.length || (last && !last.ok) ? "problem" : "connected";
    return { service, status, missing, last };
  });
}
