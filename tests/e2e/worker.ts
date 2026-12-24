import { jwtVerify } from "jose";
import { createApp } from "../../worker/app";
import { createActorResolver } from "../../worker/auth";
import { withDb } from "../../worker/db/client";
import { checkDatabase } from "../../worker/health";
import { testIssuer, testSigningKey } from "./test-auth";
import { localSignIn, LOCAL_SIGN_IN_PATH } from "./local-sign-in";
import { rentalImporter } from "../fixtures/rental-importer";
import { recipesImporter } from "../../worker/records/kitchen/import-recipes";
import type { Bindings, FileStore } from "../../worker/bindings";

// Profile pictures pass through the Worker, so their routes get a file store,
// kept in memory. Every other route has none: specs mock the browser's own
// uploads (mock-api.ts).
const pictures = new Map<string, ArrayBuffer>();
const files: FileStore = {
  head: async (key) => { const file = pictures.get(key); return file ? { size: file.byteLength } : null; },
  get: async (key) => { const file = pictures.get(key); return file ? { arrayBuffer: async () => file } : null; },
  put: async (key, value) => { pictures.set(key, value); },
  delete: async (keys) => { for (const key of [keys].flat()) pictures.delete(key); },
};

// Only this local, un-deployed entry point trusts the public fixture key. Keep the
// normal allowlist lookup and every route/policy/serializer/database operation.
const resolveActor = createActorResolver(withDb, async (token) => {
  try {
    return (
      await jwtVerify(token, testSigningKey, {
        issuer: testIssuer,
        audience: "authenticated",
        algorithms: ["HS256"],
      })
    ).payload;
  } catch {
    return null;
  }
});
// No module importer is registered yet (onwards); the browser tests run
// the import framework through a test importer.
const app = createApp({
  withDb,
  checkDatabase,
  resolveActor,
  // No Sentry here: print what a 500 threw so a failing CI run shows the cause.
  captureError: (error, requestId) => {
    const { code } = error as Error & { code?: unknown };
    console.error(
      JSON.stringify({
        event: "e2e_unhandled_error",
        requestId,
        name: error.name,
        message: error.message,
        code,
        cause: error.cause instanceof Error ? error.cause.message : undefined,
      }),
    );
  },
  // The Recipes importer, opened from Kitchen › Recipes.
  importModules: [rentalImporter, recipesImporter],
  // Specs reset the database under this running Worker, so it never keeps an
  // isolate copy of the matrix or the settings.
  isolateCaches: false,
});

// A developer's own browser signs in on this Worker's page; everything else is the app.
export default {
  fetch: (request: Request, env: Bindings, ctx: Parameters<typeof app.fetch>[2]) =>
    new URL(request.url).pathname === LOCAL_SIGN_IN_PATH ? localSignIn(request)
      : app.fetch(request, /^\/api\/staff\/.*picture/.test(new URL(request.url).pathname) ? { ...env, FILES: files } : env, ctx),
};
