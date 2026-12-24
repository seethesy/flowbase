import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Role } from "../../../shared/access";
import type { AutomatedEmails, TestEmailSent } from "../../../shared/client-emails";
import type { EmailTemplate } from "../../../shared/email-templates";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { invalidateSettings } from "../../../worker/records/settings/settings";

// Settings › Automated emails through the real API and database: who may see
// and change the switches, what the audit log keeps, the test send and the two
// templates the automated emails use.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const testing = {
  ASSETS: { fetch },
  EMAIL_API_KEY: "re_test",
  EMAIL_FROM: "Maple Catering <hello@maple.example>",
  EMAIL_COPY_TO: "inbox@maple.example",
} satisfies Bindings;
const live = { ...testing, EMAIL_TEST_MODE: "off", APP_ENV: "production" } satisfies Bindings;
const notSetUp = { ...testing, EMAIL_FROM: "" };

const people: Record<string, [string, Role, string]> = {
  admin: ["c9590000-0000-4000-8000-000000000001", "admin", "Ada Admin"],
  manager: ["c9590000-0000-4000-8000-000000000002", "sales_manager", "Mona Manager"],
  sam: ["c9590000-0000-4000-8000-000000000003", "salesperson", "Sam Seller"],
  staff: ["c9590000-0000-4000-8000-000000000004", "staff", "Stan Staff"],
};
const as = (who: keyof typeof people) => {
  const [userId, role] = people[who];
  const app = createApp({ withDb, resolveActor: async () => ({ userId, role, employmentType: "full_time" }) });
  return (method: string, path: string, body?: unknown, vars: Bindings = live) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, vars);
};
const read = async (who: keyof typeof people = "admin", vars: Bindings = live) => (await (await as(who)("GET", "/api/automated-emails", undefined, vars)).json()) as AutomatedEmails;
const refusal = async (response: Response | Promise<Response>) => {
  const answer = await response;
  return { status: answer.status, ...((await answer.json()) as { error: { code: string; message: string } }).error };
};
const sourcesOn = (page: AutomatedEmails) => page.inquiryReceived.sources.filter((source) => source.enabled).map((source) => source.key);

const service = vi.fn<typeof fetch>(async () => Response.json({ id: `re_${crypto.randomUUID()}` }));
const sent = () => service.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as { to: string[]; bcc?: string[]; subject: string; text: string });

