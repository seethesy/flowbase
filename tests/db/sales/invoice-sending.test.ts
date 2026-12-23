import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import postgres from "postgres";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Role } from "../../../shared/access";
import type { HistoryEntry } from "../../../shared/audit";
import { baseInvoiceContent } from "../../../shared/document-template";
import type { InvoiceSendPreview } from "../../../shared/invoice-email";
import type { Invoice } from "../../../shared/invoices";
import { addLocalDays, businessToday } from "../../../shared/time";
import { createApp } from "../../../worker/app";
import type { Bindings } from "../../../worker/bindings";
import * as schema from "../../../worker/db/schema";
import type { RunWithDb } from "../../../worker/hono";
import { registerIngestProcessing } from "../../../worker/ingest/receipts";
import { JobRegistry, runDueJobs } from "../../../worker/jobs/queue";
import { registerInvoiceDocuments } from "../../../worker/records/sales/invoice-documents";
import { registerSquareInvoices } from "../../../worker/records/sales/square-invoices";
import { purgeRows } from "../../../worker/records/settings/purge";
import { getSettings, updateSetting } from "../../../worker/records/settings/settings";
import { actorFor } from "../../../shared/access";

// Sending invoices through the real API and database, with Gmail and Square
// stood in for at the network, and what Square's webhook does to an invoice.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const files = new Map<string, ArrayBuffer>();
const env = {
  ASSETS: { fetch },
  APP_URL: "https://flowbase.example",
  GMAIL_CLIENT_ID: "client", GMAIL_CLIENT_SECRET: "secret", GMAIL_REFRESH_TOKEN: "refresh", GMAIL_SENDER: "office@example.com",
  SQUARE_ACCESS_TOKEN: "token", SQUARE_LOCATION_ID: "location", SQUARE_WEBHOOK_SIGNATURE_KEY: "square-key", SQUARE_ENV: "production",
  FILES: {
    head: async (key: string) => (files.has(key) ? { size: files.get(key)!.byteLength } : null),
    get: async (key: string) => (files.has(key) ? { arrayBuffer: async () => files.get(key)! } : null),
    put: async (key: string, value: ArrayBuffer) => { files.set(key, value); },
    delete: async (keys: string | string[]) => { for (const key of [keys].flat()) files.delete(key); },
  },
} satisfies Bindings;

