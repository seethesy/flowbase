// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { Actor, Role } from "../../shared/access";
import type { RunWithDb } from "../../worker/hono";

// The Analytics reports refuse the wrong person and a query they can't answer
// before opening the database.
const actor = (role: Role): Actor => ({ userId: "a1590000-0000-4000-8000-000000000001", role, employmentType: "full_time" });
const range = "from=2026-04-01&to=2026-04-30";
async function ask(role: Role, path: string) {
  const withDb = vi.fn() as unknown as RunWithDb;
  const response = await createApp({ withDb, resolveActor: async () => actor(role) }).request(`/api/analytics/${path}`, {}, { ASSETS: { fetch } });
  expect(withDb).not.toHaveBeenCalled();
  return response.status;
}

describe.each(["figures", "journey", "reply-times", "lost", "lead-times"])("/api/analytics/%s", (report) => {
  it.each(["technical", "kitchen_lead", "kitchen_staff", "staff", "part_time_staff", "marketing"] as Role[])("refuses %s", async (role) => {
    expect(await ask(role, `${report}?${range}&figure=bookings`)).toBe(403);
  });
  it("refuses dates that make no period", async () => {
    for (const query of ["", "from=2026-02-31&to=2026-03-01", "from=2026-05-01&to=2026-04-01", "from=2010-01-01&to=2026-04-01"])
      expect(await ask("admin", `${report}?${query}&figure=bookings`), query).toBe(400);
  });
});

it("refuses to group by what a report can't", async () => {
  for (const path of [`lost?${range}&by=salesperson`, `lead-times?${range}&by=month`]) expect(await ask("admin", path), path).toBe(400);
});

it("refuses a salesperson who is no user id", async () => {
  expect(await ask("admin", `journey?${range}&salesperson=sam`)).toBe(400);
});