const tables = sql`truncate table client_emails, email_templates, settings, audit_log, communications, leads, jobs, users cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  invalidateSettings();
  service.mockClear();
  vi.stubGlobal("fetch", service);
  await db.insert(schema.users).values(Object.entries(people).map(([key, [id, role, name]]) =>
    ({ id, email: `${key}@maple.example`, name, role, status: "active" as const, mobile: "(202) 555-0100" })));
  await db.insert(schema.settings).values({ key: "company", value: { name: "Maple Catering" } });
});
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

it("an Admin and a Sales Manager see the page and may change it; other roles get neither", async () => {
  for (const who of ["admin", "manager"]) {
    expect((await as(who)("GET", "/api/automated-emails")).status, who).toBe(200);
    expect((await as(who)("PUT", "/api/automated-emails", { proposalDelivery: { enabled: true } })).status, who).toBe(200);
  }
  for (const who of ["sam", "staff"]) {
    expect((await as(who)("GET", "/api/automated-emails")).status, who).toBe(403);
    expect((await as(who)("PUT", "/api/automated-emails", { proposalDelivery: { enabled: false } })).status, who).toBe(403);
    expect((await as(who)("POST", "/api/automated-emails/inquiry_received/test", {})).status, who).toBe(403);
  }
  expect((await read()).proposalDelivery.enabled).toBe(true);
  expect(service).not.toHaveBeenCalled();
});

it("shows both emails with their templates, and every source with only Website form on", async () => {
  const page = await read();
  expect(page.setup).toEqual({ state: "live", from: "hello@maple.example", copyTo: "inbox@maple.example" });
  expect(page.inquiryReceived).toMatchObject({ enabled: true, template: { name: "We got your inquiry" } });
  expect(page.proposalDelivery).toMatchObject({ enabled: true, template: { name: "Proposal sent" } });
  expect(page.inquiryReceived.sources.map((source) => [source.label, source.enabled])).toEqual([
    ["Website form", true], ["Thumbtack", false], ["Bark", false], ["Eventective", false], ["Perfect Venue", false], ["WeddingPro", false],
  ]);
  // The links lead to the company templates as Email templates lists them.
  const templates = (await (await as("admin")("GET", "/api/email-templates?audience=clients")).json()) as EmailTemplate[];
  expect(templates.find((template) => template.id === page.inquiryReceived.template!.id)).toMatchObject({ name: "We got your inquiry", shared: true, group: "company" });
  expect(templates.find((template) => template.id === page.proposalDelivery.template!.id)).toMatchObject({ name: "Proposal sent", shared: true, group: "company" });
});

it("the status line's state follows how sending is set up", async () => {
  expect((await read("admin", live)).setup.state).toBe("live");
  expect((await read("admin", testing)).setup).toMatchObject({ state: "test", copyTo: "inbox@maple.example" });
  expect((await read("admin", { ...live, APP_ENV: "preview" })).setup.state).toBe("test");
  expect((await read("admin", notSetUp)).setup.state).toBe("not_set_up");
  // Not set up: the switches can still be changed.
  expect((await as("admin")("PUT", "/api/automated-emails", { inquiryReceived: { sources: { bark: true } } }, notSetUp)).status).toBe(200);
  expect(sourcesOn(await read("admin", notSetUp))).toEqual(["website", "bark"]);
});

it("a switch turned off and on is saved, survives a fresh read and is in the audit log with who and when", async () => {
  const put = as("manager");
  const off = (await (await put("PUT", "/api/automated-emails", { inquiryReceived: { sources: { website: false } } })).json()) as AutomatedEmails;
  expect(sourcesOn(off)).toEqual([]);
  invalidateSettings();
  expect(sourcesOn(await read())).toEqual([]);
  await put("PUT", "/api/automated-emails", { inquiryReceived: { sources: { website: true, thumbtack: true } } });
  await put("PUT", "/api/automated-emails", { inquiryReceived: { enabled: false } });
  invalidateSettings();
  const page = await read();
  // Only the switches named change.
  expect(sourcesOn(page)).toEqual(["website", "thumbtack"]);
  expect(page.inquiryReceived.enabled).toBe(false);
  expect(page.proposalDelivery.enabled).toBe(true);
  const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "setting")).orderBy(schema.auditLog.createdAt);
  expect(log).toHaveLength(3);
  expect(log.every((entry) => entry.createdBy === people.manager[0] && entry.createdAt instanceof Date)).toBe(true);
  // Each entry holds only the switches that changed, before and after.
  expect(log.map((entry) => entry.changes)).toEqual([
    { "source.website": { before: true, after: false } },
    { "source.website": { before: false, after: true }, "source.thumbtack": { before: false, after: true } },
    { inquiryReceived: { before: true, after: false } },
  ]);
  // A switch for a source the app does not receive is refused.
  expect((await put("PUT", "/api/automated-emails", { inquiryReceived: { sources: { carrier_pigeon: true } } })).status).toBe(400);
});

it("Send me a test goes to the signed-in person only, marked as a test, and adds nothing to any lead", async () => {
  for (const [kind, subject] of [["inquiry_received", "[TEST] We got your inquiry"], ["proposal_sent", "[TEST] Your proposal for Ortiz wedding"]] as const) {
    service.mockClear();
    const answer = await as("manager")("POST", `/api/automated-emails/${kind}/test`, {});
    expect(answer.status, await answer.clone().text()).toBe(200);
    expect((await answer.json()) as TestEmailSent).toEqual({ to: "manager@maple.example" });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ to: ["manager@maple.example"], subject });
    expect(sent()[0].bcc).toBeUndefined();
    expect(sent()[0].text).toContain("with sample values. No client received it.");
    expect(sent()[0].text).not.toMatch(/\{\{|\}\}/);
  }
  expect(await db.select().from(schema.clientEmails)).toEqual([]);
  expect(await db.select().from(schema.communications)).toEqual([]);
  expect(await db.select().from(schema.jobs)).toEqual([]);
  // Test mode sends it to the same person, not to the shared inbox.
  service.mockClear();
  await as("admin")("POST", "/api/automated-emails/inquiry_received/test", {}, testing);
  expect(sent().map((one) => one.to)).toEqual([["admin@maple.example"]]);
  // Not set up, an unknown email, or a refusal by the service: nothing is claimed.
  expect(await refusal(as("admin")("POST", "/api/automated-emails/inquiry_received/test", {}, notSetUp))).toMatchObject({ status: 409, code: "EMAIL_NOT_SET_UP" });
  expect((await as("admin")("POST", "/api/automated-emails/birthday/test", {})).status).toBe(404);
  service.mockImplementationOnce(async () => Response.json({ message: "Invalid API key" }, { status: 401 }));
  expect(await refusal(as("admin")("POST", "/api/automated-emails/inquiry_received/test", {}))).toMatchObject({ status: 502, code: "EMAIL_FAILED" });
});

it("the two templates are edited like any company template but can't be deleted or made personal", async () => {
  const page = await read();
  const admin = as("admin");
  for (const template of [page.inquiryReceived.template!, page.proposalDelivery.template!]) {
    expect(await refusal(admin("POST", `/api/email-templates/${template.id}/archive`, {}))).toMatchObject({ status: 409, code: "TEMPLATE_IN_USE" });
    const [row] = await db.select().from(schema.emailTemplates).where(eq(schema.emailTemplates.id, template.id));
    const input = { name: row.name, subject: row.subject, body: row.body, audience: row.audience };
    expect(await refusal(admin("PUT", `/api/email-templates/${template.id}`, { ...input, shared: false }))).toMatchObject({ status: 409, code: "TEMPLATE_IN_USE" });
    const saved = await admin("PUT", `/api/email-templates/${template.id}`, { ...input, shared: true, subject: "A new subject" });
    expect(saved.status, await saved.clone().text()).toBe(200);
  }
  expect(await db.select().from(schema.emailTemplates).where(eq(schema.emailTemplates.subject, "A new subject"))).toHaveLength(2);
  // Another company template can still be deleted.
  const other = ((await (await admin("GET", "/api/email-templates?audience=clients")).json()) as EmailTemplate[])
    .find((template) => template.shared && template.name !== "We got your inquiry" && template.name !== "Proposal sent")!;
  expect((await admin("POST", `/api/email-templates/${other.id}/archive`, {})).status).toBe(204);
});
