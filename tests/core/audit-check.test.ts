import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ALLOWLIST, audit, auditMode, auditText, checkAudit, validateAllowlist, type AllowlistEntry, type AuditMode, type AuditState } from "../../scripts/check-audit.mjs";
import { applyNotice, noticeUpdates, readParts, TITLE, type GitHubIssues, type Issue } from "../../scripts/ci-notice.mjs";
import type { RunResult } from "../../scripts/ci-result.mjs";

// A high or critical advisory in a production dependency blocks unless the
// allowlist covers it with a reason.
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

// Which runs the audit can fail, and what the others report. `fetchReport`
// stands in for the advisory service, the list of issues for GitHub.
describe("dependency audit by kind of run", () => {
  const today = "2026-12-07";
  const high = () => report([advisory("high")]);
  const none = () => ({ vulnerabilities: {} });
  const silent = () => {
    throw new Error("request to the registry failed");
  };
  const run = (mode: AuditMode, fetchReport: () => unknown, allowlist: AllowlistEntry[] = []) => audit({ mode, fetchReport, allowlist, today });

  it("checks a pull request only when it changes the lock file, and only reports in every other run", () => {
    expect(auditMode({ ci: true, event: "pull_request", lockChanged: false })).toBe("skip");
    expect(auditMode({ ci: true, event: "pull_request", lockChanged: true })).toBe("enforce");
    expect(auditMode({ ci: true, event: "pull_request", lockChanged: null })).toBe("enforce");
    expect(auditMode({ ci: true, event: "push", lockChanged: null })).toBe("report");
    expect(auditMode({ ci: true, event: "workflow_dispatch", lockChanged: null })).toBe("report");
    expect(auditMode({ ci: false, lockChanged: null })).toBe("enforce");
  });

  it("passes a pull request without package changes while an advisory is open, without asking", () => {
    const asked = vi.fn(high);
    expect(run("skip", asked)).toEqual({ exitCode: 0, lines: ["npm audit: not checked, because this pull request does not change package-lock.json."], annotations: [], state: null });
    expect(asked).not.toHaveBeenCalled();
  });

  it("fails a pull request that changes the lock file, naming the package and what to do", () => {
    const done = run("enforce", high);
    expect(done.exitCode).toBe(1);
    expect(done.annotations).toEqual(["high advisory GHSA-aaaa-bbbb-cccc in left-pad: high problem"]);
    expect(done.lines.join("\n")).toContain("BLOCKING high left-pad GHSA-aaaa-bbbb-cccc");
    expect(done.lines.at(-1)).toContain("Upgrade, add an override, or allowlist with a reason");
    expect(run("enforce", none).exitCode).toBe(0);
    expect(run("enforce", silent).exitCode).toBe(1);
  });

  const green: RunResult = { ok: true, reason: "every job succeeded or was skipped", steadied: [], failing: [], decision: null, failures: [], slow: { action: "keep", jobs: [] }, url: "https://github.com/owner/repo/actions/runs/1", sha: "0123456" };
  function notice() {
    const issues: (Issue & { state?: string })[] = [];
    const github: GitHubIssues = {
      openIssues: () => issues.filter((issue) => issue.state !== "closed"),
      create: (issue) => issues.push({ number: issues.length + 1, ...issue }),
      update: (number, fields) => Object.assign(issues[number - 1], fields),
      comment: () => undefined,
    };
    return { issues, apply: (state: AuditState | null) => applyNotice(github, noticeUpdates(green, state), green) };
  }

  it("keeps a run on main green and gives the notice its advisory part, which goes only when a check finds nothing", () => {
    const { issues, apply } = notice();
    const found = run("report", high);
    expect(found).toMatchObject({ exitCode: 0, annotations: [], state: { answered: true, open: 1, critical: 0, high: 1, expired: 0 } });
    expect(found.lines.join("\n")).toContain("open     high left-pad GHSA-aaaa-bbbb-cccc");
    expect(apply(found.state)).toBe("create");
    expect(issues[0].title).toBe(TITLE.green);
    expect(readParts(issues[0].body!).get("advisories")).toContain("1 high or critical advisory is open in the production dependencies (1 high).");
    // No answer: the run goes on, and the notice stays as it is.
    const unanswered = run("report", silent);
    expect(unanswered).toMatchObject({ exitCode: 0, state: { answered: false } });
    expect(unanswered.lines[0]).toBe("npm audit failed: request to the registry failed");
    expect(apply(unanswered.state)).toBe("none");
    expect(apply(null)).toBe("none");
    expect(apply(run("report", () => ({ error: { summary: "ENOTFOUND" } })).state)).toBe("none");
    expect(issues[0].state).toBeUndefined();
    expect(apply(run("report", none).state)).toBe("close");
  });

  it("tells a Release how many advisories are open, or that the check got no answer, and lets it go on", () => {
    const two = run("report", () => ({ vulnerabilities: { ...report([advisory("high"), advisory("critical", "GHSA-dddd-eeee-ffff")]).vulnerabilities } }));
    expect(two.exitCode).toBe(0);
    expect(auditText(two.state)).toBe("2 high or critical advisories are open in the production dependencies (1 critical, 1 high).");
    const unanswered = run("report", silent);
    expect(unanswered.exitCode).toBe(0);
    expect(auditText(unanswered.state)).toBe("The dependency audit got no answer, so nothing is known about open advisories.");
    expect(auditText(run("report", none).state)).toBe("No high or critical advisory is open in the production dependencies.");
  });

  it("reports an allowlist entry that has run out on main, and spares the advisory of a valid one", () => {
    const { issues, apply } = notice();
    const spared = run("report", high, [entry()]);
    expect(spared.state).toEqual({ answered: true, open: 0, critical: 0, high: 0, expired: 0 });
    expect(apply(spared.state)).toBe("none");
    const expired = run("report", high, [entry({ review: "2026-12-01" })]);
    expect(expired.state).toEqual({ answered: true, open: 1, critical: 0, high: 1, expired: 1 });
    expect(expired.lines).toContain("expired  left-pad GHSA-aaaa-bbbb-cccc: review date 2026-12-01 has passed");
    expect(apply(expired.state)).toBe("create");
    expect(issues[0].body).toContain("1 allowlist entry has run out and spares nothing any more.");
  });

  it("names no package in the notice or in a summary", () => {
    const { issues, apply } = notice();
    const found = run("report", high, [entry({ id: "GHSA-other", review: "2026-12-01" })]);
    apply(found.state);
    for (const text of [issues[0].body!, auditText(found.state)]) {
      expect(text).not.toContain("left-pad");
      expect(text).not.toContain("GHSA");
    }
  });
});
