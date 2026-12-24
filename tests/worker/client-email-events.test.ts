// @vitest-environment node
import { expect, it } from "vitest";
import { deliveryReportOf, verifyEmailEvent } from "../../worker/ingest/email-events";
import { clientEmailProvider, clientEmailSetup, emailCaps } from "../../worker/records/sales/client-email-setup";
import { resendProvider, splitSender } from "../../worker/notifications/email";
import { movesEmailForward, setupStatusLine } from "../../shared/client-emails";

// The delivery reports of the emails sent to clients: how one is checked and
// read; and how client sending is set up from the Worker's configuration.

// A report signed the Svix way, as the signing scheme's own documentation gives it.
const vector = {
  secret: "whsec_plJ3nmyCDGBKInavdOK15jsl",
  id: "msg_loFOjxBNrRLzqYUf",
  timestamp: "1731705121",
  body: '{"event_type":"ping","data":{"success":true}}',
  signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
};
const at = Number(vector.timestamp) * 1000;
const headers = (over: Record<string, string> = {}) =>
  new Headers({ "svix-id": vector.id, "svix-timestamp": vector.timestamp, "svix-signature": vector.signature, ...over });

it("accepts a report signed with the endpoint's secret", async () => {
  expect(await verifyEmailEvent(vector.secret, headers(), vector.body, at)).toBe(true);
  // One of several signatures, and one of several secrets, is enough.
  expect(await verifyEmailEvent(vector.secret, headers({ "svix-signature": `v1,AAAA ${vector.signature}` }), vector.body, at)).toBe(true);
  expect(await verifyEmailEvent(`whsec_b3RoZXI=, ${vector.secret}`, headers(), vector.body, at)).toBe(true);
});

it("refuses a report that is unsigned, changed, signed with another secret or too old", async () => {
  expect(await verifyEmailEvent(vector.secret, new Headers(), vector.body, at)).toBe(false);
  expect(await verifyEmailEvent(vector.secret, headers(), `${vector.body} `, at)).toBe(false);
  expect(await verifyEmailEvent(vector.secret, headers({ "svix-id": "msg_other" }), vector.body, at)).toBe(false);
  expect(await verifyEmailEvent("whsec_b3RoZXI=", headers(), vector.body, at)).toBe(false);
  expect(await verifyEmailEvent(undefined, headers(), vector.body, at)).toBe(false);
  expect(await verifyEmailEvent(vector.secret, headers({ "svix-signature": "v1,not base64!" }), vector.body, at)).toBe(false);
  expect(await verifyEmailEvent(vector.secret, headers(), vector.body, at + 6 * 60_000)).toBe(false);
  expect(await verifyEmailEvent(vector.secret, headers(), vector.body, at - 6 * 60_000)).toBe(false);
});

const emailId = "0b6f2c1e-3d4a-4f5b-8c7d-9e0f1a2b3c4d";
it("reads what a report says became of the email", () => {
  const now = new Date("2026-11-02T15:00:00Z");
  expect(deliveryReportOf({ type: "email.delivered", created_at: "2026-11-02T14:59:00Z", data: { email_id: "re_1", tags: { client_email: emailId } } }, now))
    .toEqual({ status: "delivered", providerMessageId: "re_1", emailId, at: new Date("2026-11-02T14:59:00Z"), reason: "", permanent: false });
  // Tags as a list, and no time given.
  expect(deliveryReportOf({ type: "email.sent", data: { email_id: "re_1", tags: [{ name: "client_email", value: emailId }] } }, now))
    .toMatchObject({ status: "sent", emailId, at: now });
  expect(deliveryReportOf({ type: "email.bounced", data: { email_id: "re_1", bounce: { message: "Address not found", type: "Permanent" } } }, now))
    .toMatchObject({ status: "bounced", reason: "Address not found", permanent: true, emailId: null });
  expect(deliveryReportOf({ type: "email.bounced", data: { email_id: "re_1", bounce: { message: "Mailbox full", type: "Transient" } } }, now))
    .toMatchObject({ status: "bounced", permanent: false });
  expect(deliveryReportOf({ type: "email.complained", data: { email_id: "re_1" } }, now)).toMatchObject({ status: "complained", permanent: true });
  expect(deliveryReportOf({ type: "email.suppressed", data: { email_id: "re_1" } }, now)).toMatchObject({ status: "bounced", permanent: true });
  expect(deliveryReportOf({ type: "email.failed", data: { email_id: "re_1", failed: { reason: "Quota reached" } } }, now))
    .toMatchObject({ status: "failed", reason: "Quota reached" });
  // A tag that is no id of ours is ignored, not looked up.
  expect(deliveryReportOf({ type: "email.delivered", data: { email_id: "re_1", tags: { client_email: "nonsense" } } }, now)).toMatchObject({ emailId: null });
});

it("ignores events that change no status and payloads that are not reports", () => {
  for (const type of ["email.opened", "email.clicked", "email.delivery_delayed", "contact.created"])
    expect(deliveryReportOf({ type, data: { email_id: "re_1" } })).toBeNull();
  expect(deliveryReportOf({ hello: "world" })).toBeNull();
  expect(deliveryReportOf(null)).toBeNull();
});

