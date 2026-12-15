import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALLOWLIST, checkAudit, validateAllowlist, type AllowlistEntry } from "../../scripts/check-audit.mjs";

// CI's static job fails on a high or critical advisory in a
// production dependency unless the allowlist covers it with a reason.
const advisory = (severity: string, id = "GHSA-aaaa-bbbb-cccc") => ({
  source: 1,
  title: `${severity} problem`,
  url: `https://github.com/advisories/${id}`,
  severity,
  range: "<1.0.0",
});
const report = (vias: (object | string)[], name = "left-pad") => ({
  vulnerabilities: { [name]: { name, severity: "high", via: vias, nodes: [`node_modules/${name}`] } },
});
const entry = (overrides: Partial<AllowlistEntry> = {}): AllowlistEntry => ({
  id: "GHSA-aaaa-bbbb-cccc",
  package: "left-pad",
  path: "some-parent > left-pad",
  reason: "The affected function is never called.",
  review: "2027-03-01",
  ...overrides,
});

describe("dependency audit check", () => {
  it("blocks a high or critical advisory that is not allowlisted", () => {
    for (const severity of ["high", "critical"]) {
      const result = checkAudit(report([advisory(severity)]), [], "2026-12-07");
      expect(result.blocking.map((a) => a.id)).toEqual(["GHSA-aaaa-bbbb-cccc"]);
    }
  });

  it("ignores low and moderate advisories and transitive-only entries", () => {
    const result = checkAudit(report([advisory("low"), advisory("moderate"), "some-parent"]), [], "2026-12-07");
    expect(result.blocking).toEqual([]);
  });

  it("allows an advisory on the allowlist for the same package until its review date", () => {
    const allowed = checkAudit(report([advisory("high")]), [entry()], "2027-03-01");
    expect(allowed.blocking).toEqual([]);
    expect(allowed.allowed).toHaveLength(1);

    const otherPackage = checkAudit(report([advisory("high")], "other"), [entry()], "2026-12-07");
    expect(otherPackage.blocking).toHaveLength(1);
    expect(otherPackage.unused).toHaveLength(1);
  });

  it("blocks again once the review date has passed", () => {
    const result = checkAudit(report([advisory("high")]), [entry({ review: "2026-12-01" })], "2026-12-07");
    expect(result.blocking).toHaveLength(1);
    expect(result.expired).toHaveLength(1);
  });

  it("rejects an allowlist entry without a reason or review date", () => {
    expect(() => validateAllowlist([entry({ reason: " " })])).toThrow(/reason/);
    expect(() => validateAllowlist([entry({ review: "soon" })])).toThrow(/YYYY-MM-DD/);
  });

  it("keeps the committed allowlist valid", () => {
    const allowlist = JSON.parse(readFileSync(ALLOWLIST, "utf8")) as AllowlistEntry[];
    expect(Array.isArray(allowlist)).toBe(true);
    expect(() => validateAllowlist(allowlist)).not.toThrow();
  });
});
