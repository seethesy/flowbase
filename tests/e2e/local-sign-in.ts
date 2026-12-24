import { seedUsers } from "../../worker/db/seed";
import { testSession, testSessionKey } from "./test-auth";

// The test sign-in for running the app on a developer's machine
// (docs/development.md, Run it locally): pick a person from the development seed
// and the browser holds the session Google sign-in would have left. Only the test
// Worker (worker.ts) serves it. It sits under /api so Vite's dev server, which
// passes only /api to the Worker, reaches it too.
export const LOCAL_SIGN_IN_PATH = "/api/test-sign-in";
const DAYS_30 = 30 * 24 * 3600;

const page = (body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Test sign-in</title><body style="font: 16px/1.8 system-ui; margin: 40px">${body}</body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );

export async function localSignIn(request: Request): Promise<Response> {
  const as = new URL(request.url).searchParams.get("as");
  if (as === null)
    return page(
      `<h1>Test sign-in</h1><p>People from the development seed:</p><ul>${seedUsers
        .map((user) => `<li><a href="${LOCAL_SIGN_IN_PATH}?as=${user.id}">${user.name}</a></li>`)
        .join("")}</ul>`,
    );
  const person = seedUsers.find((user) => user.id === as);
  if (!person) return page(`<p>Nobody in the development seed has that id. <a href="${LOCAL_SIGN_IN_PATH}">Pick a person</a></p>`, 404);
  const session = {
    ...(await testSession(person, person.activatedAt.toISOString(), DAYS_30)),
    expires_at: Math.floor(Date.now() / 1000) + DAYS_30,
  };
  // The session as a JavaScript string: "<" is escaped so no value can end the script.
  const stored = JSON.stringify(JSON.stringify(session)).replace(/</g, "\\u003c");
  return page(`<p>Signing in…</p><script>localStorage.setItem("${testSessionKey}", ${stored}); location.replace("/");</script>`);
}
