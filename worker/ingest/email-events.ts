import { z } from "zod";
import { id as uuid } from "../../shared/schema-primitives";
import type { DeliveryReport } from "../records/sales/client-emails";

// Resend's delivery reports (POST /api/ingest/email-events): what became of an
// email the app sent to a client. Resend signs each one the Svix way: the
// headers svix-id, svix-timestamp and svix-signature, where the signature is
// the base64 HMAC-SHA256 of "<id>.<timestamp>.<body>" under the endpoint's
// signing secret ("whsec_" and the key in base64). The header may carry several
// signatures, each "v1,<signature>", apart by spaces.

// A report older or newer than this is refused, so a captured one can't be replayed later.
const TOLERANCE_SECONDS = 5 * 60;

const bytesOf = (base64: string) => {
  try {
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
};

// Whether the report is signed with the endpoint's secret (EMAIL_WEBHOOK_SECRET;
// several, apart by commas, while one is being replaced).
export async function verifyEmailEvent(secrets: string | undefined, headers: Headers, body: string, now = Date.now()): Promise<boolean> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = (headers.get("svix-signature") ?? "").split(" ")
    .flatMap((entry) => (entry.startsWith("v1,") ? [bytesOf(entry.slice(3))] : []))
    .filter((signature) => signature !== null);
  if (!secrets || !id || !timestamp || !signatures.length) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > TOLERANCE_SECONDS) return false;
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`);
  for (const secret of secrets.split(",").map((one) => one.trim()).filter(Boolean)) {
    const raw = bytesOf(secret.replace(/^whsec_/, ""));
    if (!raw?.length) continue;
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    for (const signature of signatures) if (await crypto.subtle.verify("HMAC", key, signature, signed)) return true;
  }
  return false;
}

const emailEventSchema = z.object({
  type: z.string(),
  created_at: z.string().optional(),
  data: z.object({
    email_id: z.string().optional(),
    // The tags the email was sent with: a map, or a list of name and value.
    tags: z.union([z.record(z.string(), z.string()), z.array(z.object({ name: z.string(), value: z.string() }))]).optional(),
    bounce: z.object({ message: z.string().optional(), type: z.string().optional() }).optional(),
    failed: z.object({ reason: z.string().optional() }).optional(),
  }),
});

// The report a payload carries, or null for an event that changes no status
// (opened, clicked, delayed) and for a payload that isn't one of Resend's.
export function deliveryReportOf(payload: unknown, now = new Date()): DeliveryReport | null {
  const parsed = emailEventSchema.safeParse(payload);
  if (!parsed.success) return null;
  const { type, created_at: createdAt, data } = parsed.data;
  const tagged = Array.isArray(data.tags) ? data.tags.find((tag) => tag.name === "client_email")?.value : data.tags?.client_email;
  const emailId = uuid.safeParse(tagged);
  const created = Date.parse(createdAt ?? "");
  const base = {
    providerMessageId: data.email_id ?? null,
    emailId: emailId.success ? emailId.data : null,
    at: Number.isNaN(created) ? now : new Date(created),
    reason: "",
    permanent: false,
  };
  switch (type) {
    case "email.sent":
      return { ...base, status: "sent" };
    case "email.delivered":
      return { ...base, status: "delivered" };
    case "email.bounced":
      return {
        ...base, status: "bounced",
        reason: data.bounce?.message?.trim().slice(0, 300) || "The address could not be delivered to.",
        // Resend names a bounce Permanent or Transient; one it doesn't name is treated as permanent.
        permanent: data.bounce?.type !== "Transient",
      };
    case "email.suppressed":
      return {
        ...base, status: "bounced", permanent: true,
        reason: "The email service no longer sends to this address: an earlier email to it bounced or was reported as spam.",
      };
    case "email.complained":
      return { ...base, status: "complained", reason: "The recipient reported the email as spam.", permanent: true };
    case "email.failed":
      return { ...base, status: "failed", reason: data.failed?.reason?.trim().slice(0, 300) || "The email service could not send the email." };
    default:
      return null;
  }
}
