import type { Bindings } from "../bindings";
import { ServiceError } from "../errors";

// Square's REST API over fetch: the calls a card invoice needs. Square emails
// the invoice to the client and takes the card; Flowbase never sees one.

// The API version these calls and their answers were written for.
const API_VERSION = "2026-11-18";
const HOSTS: Record<string, string> = {
  production: "https://connect.squareup.com",
  sandbox: "https://connect.squareupsandbox.com",
};

type Settings = { host: string; token: string; locationId: string };

export type SquareInvoice = { id: string; version: number; status: string; url: string | null; customerId: string | null };
export type SquareDraft = {
  // The same key again answers with the same invoice instead of a second one.
  key: string;
  number: string;
  customerId: string;
  title: string;
  serviceDate: string;
  dueOn: string;
  // What is billed; an amount below $0 is taken off. They add up to totalCents.
  rows: { label: string; amountCents: number }[];
  totalCents: number;
};
export type SquareProvider = {
  // The customer with this email: the one used before when it still has it,
  // else any other, else a new one.
  customer: (person: { email: string; name: string; company: string; knownId: string | null }) => Promise<string>;
  // Makes the invoice without sending it, so its id is stored before the client hears of it.
  createDraft: (draft: SquareDraft) => Promise<SquareInvoice>;
  publish: (invoice: SquareInvoice) => Promise<SquareInvoice>;
  get: (invoiceId: string) => Promise<SquareInvoice>;
  // Moves the due date of an invoice that is out, which emails it again.
  remind: (invoice: SquareInvoice, dueOn: string) => Promise<SquareInvoice>;
  // Withdraws it: a draft is deleted, one the client can still pay is
  // canceled, and any other is left as it is.
  withdraw: (invoice: SquareInvoice) => Promise<void>;
};

// `detail` is Square's own sentence on what is wrong with the request.
export class SquareError extends ServiceError {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  readonly field: string;
  constructor(status: number, code: string, detail = "", field = "") {
    super(`Square answered ${status} ${code}`.trim());
    this.name = "SquareError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.field = field;
  }
}
// Square refused the invoice's number: another invoice there already has it.
export const numberTaken = (error: unknown) =>
  error instanceof SquareError && error.status === 400 && /invoice_number/.test(`${error.field} ${error.detail}`);

// The client can still pay it, and it can still be canceled.
export const isOpenAtSquare = (status: string) => ["SCHEDULED", "UNPAID", "PARTIALLY_PAID"].includes(status);
export const isPaidAtSquare = (status: string) => ["PAID", "PAYMENT_PENDING", "PARTIALLY_REFUNDED", "REFUNDED"].includes(status);

function settingsOf(env: Partial<Bindings>): Settings | null {
  const [token, locationId, signatureKey, name] =
    [env.SQUARE_ACCESS_TOKEN, env.SQUARE_LOCATION_ID, env.SQUARE_WEBHOOK_SIGNATURE_KEY, env.SQUARE_ENV].map((value) => value?.trim() ?? "");
  const host = HOSTS[name.toLowerCase()];
  // Without the webhook's key no payment would ever come back.
  return token && locationId && signatureKey && host ? { host, token, locationId } : null;
}

async function refused(response: Response) {
  const body = await response.json().catch(() => null) as { errors?: { code?: string; detail?: string; field?: string }[] } | null;
  const error = body?.errors?.[0];
  return new SquareError(response.status, String(error?.code ?? "").slice(0, 100), String(error?.detail ?? "").slice(0, 300), String(error?.field ?? ""));
}

