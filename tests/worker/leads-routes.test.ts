// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";
import { roleSchema, type Actor, type Role } from "../../shared/access";
import {
  leadBulkAssignSchema,
  leadIntakeSchema,
  leadNeedsReview,
  needsReviewCausesOf,
  leadStatusChangeSchema,
  leadStatusTransitions,
} from "../../shared/leads";
import { can, leadScope } from "../../worker/policy";

const env = { ASSETS: { fetch } };
const id = "8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54";
const actor = (role: Role): Actor => ({
  userId: id,
  role,
  employmentType: "full_time",
});
const mockDb = () => {
  const mock = vi.fn<RunWithDb>();
  return { mock, withDb: mock as unknown as RunWithDb };
};
const post = (body: unknown) => ({
  method: "POST",
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});

it.each([
  ["GET", "/api/leads"],
  ["POST", "/api/leads"],
  ["GET", `/api/leads/${id}`],
  ["POST", "/api/leads/assign"],
  ["POST", `/api/leads/${id}/assign`],
  ["POST", `/api/leads/${id}/status`],
  ["GET", "/api/leads/dashboard"],
  ["GET", "/api/leads/duplicates"],
  ["POST", `/api/leads/duplicates/${id}/merge`],
  ["POST", `/api/leads/duplicates/${id}/dismiss`],
])("%s %s answers 401 without a signed-in user", async (method, path) => {
  const { mock, withDb } = mockDb();
  const response = await createApp({ withDb }).request(path, { method }, env);
  expect(response.status).toBe(401);
  expect(mock).not.toHaveBeenCalled();
});

it("answers 404 for a malformed lead id", async () => {
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("admin") });
  expect((await app.request("/api/leads/x", {}, env)).status).toBe(404);
  expect(
    (await app.request("/api/leads/x/assign", post({}), env)).status,
  ).toBe(404);
  expect(mock).not.toHaveBeenCalled();
});

it("scopes leads by role", () => {
  const rows = Object.fromEntries(
    roleSchema.options.map((role) => [
      role,
      [
        leadScope(actor(role)),
        can(actor(role), "leads.assign"),
        can(actor(role), "leads.update"),
        can(actor(role), "leads.convert"),
      ],
    ]),
  );
  expect(rows).toEqual({
    admin: ["all", true, true, true],
    software_engineer: ["all", true, true, true],
    technical: ["all", false, true, true],
    sales_manager: ["all", false, true, true],
    salesperson: ["own", false, true, true],
    kitchen_lead: ["none", false, false, false],
    kitchen_staff: ["none", false, false, false],
    staff: ["none", false, false, false],
    part_time_staff: ["none", false, false, false],
    marketing: ["none", false, false, false],
  });
});

it("allows only Admin to assign, before touching the database", async () => {
  const { mock, withDb } = mockDb();
  for (const role of [
    "technical",
    "sales_manager",
    "salesperson",
    "kitchen_lead",
  ] as const) {
    const app = createApp({ withDb, resolveActor: async () => actor(role) });
    const body = { assignedSalespersonId: id };
    expect(
      (await app.request(`/api/leads/${id}/assign`, post(body), env)).status,
    ).toBe(403);
    expect(
      (
        await app.request(
          "/api/leads/assign",
          post({ leadIds: [id], assignedSalespersonId: id }),
          env,
        )
      ).status,
    ).toBe(403);
    for (const change of [{ addSalespersonId: id }, { removeSalespersonId: id }])
      expect((await app.request("/api/leads/assign", post({ leadIds: [id], ...change }), env)).status).toBe(403);
  }
  expect(mock).not.toHaveBeenCalled();
});

it("refuses status changes to roles that don't sell", async () => {
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("staff") });
  expect((await app.request(`/api/leads/${id}/status`, post({}), env)).status).toBe(403);
  expect(mock).not.toHaveBeenCalled();
});

it("has no Convert step and no separate events for a lead", async () => {
  const { withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("admin") });
  expect((await app.request(`/api/leads/${id}/convert`, post({}), env)).status).toBe(404);
  expect((await app.request(`/api/leads/${id}/events`, post({}), env)).status).toBe(404);
});

it("takes Lost with nothing else said, and refuses other statuses and a budget that isn't one, before touching the database", async () => {
  expect(leadStatusChangeSchema.parse({ status: "lost" })).toEqual({ status: "lost", reason: "" });
  for (const lost of [{ lostBudgetCents: -1 }, { lostBudgetCents: 10.5 }, { lostBudget: "5000" }])
    expect(leadStatusChangeSchema.safeParse({ status: "lost", lost }).success).toBe(false);
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("admin") });
  // Statuses outside the shared pipeline are refused.
  expect(
    (
      await app.request(
        `/api/leads/${id}/status`,
        post({ status: "converted" }),
        env,
      )
    ).status,
  ).toBe(400);
  expect(mock).not.toHaveBeenCalled();
});

it("validates assign bodies before touching the database", async () => {
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("admin") });
  expect(
    (
      await app.request(
        "/api/leads/assign",
        post({ leadIds: [], assignedSalespersonId: id }),
        env,
      )
    ).status,
  ).toBe(400);
  // One change at a time: a whole list, someone added or someone taken off.
  for (const change of [{}, { addSalespersonId: id, removeSalespersonId: id }, { salespeopleIds: [id], addSalespersonId: id }, { addSalespersonId: "x" }])
    expect((await app.request("/api/leads/assign", post({ leadIds: [id], ...change }), env)).status).toBe(400);
  expect(mock).not.toHaveBeenCalled();
});

