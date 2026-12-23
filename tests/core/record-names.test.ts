import { afterEach, describe, expect, it, vi } from "vitest";
import { leadsApi } from "../../src/services/leads";

vi.mock("../../src/services/leads", () => ({ leadsApi: { get: vi.fn() } }));

const nameOf = async (lead: { eventName: string | null; name: string }) => {
  vi.mocked(leadsApi.get).mockResolvedValue(lead as Awaited<ReturnType<typeof leadsApi.get>>);
  return (await import("../../src/app/record-names")).recordName("leads", "a0000000-0000-4000-8000-000000000001");
};

describe("a lead's name in the breadcrumb and the phone's title", () => {
  afterEach(() => vi.clearAllMocks());

  it("is the name its page shows: its Event Name", async () => {
    expect(await nameOf({ eventName: "Ortiz wedding", name: "Maya Ortiz" })).toBe("Ortiz wedding");
  });
  it("is the contact's name while the lead has no Event Name", async () => {
    expect(await nameOf({ eventName: " ", name: "Maya Ortiz" })).toBe("Maya Ortiz");
  });
});