// Square takes keys of at most 128 characters for invoices, 45 for customers.
async function keyOf(...parts: unknown[]) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(parts))));
  return Array.from(digest.slice(0, 20), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
const usd = (amount: number) => ({ amount, currency: "USD" });

type RawInvoice = { id: string; version: number; status: string; public_url?: string; payment_requests?: { uid: string }[]; primary_recipient?: { customer_id?: string } };
const invoiceOf = (raw: RawInvoice): SquareInvoice => ({
  id: raw.id, version: raw.version, status: raw.status, url: raw.public_url ?? null, customerId: raw.primary_recipient?.customer_id ?? null,
});

function square(settings: Settings, fetcher: typeof fetch): SquareProvider {
  const call = async <T>(method: string, path: string, body?: object): Promise<T> => {
    const response = await fetcher(`${settings.host}/v2${path}`, {
      method,
      headers: { Authorization: `Bearer ${settings.token}`, "Square-Version": API_VERSION, "Content-Type": "application/json" },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw await refused(response);
    return (await response.json()) as T;
  };
  const at = (invoiceId: string) => `/invoices/${encodeURIComponent(invoiceId)}`;
  return {
    async customer({ email, name, company, knownId }) {
      const { customers = [] } = await call<{ customers?: { id: string }[] }>("POST", "/customers/search",
        { query: { filter: { email_address: { exact: email } } } });
      const found = customers.find((one) => one.id === knownId) ?? customers[0];
      if (found) return found.id;
      const details = { given_name: name.slice(0, 300), ...(company && { company_name: company.slice(0, 500) }), email_address: email };
      const { customer } = await call<{ customer: { id: string } }>("POST", "/customers", { idempotency_key: await keyOf("customer", details), ...details });
      return customer.id;
    },
    async createDraft(draft) {
      const { key, rows, totalCents } = draft;
      const details = {
        location_id: settings.locationId,
        customer_id: draft.customerId,
        line_items: rows.filter((row) => row.amountCents > 0)
          .map((row) => ({ name: row.label.slice(0, 512), quantity: "1", base_price_money: usd(row.amountCents) })),
        discounts: rows.filter((row) => row.amountCents < 0)
          .map((row) => ({ name: row.label.slice(0, 255), type: "FIXED_AMOUNT", scope: "ORDER", amount_money: usd(-row.amountCents) })),
      };
      const { order } = await call<{ order: { id: string; total_money?: { amount?: number } } }>("POST", "/orders",
        { idempotency_key: await keyOf("order", key, details), order: details });
      // Never bill an amount the invoice doesn't show.
      if (order.total_money?.amount !== totalCents) throw new SquareError(409, "TOTAL_MISMATCH", "Square's total isn't the invoice's balance due.");
      const invoice = {
        location_id: settings.locationId,
        order_id: order.id,
        primary_recipient: { customer_id: draft.customerId },
        delivery_method: "EMAIL",
        payment_requests: [{ request_type: "BALANCE", due_date: draft.dueOn, automatic_payment_source: "NONE", tipping_enabled: false }],
        accepted_payment_methods: { card: true, square_gift_card: false, bank_account: false, buy_now_pay_later: false, cash_app_pay: false },
        invoice_number: draft.number,
        title: draft.title.slice(0, 255),
        sale_or_service_date: draft.serviceDate,
      };
      return invoiceOf((await call<{ invoice: RawInvoice }>("POST", "/invoices",
        { idempotency_key: await keyOf("invoice", key, invoice), invoice })).invoice);
    },
    async publish(invoice) {
      return invoiceOf((await call<{ invoice: RawInvoice }>("POST", `${at(invoice.id)}/publish`,
        { idempotency_key: await keyOf("publish", invoice.id, invoice.version), version: invoice.version })).invoice);
    },
    async get(invoiceId) {
      return invoiceOf((await call<{ invoice: RawInvoice }>("GET", at(invoiceId))).invoice);
    },
    async remind(invoice, dueOn) {
      const { invoice: current } = await call<{ invoice: RawInvoice }>("GET", at(invoice.id));
      const change = { version: current.version, payment_requests: [{ uid: current.payment_requests?.[0]?.uid, due_date: dueOn }] };
      return invoiceOf((await call<{ invoice: RawInvoice }>("PUT", at(invoice.id),
        { idempotency_key: await keyOf("remind", invoice.id, change), invoice: change })).invoice);
    },
    async withdraw(invoice) {
      if (invoice.status === "DRAFT") await call("DELETE", `${at(invoice.id)}?version=${invoice.version}`);
      else if (isOpenAtSquare(invoice.status)) await call("POST", `${at(invoice.id)}/cancel`, { version: invoice.version });
    },
  };
}

// Stands in for Square in the browser tests: nothing leaves the machine.
const testInvoice = (id: string, status: string): SquareInvoice =>
  ({ id, version: 1, status, url: status === "DRAFT" ? null : `https://square.example/pay/${id}`, customerId: null });
const testProvider: SquareProvider = {
  customer: async ({ knownId }) => knownId ?? `customer-${crypto.randomUUID()}`,
  createDraft: async () => testInvoice(`invoice-${crypto.randomUUID()}`, "DRAFT"),
  publish: async ({ id }) => testInvoice(id, "UNPAID"),
  get: async (id) => testInvoice(id, "UNPAID"),
  remind: async (invoice) => invoice,
  withdraw: async () => undefined,
};

// Null while Square isn't set up.
export function squareProvider(env: Partial<Bindings>, fetcher: typeof fetch = (input, init) => fetch(input, init)): SquareProvider | null {
  if (env.INVOICE_DELIVERY_ENGINE === "test") return testProvider;
  const settings = settingsOf(env);
  return settings && square(settings, fetcher);
}
