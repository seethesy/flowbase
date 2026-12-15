import type { NotificationEmail } from "./parse.ts";

// Reads the lead mailbox through the Gmail API with a read-only OAuth grant
// (scope gmail.readonly). It lists and reads messages; it never labels,
// marks or changes anything. The refresh token comes from the ops repo secret
// COLLECTOR_GMAIL_REFRESH_TOKEN (collector/src/email/authorize.ts prints it once).

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export type GmailCredentials = { clientId: string; clientSecret: string; refreshToken: string };

export type Mailbox = {
  // Message ids matching a Gmail search, newest first, at most `limit`.
  search: (query: string, limit: number) => Promise<string[]>;
  read: (id: string) => Promise<NotificationEmail>;
};

// The grant was revoked, expired or never valid: someone must authorize again.
export class GmailAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GmailAuthError";
  }
}

type Part = {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
};

type GmailMessage = {
  id: string;
  threadId: string;
  internalDate?: string;
  payload?: Part;
};

const decode = (data: string) => Buffer.from(data, "base64url").toString("utf8");

function findPart(part: Part | undefined, mimeType: string): string | null {
  if (!part) return null;
  if (part.mimeType === mimeType && part.body?.data) return decode(part.body.data);
  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType);
    if (found !== null) return found;
  }
  return null;
}

const entities: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'",
};

// Enough HTML-to-text for notification emails that have no plain-text part: block
// elements become line breaks, links keep their text, everything else is dropped.
export function htmlToText(html: string) {
  return html
    .replace(/<(style|script|head)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|th)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (match, name: string) =>
      entities[name.toLowerCase()] ??
      (name.startsWith("#") ? String.fromCodePoint(Number(name.slice(1))) : match),
    )
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function toNotification(message: GmailMessage): NotificationEmail {
  const header = (name: string) =>
    message.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ??
    "";
  const plain = findPart(message.payload, "text/plain");
  const html = plain === null ? findPart(message.payload, "text/html") : null;
  const received = Number(message.internalDate);
  return {
    id: message.id,
    threadId: message.threadId,
    from: header("From"),
    subject: header("Subject").trim(),
    receivedAt: new Date(Number.isFinite(received) && received > 0 ? received : Date.now()).toISOString(),
    text: plain ?? (html ? htmlToText(html) : ""),
  };
}

export function gmailMailbox(
  credentials: GmailCredentials,
  options: { fetch?: typeof fetch } = {},
): Mailbox {
  const send = options.fetch ?? fetch;
  let accessToken: string | null = null;

  const authorize = async () => {
    const response = await send(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
    };
    if (!response.ok || !body.access_token) {
      // invalid_grant: revoked or expired; invalid_client: wrong id or secret.
      if (body.error === "invalid_grant" || body.error === "invalid_client" || response.status === 401)
        throw new GmailAuthError(
          `Gmail refused the saved authorization (${body.error ?? response.status}). Run collector/src/email/authorize.ts again and update the COLLECTOR_GMAIL_* secrets.`,
        );
      throw new Error(`The Gmail token endpoint answered ${response.status}.`);
    }
    accessToken = body.access_token;
  };

  const get = async <T>(path: string): Promise<T> => {
    if (!accessToken) await authorize();
    for (let attempt = 1; ; attempt += 1) {
      const response = await send(`${API}${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (response.ok) return (await response.json()) as T;
      if (response.status === 401 && attempt === 1) {
        await authorize();
        continue;
      }
      if (response.status === 403)
        throw new GmailAuthError(
          "Gmail answered 403. Check the Gmail API is enabled for the OAuth client's Google Cloud project and the grant includes gmail.readonly.",
        );
      if ((response.status === 429 || response.status >= 500) && attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
        continue;
      }
      throw new Error(`The Gmail API answered ${response.status}.`);
    }
  };

  return {
    search: async (query, limit) => {
      const ids: string[] = [];
      let pageToken = "";
      do {
        const params = new URLSearchParams({
          q: query,
          maxResults: String(Math.min(100, limit - ids.length)),
        });
        if (pageToken) params.set("pageToken", pageToken);
        const page = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(
          `/messages?${params}`,
        );
        ids.push(...(page.messages ?? []).map((message) => message.id));
        pageToken = page.nextPageToken ?? "";
      } while (pageToken && ids.length < limit);
      return ids.slice(0, limit);
    },
    read: async (id) =>
      toNotification(await get<GmailMessage>(`/messages/${encodeURIComponent(id)}?format=full`)),
  };
}
