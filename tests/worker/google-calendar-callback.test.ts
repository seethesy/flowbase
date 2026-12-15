// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";

// Google's OAuth callback lands on Settings › My settings, where the
// Google Calendar card lives, not on the calendar. The full connect, replay and
// cancel paths run against a database in tests/db/events/google-calendar.test.ts.
describe("GET /api/google-calendar/callback", () => {
  it("returns a failed connect to My settings with the failure message's flag", async () => {
    const withDb = vi.fn().mockRejectedValue(new Error("Google isn't set up"));
    const app = createApp({ withDb: withDb as unknown as RunWithDb, resolveActor: async () => null });
    const response = await app.request("/api/google-calendar/callback?code=x&state=bad.state", {}, {
      ASSETS: { fetch },
      APP_URL: "https://flowbase.example/",
    });
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://flowbase.example/#/settings?view=notifications&google=failed");
  });
});
