import type { Bindings } from "../bindings";
import { EmailSendError, type EmailMessage, type EmailProvider } from "./email";

// Email sent from the business's own Gmail account, for what goes to clients
// (invoices). It appears in the account's Sent folder and answers come back to
// its inbox. Notifications go through Resend (worker/notifications/email.ts).

export type GmailConfig = { clientId: string; clientSecret: string; refreshToken: string; sender: string };

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

const encode = (value: string) => new TextEncoder().encode(value);
function base64(bytes: Uint8Array) {
  let binary = "";
  // In pieces: a whole PDF is too many arguments for one call.
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}
// Mail lines are at most 76 characters.
const wrapped = (value: string) => value.replace(/.{76}(?=.)/g, "$&\r\n");
// One header line, whatever was typed: no line break can start another header.
const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
// Text outside ASCII goes as encoded words, each at most 75 characters and
// never cut inside a character.
export function headerText(value: string) {
  const line = oneLine(value);
  if (/^[\x20-\x7e]*$/.test(line)) return line;
  const words: string[] = [];
  let word = "";
  for (const char of line) {
    if (encode(word + char).length > 45) {
      words.push(word);
      word = "";
    }
    word += char;
  }
  words.push(word);
  return words.map((one) => `=?UTF-8?B?${base64(encode(one))}?=`).join("\r\n ");
}
// "Name <address>"; an address alone stays as it is.
export function mailbox(address: string, name = "") {
  const label = oneLine(name);
  if (!label || address.includes("<")) return oneLine(address);
  return `${/^[\x20-\x7e]*$/.test(label) ? `"${label.replace(/(["\\])/g, "\\$1")}"` : headerText(label)} <${oneLine(address)}>`;
}

// The message as mail: the text and its HTML twin, then the attached files.
export function mimeMessage(from: string, message: EmailMessage, boundary = `flowbase-${crypto.randomUUID()}`) {
  const alternative = `${boundary}-text`;
  const part = (type: string, content: string) =>
    [`--${alternative}`, `Content-Type: ${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", wrapped(base64(encode(content)))];
  const attachments = (message.attachments ?? []).flatMap((file) => {
    const name = oneLine(file.fileName).replace(/["\\]/g, "");
    return [
      `--${boundary}`, `Content-Type: ${file.contentType}; name="${name}"`, "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${name}"`, "", wrapped(base64(file.data)),
    ];
  });
  return [
    `From: ${from}`,
    `To: ${oneLine(message.to)}`,
    ...(message.cc?.length ? [`Cc: ${message.cc.map(oneLine).join(", ")}`] : []),
    `Subject: ${headerText(message.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`, `Content-Type: multipart/alternative; boundary="${alternative}"`, "",
    ...part("text/plain", message.text), ...part("text/html", message.html), `--${alternative}--`,
    ...attachments,
    `--${boundary}--`, "",
  ].join("\r\n");
}

// What Google says went wrong. It names the problem, never the message.
async function refused(response: Response) {
  const body = await response.json().catch(() => null) as { error?: unknown; error_description?: unknown } | null;
  const error = body?.error;
  const detail = typeof error === "string"
    ? [error, typeof body?.error_description === "string" ? body.error_description : ""].filter(Boolean).join(": ")
    : typeof (error as { message?: unknown } | undefined)?.message === "string" ? (error as { message: string }).message : "";
  return new EmailSendError(response.status, `Gmail answered ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
}

// Access tokens last about an hour; one is kept until a minute before it ends.
type Token = { value: string; until: number };
const tokens = new Map<string, Token>();

export function gmailProvider(config: GmailConfig, fetcher: typeof fetch = (input, init) => fetch(input, init), now: () => number = Date.now): EmailProvider {
  const accessToken = async () => {
    const kept = tokens.get(config.refreshToken);
    if (kept && kept.until > now()) return kept.value;
    const response = await fetcher(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token", client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken,
      }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw await refused(response);
    const { access_token: value, expires_in: seconds } = (await response.json()) as { access_token: string; expires_in?: number };
    tokens.set(config.refreshToken, { value, until: now() + ((seconds ?? 3600) - 60) * 1000 });
    return value;
  };
  return {
    name: "gmail",
    async send(message) {
      const raw = base64(encode(mimeMessage(mailbox(config.sender, message.senderName), message)))
        .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const post = async () => fetcher(SEND_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(30_000),
      });
      let response = await post();
      if (response.status === 401) {
        // The kept token was withdrawn early: one try with a new one.
        tokens.delete(config.refreshToken);
        response = await post();
      }
      if (!response.ok) throw await refused(response);
      return { id: ((await response.json()) as { id: string }).id };
    },
  };
}

// Stands in for Gmail in the browser tests: nothing leaves the machine.
const testProvider: EmailProvider = { name: "test", send: async () => ({ id: crypto.randomUUID() }) };

// The account that emails clients; null while it isn't set up.
export function clientEmailProvider(env: Partial<Bindings>, fetcher?: typeof fetch): EmailProvider | null {
  if (env.INVOICE_DELIVERY_ENGINE === "test") return testProvider;
  const [clientId, clientSecret, refreshToken, sender] =
    [env.GMAIL_CLIENT_ID, env.GMAIL_CLIENT_SECRET, env.GMAIL_REFRESH_TOKEN, env.GMAIL_SENDER].map((value) => value?.trim() ?? "");
  if (!clientId || !clientSecret || !refreshToken || !sender) return null;
  return gmailProvider({ clientId, clientSecret, refreshToken, sender }, fetcher);
}
