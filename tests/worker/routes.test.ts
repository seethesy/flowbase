// @vitest-environment node
import { it, expect } from "vitest";
import { createApp } from "../../worker/app";
const app = createApp({
  resolveActor: async () => ({
    userId: "36000000-0000-4000-8000-000000000003",
    role: "admin",
    employmentType: "full_time",
  }),
});
import { APP_VERSION } from "../../shared/version";

it("serves health", async () => {
  expect(await (await app.request("/api/health")).json()).toMatchObject({
    ok: true,
    version: APP_VERSION,
    database: "not_configured",
  });
});
it("does not return the SPA for an unknown API route", async () => {
  expect((await app.request("/api/missing")).status).toBe(404);
});
it("delegates SPA requests to the static asset binding", async () => {
  const response = await app.request(
    "/",
    {},
    {
      ASSETS: {
        fetch: async () =>
          new Response("<html>Flowbase</html>", {
            headers: { "Content-Type": "text/html" },
          }),
      },
    },
  );
  expect(await response.text()).toContain("Flowbase");
});
