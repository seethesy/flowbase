// @vitest-environment node
import { expect, it } from "vitest";
import { createApp } from "../../worker/app";

// Only the dev site (DEV_SITE "true", a var on flowbase-dev)
// tells the app to show the "Dev site, test data only" bar.
const base = { ASSETS: { fetch }, SUPABASE_URL: "https://test.supabase.co", SUPABASE_PUBLISHABLE_KEY: "publishable" };
const config = async (env: Record<string, unknown>) =>
  (await createApp({}).request("/api/auth/config", {}, env)).json();

it("says devSite on the dev site only", async () => {
  expect(await config({ ...base, DEV_SITE: "true" })).toMatchObject({ devSite: true });
  expect(await config(base)).toMatchObject({ devSite: false });
  expect(await config({ ...base, DEV_SITE: "false" })).toMatchObject({ devSite: false });
});