const people = { admin: "d5440000-0000-4000-8000-000000000001", sam: "d5440000-0000-4000-8000-000000000002", rae: "d5440000-0000-4000-8000-000000000003" };
const signedInAs = (userId: string, role: Role, vars: Bindings = env) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId, role, employmentType: "full_time" }) });
  const call = async (method: string, path: string, body?: unknown) =>
    app.request(path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, vars);
  const send = async <T>(method: string, path: string, body?: unknown) => {
    const response = await call(method, path, body);
    expect(response.ok, await response.clone().text()).toBe(true);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs(people.admin, "admin");
const sam = signedInAs(people.sam, "salesperson");
const rae = signedInAs(people.rae, "salesperson");

// Gmail and Square as they answer over the network.
type SquareState = { id: string; version: number; status: string; number: string; amount: number; customerId: string; order: Record<string, unknown>; request: Record<string, unknown> };
const outside = {
  mails: [] as string[],
  gmail: null as (() => Response) | null,
  invoices: new Map<string, SquareState>(),
  orders: new Map<string, { amount: number; body: Record<string, unknown> }>(),
  customers: new Map<string, string>(),
  calls: [] as string[],
  // Answers one call instead of Square; undefined lets it through.
  square: null as ((call: string) => Response | undefined) | null,
};
const refusal = (status: number, code: string, field = "") => Response.json({ errors: [{ code, detail: `${code} here`, field }] }, { status });
const answerOf = (one: SquareState) => Response.json({ invoice: {
  id: one.id, version: one.version, status: one.status, payment_requests: [{ uid: "request" }], primary_recipient: { customer_id: one.customerId },
  ...(one.status !== "DRAFT" && { public_url: `https://square.example/pay/${one.id}` }),
} });
type Money = { amount: number };
async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { host, pathname } = new URL(String(input));
  if (host === "oauth2.googleapis.com") return Response.json({ access_token: "access", expires_in: 3600 });
  if (host === "gmail.googleapis.com") {
    if (outside.gmail) return outside.gmail();
    outside.mails.push(Buffer.from((JSON.parse(String(init!.body)) as { raw: string }).raw, "base64url").toString("latin1"));
    return Response.json({ id: `message-${outside.mails.length}` });
  }
  if (host !== "connect.squareup.com") throw new Error(`No call to ${host} was expected.`);
  const path = pathname.replace("/v2", "");
  const call = `${init!.method} ${path.replace(/square-\d+/, ":id")}`;
  outside.calls.push(call);
  const instead = outside.square?.(call);
  if (instead) return instead;
  const body = (init!.body ? JSON.parse(String(init!.body)) : {}) as unknown;
  if (path === "/customers/search") {
    const id = outside.customers.get((body as { query: { filter: { email_address: { exact: string } } } }).query.filter.email_address.exact);
    return Response.json(id ? { customers: [{ id }] } : {});
  }
  if (path === "/customers") {
    const id = `customer-${outside.customers.size + 1}`;
    outside.customers.set((body as { email_address: string }).email_address, id);
    return Response.json({ customer: { id } });
  }
  if (path === "/orders") {
    const order = (body as { order: { line_items: { base_price_money: Money }[]; discounts: { amount_money: Money }[] } }).order;
    const amount = order.line_items.reduce((sum, one) => sum + one.base_price_money.amount, 0) - order.discounts.reduce((sum, one) => sum + one.amount_money.amount, 0);
    const id = `order-${outside.orders.size + 1}`;
    outside.orders.set(id, { amount, body: order });
    return Response.json({ order: { id, total_money: { amount } } });
  }
  if (path === "/invoices") {
    const made = (body as { invoice: { order_id: string; invoice_number: string; primary_recipient: { customer_id: string } } }).invoice;
    if ([...outside.invoices.values()].some((one) => one.number === made.invoice_number)) return refusal(400, "BAD_REQUEST", "invoice.invoice_number");
    const order = outside.orders.get(made.order_id)!;
    const one: SquareState = { id: `square-${outside.invoices.size + 1}`, version: 0, status: "DRAFT", number: made.invoice_number, amount: order.amount, customerId: made.primary_recipient.customer_id, order: order.body, request: made };
    outside.invoices.set(one.id, one);
    return answerOf(one);
  }
  const one = outside.invoices.get(path.split("/")[2])!;
  if (init!.method === "GET") return answerOf(one);
  one.version += 1;
  if (path.endsWith("/publish")) one.status = "UNPAID";
  else if (path.endsWith("/cancel")) one.status = "CANCELED";
  else if (init!.method === "DELETE") one.status = "DELETED";
  return answerOf(one);
}

