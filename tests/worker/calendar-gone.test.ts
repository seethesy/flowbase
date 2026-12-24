// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";

// A calendar app that still asks for an old feed address is told it is gone,
// signed out and whatever the address holds, without the database being asked.
const token = "a1B2_-".repeat(7) + "z";

it.each([
  `/api/calendar/feed/${token}.ics`,
  `/api/calendar/feed/${token.slice(1)}x.ics`,
  "/api/calendar/feed/not-a-token",
  "/api/calendar/feed/a/b.ics?t=1",
])("answers 410 with no calendar for %s", async (path) => {
  const withDb = vi.fn();
  const resolveActor = vi.fn();
  const app = createApp({ withDb: withDb as unknown as RunWithDb, resolveActor });
  for (const method of ["GET", "HEAD"]) {
    const response = await app.request(path, { method });
    expect(response.status, method).toBe(410);
    expect(response.headers.get("content-type"), method).not.toContain("text/calendar");
    expect(await response.text(), method).not.toContain("VCALENDAR");
  }
  expect(withDb).not.toHaveBeenCalled();
  expect(resolveActor).not.toHaveBeenCalled();
});