it("moves a status only forwards", () => {
  const app = (status: Parameters<typeof movesEmailForward>[0]["status"]) => ({ status, reportedByProvider: false });
  expect(movesEmailForward(app("queued"), "sent")).toBe(true);
  expect(movesEmailForward(app("sent"), "delivered")).toBe(true);
  expect(movesEmailForward(app("sent"), "sent")).toBe(false);
  expect(movesEmailForward(app("delivered"), "sent")).toBe(false);
  expect(movesEmailForward({ status: "bounced", reportedByProvider: true }, "delivered")).toBe(false);
  expect(movesEmailForward({ status: "delivered", reportedByProvider: true }, "bounced")).toBe(true);
  // The app gave up, but the service had taken the email after all.
  expect(movesEmailForward(app("failed"), "delivered")).toBe(true);
  expect(movesEmailForward({ status: "failed", reportedByProvider: true }, "delivered")).toBe(false);
  expect(movesEmailForward(app("skipped"), "delivered")).toBe(false);
});

const configured = { EMAIL_API_KEY: "re_test", EMAIL_FROM: "Maple Catering <hello@maple.example>", EMAIL_COPY_TO: "inbox@maple.example" };
it("is not set up until the key, the sender and the shared inbox are all there", () => {
  for (const missing of ["EMAIL_API_KEY", "EMAIL_FROM", "EMAIL_COPY_TO"] as const) {
    const env = { ...configured, [missing]: undefined };
    expect(clientEmailSetup(env)).toEqual({ state: "not_set_up", from: "", copyTo: "" });
    expect(clientEmailProvider(env)).toBeUndefined();
  }
  expect(clientEmailSetup(undefined).state).toBe("not_set_up");
  expect(setupStatusLine(clientEmailSetup({}))).toBe("Not set up yet");
});

it("is in test mode unless test mode is off and this is production", () => {
  const test = { state: "test", from: "hello@maple.example", copyTo: "inbox@maple.example" };
  expect(clientEmailSetup(configured)).toEqual(test);
  expect(clientEmailSetup({ ...configured, APP_ENV: "production" })).toEqual(test);
  expect(clientEmailSetup({ ...configured, APP_ENV: "production", EMAIL_TEST_MODE: "on" })).toEqual(test);
  expect(clientEmailSetup({ ...configured, APP_ENV: "production", EMAIL_TEST_MODE: "no" })).toEqual(test);
  expect(clientEmailSetup({ ...configured, EMAIL_TEST_MODE: "off" })).toEqual(test);
  expect(setupStatusLine(clientEmailSetup(configured))).toBe("Test mode: emails go only to the shared inbox");
  const live = clientEmailSetup({ ...configured, APP_ENV: "production", EMAIL_TEST_MODE: " OFF " });
  expect(live).toEqual({ ...test, state: "live" });
  expect(setupStatusLine(live)).toBe("Sending from hello@maple.example · copies to inbox@maple.example");
});

it("the stand-in service takes every email and calls nobody", async () => {
  const provider = clientEmailProvider({ EMAIL_ENGINE: "test", EMAIL_FROM: "hello@maple.example", EMAIL_COPY_TO: "inbox@maple.example" });
  expect(provider?.name).toBe("test");
  expect(await provider?.send({ senderName: "Maple Catering", to: "a@b.example", subject: "s", text: "t", html: "<p>t</p>", idempotencyKey: "k" })).toMatchObject({ id: expect.stringMatching(/^test-/) });
});

it("reads the caps from the configuration, with defaults", () => {
  expect(emailCaps({})).toEqual({ perRecipient: 5, perDay: 100 });
  expect(emailCaps({ EMAIL_RECIPIENT_DAILY_CAP: "2", EMAIL_DAILY_CAP: "40" })).toEqual({ perRecipient: 2, perDay: 40 });
  expect(emailCaps({ EMAIL_RECIPIENT_DAILY_CAP: "0", EMAIL_DAILY_CAP: "many" })).toEqual({ perRecipient: 5, perDay: 100 });
});

it("sends copies, the reply address, files and tags, and names the sender", async () => {
  const calls: RequestInit[] = [];
  const send = (async (_url: unknown, init?: RequestInit) => { calls.push(init!); return Response.json({ id: "re_9" }); }) as typeof fetch;
  const sent = await resendProvider({ apiKey: "re_test", from: "hello@maple.example" }, send).send({
    to: "olivia@juniper.example", subject: "Your proposal", text: "Hi", html: "<p>Hi</p>", idempotencyKey: "proposal_sent:1",
    bcc: ["inbox@maple.example"], replyTo: "sam@maple.example", senderName: "Maple Catering", tags: { client_email: emailId },
    attachments: [{ fileName: "Proposal.pdf", contentType: "application/pdf", data: new Uint8Array([37, 80, 68, 70]) }],
  });
  expect(sent).toEqual({ id: "re_9" });
  expect(calls[0].headers).toMatchObject({ "User-Agent": "flowbase-worker", "Idempotency-Key": "proposal_sent:1" });
  expect(JSON.parse(String(calls[0].body))).toEqual({
    from: "Maple Catering <hello@maple.example>",
    to: ["olivia@juniper.example"],
    bcc: ["inbox@maple.example"],
    reply_to: "sam@maple.example",
    subject: "Your proposal", text: "Hi", html: "<p>Hi</p>",
    attachments: [{ filename: "Proposal.pdf", content_type: "application/pdf", content: "JVBERg==" }],
    tags: [{ name: "client_email", value: emailId }],
  });
  expect(splitSender("Maple Catering <hello@maple.example>")).toEqual({ name: "Maple Catering", address: "hello@maple.example" });
  expect(splitSender(" hello@maple.example ")).toEqual({ name: "", address: "hello@maple.example" });
});
