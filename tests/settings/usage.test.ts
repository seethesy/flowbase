import { expect, it } from "vitest";
import { crossedThresholds, usageLabels, usageMetrics, usagePeriod } from "../../worker/records/settings/usage";
import { businessDefaultsSchema } from "../../shared/settings";

it("uses daily, monthly and storage periods", () => {
  const now = new Date("2026-11-03T23:59:00Z");
  expect(usagePeriod("worker_requests", now)).toBe("2026-11-03");
  expect(usagePeriod("github_minutes", now)).toBe("2026-11");
  expect(usagePeriod("storage_bytes", now)).toBe("current");
});
it("reports the 70% and 90% thresholds, with no warning for a disabled cap", () => {
  expect(crossedThresholds(69, 100)).toEqual([]);
  expect(crossedThresholds(70, 100)).toEqual([70]);
  expect(crossedThresholds(90, 100)).toEqual([70, 90]);
  expect(crossedThresholds(100, 0)).toEqual([]);
});

it("labels the files bucket Supabase Storage and drops the R2 metric", () => {
  expect(usageLabels.storage_bytes).toBe("Supabase Storage");
  expect(usageMetrics).not.toContain("r2_bytes");
  expect(Object.values(usageLabels).join(" ")).not.toMatch(/R2/);
});

it("defaults to the Supabase Pro plan's included Storage and database disk", () => {
  const limits = businessDefaultsSchema.parse({}).freeTierLimits;
  expect(limits.storageBytes).toBe(100 * 1024 ** 3);
  expect(limits.supabaseBytes).toBe(8 * 1024 ** 3);
  // An older saved row (r2Bytes, no storageBytes) still parses.
  const old = businessDefaultsSchema.parse({ freeTierLimits: { workerRequests: 1, dbQueries: 1, r2Bytes: 5, supabaseBytes: 7, githubMinutes: 1 } });
  expect(old.freeTierLimits).toMatchObject({ storageBytes: 100 * 1024 ** 3, supabaseBytes: 7 });
});
