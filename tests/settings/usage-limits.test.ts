import { describe, expect, it } from "vitest";
import { limitFields, limitText, limitValue } from "../../src/features/settings/usage-limits";

// Usage limits are entered in GB (storage) or as counts.
const storage = limitFields.find((field) => field.key === "storageBytes")!;
const requests = limitFields.find((field) => field.key === "workerRequests")!;

describe("usage limits", () => {
  it("saves a 100 GB limit as 107374182400 bytes and shows it back as 100", () => {
    expect(limitValue(storage, "100")).toBe(107374182400);
    expect(limitText(storage, 107374182400)).toBe("100");
    expect(limitValue(storage, "0.5")).toBe(536870912);
  });

  it("keeps counts as they are and refuses blank, zero or negative values", () => {
    expect(limitValue(requests, "100000")).toBe(100000);
    expect(limitText(requests, 100000)).toBe("100000");
    for (const text of ["", "0", "-5", "abc"]) expect(limitValue(requests, text)).toBeNull();
  });

  it("covers every saved limit, storage ones in GB", () => {
    expect(limitFields.map((field) => field.key).sort()).toEqual(["dbQueries", "githubMinutes", "storageBytes", "supabaseBytes", "workerRequests"]);
    expect(limitFields.filter((field) => field.gb).map((field) => field.key)).toEqual(["storageBytes", "supabaseBytes"]);
  });
});
