import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { AutomatedEmails } from "../../../shared/client-emails";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { registerIngestProcessing } from "../../../worker/ingest/receipts";
import { JobRegistry, runDueJobs } from "../../../worker/jobs/queue";
import { createLead } from "../../../worker/records/leads/leads";
import { registerClientEmailSending } from "../../../worker/records/sales/client-emails";
import { invalidateSettings } from "../../../worker/records/settings/settings";

// "We got your inquiry": sent once when an inquiry from a switched-on source
// makes a new lead, through the real intake, database and job queue with the
// email service stood in for.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = {
  ASSETS: { fetch },
  INGEST_TOKEN_LEADS: "collector-token",
  INGEST_TOKEN_THUMBTACK: "thumbtack-token-0123456789",
  EMAIL_API_KEY: "re_test",
  EMAIL_FROM: "Maple Catering <hello@maple.example>",
  EMAIL_COPY_TO: "inbox@maple.example",
  EMAIL_TEST_MODE: "off",
  APP_ENV: "production",
} satisfies Bindings;

const adminId = "c9570000-0000-4000-8000-000000000001";
const app = createApp({ withDb, resolveActor: async () => ({ userId: adminId, role: "admin", employmentType: "full_time" }) });
const registry = registerClientEmailSending(registerIngestProcessing(new JobRegistry()));
const post = (path: string, body: unknown, headers: Record<string, string> = {}, vars: Bindings = env) =>
  app.request(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } }, vars);
const runJobs = (vars: Bindings = env) => runDueJobs(db, registry, { env: vars });

const inquiry = JSON.parse(readFileSync("tests/fixtures/website/inquiry.json", "utf8")) as Record<string, unknown>;
const website = (over: Record<string, unknown> = {}, vars: Bindings = env) =>
  post("/api/ingest/website", { ...inquiry, submissionId: crypto.randomUUID(), ...over }, {}, vars);
// A Thumbtack lead that gives the customer's address, arriving now.
const thumbtackLead = JSON.parse(readFileSync("tests/fixtures/thumbtack/lead.json", "utf8")) as { data: Record<string, unknown> & { customer: object } };
const thumbtack = (negotiationID: string, displayName = "Sample Customer") =>
  post("/api/ingest/thumbtack/thumbtack-token-0123456789", {
    ...thumbtackLead,
    data: { ...thumbtackLead.data, negotiationID, createTime: new Date().toISOString(), customer: {
      ...thumbtackLead.data.customer, displayName, phone: `(202) 555-01${negotiationID.slice(-2)}`,
      email: `customer-${negotiationID}@relay.example`,
    } },
  });
const switches = (patch: unknown) => app.request("/api/automated-emails", { method: "PUT", body: JSON.stringify(patch), headers: { "Content-Type": "application/json" } }, env);

const service = vi.fn<typeof fetch>(async () => Response.json({ id: `re_${crypto.randomUUID()}` }));
const sent = () => service.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as { to: string[]; subject: string; text: string });
const emails = () => db.select().from(schema.clientEmails).orderBy(schema.clientEmails.createdAt);