const tables = sql`truncate table square_invoices, invoices, payments, events, leads, client_contacts, clients, users, settings, audit_log, ingest_receipts, jobs, attachments cascade`;
beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
beforeEach(async () => {
  await db.execute(tables);
  files.clear();
  Object.assign(outside, { mails: [], gmail: null, invoices: new Map(), orders: new Map(), customers: new Map(), calls: [], square: null });
  vi.stubGlobal("fetch", network);
  await db.insert(schema.users).values([
    { id: people.admin, email: "admin@example.com", name: "Ada Admin", role: "admin", mobile: "2025550100", status: "active" },
    { id: people.sam, email: "sam@example.com", name: "Sam Seller", role: "salesperson", mobile: "2025550101", status: "active" },
    { id: people.rae, email: "rae@example.com", name: "Rae Seller", role: "salesperson", mobile: "2025550102", status: "active" },
  ]);
});
afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const content = {
  lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 100000 }, { id: "bar", section: "Drinks", description: "Full bar", amountCents: 20000 }],
  adjustments: [{ label: "Service charge", amountCents: 10000, type: "fee" as const }, { label: "Discount", amountCents: -15000, type: "discount" as const }, { label: "Sales tax", amountCents: 6000, type: "tax" as const }],
  paymentText: "Zelle to pay@example.com",
};
const total = 121000;
// An event of Sam's with its client and a Pending invoice.
async function newInvoice(method: "zelle" | "card", { contacts = [{ name: "Alex Example", role: "primary_poc" as const, email: "alex@example.com" }] as { name: string; role: "primary_poc" | "billing"; email: string }[], deposit = 0 } = {}) {
  const [person] = await db.insert(schema.clients).values({ name: "Juniper Example", kind: "organization" }).returning();
  if (contacts.length) await db.insert(schema.clientContacts).values(contacts.map((one, sortOrder) => ({ ...one, clientId: person.id, sortOrder })));
  const [event] = await db.insert(schema.events).values({ title: "Example gala", startsAt: new Date("2026-12-31T18:00:00Z"), status: "finished", clientId: person.id, assignedSalespersonId: people.sam }).returning();
  const [row] = await db.insert(schema.invoices).values({
    eventId: event.id, number: "INV-1231", amountTotal: total, balanceDue: total - deposit, method, documentId: crypto.randomUUID(), content,
    template: baseInvoiceContent(), company: { name: "Example Catering", address: "", logo: null }, eventTitle: "Example gala", eventDate: "2026-12-31", clientName: "Juniper Example", recipient: "older@example.com",
  }).returning();
  if (deposit) await db.insert(schema.payments).values({ eventId: event.id, method: "zelle", amountCents: deposit, receivedOn: "2026-12-01" });
  return { id: row.id, eventId: event.id, clientId: person.id };
}
type Made = Awaited<ReturnType<typeof newInvoice>>;
const preview = (made: Made, as = admin) => as.send<InvoiceSendPreview>("GET", `/api/invoices/${made.id}/send`);
async function send(made: Made, { as = admin, email = {} as Partial<{ to: string[]; subject: string; body: string }> } = {}) {
  const shown = await preview(made);
  return as.call("POST", `/api/invoices/${made.id}/send`, {
    updatedAt: shown.updatedAt, ...(shown.delivery === "email" && { email: { to: [shown.to], subject: shown.subject, body: shown.body, ...email } }),
  });
}
async function sent(made: Made) {
  const response = await send(made);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as Invoice;
}
const read = (made: Made) => admin.send<Invoice>("GET", `/api/invoices/${made.id}`);
const errorOf = async (response: Response) => ((await response.json()) as { error: { code: string; message: string } }).error;
const history = async (made: Made) => (await admin.send<HistoryEntry[]>("GET", `/api/invoices/${made.id}/history`)).map((entry) => entry.changes.delivery?.after);
const pay = (made: Made, amountCents: number) =>
  admin.send("POST", `/api/events/${made.eventId}/payments`, { method: "check", amountCents, receivedOn: "2027-01-02", reference: "", note: "" });
const paymentsOf = (made: Made) => db.select().from(schema.payments).where(and(eq(schema.payments.eventId, made.eventId), isNull(schema.payments.archivedAt)));
async function runJobs() {
  const registry = registerIngestProcessing(new JobRegistry());
  registerInvoiceDocuments(registry);
  registerSquareInvoices(registry);
  registry.register("event:payment.recorded", async () => undefined);
  await runDueJobs(db, registry, { maxAttempts: 1, batchSize: 200, env });
  expect(await db.select({ type: schema.jobs.type, error: schema.jobs.lastError }).from(schema.jobs).where(eq(schema.jobs.status, "failed"))).toEqual([]);
}
let events = 0;
async function webhook(type: string, squareInvoiceId: string, paid = 0, { eventId = `event-${(events += 1)}`, key = "square-key" } = {}) {
  const body = JSON.stringify({ merchant_id: "m", type, event_id: eventId, created_at: "2027-01-03T15:00:00Z", data: { type: "invoice", id: squareInvoiceId,
    object: { invoice: { id: squareInvoiceId, payment_requests: [{ uid: "request", total_completed_amount_money: { amount: paid, currency: "USD" } }] } } } });
  const address = "https://flowbase.example/api/webhooks/square";
  const response = await createApp({ withDb }).request(address, { method: "POST", body,
    headers: { "x-square-hmacsha256-signature": createHmac("sha256", key).update(address + body).digest("base64") } }, env);
  await runJobs();
  return response.status;
}

