// Google Calendar sync secrets. GOOGLE_TOKEN_KEY is a Worker secret holding
// 32 random bytes in base64. Two keys are derived from it with HKDF-SHA-256,
// one per use: refresh tokens are stored encrypted with AES-GCM under the first
// and never returned to the browser; the second signs the OAuth state (HMAC),
// so the callback knows which user started the connect and in which browser.

const encoder = new TextEncoder();
const encode = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(encoder.encode(text));
const decoder = new TextDecoder();

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const toBase64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> =>
  fromBase64(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));

function keyBytes(secret: string): Uint8Array<ArrayBuffer> {
  const bytes = fromBase64(secret.trim());
  if (bytes.length !== 32) throw new Error("GOOGLE_TOKEN_KEY must be 32 bytes in base64.");
  return bytes;
}

const baseKey = (secret: string) => crypto.subtle.importKey("raw", keyBytes(secret), "HKDF", false, ["deriveKey"]);
const hkdf = (info: string) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encode(info) });
const aesKey = async (secret: string) =>
  crypto.subtle.deriveKey(hkdf("flowbase google token encryption"), await baseKey(secret), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const hmacKey = async (secret: string) =>
  crypto.subtle.deriveKey(hkdf("flowbase google oauth state"), await baseKey(secret), { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign", "verify"]);
// Tokens stored as "v1." were encrypted under GOOGLE_TOKEN_KEY itself; they
// still decrypt until the person reconnects and a "v2." token replaces them.
const legacyAesKey = (secret: string) =>
  crypto.subtle.importKey("raw", keyBytes(secret), "AES-GCM", false, ["decrypt"]);

// "v2.<iv>.<ciphertext>", both base64.
export async function encryptToken(secret: string, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), encode(token)),
  );
  return `v2.${toBase64(iv)}.${toBase64(cipher)}`;
}

export async function decryptToken(secret: string, stored: string): Promise<string> {
  const [version, iv, cipher] = stored.split(".");
  if ((version !== "v1" && version !== "v2") || !iv || !cipher) throw new Error("Unknown token format.");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(iv) },
    await (version === "v2" ? aesKey(secret) : legacyAesKey(secret)),
    fromBase64(cipher),
  );
  return decoder.decode(plain);
}

export const STATE_TTL_MS = 10 * 60_000;

// A random secret for the browser that starts a connect. The Worker
// sets it as an HttpOnly cookie and puts only its hash in the state, so a
// consent link finished in another browser, or by another person, is refused.
export const newBrowserBinding = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const bindingHash = async (browser: string) =>
  toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encode(browser))));

// A short-lived, signed OAuth state naming the user who started the connect,
// the browser that started it, and a nonce the callback spends once.
export async function signState(secret: string, userId: string, browser: string, now = Date.now()): Promise<string> {
  const body = toBase64Url(
    encode(
      JSON.stringify({
        u: userId,
        e: now + STATE_TTL_MS,
        n: toBase64Url(crypto.getRandomValues(new Uint8Array(12))),
        b: await bindingHash(browser),
      }),
    ),
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), encode(body)));
  return `${body}.${toBase64Url(signature)}`;
}

export type VerifiedState = { userId: string; nonce: string; expiresAt: Date };

// The user and nonce of a valid, unexpired state started in this browser
// (its binding cookie), or null.
export async function verifyState(
  secret: string,
  state: string,
  browser: string | undefined,
  now = Date.now(),
): Promise<VerifiedState | null> {
  const [body, signature] = state.split(".");
  if (!body || !signature || !browser) return null;
  try {
    const valid = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64Url(signature),
      encode(body),
    );
    if (!valid) return null;
    const parsed = JSON.parse(decoder.decode(fromBase64Url(body))) as { u?: unknown; e?: unknown; n?: unknown; b?: unknown };
    if (typeof parsed.u !== "string" || typeof parsed.e !== "number" || parsed.e < now) return null;
    if (typeof parsed.n !== "string" || typeof parsed.b !== "string") return null;
    if (parsed.b !== (await bindingHash(browser))) return null;
    return { userId: parsed.u, nonce: parsed.n, expiresAt: new Date(parsed.e) };
  } catch {
    return null;
  }
}

// A stable fingerprint of what was last pushed for an event.
export async function fingerprint(value: unknown): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encode(JSON.stringify(value))));
  return toBase64(digest);
}
