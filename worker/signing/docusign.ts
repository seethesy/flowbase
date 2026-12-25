import type { SignatureFields } from "../../shared/signatures";
import type { Bindings } from "../bindings";
import { ServiceError } from "../errors";

// DocuSign's eSignature REST API over fetch: a JWT grant (server to server, as
// the user who gave consent once) and the four calls signing a proposal needs.

type Settings = { integrationKey: string; userId: string; accountId: string; baseUri: string; privateKey: string };

export type Envelope = {
  subject: string;
  fileName: string;
  signer: { name: string; email: string };
  fields: SignatureFields;
  pdf: () => Promise<ArrayBuffer>;
};
export type SigningProvider = {
  // Makes the envelope without sending it, so its id is stored before the client hears of it.
  createDraft: (envelope: Envelope) => Promise<string>;
  send: (envelopeId: string) => Promise<void>;
  void: (envelopeId: string, reason: string) => Promise<void>;
  // The signed document with DocuSign's certificate, as one PDF.
  signedPdf: (envelopeId: string) => Promise<ArrayBuffer>;
};

// `code` is DocuSign's own error code, which holds nothing about the client.
export class DocusignError extends ServiceError {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(`DocuSign answered ${status} ${code}`.trim());
    this.status = status;
    this.code = code;
  }
}

function settingsOf(env: Partial<Bindings>): Settings | null {
  const [integrationKey, userId, accountId, baseUri, privateKey] = [
    env.DOCUSIGN_INTEGRATION_KEY, env.DOCUSIGN_USER_ID, env.DOCUSIGN_ACCOUNT_ID, env.DOCUSIGN_BASE_URI, env.DOCUSIGN_PRIVATE_KEY,
  ].map((value) => value?.trim() ?? "");
  // Without the webhook's key no status would ever come back.
  if (!integrationKey || !userId || !accountId || !baseUri || !privateKey || !env.DOCUSIGN_CONNECT_HMAC_KEY?.trim()) return null;
  return { integrationKey, userId, accountId, baseUri: baseUri.replace(/\/+$/, "").replace(/\/restapi$/, ""), privateKey };
}

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encode = (value: string) => new TextEncoder().encode(value);

// DER: a tag, the length, the content.
function der(tag: number, content: Uint8Array): Uint8Array {
  const size = content.length;
  const length = size < 0x80 ? [size] : size < 0x100 ? [0x81, size] : [0x82, size >> 8, size & 0xff];
  return Uint8Array.from([tag, ...length, ...content]);
}
// The private key in PKCS#8, the form Web Crypto reads. DocuSign hands out
// PKCS#1 ("BEGIN RSA PRIVATE KEY"), which is the same key without its header. A
// secret pasted on one line, or with "\n" written out, reads the same.
export function privateKeyBytes(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----[^-]+-----/g, "").replace(/\\r|\\n|\s/g, "");
  const key = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
  if (!/BEGIN RSA PRIVATE KEY/.test(pem)) return key;
  const rsa = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  return Uint8Array.from(der(0x30, Uint8Array.from([0x02, 0x01, 0x00, ...rsa, ...der(0x04, key)])));
}

// The sign-in host belongs to the account's own: demo accounts have a separate one.
export const authHost = (baseUri: string) =>
  new URL(baseUri).hostname.startsWith("demo.") ? "account-d.docusign.com" : "account.docusign.com";