describe("an emailed invoice", () => {
  it("goes to the billing contact with its PDF, copies the salesperson and the company, and is logged", async () => {
    const actor = actorFor(people.admin, "admin");
    const { company } = await getSettings(db);
    await updateSetting(db, actor, "company", { ...company, invoiceEmail: { subject: "{number}: {event}", body: "Hi {client},\n\n{balance_due} of {total} is due.", cc: "copies@example.com" } });
    const made = await newInvoice("zelle", { deposit: 21000, contacts: [{ name: "Alex Example", role: "primary_poc", email: "alex@example.com" }, { name: "Bill Example", role: "billing", email: "billing@example.com" }] });
    const shown = await preview(made, sam);
    expect(shown).toMatchObject({ delivery: "email", refusal: null, to: "billing@example.com", cc: ["sam@example.com", "copies@example.com"], subject: "INV-1231: Example gala",
      body: "Hi Juniper Example,\n\n$1,000.00 of $1,210.00 is due.", amountCents: 100000 });
    const response = await send(made, { as: sam, email: { to: ["billing@example.com", "alex@example.com"] } });
    const invoice = (await response.json()) as Invoice;
    expect(invoice).toMatchObject({ status: "sent", balanceDue: 100000 });
    expect(invoice.sentAt).not.toBeNull();
    // What only sending needs stays on the server.
    for (const key of ["gmailMessageId", "sendingAt", "squareSends"]) expect(invoice).not.toHaveProperty(key);
    const [mail] = outside.mails;
    expect(mail).toContain('From: "Example Catering" <office@example.com>\r\nTo: billing@example.com, alex@example.com\r\nCc: sam@example.com, copies@example.com\r\nSubject: INV-1231: Example gala\r\n');
    expect(mail).toContain('filename="INV-1231.pdf"');
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(Buffer.from(mail.split('filename="INV-1231.pdf"')[1].split("--flowbase")[0], "base64")) }).promise;
    const text = (await (await pdf.getPage(1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ");
    expect(text).toContain("$1,000.00");
    expect(text).not.toContain("View online");
    const [row] = await db.select().from(schema.invoices);
    expect(row).toMatchObject({ gmailMessageId: "message-1", sendingAt: null, squareInvoiceId: null });
    expect((await history(made))[0]).toEqual({ kind: "email", to: ["billing@example.com", "alex@example.com"], cc: ["sam@example.com", "copies@example.com"] });
    const activity = await admin.send<HistoryEntry[]>("GET", `/api/events/${made.eventId}/history`);
    expect(activity[0].changes.invoiceSent.after).toBe("INV-1231 emailed to billing@example.com, alex@example.com");
  });
  it("attaches the stored PDF when it is of the current data", async () => {
    const made = await newInvoice("zelle");
    await pay(made, 1000);
    await runJobs();
    const [key] = [...files.keys()];
    files.set(key, new TextEncoder().encode("%PDF-stored").buffer);
    await sent(made);
    expect(outside.mails[0]).toContain(Buffer.from("%PDF-stored").toString("base64"));
  });
  it("stays Pending and says why when Gmail refuses, and can be sent again", async () => {
    const made = await newInvoice("zelle");
    outside.gmail = () => Response.json({ error: { message: "Daily limit exceeded" } }, { status: 429 });
    const response = await send(made);
    expect(response.status).toBe(502);
    expect(await errorOf(response)).toMatchObject({ code: "SEND_FAILED", message: "The invoice wasn't sent. Gmail answered 429: Daily limit exceeded" });
    expect(await read(made)).toMatchObject({ status: "pending", sentAt: null });
    expect(await history(made)).toEqual([]);
    outside.gmail = null;
    expect(await sent(made)).toMatchObject({ status: "sent" });
    // Resend sends it once more; the first press never repeats by itself.
    expect(outside.mails).toHaveLength(1);
    await sent(made);
    expect(outside.mails).toHaveLength(2);
  });
  it("warns that it may have gone out when Gmail never answers", async () => {
    const made = await newInvoice("zelle");
    outside.gmail = () => { throw new TypeError("fetch failed"); };
    expect((await errorOf(await send(made))).message).toContain("Look in the account's Sent folder");
    expect(await read(made)).toMatchObject({ status: "pending" });
  });
  it("falls back to the primary contact, then to the invoice's own address", async () => {
    expect((await preview(await newInvoice("zelle"))).to).toBe("alex@example.com");
    await db.execute(sql`truncate table invoices, events, client_contacts, clients cascade`);
    expect((await preview(await newInvoice("zelle", { contacts: [] }))).to).toBe("older@example.com");
  });
  it("becomes Paid by a payment and Sent again when the payment is taken back", async () => {
    const made = await newInvoice("zelle");
    await sent(made);
    await pay(made, total);
    expect(await read(made)).toMatchObject({ status: "paid" });
    const [payment] = await paymentsOf(made);
    await admin.send("POST", `/api/events/${made.eventId}/payments/${payment.id}/archive`, {});
    expect(await read(made)).toMatchObject({ status: "sent", balanceDue: total });
  });
});

describe("what stops a send", () => {
  it("refuses a paid invoice, one without lines, an old version and one being sent", async () => {
    const made = await newInvoice("zelle");
    const post = async (updatedAt: string) => admin.call("POST", `/api/invoices/${made.id}/send`, { updatedAt, email: { to: ["alex@example.com"], subject: "S", body: "B" } });
    expect((await errorOf(await post("2026-01-01T00:00:00.000Z"))).code).toBe("STALE");
    await db.update(schema.invoices).set({ sendingAt: new Date() });
    expect((await errorOf(await post((await read(made)).updatedAt))).code).toBe("SENDING");
    const current = await read(made);
    expect((await admin.call("PUT", `/api/invoices/${made.id}`, { content: current.content, updatedAt: current.updatedAt })).status).toBe(409);
    // A send that was cut off lets go after a while.
    await db.update(schema.invoices).set({ sendingAt: new Date(Date.now() - 10 * 60_000), needsLines: true });
    expect((await errorOf(await post((await read(made)).updatedAt))).message).toBe("Add the invoice's lines first.");
    await db.update(schema.invoices).set({ needsLines: false });
    await pay(made, total);
    expect((await preview(made)).refusal).toBe("Nothing is owed on this invoice.");
    expect((await post((await read(made)).updatedAt)).status).toBe(409);
    expect(outside.mails).toEqual([]);
  });
  it("needs the payments permission and the event's own salesperson", async () => {
    const made = await newInvoice("zelle");
    expect((await signedInAs(people.rae, "part_time_staff").call("GET", `/api/invoices/${made.id}/send`)).status).toBe(403);
    expect([403, 404]).toContain((await rae.call("GET", `/api/invoices/${made.id}/send`)).status);
    expect([403, 404]).toContain((await send(made, { as: rae })).status);
    expect(outside.mails).toEqual([]);
  });
  it.each(["zelle", "card"] as const)("says a %s invoice can't go out where nothing is set up", async (method) => {
    const made = await newInvoice(method);
    const bare = signedInAs(people.admin, "admin", { ASSETS: { fetch } });
    const shown = await bare.send<InvoiceSendPreview>("GET", `/api/invoices/${made.id}/send`);
    expect(shown.refusal).toContain("isn't set up");
    const response = await bare.call("POST", `/api/invoices/${made.id}/send`, { updatedAt: shown.updatedAt, email: { to: ["alex@example.com"], subject: "S", body: "B" } });
    expect(response.status).toBe(503);
  });
});

describe("a card invoice", () => {
  const only = () => [...outside.invoices.values()];
  it("is billed by Square for the balance due, and its PDF links to Square's page", async () => {
    const made = await newInvoice("card", { deposit: 21000 });
    expect(await preview(made)).toMatchObject({ delivery: "square", refusal: null, to: "alex@example.com", cc: [], amountCents: 100000, dueOn: addLocalDays(businessToday(), 7) });
    expect(await sent(made)).toMatchObject({ status: "sent", squareInvoiceUrl: "https://square.example/pay/square-1" });
    const [one] = only();
    expect(one).toMatchObject({ status: "UNPAID", number: "INV-1231", amount: 100000, customerId: "customer-1" });
    expect(one.order).toMatchObject({
      line_items: [{ name: "Food" }, { name: "Beverages" }, { name: "Service charge" }, { name: "Sales tax" }],
      discounts: [{ name: "Discount", amount_money: { amount: 15000 } }, { name: "Payments received", amount_money: { amount: 21000 } }],
    });
    expect((await db.select().from(schema.clients))[0].squareCustomerId).toBe("customer-1");
    expect(await db.select().from(schema.squareInvoices)).toMatchObject([{ squareInvoiceId: "square-1", amountCents: 100000, paidCents: 0, canceledAt: null }]);
    expect((await history(made))[0]).toEqual({ kind: "square", to: ["alex@example.com"] });
    expect(outside.mails).toEqual([]);
    await runJobs();
    const page = await (await pdfjs.getDocument({ data: new Uint8Array([...files.values()].at(-1)!.slice(0)) }).promise).getPage(1);
    expect((await page.getAnnotations()).map((link: { url?: string }) => link.url)).toEqual(["https://square.example/pay/square-1"]);
  });
  it("is Paid by Square's webhook, once however often the event arrives", async () => {
    const made = await newInvoice("card");
    await sent(made);
    expect(await webhook("invoice.payment_made", "square-1", total, { key: "guessed" })).toBe(401);
    expect(await read(made)).toMatchObject({ status: "sent", paidToDate: 0 });
    expect(await webhook("invoice.payment_made", "square-1", 50000, { eventId: "first" })).toBe(202);
    expect(await read(made)).toMatchObject({ status: "sent", paidToDate: 50000 });
    expect(await webhook("invoice.payment_made", "square-1", total)).toBe(202);
    // The same event again, and an older total under a new id.
    expect(await webhook("invoice.payment_made", "square-1", 50000, { eventId: "first" })).toBe(200);
    expect(await webhook("invoice.payment_made", "square-1", 50000)).toBe(202);
    expect(await read(made)).toMatchObject({ status: "paid", balanceDue: 0, paidToDate: total });
    expect((await paymentsOf(made)).map((payment) => [payment.method, payment.amountCents, payment.receivedOn, payment.reference]).sort())
      .toEqual([["card", 50000, "2027-01-03", "INV-1231"], ["card", total - 50000, "2027-01-03", "INV-1231"]].sort());
    expect(outside.calls).not.toContain("POST /invoices/:id/cancel");
  });
  it("ignores invoices Flowbase didn't make", async () => {
    const made = await newInvoice("card");
    expect(await webhook("invoice.payment_made", "someone-elses", 5000)).toBe(202);
    expect(await webhook("invoice.canceled", "someone-elses")).toBe(202);
    expect(await read(made)).toMatchObject({ status: "pending", paidToDate: 0 });
  });
  it("is canceled in Square when it is marked paid by hand", async () => {
    const made = await newInvoice("card");
    await sent(made);
    await pay(made, total);
    expect(await read(made)).toMatchObject({ status: "paid", squareInvoiceUrl: null });
    await runJobs();
    expect(only()[0].status).toBe("CANCELED");
    expect((await history(made))[0]).toEqual({ kind: "square_withdrawn" });
    // Square's own message about it changes nothing.
    await webhook("invoice.canceled", "square-1");
    expect(await read(made)).toMatchObject({ status: "paid" });
    // Taken back, what is owed has to be sent again.
    const [payment] = await paymentsOf(made);
    await admin.send("POST", `/api/events/${made.eventId}/payments/${payment.id}/archive`, {});
    expect(await read(made)).toMatchObject({ status: "pending", sentAt: null });
  });
  it("waits to be sent again for the rest after a part payment by hand", async () => {
    const made = await newInvoice("card");
    await sent(made);
    await pay(made, 21000);
    expect(await read(made)).toMatchObject({ status: "pending", balanceDue: 100000, squareInvoiceUrl: null });
    await runJobs();
    expect(await sent(made)).toMatchObject({ status: "sent" });
    expect(only().map((one) => [one.number, one.status, one.amount])).toEqual([["INV-1231", "CANCELED", total], ["INV-1231-R1", "UNPAID", 100000]]);
  });
  it("records a payment made on Square just as the invoice was marked paid by hand", async () => {
    const made = await newInvoice("card");
    await sent(made);
    await pay(made, total);
    only()[0].status = "PAID";
    await webhook("invoice.payment_made", "square-1", total);
    expect(only()[0].status).toBe("PAID");
    expect(await read(made)).toMatchObject({ status: "paid", paidToDate: total * 2 });
  });
  it("is Pending again, with a line in its History, when it is canceled in Square", async () => {
    const made = await newInvoice("card");
    await sent(made);
    await webhook("invoice.canceled", "square-1");
    expect(await read(made)).toMatchObject({ status: "pending", sentAt: null, squareInvoiceUrl: null });
    expect((await history(made))[0]).toEqual({ kind: "square_canceled" });
  });
  it("has Square email it again on Resend, or replaces one Square won't change", async () => {
    const made = await newInvoice("card");
    await sent(made);
    await sent(made);
    expect(outside.calls.filter((call) => call === "PUT /invoices/:id")).toHaveLength(1);
    expect(only()).toHaveLength(1);
    outside.square = (call) => (call === "PUT /invoices/:id" ? refusal(400, "BAD_REQUEST") : undefined);
    expect(await sent(made)).toMatchObject({ status: "sent", squareInvoiceUrl: "https://square.example/pay/square-2" });
    expect(only().map((one) => one.status)).toEqual(["CANCELED", "UNPAID"]);
    only()[1].status = "PAID";
    expect((await errorOf(await send(made))).message).toContain("just paid this invoice in Square");
  });
  it("goes to a new address through a new Square invoice", async () => {
    const made = await newInvoice("card");
    await sent(made);
    await db.update(schema.clientContacts).set({ email: "new@example.com" });
    await sent(made);
    expect(only().map((one) => [one.status, one.customerId])).toEqual([["CANCELED", "customer-1"], ["UNPAID", "customer-2"]]);
  });
  it("stays Pending and says why when Square refuses, and a draft left behind is never sent", async () => {
    const made = await newInvoice("card");
    outside.square = (call) => (call.endsWith("/publish") ? refusal(403, "FORBIDDEN") : undefined);
    const response = await send(made);
    expect(response.status).toBe(502);
    expect((await errorOf(response)).message).toBe("The invoice wasn't sent. Square answered 403: FORBIDDEN here");
    expect(await read(made)).toMatchObject({ status: "pending", sentAt: null });
    expect((await read(made)).squareInvoiceUrl).toBeNull();
    outside.square = null;
    await sent(made);
    expect(only().map((one) => one.status)).toEqual(["DELETED", "UNPAID"]);
  });
  it("bills once when Square sent the invoice but its answer was lost", async () => {
    const made = await newInvoice("card");
    outside.square = (call) => {
      if (!call.endsWith("/publish")) return undefined;
      outside.invoices.get("square-1")!.status = "UNPAID";
      throw new TypeError("fetch failed");
    };
    expect((await errorOf(await send(made))).message).toContain("Square didn't answer");
    outside.square = null;
    expect(await sent(made)).toMatchObject({ status: "sent", squareInvoiceUrl: "https://square.example/pay/square-1" });
    expect(only()).toHaveLength(1);
    expect(outside.calls).not.toContain("PUT /invoices/:id");
  });
  it("takes the next number when Square already has one", async () => {
    const made = await newInvoice("card");
    outside.invoices.set("square-1", { id: "square-1", version: 1, status: "PAID", number: "INV-1231", amount: 5, customerId: "x", order: {}, request: {} });
    await sent(made);
    expect(only()[1].number).toBe("INV-1231-R1");
  });
  it("withdraws the invoice when a payment by hand lands during the send", async () => {
    const made = await newInvoice("card");
    // The event's lock is free between Square's calls.
    let paid: Promise<unknown> | null = null;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/publish")) await (paid = pay(made, 21000));
      return network(input, init);
    });
    const response = await send(made);
    expect(paid).not.toBeNull();
    expect((await errorOf(response)).code).toBe("STALE");
    expect(await read(made)).toMatchObject({ status: "pending", balanceDue: 100000 });
    await runJobs();
    expect(only()[0].status).toBe("CANCELED");
  });
  it("needs an email address", async () => {
    const made = await newInvoice("card", { contacts: [] });
    await db.update(schema.invoices).set({ recipient: "" });
    expect((await preview(made)).refusal).toBe("The client has no email. Add one first.");
    expect((await send(made)).status).toBe(409);
    expect(only()).toEqual([]);
  });
  it("leaves nothing behind when its event is deleted for good", async () => {
    const made = await newInvoice("card");
    await sent(made);
    await db.transaction((tx) => purgeRows(tx, "events", made.eventId));
    expect(await db.select().from(schema.squareInvoices).orderBy(desc(schema.squareInvoices.createdAt))).toEqual([]);
  });
});
