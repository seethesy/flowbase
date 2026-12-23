// @vitest-environment node
import { createHmac, createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";
import { authHost, DocusignError, privateKeyBytes, signedAssertion, signingProvider } from "../../worker/signing/docusign";

const envelopeId = "3f1b2c4d-0000-4000-8000-000000000001";

describe("the webhook", () => {
  const withDb = vi.fn<RunWithDb>();
  const app = createApp({ withDb: withDb as unknown as RunWithDb });
  const body = JSON.stringify({ event: "envelope-completed", generatedDateTime: "2026-11-02T15:00:00Z", data: { accountId: "a", envelopeId } });
  const sign = (text: string, key: string) => createHmac("sha256", key).update(text).digest("base64");
  const post = (headers: Record<string, string>, { text = body, path = "/api/ingest/docusign", keys = "old-key, new-key" as string | undefined } = {}) =>
    app.request(path, { method: "POST", body: text, headers }, { ASSETS: { fetch }, DOCUSIGN_CONNECT_HMAC_KEY: keys });
  beforeEach(() => { withDb.mockReset().mockResolvedValue({ receiptId: "r-1", duplicate: false }); });

  it.each([
    ["no signature", {}],
    ["a signature by another key", { "X-DocuSign-Signature-1": sign(body, "guessed") }],
    ["another message's signature", { "X-DocuSign-Signature-1": sign(`${body} `, "new-key") }],
  ])("refuses %s and stores nothing", async (_label, headers) => {
    expect((await post(headers)).status).toBe(401);
    expect(withDb).not.toHaveBeenCalled();
  });
  it("refuses everything while no key is set", async () => {
    expect((await post({ "X-DocuSign-Signature-1": sign(body, "") }, { keys: "" })).status).toBe(401);
    expect(withDb).not.toHaveBeenCalled();
  });
  it("takes no token in the address", async () => {
    expect((await post({ "X-DocuSign-Signature-1": sign(body, "new-key") }, { path: "/api/ingest/docusign/new-key" })).status).toBe(401);
  });
  it.each([
    ["the first signature", { "X-DocuSign-Signature-1": sign(body, "new-key") }],
    ["a later one", { "X-DocuSign-Signature-1": sign(body, "another"), "X-DocuSign-Signature-2": sign(body, "old-key") }],
  ])("accepts %s", async (_label, headers) => {
    expect((await post(headers)).status).toBe(202);
    expect(withDb).toHaveBeenCalledTimes(1);
  });
  it("refuses a signed message that names no envelope", async () => {
    const text = JSON.stringify({ event: "envelope-completed", data: {} });
    expect((await post({ "X-DocuSign-Signature-1": sign(text, "new-key") }, { text })).status).toBe(400);
    expect(withDb).not.toHaveBeenCalled();
  });
});

describe("the DocuSign client", () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pkcs1 = pair.privateKey.export({ type: "pkcs1", format: "pem" }) as string;
  const pkcs8 = pair.privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  const env = {
    DOCUSIGN_INTEGRATION_KEY: "key", DOCUSIGN_USER_ID: "user", DOCUSIGN_ACCOUNT_ID: "account",
    DOCUSIGN_BASE_URI: "https://demo.docusign.net/", DOCUSIGN_PRIVATE_KEY: pkcs1, DOCUSIGN_CONNECT_HMAC_KEY: "hmac",
  };

  it("is not there until every secret is set", () => {
    expect(signingProvider({})).toBeNull();
    for (const name of Object.keys(env)) expect(signingProvider({ ...env, [name]: "" }), name).toBeNull();
    expect(signingProvider(env)).not.toBeNull();
  });

  it("reads the private key as DocuSign gives it, on one line too", () => {
    const expected = pair.privateKey.export({ type: "pkcs8", format: "der" });
    for (const pem of [pkcs1, pkcs8, pkcs1.replaceAll("\n", "\\n"), pkcs1.replaceAll("\n", " ")])
      expect(Buffer.from(privateKeyBytes(pem)).equals(expected)).toBe(true);
  });

  it("signs in to the account's own host", async () => {
    expect(authHost("https://demo.docusign.net")).toBe("account-d.docusign.com");
    expect(authHost("https://na3.docusign.net")).toBe("account.docusign.com");
    const now = new Date("2026-11-02T15:00:00Z");
    const [header, claims, signature] = (await signedAssertion({ integrationKey: "key", userId: "user", baseUri: env.DOCUSIGN_BASE_URI, privateKey: pkcs1 }, now)).split(".");
    const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
    expect(read(header)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(read(claims)).toEqual({ iss: "key", sub: "user", aud: "account-d.docusign.com", iat: now.getTime() / 1000, exp: now.getTime() / 1000 + 3600, scope: "signature impersonation" });
    expect(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(createPublicKey(pair.privateKey), Buffer.from(signature, "base64url"))).toBe(true);
  });

  const answering = (...answers: Response[]) =>
    vi.fn<typeof fetch>(async (input) => String(input).endsWith("/oauth/token") ? Response.json({ access_token: "token" }) : answers.shift()!);
  const envelopes = "https://demo.docusign.net/restapi/v2.1/accounts/account/envelopes";

  it("makes an envelope with one signer, then sends it", async () => {
    const fetcher = answering(Response.json({ envelopeId }), Response.json({}));
    const provider = signingProvider(env, fetcher)!;
    const made = await provider.createDraft({
      subject: "x".repeat(150), fileName: "Gala.pdf", signer: { name: "Olivia Park", email: "olivia@juniper.example" },
      fields: { signature: { page: 3, x: 150, y: 460 }, date: { page: 3, x: 400, y: 480 } },
      pdf: async () => Uint8Array.from(Buffer.from("%PDF the file")).buffer,
    });
    expect(made).toBe(envelopeId);
    await provider.send(made);
    // One sign-in for both calls.
    expect(fetcher.mock.calls.map(([url, init]) => `${init!.method} ${String(url)}`)).toEqual([
      "POST https://account-d.docusign.com/oauth/token", `POST ${envelopes}`, `PUT ${envelopes}/${envelopeId}`]);
    const [, create] = fetcher.mock.calls[1];
    expect(create!.headers).toMatchObject({ Authorization: "Bearer token" });
    const sent = Buffer.from(create!.body as ArrayBuffer).toString();
    expect(sent).toContain("%PDF the file");
    const definition = JSON.parse(sent.slice(sent.indexOf("{"), sent.indexOf("}\r\n--") + 1));
    expect(definition).toMatchObject({ status: "created", emailSubject: "x".repeat(100) });
    expect(definition.recipients.signers).toEqual([{
      recipientId: "1", routingOrder: "1", name: "Olivia Park", email: "olivia@juniper.example",
      tabs: { signHereTabs: [{ documentId: "1", pageNumber: "3", xPosition: "150", yPosition: "460" }],
        dateSignedTabs: [{ documentId: "1", pageNumber: "3", xPosition: "400", yPosition: "480" }] },
    }]);
    expect(JSON.parse(fetcher.mock.calls[2][1]!.body as string)).toEqual({ status: "sent" });
  });

  it("fetches the signed document with its certificate", async () => {
    const fetcher = answering(new Response("%PDF signed"));
    expect(Buffer.from(await signingProvider(env, fetcher)!.signedPdf(envelopeId)).toString()).toBe("%PDF signed");
    expect(String(fetcher.mock.calls[1][0])).toBe(`${envelopes}/${envelopeId}/documents/combined?certificate=true`);
  });

  it("answers with DocuSign's own error code", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ error: "consent_required" }, { status: 400 }));
    const failure = await signingProvider(env, fetcher)!.send(envelopeId).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DocusignError);
    expect(failure).toMatchObject({ status: 400, code: "consent_required" });
  });
});
