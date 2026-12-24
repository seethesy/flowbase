import { z } from "zod";
import { test as base, expect, type Page } from "./security-fixture";
import { SignJWT } from "jose";
import { seedUsers } from "../../worker/db/seed";
import { userSchema } from "../../shared/users";
import { resetBrowserDatabase } from "./database";
import { defaultSections } from "./fixtures";
import { testIssuer, testSigningKey } from "./test-auth";
import { responseSchema } from "./response-contracts";

export const signedInUser = userSchema.parse({
  ...seedUsers[0],
  secondaryEmail: null,
  name: "Test Admin",
  invitedAt: "2026-10-20T00:00:00.000Z",
  activatedAt: "2026-10-20T00:00:00.000Z",
});

// What Supabase answers once someone has signed in with Google.
async function sessionOf(userId: string, allowed = true) {
  const staff = seedUsers.find((u) => u.id === userId)!;
  const sub = allowed ? staff.authId : "ffffffff-0000-4000-8000-000000000001";
  const email = allowed ? staff.email : "not-invited@flowbase.example";
  const name = userId === signedInUser.id ? "Test Admin" : staff.name;
  const accessToken = await new SignJWT({
    email,
    user_metadata: { full_name: name },
    role: "authenticated",
    app_metadata: { providers: ["google"] },
    amr: [{ method: "oauth" }],
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(sub)
    .setIssuer(testIssuer)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(testSigningKey);
  const user = {
    id: sub,
    aud: "authenticated",
    role: "authenticated",
    email,
    app_metadata: { providers: ["google"] },
    user_metadata: { full_name: name },
    created_at: signedInUser.invitedAt,
  };
  return {
    access_token: accessToken,
    refresh_token: "test-refresh-token",
    token_type: "bearer",
    expires_in: 7200,
    user,
  };
}

// Someone signs in while the app is open, as from another tab: no reload.
export async function signInHere(page: Page, userId: string) {
  await page.evaluate((session) => {
    const signedIn = { ...session, expires_at: Math.floor(Date.now() / 1000) + 7200 };
    localStorage.setItem("sb-test-auth-token", JSON.stringify(signedIn));
    const tabs = new BroadcastChannel("sb-test-auth-token");
    tabs.postMessage({ event: "SIGNED_IN", session: signedIn });
    tabs.close();
  }, await sessionOf(userId));
}

// Simulate only the external OAuth provider. All /api requests reach the Worker,
// including /auth/config and /auth/me; allowlist and permissions are real.
export async function mockBrowserAuth(
  page: Page,
  { signedIn = true, allowed = true, userId = signedInUser.id } = {},
) {
  const session = await sessionOf(userId, allowed);
  const { user } = session;
  await page.addInitScript(
    ({ signedIn, session }) => {
      if (!localStorage.getItem("auth-fixture-initialized")) {
        localStorage.setItem("auth-fixture-initialized", "1");
        if (signedIn)
          localStorage.setItem(
            "sb-test-auth-token",
            JSON.stringify({
              ...session,
              expires_at: Math.floor(Date.now() / 1000) + 7200,
            }),
          );
      }
    },
    { signedIn, session },
  );
  await page.route("https://test.supabase.co/auth/v1/**", async (route) => {
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers":
        route.request().headers()["access-control-request-headers"] ||
        "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    };
    if (
      route.request().method() === "OPTIONS" ||
      route.request().url().includes("/logout")
    )
      return route.fulfill({ status: 204, headers });
    // Supabase's third-party SDK protocol has no Flowbase shared response schema.
    return route.fulfill({
      json: route.request().url().includes("/token") ? session : user,
      headers,
    });
  });
}

export const databaseTest = base.extend<{ database: void; contracts: void; openCards: boolean; cardFolds: void }>({
  // Folding cards: many event cards start folded. Specs of
  // other features see every card open unless they fold one themselves; specs
  // of the folding defaults set `test.use({ openCards: false })`.
  openCards: [true, { option: true }],
  cardFolds: [
    async ({ page, openCards }, use) => {
      if (openCards)
        await page.addInitScript(() => {
          const get = Storage.prototype.getItem;
          Storage.prototype.getItem = function (this: Storage, key: string) {
            const value = get.call(this, key);
            return value === null && key.startsWith("flowbase.card-fold.") ? "open" : value;
          };
        });
      await use();
    },
    { auto: true },
  ],
  database: [
    async ({ request }, use) => {
      void request;
      await resetBrowserDatabase(defaultSections);
      await use();
    },
    { auto: true },
  ],
  contracts: [
    async ({ page }, use) => {
      const failures: string[] = [];
      const validations: Promise<void>[] = [];
      // Forward actual Worker responses without synthesizing data. Reading the
      // upstream body before forwarding also covers fetch/keepalive callers that
      // don't consume their response and avoids CDP body reads hanging on reload.
      await page.route("**/api/**", async (route) => {
        const request = route.request();
        const checked = (async () => {
          const response = await route.fetch({ timeout: 10_000 });
          // A picture is a file, not a record.
          if (response.status() !== 204 && !response.headers()["content-type"]?.startsWith("image/")) {
            const url = new URL(request.url());
            // A card asks for some of a record's fields (fields=): the
            // answer is a row or rows holding only those fields.
            const projected = response.status() < 400 && url.searchParams.has("fields");
            const rows = z.object({ id: z.string() }).passthrough();
            (projected
              ? z.union([rows, rows.array()])
              : responseSchema(url.pathname, request.method(), response.status(), url.searchParams)
            ).parse(await response.json());
          }
          return response;
        })();
        validations.push(
          checked.then(
            () => undefined,
            (error) => {
              failures.push(`${request.url()}: ${String(error)}`);
            },
          ),
        );
        try {
          const response = await checked;
          await route.fulfill({ response });
        } catch {
          await route.abort().catch(() => undefined);
        }
      });
      await use();
      // Validate every upstream response, but don't wait on browser delivery for
      // requests abandoned by navigation. Delivery can stay pending until close.
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await Promise.all(validations);
      expect(
        failures,
        "Every browser API response must match its shared contract",
      ).toEqual([]);
    },
    { auto: true },
  ],
});
type SeedRole = (typeof seedUsers)[number]["role"];
export const test = databaseTest.extend<{ signInAs: SeedRole; authenticatedWorkspace: void }>({
  // Who the test's own page is signed in as: the Admin, unless a spec says
  // `test.use({ signInAs: "software_engineer" })`.
  signInAs: ["admin", { option: true }],
  authenticatedWorkspace: [
    async ({ page, database, signInAs }, use) => {
      void database;
      await mockBrowserAuth(page, { userId: signInAs === "admin" ? signedInUser.id : seedUsers.find((user) => user.role === signInAs)!.id });
      await use();
    },
    { auto: true },
  ],
});
export { expect };
export type { Page } from "@playwright/test";