export async function signedAssertion(settings: Pick<Settings, "integrationKey" | "userId" | "baseUri" | "privateKey">, now: Date) {
  const issued = Math.floor(now.getTime() / 1000);
  const part = (value: object) => base64Url(encode(JSON.stringify(value)));
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
    iss: settings.integrationKey, sub: settings.userId, aud: authHost(settings.baseUri),
    iat: issued, exp: issued + 3600, scope: "signature impersonation",
  })}`;
  const key = await crypto.subtle.importKey("pkcs8", privateKeyBytes(settings.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  return `${unsigned}.${base64Url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encode(unsigned))))}`;
}

async function refused(response: Response): Promise<DocusignError> {
  const body = await response.json().catch(() => null) as { errorCode?: unknown; error?: unknown } | null;
  const code = body?.errorCode ?? body?.error;
  return new DocusignError(response.status, typeof code === "string" ? code.slice(0, 100) : "");
}

function docusign(settings: Settings, fetcher: typeof fetch): SigningProvider {
  let token: Promise<string> | undefined;
  const signIn = async () => {
    const response = await fetcher(`https://${authHost(settings.baseUri)}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: await signedAssertion(settings, new Date()),
      }).toString(),
    });
    if (!response.ok) throw await refused(response);
    return ((await response.json()) as { access_token: string }).access_token;
  };
  const call = async (method: string, path: string, headers: Record<string, string> = {}, body?: BodyInit) => {
    token ??= signIn();
    const response = await fetcher(`${settings.baseUri}/restapi/v2.1/accounts/${encodeURIComponent(settings.accountId)}/envelopes${path}`, {
      method, headers: { Authorization: `Bearer ${await token}`, ...headers }, body,
    });
    if (!response.ok) throw await refused(response);
    return response;
  };
  const change = (envelopeId: string, body: object) =>
    call("PUT", `/${encodeURIComponent(envelopeId)}`, { "Content-Type": "application/json" }, JSON.stringify(body)).then(() => undefined);
  return {
    async createDraft({ subject, fileName, signer, fields, pdf }) {
      const tab = ({ page, x, y }: SignatureFields["signature"]) =>
        ({ documentId: "1", pageNumber: String(page), xPosition: String(x), yPosition: String(y) });
      const definition = {
        status: "created",
        // DocuSign takes subjects of at most 100 characters.
        emailSubject: subject.slice(0, 100),
        documents: [{ documentId: "1", name: fileName, fileExtension: "pdf" }],
        recipients: { signers: [{
          recipientId: "1", routingOrder: "1", name: signer.name, email: signer.email,
          tabs: { signHereTabs: [tab(fields.signature)], dateSignedTabs: [tab(fields.date)] },
        }] },
      };
      // The PDF goes as its own part, not as base64 inside the JSON.
      const boundary = `flowbase-${crypto.randomUUID()}`;
      const body = new Blob([
        `--${boundary}\r\nContent-Type: application/json\r\nContent-Disposition: form-data\r\n\r\n${JSON.stringify(definition)}\r\n`,
        `--${boundary}\r\nContent-Type: application/pdf\r\nContent-Disposition: file; filename="proposal.pdf"; documentid=1\r\n\r\n`,
        await pdf(),
        `\r\n--${boundary}--\r\n`,
      ]);
      const response = await call("POST", "", { "Content-Type": `multipart/form-data; boundary=${boundary}` }, await body.arrayBuffer());
      return ((await response.json()) as { envelopeId: string }).envelopeId;
    },
    send: (envelopeId) => change(envelopeId, { status: "sent" }),
    void: (envelopeId, reason) => change(envelopeId, { status: "voided", voidedReason: reason }),
    signedPdf: async (envelopeId) =>
      (await call("GET", `/${encodeURIComponent(envelopeId)}/documents/combined?certificate=true`, { Accept: "application/pdf" })).arrayBuffer(),
  };
}

// Stands in for DocuSign in the browser tests: nothing leaves the machine.
const testProvider: SigningProvider = {
  createDraft: async () => crypto.randomUUID(),
  send: async () => undefined,
  void: async () => undefined,
  signedPdf: async () => Uint8Array.from(encode("%PDF-1.4\n%%EOF\n")).buffer,
};

// Null while DocuSign isn't set up.
export function signingProvider(env: Partial<Bindings>, fetcher: typeof fetch = (input, init) => fetch(input, init)): SigningProvider | null {
  if (env.DOCUSIGN_ENGINE === "test") return testProvider;
  const settings = settingsOf(env);
  return settings && docusign(settings, fetcher);
}
