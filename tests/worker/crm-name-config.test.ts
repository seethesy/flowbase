// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { Db } from "../../worker/db/client";
import type { RunWithDb } from "../../worker/hono";
import { loadCrmName } from "../../worker/records/settings/crm-name";

// The public sign-in config says what the CRM calls itself, signed out, and
// signing in doesn't depend on it.
vi.mock("../../worker/records/settings/crm-name", () => ({ loadCrmName: vi.fn() }));
const env = { ASSETS: { fetch }, SUPABASE_URL: "https://test.supabase.co", SUPABASE_PUBLISHABLE_KEY: "publishable" };
const withDb: RunWithDb = (_env, run) => run({} as Db);
const config = (options: Parameters<typeof createApp>[0]) => createApp(options).request("/api/auth/config", {}, env);
beforeEach(() => vi.mocked(loadCrmName).mockReset());

it("names the CRM without a sign-in, read at each load and never cached", async () => {
  vi.mocked(loadCrmName).mockResolvedValueOnce("Harbor CRM").mockResolvedValueOnce("Lantern CRM");
  const first = await config({ withDb });
  expect(first.headers.get("Cache-Control")).toBe("no-store");
  expect(await first.json()).toEqual({ url: env.SUPABASE_URL, publishableKey: "publishable", devSite: false, crmName: "Harbor CRM" });
  expect(await (await config({ withDb })).json()).toMatchObject({ crmName: "Lantern CRM" });
});

it("still answers, without a name, when the database is missing, failing or slow", async () => {
  const nameless = { url: env.SUPABASE_URL, publishableKey: "publishable", devSite: false };
  expect(await (await config({})).json()).toEqual(nameless);
  vi.mocked(loadCrmName).mockRejectedValueOnce(new Error("connection refused"));
  expect(await (await config({ withDb })).json()).toEqual(nameless);
  vi.useFakeTimers();
  try {
    vi.mocked(loadCrmName).mockReturnValueOnce(new Promise(() => {}));
    const slow = config({ withDb });
    await vi.advanceTimersByTimeAsync(2_000);
    const response = await slow;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(nameless);
  } finally {
    vi.useRealTimers();
  }
});
