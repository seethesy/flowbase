// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { presignUrl } from "../../worker/attachments/presign";

// The key that signs links is made from the secret, the day, the region and the
// service in five steps, then kept for every link of that day.
const KEY_STEPS = 5;
const link = (path: string, change: Partial<Parameters<typeof presignUrl>[0]> = {}) => presignUrl({
  method: "GET", host: "storage.example", path, region: "us-east-1", accessKeyId: "id", secretAccessKey: "first secret",
  expiresIn: 300, now: new Date("2027-01-05T23:59:59Z"), ...change,
});
afterEach(() => vi.restoreAllMocks());

it("makes the day's key once for 100 links signed at once, and again for a new day or another secret", async () => {
  const steps = vi.spyOn(crypto.subtle, "importKey");
  const links = await Promise.all(Array.from({ length: 100 }, (_, index) => link(`/files/${index}`)));
  expect(new Set(links).size).toBe(100);
  expect(steps).toHaveBeenCalledTimes(KEY_STEPS);
  await link("/files/again");
  expect(steps).toHaveBeenCalledTimes(KEY_STEPS);

  const nextDay = await link("/files/0", { now: new Date("2027-01-06T00:00:00Z") });
  expect(steps).toHaveBeenCalledTimes(2 * KEY_STEPS);
  const otherSecret = await link("/files/0", { secretAccessKey: "second secret" });
  expect(steps).toHaveBeenCalledTimes(3 * KEY_STEPS);
  expect(new Set([links[0], nextDay, otherSecret]).size).toBe(3);
  // The first day's link again, byte for byte.
  expect(await link("/files/0")).toBe(links[0]);
});

it("makes the key again after a failure", async () => {
  vi.spyOn(crypto.subtle, "importKey").mockRejectedValueOnce(new Error("no key"));
  await expect(link("/files/0", { secretAccessKey: "third secret" })).rejects.toThrow("no key");
  await expect(link("/files/0", { secretAccessKey: "third secret" })).resolves.toContain("X-Amz-Signature=");
});