it("flags leads missing a date or a contact method for review", () => {
  const base = { eventDate: "2026-11-14", email: "a@b.co", phone: "", channel: "manual" as const };
  expect(leadNeedsReview(base)).toBe(false);
  expect(leadNeedsReview({ ...base, email: "", phone: "2025550101" })).toBe(false);
  expect(leadNeedsReview({ ...base, eventDate: null })).toBe(true);
  expect(leadNeedsReview({ ...base, email: "" })).toBe(true);
  for (const channel of ["collector", "webhook"] as const) expect(leadNeedsReview({ ...base, channel, email: "" })).toBe(true);
});

it("never flags an event added in the app or imported for review", () => {
  const bare = { eventDate: null, email: "", phone: "" };
  expect(leadNeedsReview({ ...bare, channel: "app" })).toBe(false);
  expect(leadNeedsReview({ ...bare, channel: "import" })).toBe(false);
  expect(needsReviewCausesOf({ ...bare, channel: "app" })).toEqual([]);
  expect(needsReviewCausesOf({ ...bare, channel: "manual" })).toEqual(["no_date", "no_contact"]);
});

it("accepts a sparse intake and rejects a bad one", () => {
  const lead = leadIntakeSchema.parse({ channel: "manual", source: "Phone" });
  expect(lead).toMatchObject({
    name: "",
    email: "",
    phone: "",
    eventDate: null,
    guestCount: null,
    purchased: false,
  });
  expect(() => leadIntakeSchema.parse({ channel: "fax", source: "x" })).toThrow();
  expect(() => leadIntakeSchema.parse({ channel: "manual", source: "" })).toThrow();
  expect(() =>
    leadIntakeSchema.parse({ channel: "manual", source: "x", eventDate: "2026-02-31" }),
  ).toThrow();
  expect(() =>
    leadIntakeSchema.parse({ channel: "manual", source: "x", email: "nope" }),
  ).toThrow();
});

it("exposes the shared pipeline moves", () => {
  expect(leadStatusTransitions.inquiry).toContain("pitching");
  expect(leadStatusTransitions.closing).toContain("closed");
  expect(leadStatusTransitions.closed).toEqual([]);
  expect(leadStatusTransitions.lost).toEqual([]);
  expect(leadStatusChangeSchema.safeParse({ status: "lost", reason: "Booked elsewhere" }).success).toBe(true);
  expect(leadBulkAssignSchema.safeParse({ leadIds: [id], assignedSalespersonId: id }).success).toBe(true);
});

it("lets only roles that sell resolve duplicates, before touching the database", async () => {
  expect(
    roleSchema.options.filter((role) => can(actor(role), "leads.merge")),
  ).toEqual(["admin", "technical", "sales_manager", "salesperson", "software_engineer"]);
  const { mock, withDb } = mockDb();
  const staff = createApp({ withDb, resolveActor: async () => actor("staff") });
  for (const action of ["merge", "dismiss"])
    expect(
      (
        await staff.request(
          `/api/leads/duplicates/${id}/${action}`,
          post({ keepLeadId: id }),
          env,
        )
      ).status,
    ).toBe(403);
  const admin = createApp({ withDb, resolveActor: async () => actor("admin") });
  expect(
    (await admin.request("/api/leads/duplicates/x/merge", post({ keepLeadId: id }), env))
      .status,
  ).toBe(404);
  expect(
    (await admin.request(`/api/leads/duplicates/${id}/merge`, post({}), env)).status,
  ).toBe(400);
  expect(mock).not.toHaveBeenCalled();
});

it("answers 401 on the communication log without a signed-in user, and 400 without exactly one record", async () => {
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb });
  expect((await app.request("/api/communications?leadId=" + id, {}, env)).status).toBe(401);
  expect((await app.request("/api/communications", post({}), env)).status).toBe(401);
  const staff = createApp({ withDb, resolveActor: async () => actor("staff") });
  expect((await staff.request("/api/communications?leadId=" + id, {}, env)).status).toBe(403);
  const admin = createApp({ withDb, resolveActor: async () => actor("admin") });
  for (const query of ["", `?leadId=${id}&clientId=${id}`, "?leadId=nope"])
    expect((await admin.request("/api/communications" + query, {}, env)).status).toBe(400);
  expect((await admin.request("/api/communications", post({ kind: "call", summary: "x" }), env)).status).toBe(400);
  expect(mock).not.toHaveBeenCalled();
});

it("lets only roles that sell enter leads by hand, before touching the database", async () => {
  expect(
    roleSchema.options.filter((role) => can(actor(role), "leads.create")),
  ).toEqual(["admin", "technical", "sales_manager", "salesperson", "software_engineer"]);
  const { mock, withDb } = mockDb();
  const staff = createApp({ withDb, resolveActor: async () => actor("staff") });
  expect(
    (await staff.request("/api/leads", post({ source: "Phone", name: "A" }), env)).status,
  ).toBe(403);
  expect(mock).not.toHaveBeenCalled();
});
