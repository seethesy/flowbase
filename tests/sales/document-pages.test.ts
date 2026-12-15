import { afterEach, describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import { canReadField } from "../../shared/fields";
import { glanceFields } from "../../shared/glance";
import { setPolicyHooks } from "../../shared/policy";
import { proposalStatusChoices, proposalStatusForm } from "../../src/features/sales/proposal-status";

const admin: Actor = { userId: "00000000-0000-4000-8000-000000000611", role: "admin" };

describe("Proposal page", () => {
  it("offers every proposal status but Inquiry and Pitching", () => {
    expect(proposalStatusChoices).toEqual(["p_creation", "p_sent", "negotiation", "closing", "closed", "lost"]);
  });
  it("asks for the existing form of each status that needs one", () => {
    expect(proposalStatusForm("p_creation")).toBeNull();
    expect(proposalStatusForm("negotiation")).toBeNull();
    expect(proposalStatusForm("p_sent")).toBe("p_sent");
    expect(proposalStatusForm("closing")).toBe("closing");
    expect(proposalStatusForm("closed")).toBe("closed");
    expect(proposalStatusForm("lost")).toBe("lost");
  });
  it("starts At a glance with Event, Client, Status, Total, Version and BEO", () => {
    expect(glanceFields("proposals")).toEqual(["event", "client", "total", "currentVersion", "beo"]);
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
