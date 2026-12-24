import { SignJWT } from "jose";

// Public test material, used only by the separate local test Worker and Playwright.
// The deployed entry point never imports this module or accepts these tokens.
export const testSigningKey = new TextEncoder().encode(
  "flowbase-local-browser-tests-public-key-26183",
);
export const testIssuer = "https://test.supabase.co/auth/v1";
// Where the browser keeps the session: Supabase's key for the test project.
export const testSessionKey = "sb-test-auth-token";

// What Supabase answers once someone has signed in with Google.
export async function testSession(
  person: { authId: string; email: string; name: string },
  createdAt: string,
  seconds = 7200,
) {
  const claims = {
    email: person.email,
    user_metadata: { full_name: person.name },
    role: "authenticated",
    app_metadata: { providers: ["google"] },
  };
  const accessToken = await new SignJWT({ ...claims, amr: [{ method: "oauth" }] })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(person.authId)
    .setIssuer(testIssuer)
    .setAudience("authenticated")
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .sign(testSigningKey);
  return {
    access_token: accessToken,
    refresh_token: "test-refresh-token",
    token_type: "bearer",
    expires_in: seconds,
    user: { ...claims, id: person.authId, aud: "authenticated", created_at: createdAt },
  };
}
