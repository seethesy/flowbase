import { afterEach, describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import { canReadField } from "../../shared/fields";
import { glanceFields } from "../../shared/glance";
import { setPolicyHooks } from "../../shared/policy";

const admin: Actor = { userId: "00000000-0000-4000-8000-000000000611", role: "admin" };

describe("Proposal page", () => {
  it("starts At a glance with Event, Client, Date, Venue, Guests and BEO", () => {
    expect(glanceFields("proposals")).toEqual(["event", "client", "date", "venue", "guests", "beo"]);
  });
});

describe("Proposal page's BEO tile", () => {
  afterEach(() => setPolicyHooks(null));
  it("is readable with BEO access", () => {
    expect(canReadField(admin, "proposals", "beo")).toBe(true);
  });
  it("is hidden from a role without BEO access", () => {
    setPolicyHooks({ can: (_actor, action) => (action === "beos.read" ? false : null), scope: () => null });
    expect(canReadField(admin, "proposals", "beo")).toBe(false);
    expect(canReadField(admin, "proposals", "event")).toBe(true);
  });
});
