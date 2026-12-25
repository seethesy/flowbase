// @vitest-environment node
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";
import { numberTaken, squareProvider, type SquareDraft } from "../../worker/payments/square";
import { squareInvoiceChange } from "../../worker/payments/square-webhook";

const env = { SQUARE_ACCESS_TOKEN: "token", SQUARE_LOCATION_ID: "location", SQUARE_WEBHOOK_SIGNATURE_KEY: "key", SQUARE_ENV: "production" };
const paidEvent = (amount: number, type = "invoice.payment_made") => ({
  merchant_id: "merchant", type, event_id: "event-1", created_at: "2026-12-31T23:30:00Z",
  data: { type: "invoice", id: "square-1", object: { invoice: { id: "square-1", payment_requests: [{ uid: "request", total_completed_amount_money: { amount, currency: "USD" } }] } } },
});

describe("the webhook", () => {
  const address = "https://flowbase.example/api/webhooks/square";
  const withDb = vi.fn<RunWithDb>();
  const app = createApp({ withDb: withDb as unknown as RunWithDb });
  const body = JSON.stringify(paidEvent(116000));
  const sign = (text: string, key: string, url = address) => createHmac("sha256", key).update(url + text).digest("base64");
  const post = (signature: string | null, { text = body, url = address, keys = "old-key, new-key" as string | undefined, appUrl = undefined as string | undefined } = {}) =>
    app.request(url, { method: "POST", body: text, headers: signature === null ? {} : { "x-square-hmacsha256-signature": signature } },
      { ASSETS: { fetch }, SQUARE_WEBHOOK_SIGNATURE_KEY: keys, APP_URL: appUrl });
  beforeEach(() => { withDb.mockReset().mockResolvedValue({ receiptId: "r-1", duplicate: false }); });

  it.each([
    ["no signature", null],
    ["a signature by another key", sign(body, "guessed")],
    ["another message's signature", sign(`${body} `, "new-key")],
    ["a signature for another address", sign(body, "new-key", "https://other.example/api/webhooks/square")],
  ])("refuses %s and stores nothing", async (_label, signature) => {
    expect((await post(signature)).status).toBe(401);
    expect(withDb).not.toHaveBeenCalled();
  });
  it("refuses everything while no key is set", async () => {
    expect((await post(sign(body, ""), { keys: "" })).status).toBe(401);
  });
  it.each(["old-key", "new-key"])("accepts a signature by %s", async (key) => {
    expect((await post(sign(body, key))).status).toBe(202);
    expect(withDb).toHaveBeenCalledTimes(1);
  });
  it("accepts one signed for the app's own address when a proxy changed the host", async () => {
    expect((await post(sign(body, "new-key"), { url: "http://internal.example/api/webhooks/square", appUrl: "https://flowbase.example/" })).status).toBe(202);
  });
  it("answers 200 to an event it already has", async () => {
    withDb.mockResolvedValue({ receiptId: "r-1", duplicate: true });
    expect((await post(sign(body, "new-key"))).status).toBe(200);
  });
  it("refuses a signed message without an event id, and has no other sources", async () => {
    const text = JSON.stringify({ type: "invoice.canceled" });
    expect((await post(sign(text, "new-key"), { text })).status).toBe(400);
    expect((await post(null, { url: "https://flowbase.example/api/webhooks/docusign" })).status).toBe(404);
  });
});

describe("what an event means", () => {
  const received = new Date("2027-01-02T00:00:00Z");
  it("reads a payment as the total paid so far", () => {
    expect(squareInvoiceChange(paidEvent(5000), received)).toEqual({ kind: "paid", squareInvoiceId: "square-1", paidCents: 5000, at: new Date("2026-12-31T23:30:00Z") });
    expect(squareInvoiceChange({ ...paidEvent(5000), created_at: undefined }, received)).toMatchObject({ at: received });
  });
  it("reads a cancellation, and leaves other events alone", () => {
    expect(squareInvoiceChange(paidEvent(0, "invoice.canceled"), received)).toEqual({ kind: "canceled", squareInvoiceId: "square-1" });
    for (const type of ["invoice.published", "invoice.updated", "payment.created"]) expect(squareInvoiceChange({ type, event_id: "e" }, received), type).toBeNull();
  });
  it("fails on a payment without an invoice, so it can be looked at", () => {
    expect(() => squareInvoiceChange({ type: "invoice.payment_made", data: {} }, received)).toThrow();
  });
});

