// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "../../worker/notifications/email";
import { clientEmailProvider, gmailProvider, headerText, mailbox, mimeMessage } from "../../worker/notifications/gmail";
import { emailProviderFromEnv } from "../../worker/notifications/email";

const pdf = Uint8Array.from({ length: 100_000 }, (_, index) => index % 251);
const message: EmailMessage = {
  to: "alex@example.com, billing@example.com", cc: ["sam@example.com"], senderName: "Example Catering",
  subject: "Invoice INV-1231 for Example gala", text: "Hi Alex,\n\nIt is attached.", html: "<p>Hi Alex,</p>",
  attachments: [{ fileName: "INV-1231.pdf", contentType: "application/pdf", data: pdf }], idempotencyKey: "invoice:1",
};
const unwrap = (value: string) => Buffer.from(value.replace(/\r\n/g, ""), "base64");
const headersOf = (mime: string) => mime.slice(0, mime.indexOf("\r\n\r\n"));

describe("the message", () => {
  const mime = mimeMessage(mailbox("office@example.com", message.senderName), message, "edge");
  it("names who sends it, who gets it and who gets a copy", () => {
    expect(headersOf(mime).split("\r\n").slice(0, 4)).toEqual([
      'From: "Example Catering" <office@example.com>', "To: alex@example.com, billing@example.com", "Cc: sam@example.com",
      "Subject: Invoice INV-1231 for Example gala",
    ]);
  });
  it("carries the text, its HTML twin and the PDF byte for byte", () => {
    const parts = mime.split(/--edge(?:-text)?(?:--)?\r\n/);
    const bodyOf = (type: string) => { const part = parts.find((one) => one.startsWith(`Content-Type: ${type}`))!; return unwrap(part.slice(part.indexOf("\r\n\r\n") + 4)); };
    expect(bodyOf("text/plain").toString()).toBe(message.text);
    expect(bodyOf("text/html").toString()).toBe(message.html);
    expect(mime).toContain('Content-Disposition: attachment; filename="INV-1231.pdf"');
    expect(bodyOf("application/pdf").equals(Buffer.from(pdf))).toBe(true);
    // Mail servers refuse very long lines.
    expect(Math.max(...mime.split("\r\n").map((line) => line.length))).toBeLessThanOrEqual(100);
  });
  it("writes names and subjects outside ASCII as encoded words, never cut inside a character", () => {
    const subject = `Rechnung für ${"Müller & Söhne 🎉 ".repeat(6)}`.trim();
    const words = headerText(subject).split("\r\n ");
    expect(words.length).toBeGreaterThan(1);
    expect(words.every((word) => word.length <= 75)).toBe(true);
    expect(words.map((word) => Buffer.from(word.slice(10, -2), "base64").toString()).join("")).toBe(subject);
    expect(mailbox("office@example.com", "Café")).toBe(`${headerText("Café")} <office@example.com>`);
  });
  it("lets no line break start another header", () => {
    const forged = mimeMessage("office@example.com", { ...message, subject: "Hi\r\nBcc: other@example.com" }, "edge");
    expect(headersOf(forged)).not.toMatch(/^Bcc:/m);
  });
});

// Answers Google's two endpoints in turn and keeps what they were asked.
function google(answers: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! });
    return answers.shift()!;
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}
const token = (value = "token-1", seconds = 3600) => Response.json({ access_token: value, expires_in: seconds });
const sent = () => Response.json({ id: "message-1", threadId: "thread-1" });
const config = (refreshToken: string) => ({ clientId: "client", clientSecret: "secret", refreshToken, sender: "office@example.com" });

describe("sending through Gmail", () => {
  it("signs in with the refresh token and answers with Gmail's message id", async () => {
    const { calls, fetcher } = google([token(), sent()]);
    expect(await gmailProvider(config("refresh-a"), fetcher).send(message)).toEqual({ id: "message-1" });
    expect(Object.fromEntries(new URLSearchParams(String(calls[0].init.body)))).toEqual(
      { grant_type: "refresh_token", client_id: "client", client_secret: "secret", refresh_token: "refresh-a" });
    expect(calls[1].url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(new Headers(calls[1].init.headers).get("Authorization")).toBe("Bearer token-1");
    const { raw } = JSON.parse(String(calls[1].init.body)) as { raw: string };
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(raw, "base64url").toString()).toContain('filename="INV-1231.pdf"');
  });
  it("keeps the access token until just before it ends", async () => {
    let now = 0;
    const { calls, fetcher } = google([token("token-1"), sent(), sent(), token("token-2"), sent()]);
    const send = () => gmailProvider(config("refresh-b"), fetcher, () => now).send(message);
    await send();
    now = 3_500_000;
    await send();
    now = 3_545_000;
    await send();
    expect(calls.filter((call) => call.url.includes("oauth2")).length).toBe(2);
    expect(new Headers(calls.at(-1)!.init.headers).get("Authorization")).toBe("Bearer token-2");
  });
  it("signs in again once when Gmail refuses a kept token", async () => {
    const { calls, fetcher } = google([token("token-1"), sent(), new Response("{}", { status: 401 }), token("token-2"), sent()]);
    const provider = gmailProvider(config("refresh-c"), fetcher);
    await provider.send(message);
    expect(await provider.send(message)).toEqual({ id: "message-1" });
    expect(calls).toHaveLength(5);
  });
  it.each([
    ["Gmail refuses the message", [token(), Response.json({ error: { code: 403, message: "Insufficient Permission" } }, { status: 403 })], 403, "Gmail answered 403: Insufficient Permission"],
    ["the refresh token has ended", [Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 })], 400,
      "Gmail answered 400: invalid_grant: Token has been expired or revoked."],
    ["the answer isn't JSON", [token(), new Response("<html>", { status: 502 })], 502, "Gmail answered 502"],
  ])("says why when %s", async (label, answers, status, text) => {
    await expect(gmailProvider(config(`refresh-${label}`), google(answers).fetcher).send(message))
      .rejects.toMatchObject({ name: "EmailSendError", status, message: text });
  });
});

it("is there only with all four secrets, and leaves notifications with Resend", () => {
  const env = { GMAIL_CLIENT_ID: "client", GMAIL_CLIENT_SECRET: "secret", GMAIL_REFRESH_TOKEN: "refresh", GMAIL_SENDER: "office@example.com" };
  expect(clientEmailProvider({})).toBeNull();
  for (const name of Object.keys(env)) expect(clientEmailProvider({ ...env, [name]: " " }), name).toBeNull();
  expect(clientEmailProvider(env)?.name).toBe("gmail");
  expect(emailProviderFromEnv(env)).toBeUndefined();
  expect(emailProviderFromEnv({ ...env, EMAIL_API_KEY: "re_test", EMAIL_FROM: "n@example.com" })?.name).toBe("resend");
});