const tables = sql`truncate table client_emails, email_templates, lead_duplicates, lead_status_history, lead_salespeople, leads, events, client_contacts, clients, settings, audit_log, ingest_receipts, jobs, users cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  invalidateSettings();
  service.mockClear();
  vi.stubGlobal("fetch", service);
  await db.insert(schema.users).values({ id: adminId, email: "ada@maple.example", name: "Ada Admin", role: "admin", mobile: "(202) 555-0101", status: "active" });
  await db.insert(schema.settings).values({ key: "company", value: { name: "Maple Catering" } });
});
afterEach(() => { vi.unstubAllGlobals(); });
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

it("a new website inquiry with a valid address gets one email, started automatically", async () => {
  expect((await website()).status).toBe(202);
  await runJobs();
  const [lead] = await db.select().from(schema.leads);
  expect(await emails()).toMatchObject([{
    kind: "inquiry_received", leadId: lead.id, toEmail: "jordan.example@example.test", status: "sent", createdBy: null,
    label: "We got your inquiry", templateName: "We got your inquiry", subject: "We got your inquiry", testMode: false,
  }]);
  expect(sent()).toHaveLength(1);
  expect(sent()[0]).toMatchObject({ to: ["jordan.example@example.test"], subject: "We got your inquiry" });
  expect(sent()[0].text).toBe([
    "Hi Jordan,",
    "Thank you for reaching out to Maple Catering. We got your inquiry about your event (Wedding) on Jun 12, 2027.",
    "A member of our team will be in touch with you shortly. If anything changes in the meantime, just reply to this email.",
    "Best,",
    "Maple Catering",
  ].join("\n\n"));
  // The lead's Emails card shows it as automatic.
  const listed = (await (await app.request(`/api/leads/${lead.id}/emails`, {}, env)).json()) as { startedByName: string | null; status: string }[];
  expect(listed).toMatchObject([{ startedByName: null, status: "sent" }]);
});

it("the same submission delivered twice gets one email", async () => {
  const submissionId = crypto.randomUUID();
  expect((await website({ submissionId })).status).toBe(202);
  expect((await website({ submissionId })).status).toBe(200);
  await runJobs();
  // The receipt's job run again finds the lead and the email already there.
  await db.update(schema.ingestReceipts).set({ processedAt: null });
  await db.update(schema.jobs).set({ status: "pending", runAt: new Date() });
  await runJobs();
  expect(await db.select().from(schema.leads)).toHaveLength(1);
  expect(await emails()).toHaveLength(1);
  expect(service).toHaveBeenCalledTimes(1);
});

it("a second submission matched to the person's open lead gets none, and the lead says why", async () => {
  await website();
  await runJobs();
  await website({ message: "One more question about the menu." });
  await runJobs();
  const leads = await db.select().from(schema.leads).orderBy(schema.leads.createdAt);
  expect(leads).toHaveLength(2);
  expect(service).toHaveBeenCalledTimes(1);
  expect(await emails()).toMatchObject([
    { leadId: leads[0].id, status: "sent" },
    { leadId: leads[1].id, status: "skipped", reason: "Matched to an open lead from the same person" },
  ]);
});

it("a Thumbtack inquiry gets none while its switch is off, and one once it is on, for inquiries after that only", async () => {
  await thumbtack("500000000000000011");
  await runJobs();
  expect(await emails()).toMatchObject([{ status: "skipped", reason: "Emails for Thumbtack inquiries are switched off" }]);
  expect(service).not.toHaveBeenCalled();
  expect((await switches({ inquiryReceived: { sources: { thumbtack: true } } })).status).toBe(200);
  await thumbtack("500000000000000012", "Morgan Sample");
  await runJobs();
  expect(sent().map((one) => one.to)).toEqual([["customer-500000000000000012@relay.example"]]);
  // The earlier inquiry is not emailed after the fact.
  expect((await emails()).map((row) => row.status)).toEqual(["skipped", "sent"]);
});

it("an imported lead and a lead typed in get none", async () => {
  await createLead(db, { name: "Imported Person", email: "imported@example.test", source: "Website", channel: "import" });
  const manual = await post("/api/leads", { name: "Typed Person", email: "typed@example.test", source: "Website" });
  expect(manual.status, await manual.clone().text()).toBe(201);
  await runJobs();
  expect(await db.select().from(schema.leads)).toHaveLength(2);
  expect(await emails()).toEqual([]);
  expect(service).not.toHaveBeenCalled();
});

it("an inquiry with no usable address gets none, and the lead records No email address", async () => {
  await post("/api/ingest/leads", { sourceRecordId: "site-1", site: "website", name: "Riley Example", source: "Website", email: "riley;sam@example.test" },
    { Authorization: "Bearer collector-token" });
  await website({ email: "" });
  await runJobs();
  expect(await db.select().from(schema.leads)).toHaveLength(2);
  expect((await emails()).map((row) => [row.status, row.reason])).toEqual([["skipped", "No email address"], ["skipped", "No email address"]]);
  expect(service).not.toHaveBeenCalled();
});

it("with the master switch off no source gets one", async () => {
  await switches({ inquiryReceived: { enabled: false, sources: { thumbtack: true } } });
  await website();
  await thumbtack("500000000000000021");
  await runJobs();
  expect((await emails()).map((row) => [row.status, row.reason])).toEqual([
    ["skipped", "Inquiry emails are switched off"], ["skipped", "Inquiry emails are switched off"],
  ]);
  expect(service).not.toHaveBeenCalled();
});

it("only Website form starts on; every other source, and one added later, starts off", async () => {
  const read = async () => (await (await app.request("/api/automated-emails", {}, env)).json()) as AutomatedEmails;
  const shipped = await read();
  expect(shipped.inquiryReceived.enabled).toBe(true);
  expect(shipped.inquiryReceived.sources.filter((source) => source.enabled).map((source) => source.label)).toEqual(["Website form"]);
  // Switches saved before a source existed say nothing about it: it is off.
  await db.insert(schema.settings).values({ key: "automated_emails", value: { inquiryReceived: { enabled: true, sources: { website: true } } } });
  expect((await read()).inquiryReceived.sources.filter((source) => source.enabled).map((source) => source.key)).toEqual(["website"]);
  // A lead from a source with no switch at all is never emailed.
  await post("/api/ingest/leads", { sourceRecordId: "new-1", site: "newsite", name: "Casey Example", source: "A New Marketplace", email: "casey@example.test" },
    { Authorization: "Bearer collector-token" });
  await runJobs();
  expect(await emails()).toMatchObject([{ status: "skipped", reason: "Emails for A New Marketplace inquiries are switched off" }]);
  expect(service).not.toHaveBeenCalled();
});

it("a missing event date and type read as plain wording, with no blank or token", async () => {
  await website({ eventDate: "", eventType: "" });
  await runJobs();
  const [{ text }] = sent();
  expect(text).toContain("Hi Jordan,");
  expect(text).toContain("We got your inquiry about your event on the date you have in mind.");
  expect(text).not.toMatch(/\{\{|\}\}|\[[A-Z][a-z ]+\]| {2}| [,.]/);
});

it("nothing is sent while client email is not set up, and the lead says so", async () => {
  const unset = { ...env, EMAIL_COPY_TO: "" };
  await website({}, unset);
  await runJobs(unset);
  expect(await emails()).toMatchObject([{ status: "skipped", reason: "Client email is not set up yet" }]);
  expect(service).not.toHaveBeenCalled();
});

it("an inquiry processed more than a day after it arrived is not acknowledged", async () => {
  await website();
  await db.update(schema.ingestReceipts).set({ createdAt: new Date(Date.now() - 26 * 60 * 60_000) });
  await runJobs();
  expect(await emails()).toMatchObject([{ status: "skipped", reason: "The inquiry was more than a day old when it was processed" }]);
  expect(service).not.toHaveBeenCalled();
});

it("the template's own wording is what goes out once the company changes it", async () => {
  await (await app.request("/api/email-templates?audience=clients", {}, env)).json();
  const body = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Thanks {{client_first_name}}! {{salesperson_name}} will call you about {{venue}}." }] }] };
  await db.update(schema.emailTemplates).set({ subject: "Thanks from {{company_name}}", body }).where(eq(schema.emailTemplates.seedKey, "inquiry-received"));
  await website({ location: "" });
  await runJobs();
  expect(sent()[0]).toMatchObject({ subject: "Thanks from Maple Catering", text: "Thanks Jordan! A member of our team will call you about your venue." });
});