// Answers Square's calls by method and path, and keeps what they were asked.
type Asked = { method: string; path: string; body: Record<string, unknown> };
function square(answers: Record<string, unknown | Response>, vars: Partial<typeof env> = env) {
  const calls: Asked[] = [];
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const { host, pathname, search } = new URL(String(url));
    calls.push({ method: init!.method!, path: pathname.replace("/v2", "") + search, body: init!.body ? JSON.parse(String(init!.body)) as Record<string, unknown> : {} });
    expect(host).toBe(vars.SQUARE_ENV === "sandbox" ? "connect.squareupsandbox.com" : "connect.squareup.com");
    expect(new Headers(init!.headers).get("Authorization")).toBe("Bearer token");
    const answer = answers[`${init!.method} ${pathname.replace("/v2", "")}`];
    return answer instanceof Response ? answer.clone() : Response.json(answer);
  }) as typeof fetch;
  return { calls, provider: squareProvider(vars, fetcher)! };
}
const invoice = (status: string, version = 0) => ({ id: "square-1", version, status, payment_requests: [{ uid: "request" }], primary_recipient: { customer_id: "customer-1" }, ...(status !== "DRAFT" && { public_url: "https://square.example/pay/1" }) });
const draft: SquareDraft = {
  key: "invoice-1:0", number: "INV-1231", customerId: "customer-1", title: "Example gala", serviceDate: "2026-12-31", dueOn: "2027-01-07",
  rows: [{ label: "Food", amountCents: 100000 }, { label: "Sales tax", amountCents: 6000 }, { label: "Discount", amountCents: -5000 }, { label: "Payments received", amountCents: -20000 }], totalCents: 81000,
};

