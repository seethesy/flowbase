import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { EmploymentType, Role } from "../../../shared/access";
import type { ApprovalRequest } from "../../../shared/approvals";
import type { StaffMember } from "../../../shared/staff";

// A staff member's proposal title and bio. The Admin edits anyone's
// directly; anyone else submits their own for Admin approval (Approve, Edit
// then approve, Reject, Withdraw). Against Postgres, synthetic people only.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };
const people = {
  admin: "c5130000-0000-4000-8000-000000000001",
  sam: "c5130000-0000-4000-8000-000000000002",
  riley: "c5130000-0000-4000-8000-000000000003",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["sam", "staff", "part_time"],
  ["riley", "staff", "part_time"],
];
const as = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role, employmentType }) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = as("admin");
const sam = as("sam");
const ids = Object.values(people);
const cleanUp = async () => {
  await db.delete(schema.approvalRequests).where(inArray(schema.approvalRequests.subjectId, ids));
  await db.delete(schema.auditLog).where(inArray(schema.auditLog.createdBy, ids));
  await db.delete(schema.auditLog).where(inArray(schema.auditLog.entityId, ids));
  await db.delete(schema.notifications).where(inArray(schema.notifications.userId, ids));
  await db.delete(schema.users).where(inArray(schema.users.id, ids));
};

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await cleanUp();
  await db.insert(schema.users).values(directory.map(([name, role], index) => ({
    id: people[name], email: `${name}@bio.example`, name: `Synthetic ${name}`, role, status: "active" as const, mobile: `555010${index}`,
  })));
});
afterAll(async () => {
  await cleanUp();
  await client.end();
});

const profile = (who: ReturnType<typeof as>, id: string) => who.send<StaffMember>("GET", `/api/staff/${id}`);
const submit = (title: string, bio: string) =>
  sam.send<StaffMember>("POST", `/api/staff/${people.sam}/proposal-request`, { proposalTitle: title, proposalBio: bio });
const pendingId = async () => (await profile(sam, people.sam)).proposalRequest!.id;

describe("staff proposal title and bio", () => {
  it("lets the Admin set another person's title and bio directly, live at once", async () => {
    const saved = await admin.send<StaffMember>("PATCH", `/api/staff/${people.riley}`, { proposalTitle: "Event Captain", proposalBio: "Ten years of events.\nLoves logistics." });
    expect(saved).toMatchObject({ proposalTitle: "Event Captain", proposalBio: "Ten years of events.\nLoves logistics." });
    // Readable by everyone who can see the directory.
    expect((await profile(sam, people.riley)).proposalTitle).toBe("Event Captain");
    const [audit] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "user"), eq(schema.auditLog.entityId, people.riley)));
    expect(audit).toBeDefined();
  });

  it("puts a person's own change in front of the Admin, who approves it; the person is told", async () => {
    const waiting = await submit("Lead Server", "Synthetic bio.");
    expect(waiting).toMatchObject({ proposalTitle: "", proposalRequest: { proposalTitle: "Lead Server", proposalBio: "Synthetic bio." } });
    // Submitting again replaces the pending request.
    await submit("Head Server", "Synthetic bio.");
    const pending = await db.select().from(schema.approvalRequests)
      .where(and(eq(schema.approvalRequests.subjectId, people.sam), eq(schema.approvalRequests.status, "pending")));
    expect(pending).toHaveLength(1);
    const approved = await admin.send<ApprovalRequest>("POST", `/api/approvals/${pending[0].id}/approve`, { comment: "" });
    expect(approved.status).toBe("approved");
    expect(await profile(sam, people.sam)).toMatchObject({ proposalTitle: "Head Server", proposalBio: "Synthetic bio.", proposalRequest: null });
    const told = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:approval.decided"));
    expect(told.some((job) => JSON.stringify(job.payload).includes(pending[0].id))).toBe(true);
  });

  it("saves the Admin's edited bio with Edit, then approve", async () => {
    await submit("Lead Server", "Typo bio.");
    await admin.send("POST", `/api/approvals/${await pendingId()}/approve`, { comment: "", edits: { proposalBio: "Fixed bio." } });
    expect(await profile(sam, people.sam)).toMatchObject({ proposalTitle: "Lead Server", proposalBio: "Fixed bio." });
    const tooLong = await submit("Lead Server", "Again.");
    expect(tooLong.proposalRequest).not.toBeNull();
    expect((await admin.call("POST", `/api/approvals/${await pendingId()}/approve`, { edits: { proposalBio: "x".repeat(601) } })).status).toBe(400);
  });

  it("needs a comment to reject, and rejecting leaves the live values", async () => {
    await submit("Lead Server", "Synthetic bio.");
    const id = await pendingId();
    expect((await admin.call("POST", `/api/approvals/${id}/reject`, { comment: "" })).status).toBe(400);
    await admin.send("POST", `/api/approvals/${id}/reject`, { comment: "Keep it shorter." });
    expect(await profile(sam, people.sam)).toMatchObject({ proposalTitle: "", proposalBio: "", proposalRequest: null });
  });

  it("refuses a change for someone else and a direct PATCH of one's own (403), and a long bio", async () => {
    expect((await sam.call("POST", `/api/staff/${people.riley}/proposal-request`, { proposalTitle: "X" })).status).toBe(403);
    expect((await sam.call("PATCH", `/api/staff/${people.sam}`, { proposalTitle: "X" })).status).toBe(403);
    expect((await sam.call("PATCH", `/api/staff/${people.sam}`, { proposalBio: "X" })).status).toBe(403);
    const long = await sam.call("POST", `/api/staff/${people.sam}/proposal-request`, { proposalBio: "x".repeat(601) });
    expect(long.status).toBe(400);
    expect(((await long.json()) as { error: { message: string } }).error.message).toBe("Keep the bio to 600 characters.");
  });

  it("withdraws the request and keeps the live values", async () => {
    await admin.send("PATCH", `/api/staff/${people.sam}`, { proposalTitle: "Server" });
    await submit("Lead Server", "");
    await sam.send("POST", `/api/approvals/${await pendingId()}/withdraw`, {});
    expect(await profile(sam, people.sam)).toMatchObject({ proposalTitle: "Server", proposalRequest: null });
  });
});
