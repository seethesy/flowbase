// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { Actor, Role } from "../../shared/access";
import { isSoftwareEngineer, roleSchema } from "../../shared/access";
import type { RunWithDb } from "../../worker/hono";
import { connectionSecrets, connectionStatuses, connectionsSchema, type ConnectionActivityInput } from "../../shared/connections";
import { emailRunCounts, emailRunSummary } from "../../shared/collector";

// Developer › Connections.
const asDb = (mock: unknown) => mock as RunWithDb;
const actor = (role: Role): Actor => ({ userId: "8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54", role, employmentType: "full_time" });
const none: ConnectionActivityInput = { webhooks: {}, mailbox: null };
// Invented secret values: none of them may reach the response.
const secrets = {
  SQUARE_ACCESS_TOKEN: "sq-secret-token-1234",
  SQUARE_LOCATION_ID: "sq-location-5678",
  SQUARE_WEBHOOK_SIGNATURE_KEY: "sq-signature-key-9012",
  SQUARE_ENV: "sandbox",
  INGEST_TOKEN_LEADS: "ingest-secret-3456",
  DOCUSIGN_INTEGRATION_KEY: "ds-integration-7890",
};
const mailbox = { at: "2026-12-05T14:00:00.000Z", ok: true, result: "Finished", counts: { read: 12, imported: 3, unrecognized: 2 } };

describe("GET /api/admin/connections", () => {
  it("shows a Software Engineer seven services with no secret values", async () => {
    const withDb = vi.fn().mockResolvedValue({ webhooks: {}, mailbox });
    const app = createApp({ withDb: asDb(withDb), resolveActor: async () => actor("software_engineer") });
    const response = await app.request("/api/admin/connections", {}, { ASSETS: { fetch }, ...secrets });
    expect(response.status).toBe(200);
    const text = await response.text();
    for (const value of Object.values(secrets)) expect(text).not.toContain(value);
    const body = connectionsSchema.parse(JSON.parse(text));
    expect(body.map((connection) => connection.service)).toEqual(["docusign", "square", "eventbrite", "bark", "eventective", "zoominfo", "lead-mailbox"]);
    expect(Object.fromEntries(body.map((connection) => [connection.service, connection.status]))).toEqual({
      docusign: "problem", square: "connected", eventbrite: "not_set_up", bark: "connected",
      eventective: "connected", zoominfo: "not_set_up", "lead-mailbox": "connected",
    });
    // The lead mailbox card shows the latest run's time and counts.
    expect(body.find((connection) => connection.service === "lead-mailbox")?.last).toEqual(mailbox);
  });

  it.each(roleSchema.options.filter((role) => !isSoftwareEngineer(role)))("refuses the %s role", async (role) => {
    const withDb = vi.fn();
    const app = createApp({ withDb: asDb(withDb), resolveActor: async () => actor(role) });
    const response = await app.request("/api/admin/connections", {}, { ASSETS: { fetch }, ...secrets });
    expect(response.status).toBe(403);
    expect(withDb).not.toHaveBeenCalled();
  });
});

describe("connection statuses", () => {
  it("reads Not set up without secrets and Connected with all of them", () => {
    const missing = connectionStatuses({}, none);
    expect(missing.every((connection) => connection.status === "not_set_up")).toBe(true);
    const all = Object.fromEntries(Object.values(connectionSecrets).flat().map((name) => [name, "x"]));
    const set = connectionStatuses(all, none);
    expect(set.every((connection) => connection.status === "connected" && connection.missing.length === 0)).toBe(true);
  });

  it("names the missing secrets when only some are set, and ignores blank ones", () => {
    const [docusign] = connectionStatuses({ DOCUSIGN_INTEGRATION_KEY: "x", DOCUSIGN_USER_ID: "  " }, none);
    expect(docusign.status).toBe("problem");
    expect(docusign.missing).toEqual(["DOCUSIGN_USER_ID", "DOCUSIGN_ACCOUNT_ID", "DOCUSIGN_BASE_URI", "DOCUSIGN_PRIVATE_KEY", "DOCUSIGN_CONNECT_HMAC_KEY"]);
  });

  it("shows the last webhook, and a failed one or a failed run is a Problem", () => {
    const square = Object.fromEntries(connectionSecrets.square.map((name) => [name, "x"]));
    const webhook = { at: "2026-12-05T10:00:00.000Z", ok: false, result: "Failed", counts: null };
    const result = connectionStatuses({ ...square, INGEST_TOKEN_LEADS: "x" }, { webhooks: { square: webhook }, mailbox: { ...mailbox, ok: false, result: "Needs login" } });
    expect(result.find((connection) => connection.service === "square")).toMatchObject({ status: "problem", last: webhook });
    for (const service of ["bark", "eventective", "lead-mailbox"])
      expect(result.find((connection) => connection.service === service)?.status).toBe("problem");
  });
});

describe("lead collector run counts", () => {
  it("reads back the counts the collector writes in its run message", () => {
    expect(emailRunCounts(emailRunSummary({ emails: 12, leads: 3, invalid: 1 }, { bark: 2, eventective: 1 }))).toEqual({ read: 12, imported: 3, unrecognized: 3 });
    expect(emailRunCounts(emailRunSummary({ emails: 4, leads: 0, invalid: 0 }, {}))).toEqual({ read: 4, imported: 0, unrecognized: 0 });
    expect(emailRunCounts("Gmail authorization expired.")).toBeNull();
  });
});