describe("the Square client", () => {
  it("is there only with every secret and a known environment", () => {
    expect(squareProvider({})).toBeNull();
    for (const name of Object.keys(env)) expect(squareProvider({ ...env, [name]: "" }), name).toBeNull();
    expect(squareProvider({ ...env, SQUARE_ENV: "staging" })).toBeNull();
    expect(squareProvider(env)).not.toBeNull();
  });
  it("calls the sandbox only when told to", async () => {
    const { provider } = square({ "GET /invoices/square-1": { invoice: invoice("UNPAID") } }, { ...env, SQUARE_ENV: "sandbox" });
    expect(await provider.get("square-1")).toEqual({ id: "square-1", version: 0, status: "UNPAID", url: "https://square.example/pay/1", customerId: "customer-1" });
  });
  it("reuses the customer with the client's email, the one billed before first", async () => {
    const person = { email: "alex@example.com", name: "Alex Example", company: "", knownId: "customer-2" };
    const { calls, provider } = square({ "POST /customers/search": { customers: [{ id: "customer-1" }, { id: "customer-2" }] } });
    expect(await provider.customer(person)).toBe("customer-2");
    expect(await provider.customer({ ...person, knownId: "gone" })).toBe("customer-1");
    expect(calls[0].body).toEqual({ query: { filter: { email_address: { exact: "alex@example.com" } } } });
  });
  it("makes a customer when there is none", async () => {
    const { calls, provider } = square({ "POST /customers/search": {}, "POST /customers": { customer: { id: "customer-3" } } });
    expect(await provider.customer({ email: "alex@example.com", name: "Alex Example", company: "Juniper Example LLC", knownId: null })).toBe("customer-3");
    expect(calls[1].body).toMatchObject({ given_name: "Alex Example", company_name: "Juniper Example LLC", email_address: "alex@example.com", idempotency_key: expect.stringMatching(/^[0-9a-f]{40}$/) });
  });
  it("drafts an invoice that Square emails, for the balance due, with the same keys when tried again", async () => {
    const { calls, provider } = square({ "POST /orders": { order: { id: "order-1", total_money: { amount: 81000 } } }, "POST /invoices": { invoice: invoice("DRAFT") } });
    expect(await provider.createDraft(draft)).toEqual({ id: "square-1", version: 0, status: "DRAFT", url: null, customerId: "customer-1" });
    const [order, made] = calls;
    expect(order.body.order).toEqual({
      location_id: "location", customer_id: "customer-1",
      line_items: [{ name: "Food", quantity: "1", base_price_money: { amount: 100000, currency: "USD" } }, { name: "Sales tax", quantity: "1", base_price_money: { amount: 6000, currency: "USD" } }],
      discounts: [{ name: "Discount", type: "FIXED_AMOUNT", scope: "ORDER", amount_money: { amount: 5000, currency: "USD" } }, { name: "Payments received", type: "FIXED_AMOUNT", scope: "ORDER", amount_money: { amount: 20000, currency: "USD" } }],
    });
    expect(made.body.invoice).toMatchObject({
      order_id: "order-1", primary_recipient: { customer_id: "customer-1" }, delivery_method: "EMAIL", invoice_number: "INV-1231", title: "Example gala",
      payment_requests: [{ request_type: "BALANCE", due_date: "2027-01-07" }], accepted_payment_methods: { card: true, bank_account: false },
    });
    await provider.createDraft(draft);
    expect(calls.slice(2).map((call) => call.body.idempotency_key)).toEqual([order.body.idempotency_key, made.body.idempotency_key]);
    await provider.createDraft({ ...draft, key: "invoice-1:1" });
    expect(calls.at(-1)!.body.idempotency_key).not.toBe(made.body.idempotency_key);
  });
  it("makes no invoice when Square's total isn't the balance due", async () => {
    const { calls, provider } = square({ "POST /orders": { order: { id: "order-1", total_money: { amount: 80999 } } } });
    await expect(provider.createDraft(draft)).rejects.toMatchObject({ code: "TOTAL_MISMATCH" });
    expect(calls).toHaveLength(1);
  });
  it("publishes with a key of its own, and a reminder moves only the due date", async () => {
    const { calls, provider } = square({ "POST /invoices/square-1/publish": { invoice: invoice("UNPAID", 1) }, "GET /invoices/square-1": { invoice: invoice("UNPAID", 4) }, "PUT /invoices/square-1": { invoice: invoice("UNPAID", 5) } });
    const out = await provider.publish({ id: "square-1", version: 0, status: "DRAFT", url: null, customerId: null });
    expect(out).toMatchObject({ status: "UNPAID", url: "https://square.example/pay/1" });
    expect(calls[0].body).toEqual({ version: 0, idempotency_key: expect.stringMatching(/^[0-9a-f]{40}$/) });
    await provider.remind(out, "2027-01-14");
    expect(calls.at(-1)!.body).toEqual({ idempotency_key: expect.any(String), invoice: { version: 4, payment_requests: [{ uid: "request", due_date: "2027-01-14" }] } });
  });
  it.each([
    ["DRAFT", ["DELETE /invoices/square-1?version=3"]],
    ["SCHEDULED", ["POST /invoices/square-1/cancel"]],
    ["UNPAID", ["POST /invoices/square-1/cancel"]],
    ["PARTIALLY_PAID", ["POST /invoices/square-1/cancel"]],
    ["PAID", []],
    ["CANCELED", []],
    ["REFUNDED", []],
  ])("withdraws a %s invoice the way Square allows", async (status, expected) => {
    const { calls, provider } = square({ "DELETE /invoices/square-1": {}, "POST /invoices/square-1/cancel": { invoice: invoice("CANCELED") } });
    await provider.withdraw({ id: "square-1", version: 3, status, url: null, customerId: null });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual(expected);
  });
  it("cancels an unpaid invoice at the version it holds", async () => {
    const { calls, provider } = square({ "POST /invoices/square-1/cancel": { invoice: invoice("CANCELED") } });
    await provider.withdraw({ id: "square-1", version: 3, status: "UNPAID", url: null, customerId: null });
    expect(calls[0].body).toEqual({ version: 3 });
  });
  it("says what Square refused, and knows a number that is taken", async () => {
    const refusal = (field: string) => Response.json({ errors: [{ category: "INVALID_REQUEST_ERROR", code: "BAD_REQUEST", detail: "Not allowed", field }] }, { status: 400 });
    const order = { order: { id: "order-1", total_money: { amount: 81000 } } };
    const taken = await square({ "POST /orders": order, "POST /invoices": refusal("invoice.invoice_number") }).provider.createDraft(draft).catch((error: unknown) => error);
    expect(taken).toMatchObject({ status: 400, code: "BAD_REQUEST", detail: "Not allowed" });
    expect(numberTaken(taken)).toBe(true);
    const other = await square({ "POST /orders": order, "POST /invoices": refusal("invoice.title") }).provider.createDraft(draft).catch((error: unknown) => error);
    expect(numberTaken(other)).toBe(false);
  });
});
