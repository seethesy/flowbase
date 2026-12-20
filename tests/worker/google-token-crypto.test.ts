// @vitest-environment node
import { expect, it } from "vitest";
import { decryptToken, encryptToken, newBrowserBinding, signState, verifyState } from "../../worker/google/crypto";

// A synthetic 32-byte key in base64.
const secret = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 1)));
const rawKey = () =>
  crypto.subtle.importKey("raw", Uint8Array.from(atob(secret), (char) => char.charCodeAt(0)), "AES-GCM", false, ["encrypt", "decrypt"]);
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

// A token as stored before the keys were derived: AES-GCM under the raw key.
async function legacyToken(token: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await rawKey(), new TextEncoder().encode(token)));
  return `v1.${toBase64(iv)}.${toBase64(cipher)}`;
}

it("writes v2 tokens under a derived key and reads them back", async () => {
  const stored = await encryptToken(secret, "refresh-synthetic");
  expect(stored).toMatch(/^v2\./);
  expect(await decryptToken(secret, stored)).toBe("refresh-synthetic");
  // The raw key no longer opens it: encryption has a key of its own.
  const [, iv, cipher] = stored.split(".");
  const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  await expect(crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, await rawKey(), fromBase64(cipher))).rejects.toThrow();
});

it("still reads v1 tokens stored under the raw key", async () => {
  expect(await decryptToken(secret, await legacyToken("refresh-older"))).toBe("refresh-older");
});

it("refuses a token whose version doesn't match its key, or an unknown version", async () => {
  const [, iv, cipher] = (await encryptToken(secret, "refresh-synthetic")).split(".");
  await expect(decryptToken(secret, `v1.${iv}.${cipher}`)).rejects.toThrow();
  await expect(decryptToken(secret, `v3.${iv}.${cipher}`)).rejects.toThrow("Unknown token format.");
});

it("signs the OAuth state with a key apart from the token key", async () => {
  const browser = newBrowserBinding();
  const state = await signState(secret, "31700000-0000-4000-8000-000000000001", browser, 1_000);
  expect(await verifyState(secret, state, browser, 1_000)).toMatchObject({ userId: "31700000-0000-4000-8000-000000000001" });
  // An HMAC under the raw key, as before, is no longer accepted.
  const [body] = state.split(".");
  const rawHmac = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(secret), (char) => char.charCodeAt(0)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const legacy = new Uint8Array(await crypto.subtle.sign("HMAC", rawHmac, new TextEncoder().encode(body)));
  const legacySignature = toBase64(legacy).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  expect(await verifyState(secret, `${body}.${legacySignature}`, browser, 1_000)).toBeNull();
});
