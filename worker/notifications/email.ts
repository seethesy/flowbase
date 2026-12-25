import { senderAddress } from "../../shared/crm-name";
import type { Bindings } from "../bindings";
import { ServiceError } from "../errors";

// Outbound email behind a provider interface (ADR-12), so the provider can
// change without touching the code that sends. Notifications, invitations and
// the emails the app sends to clients go through Resend: EMAIL_API_KEY is the
// Worker secret, EMAIL_FROM the verified sender, of which only the address is
// used. Invoices go through the business Gmail (worker/notifications/gmail.ts).

export type EmailAttachment = { fileName: string; contentType: string; data: Uint8Array };
export type EmailMessage = {
  // The name shown beside the sender's address: the CRM's for its own emails,
  // the company's for what goes to clients.
  senderName: string;
  // One address; Gmail also takes several, separated by commas.
  to: string;
  subject: string;
  text: string;
  html: string;
  // Repeating a send with the same key sends nothing new (a retried job).
  idempotencyKey: string;
  // Copies and files.
  cc?: string[];
  attachments?: EmailAttachment[];
  // Resend only: blind copies, where replies go, and labels the provider hands
  // back with its delivery reports.
  bcc?: string[];
  replyTo?: string;
  tags?: Record<string, string>;
};

export type EmailProvider = {
  name: string;
  // The provider's id of the message, when it gives one.
  send: (message: EmailMessage) => Promise<{ id: string } | void>;
};

export class EmailSendError extends ServiceError {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "EmailSendError";
    this.status = status;
  }
}

// A header holds one line: a line break in it could start another header.
const oneLine = (value: string) => value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();

const RESEND_URL = "https://api.resend.com/emails";

// "Name <address>" as its two parts; a bare address has no name.
export function splitSender(from: string): { name: string; address: string } {
  const match = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(from);
  return match ? { name: match[1].replace(/^"|"$/g, ""), address: match[2].trim() } : { name: "", address: from.trim() };
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

// Resend's send-email API. Within 24 hours a request with the same
// Idempotency-Key returns the first result instead of sending again, so a job
// retried after the send succeeded doesn't email anyone twice.
export function resendProvider(
  config: { apiKey: string; from: string },
  send: typeof fetch = fetch,
): EmailProvider {
  return {
    name: "resend",
    async send(message) {
      const response = await send(RESEND_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          // Resend accepts 1–256 characters.
          "Idempotency-Key": message.idempotencyKey.slice(0, 256),
          // Resend refuses a request that names no client.
          "User-Agent": "flowbase-worker",
        },
        body: JSON.stringify({
          from: senderAddress(config.from, message.senderName),
          to: [message.to],
          ...(message.cc?.length ? { cc: message.cc } : {}),
          ...(message.bcc?.length ? { bcc: message.bcc } : {}),
          ...(message.replyTo ? { reply_to: message.replyTo } : {}),
          subject: oneLine(message.subject),
          text: message.text,
          html: message.html,
          ...(message.attachments?.length
            ? {
              attachments: message.attachments.map((file) => ({
                filename: file.fileName,
                content_type: file.contentType,
                content: base64(file.data),
              })),
            }
            : {}),
          ...(message.tags ? { tags: Object.entries(message.tags).map(([name, value]) => ({ name, value })) } : {}),
        }),
      });
      if (response.ok) {
        const answer = (await response.json().catch(() => null)) as { id?: unknown } | null;
        return typeof answer?.id === "string" ? { id: answer.id } : undefined;
      }
      // The error body names the problem (e.g. an unverified domain); it never
      // contains the recipient, so it is safe to log.
      const detail = await response.text().catch(() => "");
      throw new EmailSendError(
        response.status,
        `Email provider answered ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`,
      );
    },
  };
}

// The configured provider, or undefined when email isn't set up (dev, CI).
export function emailProviderFromEnv(
  env: Partial<Bindings> | undefined,
): EmailProvider | undefined {
  if (!env?.EMAIL_API_KEY || !env.EMAIL_FROM) return undefined;
  return resendProvider({ apiKey: env.EMAIL_API_KEY, from: env.EMAIL_FROM });
}

export const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

// A notification as an email: its title, body and a link into the app. The app
// uses hash routing, so a record's path follows "/#". `optional`: the person can
// turn this kind of email off, and the last line says where.
export function notificationEmail(
  notification: { title: string; body: string; link: string | null },
  appUrl: string | undefined,
  crmName: string,
  { optional = true }: { optional?: boolean } = {},
) {
  const base = appUrl?.replace(/\/$/, "");
  const url = base ? `${base}/#${notification.link ?? "/"}` : null;
  const footer = optional
    ? `You can turn off emails for this kind of notification in Settings in ${crmName}.`
    : "This email is always sent, to protect your account.";
  const lines = [notification.body, url ? `Open in ${crmName}: ${url}` : ""];
  const text = [...lines.filter(Boolean), "", footer].join("\n");
  const html = [
    `<p><strong>${escapeHtml(notification.title)}</strong></p>`,
    notification.body ? `<p>${escapeHtml(notification.body)}</p>` : "",
    url ? `<p><a href="${escapeHtml(url)}">Open in ${escapeHtml(crmName)}</a></p>` : "",
    `<p style="color:#666;font-size:12px">${escapeHtml(footer)}</p>`,
  ].join("");
  return { subject: notification.title, text, html };
}
