import { purgeRows } from "../../../worker/records/settings/purge";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, sql } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { actorFor } from "../../../shared/access";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { defaultPublishedTemplate } from "../../../worker/records/settings/document-templates";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { ensureEventInvoice, editInvoice, getInvoice, invoiceStatement, listInvoices, listInvoicesPage, unpaidInvoices } from "../../../worker/records/sales/invoices";
import { updateSetting, getSettings } from "../../../worker/records/settings/settings";
import { statementRows } from "../../../shared/invoice-model";
import { overrideEventStatus } from "../../../worker/records/events/events";
import { recordPayment, archivePayment } from "../../../worker/records/sales/payments";
import { invoicePdfKey, registerInvoiceDocuments } from "../../../worker/records/sales/invoice-documents";
import { JobRegistry } from "../../../worker/jobs/queue";
import type { Bindings } from "../../../worker/bindings";
import { leadOfEvent } from "../lead-of-event";
import { countingDb } from "../counting-db";
import { baseInvoiceContent } from "../../../shared/document-template";
import { LIST_PAGE } from "../../../shared/list-pages";
import { createApp } from "../../../worker/app";
import { eventNumber, expectPortions, latestFirst, manyEvents } from "./portions";

const client = postgres(process.env.DATABASE_URL!, { max: 1 });
const db = drizzle(client, { schema });
const actor = actorFor("b5400000-0000-4000-8000-000000000001", "admin");
beforeAll(() => migrate(db, { migrationsFolder: "drizzle" }));
beforeEach(async () => {
  await db.execute(sql`truncate events, users, document_templates, settings, jobs, attachments cascade`);
  await db.insert(schema.users).values({ id: actor.userId, email: "invoice-admin@example.com", name: "Invoice Admin", role: "admin", mobile: "2025550100", status: "active" });
});
afterAll(async () => { await db.execute(sql`truncate events, users, document_templates, settings, jobs, attachments cascade`); await client.end(); });
// The first page of every event's invoices.
const listed = async (as = actor, on: Parameters<typeof listInvoicesPage>[0] = db) => (await listInvoicesPage(on, as)).rows;
async function event(structured = true) {
  const [row] = await db.insert(schema.events).values({ title: "Example gala", startsAt: new Date("2026-12-31T18:00:00Z"), status: "preparation", contactName: "Alex Example", contactEmail: "alex@example.com", paymentMethod: "zelle", guestCount: 10 }).returning();
  const [proposal] = await db.insert(schema.proposals).values({ leadId: await leadOfEvent(db, row.id), title: "Example quote", active: true }).returning();
  const template = await defaultPublishedTemplate(db, "proposal");
  const document = structured ? structuredDocumentSchema.parse({ templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number, values: { guestCount: "10" }, catering: { perGuestCents: 10000, menuItems: [{ id: "menu", name: "Garden salad" }] }, adjustments: [{ id: "fee", label: "Service charge", type: "fee", mode: "percent", amount: 10, appliesTo: "all" }] }) : null;
  const [version] = await db.insert(schema.proposalVersions).values({ proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(), docx: { key: "synthetic.docx", fileName: "synthetic.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 }, document }).returning();
  await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
  return row;
}
it("creates when the event finishes, with proposal totals and deposit, and queues a PDF", async () => {
  const row = await event();
  await recordPayment(db, actor, row.id, { amountCents: 50000, method: "zelle", receivedOn: "2026-12-01", reference: "", note: "" });
  await overrideEventStatus(db, actor, row.id, { status: "finished", reason: "Complete" });
  const [invoice] = await listed();
  expect(invoice).toMatchObject({ status: "pending", amountTotal: 110000, paidToDate: 50000, balanceDue: 60000, number: "INV-1231", needsLines: false });
  expect((await getInvoice(db, actor, invoice.id)).content.lines[0].description).toContain("Garden salad");
  const registry = new JobRegistry(); registerInvoiceDocuments(registry);
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "invoice.render"));
  const stored: ArrayBuffer[] = [];
  await registry.get("invoice.render")!(job, { db, env: { FILES: { put: async (_key: string, bytes: ArrayBuffer) => { stored.push(bytes); } } } as unknown as Bindings });
  expect(new TextDecoder().decode(stored[0].slice(0, 5))).toBe("%PDF-");
  expect((await db.select().from(schema.attachments).where(eq(schema.attachments.id, invoice.documentId)))[0].docType).toBe("invoice");
});
// The render reads, draws and uploads without a lock (an edit made during the
// upload goes through at once), and a PDF of data an edit replaced meanwhile
// never replaces the stored one.
it("renders and uploads outside any lock, and drops a PDF of data an edit replaced meanwhile", async () => {
  const row = await event();
  const invoice = await db.transaction((tx) => ensureEventInvoice(tx, actor, row.id));
  const registry = new JobRegistry(); registerInvoiceDocuments(registry);
  const render = registry.get("invoice.render")!;
  const renderJobs = () => db.select().from(schema.jobs).where(eq(schema.jobs.type, "invoice.render")).orderBy(schema.jobs.createdAt);
  const bucket = new Map<string, ArrayBuffer>();
  let duringUpload: (() => Promise<void>) | null = null;
  const env = { FILES: {
    put: async (key: string, bytes: ArrayBuffer) => {
      const run = duringUpload; duringUpload = null;
      // With a lock held (or the only connection taken by a transaction) this
      // edit would wait for the render and the render for it.
      if (run) await run();
      bucket.set(key, bytes);
    },
    delete: async (keys: string | string[]) => { for (const key of [keys].flat()) bucket.delete(key); },
  } } as unknown as Bindings;
  const stored = async () => (await db.select().from(schema.attachments).where(eq(schema.attachments.id, invoice.documentId)))[0];
  const edit = async (paymentText: string) => {
    const current = await getInvoice(db, actor, invoice.id);
    await editInvoice(db, actor, invoice.id, { content: { ...current.content, paymentText }, updatedAt: current.updatedAt });
  };

  // An edit lands while the first render uploads, and its own render finishes first.
  const [first] = await renderJobs();
  duringUpload = async () => {
    await edit("Pay to Example Catering");
    await render((await renderJobs()).at(-1)!, { db, env });
  };
  await render(first, { db, env });
  const edited = (await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.id)))[0];
  const newerKey = invoicePdfKey(invoice.id, edited.updatedAt);
  expect((await stored()).variants.map((variant) => variant.key)).toEqual([newerKey]);
  // The older PDF is removed; only the newer one is in the bucket.
  expect([...bucket.keys()]).toEqual([newerKey]);

  // A later edit's render replaces the stored PDF and removes the file it replaced.
  await edit("Pay by check");
  await render((await renderJobs()).at(-1)!, { db, env });
  const latest = (await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.id)))[0];
  expect((await stored()).variants.map((variant) => variant.key)).toEqual([invoicePdfKey(invoice.id, latest.updatedAt)]);
  expect([...bucket.keys()]).toEqual([invoicePdfKey(invoice.id, latest.updatedAt)]);
  expect(new TextDecoder().decode(bucket.values().next().value!.slice(0, 5))).toBe("%PDF-");
});
it("manual finish and re-finish create only one; dates collide with numbered suffixes; imported Word needs lines", async () => {
  const first = await event(); const second = await event(false);
  await overrideEventStatus(db, actor, first.id, { status: "finished", reason: "Complete" });
  await overrideEventStatus(db, actor, first.id, { status: "preparation", reason: "Reopen" });
  await overrideEventStatus(db, actor, first.id, { status: "finished", reason: "Complete" });
  await overrideEventStatus(db, actor, second.id, { status: "finished", reason: "Complete" });
  const rows = await listed();
  expect(rows).toHaveLength(2);
  expect(rows.map((row) => row.number).sort()).toEqual(["INV-1231", "INV-1231-2"]);
  expect(rows.find((row) => row.eventId === second.id)).toMatchObject({ needsLines: true, status: "pending", amountTotal: 0 });
});
it("partial/full payments and reversals update invoice status; pending edits queue fresh PDFs", async () => {
  const row = await event();
  const invoice = await db.transaction((tx) => ensureEventInvoice(tx, actor, row.id));
  const original = await getInvoice(db, actor, invoice.id);
  const edited = await editInvoice(db, actor, invoice.id, { content: { ...original.content, paymentText: "Pay to Example Catering" }, updatedAt: original.updatedAt });
  expect(edited.content.paymentText).toBe("Pay to Example Catering");
  await expect(editInvoice(db, actor, invoice.id, { content: original.content, updatedAt: original.updatedAt })).rejects.toMatchObject({ status: 409 });
  await recordPayment(db, actor, row.id, { amountCents: 50000, method: "check", receivedOn: "2026-12-31", reference: "", note: "" });
  expect(await getInvoice(db, actor, invoice.id)).toMatchObject({ status: "pending", balanceDue: 60000 });
  await recordPayment(db, actor, row.id, { amountCents: 60000, method: "check", receivedOn: "2026-12-31", reference: "", note: "" });
  const paid = await getInvoice(db, actor, invoice.id);
  expect(paid).toMatchObject({ status: "paid", balanceDue: 0 });
  await expect(editInvoice(db, actor, invoice.id, { content: paid.content, updatedAt: paid.updatedAt })).rejects.toMatchObject({ status: 409 });
  const [payment] = await db.select().from(schema.payments).where(eq(schema.payments.eventId, row.id));
  await archivePayment(db, actor, row.id, payment.id);
  expect(await getInvoice(db, actor, invoice.id)).toMatchObject({ status: "pending", balanceDue: payment.amountCents });
  await expect(listed(actorFor(actor.userId, "part_time_staff"))).rejects.toMatchObject({ status: 403 });
});

// One balance, from the server, for the list, the page and Mark paid,
// even when the stored balance is out of date.
it("the list and the invoice read the same balance: total minus payments recorded now", async () => {
  const row = await event();
  const invoice = await db.transaction((tx) => ensureEventInvoice(tx, actor, row.id));
  // A stale stored balance, as an out-of-band edit could leave it.
  await db.update(schema.invoices).set({ amountTotal: 742500, balanceDue: 242500 }).where(eq(schema.invoices.id, invoice.id));
  const balances = async () => [(await listed())[0].balanceDue, (await getInvoice(db, actor, invoice.id)).balanceDue];
  expect(await balances()).toEqual([742500, 742500]);
  await recordPayment(db, actor, row.id, { amountCents: 500000, method: "zelle", receivedOn: "2026-12-01", reference: "", note: "" });
  expect(await balances()).toEqual([242500, 242500]);
  expect(await getInvoice(db, actor, invoice.id)).toMatchObject({ amountTotal: 742500, paidToDate: 500000 });
  await recordPayment(db, actor, row.id, { amountCents: 100000, method: "zelle", receivedOn: "2026-12-02", reference: "", note: "" });
  expect(await balances()).toEqual([142500, 142500]);
});

it("permanently deleting an event also removes its invoice", async () => {
  const row = await event();
  await db.transaction((tx) => ensureEventInvoice(tx, actor, row.id));
  await db.transaction((tx) => purgeRows(tx, "events", row.id));
  expect(await db.select().from(schema.invoices)).toEqual([]);
});

// The statement PDF. Each fee is its own line, adjustments keep their
// type, and the render reads the customer, event details, methods and payments.
it("prints one row per section and per fee, the company email and phone, and the payments", async () => {
  const { company } = await getSettings(db);
  await updateSetting(db, actor, "company", { ...company, name: "Example Catering", crmName: "Harbor CRM", email: "office@example-catering.test", phone: "(555) 010-0100", invoicePaymentText: { ...company.invoicePaymentText, zelle: "Zelle to pay@example-catering.test" } });
  const [row] = await db.insert(schema.events).values({ title: "Example gala", startsAt: new Date("2026-12-31T18:00:00Z"), status: "preparation", contactName: "Alex Example", contactEmail: "alex@example.com", contactPhone: "(555) 010-0142", address: "100 Example Hall Rd", assignedSalespersonId: actor.userId, paymentMethod: "zelle", guestCount: 10 }).returning();
  const [proposal] = await db.insert(schema.proposals).values({ leadId: await leadOfEvent(db, row.id), title: "Example quote", active: true }).returning();
  const template = await defaultPublishedTemplate(db, "proposal");
  const document = structuredDocumentSchema.parse({
    templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number, values: { guestCount: "10" },
    catering: { perGuestCents: 10000, menuItems: [{ id: "menu", name: "Garden salad" }] },
    drinks: [{ id: "wine", name: "Wine package", priceCents: 50000 }],
    staffing: [{ id: "servers", position: "Server", hourlyRateCents: 3000, hours: 5, count: 2 }],
    fees: [{ id: "delivery", name: "Delivery fee", amountCents: 15000 }, { id: "setup", name: "Setup fee", amountCents: 5000 }],
    adjustments: [{ id: "fee", label: "Service charge", type: "fee", mode: "percent", amount: 10, appliesTo: "all" }, { id: "tax", label: "Sales tax", type: "tax", mode: "percent", amount: 6, appliesTo: ["catering_quote"] }],
  });
  const [version] = await db.insert(schema.proposalVersions).values({ proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(), docx: { key: "synthetic.docx", fileName: "synthetic.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 10 }, document }).returning();
  await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
  const made = await db.transaction((tx) => ensureEventInvoice(tx, actor, row.id));
  const invoice = await getInvoice(db, actor, made.id);
  expect(invoice.content.lines.map((line) => [line.id, line.section, line.amountCents])).toEqual([
    ["catering_quote", "Catering quote", 100000], ["drinks", "Drinks", 50000], ["staffing", "Staffing", 30000],
    ["fees:delivery", "Fees", 15000], ["fees:setup", "Fees", 5000],
  ]);
  expect(invoice.content.adjustments).toEqual([{ label: "Service charge", amountCents: 20000, type: "fee" }, { label: "Sales tax", amountCents: 6000, type: "tax" }]);
  expect(invoice).toMatchObject({ amountTotal: 226000, company: { email: "office@example-catering.test", phone: "(555) 010-0100" } });
  // Six item rows (three sections, two fees, the service charge).
  expect(statementRows(invoice.content).items.map((item) => item.label)).toEqual(["Food", "Beverages", "Staffing", "Delivery fee", "Setup fee", "Service charge"]);

  await recordPayment(db, actor, row.id, { amountCents: 226000, method: "zelle", receivedOn: "2026-12-30", reference: "", note: "" });
  expect(await invoiceStatement(db, row.id)).toEqual({
    customer: { name: "Alex Example", contact: "", email: "alex@example.com", phone: "(555) 010-0142" },
    details: { venue: "100 Example Hall Rd", guestCount: 10, salesperson: "Invoice Admin" },
    acceptedMethods: ["Card (Square)", "Zelle"],
    payments: [{ receivedOn: "2026-12-30", method: "zelle", amountCents: 226000 }],
    company: { email: "office@example-catering.test", phone: "(555) 010-0100" },
  });
  const registry = new JobRegistry(); registerInvoiceDocuments(registry);
  const jobs = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "invoice.render")).orderBy(schema.jobs.createdAt);
  const stored: ArrayBuffer[] = [];
  await registry.get("invoice.render")!(jobs.at(-1)!, { db, env: { FILES: { put: async (_key: string, bytes: ArrayBuffer) => { stored.push(bytes); } } } as unknown as Bindings });
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(stored[0]) }).promise;
  const page = (await (await pdf.getPage(1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " ");
  for (const text of ["office@example-catering.test | (555) 010-0100", "Food 1 $1,000.00 $1,000.00", "Delivery fee 1 $150.00", "Setup fee 1 $50.00", "Service charge 1 $200.00", "Subtotal $2,200.00", "Sales tax $60.00", "Total paid $2,260.00", "Balance due $0.00", "Dec 30, 2026 (Zelle) $2,260.00", "Salesperson: Invoice Admin", "Page 1 of 1"])
    expect(page).toContain(text);
  expect(page).not.toMatch(/Needs lines|Garden salad/);
  // The page is the company's; only the file's properties name the CRM.
  expect(page).toContain("Example Catering");
  expect(page).not.toContain("Harbor CRM");
  expect((await pdf.getMetadata()).info).toMatchObject({ Creator: "Harbor CRM", Producer: "Harbor CRM" });
});

describe("the invoices list", () => {
  const sam = actorFor("b5400000-0000-4000-8000-000000000002", "salesperson");
  const rae = actorFor("b5400000-0000-4000-8000-000000000003", "salesperson");
  beforeEach(() => db.insert(schema.users).values([
    { id: sam.userId, email: "invoice-sam@example.com", name: "Sam", role: "salesperson", mobile: "2025550101", status: "active" },
    { id: rae.userId, email: "invoice-rae@example.com", name: "Rae", role: "salesperson", mobile: "2025550102", status: "active" },
  ]));
  let n = 0;
  async function invoiceOn(eventDate: string, owner: string | null, paidCents = 0) {
    n += 1;
    const [row] = await db.insert(schema.events).values({ title: `Event ${n}`, startsAt: new Date(`${eventDate}T18:00:00Z`), status: "finished", assignedSalespersonId: owner }).returning();
    const [invoice] = await db.insert(schema.invoices).values({
      eventId: row.id, number: `INV-TEST-${n}`, amountTotal: 100000, balanceDue: 100000, method: "zelle", documentId: row.id,
      content: { lines: [], adjustments: [], paymentText: "" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "", logo: null },
      eventTitle: row.title, eventDate, clientName: "Example Client", recipient: "",
    }).returning();
    if (paidCents) await db.insert(schema.payments).values({ eventId: row.id, method: "zelle", amountCents: paidCents, receivedOn: eventDate });
    return invoice;
  }

  it("shows an Admin every invoice and a salesperson those of their events, latest event first, with what was paid", async () => {
    const early = await invoiceOn("2026-10-01", sam.userId, 25000);
    const late = await invoiceOn("2026-12-01", null);
    const shared = await invoiceOn("2026-11-01", rae.userId, 100000);
    // Sam is one of the event's salespeople without being its first (Rae's first row comes from the events_sync_salespeople trigger).
    await db.insert(schema.eventSalespeople).values({ eventId: shared.eventId, userId: sam.userId, position: 1 });
    // A removed payment doesn't count.
    await db.insert(schema.payments).values({ eventId: early.eventId, method: "cash", amountCents: 5000, receivedOn: "2026-10-01", archivedAt: new Date() });
    expect((await listed()).map((row) => [row.id, row.paidToDate, row.balanceDue])).toEqual([
      [late.id, 0, 100000], [shared.id, 100000, 0], [early.id, 25000, 75000],
    ]);
    expect((await listed(sam)).map((row) => row.id)).toEqual([shared.id, early.id]);
    expect((await listed(rae)).map((row) => row.id)).toEqual([shared.id]);
    expect((await listInvoices(db, actor, early.eventId)).map((row) => row.id)).toEqual([early.id]);
    // The list and the invoice say the same; only the invoice carries its
    // lines, its template and the company with its logo.
    for (const rows of [await listed(sam), await listInvoices(db, sam, early.eventId)])
      for (const row of rows) {
        const opened = await getInvoice(db, sam, row.id);
        expect(opened).toMatchObject(row);
        for (const heavy of ["content", "template", "company"]) {
          expect(opened).toHaveProperty(heavy);
          expect(row).not.toHaveProperty(heavy);
        }
      }
  });

  it("leaves archived events out of the full list and the unpaid invoices, but not out of the event's own", async () => {
    const live = await invoiceOn("2026-10-01", sam.userId);
    const archived = await invoiceOn("2026-10-02", sam.userId);
    await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.id, archived.eventId));
    expect((await listed()).map((row) => row.id)).toEqual([live.id]);
    expect((await listed(sam)).map((row) => row.id)).toEqual([live.id]);
    expect((await unpaidInvoices(db, actor, 10)).map((row) => row.id)).toEqual([live.id]);
    expect((await listInvoices(db, actor, archived.eventId)).map((row) => row.id)).toEqual([archived.id]);
    expect((await getInvoice(db, actor, archived.id)).id).toBe(archived.id);
  });

  it("takes one query however many invoices there are", async () => {
    const counted = countingDb(client);
    await invoiceOn("2026-10-01", sam.userId);
    expect(await counted.during(() => listed(sam, counted.db))).toHaveLength(1);
    for (const day of ["02", "03", "04", "05"]) await invoiceOn(`2026-10-${day}`, sam.userId, 1000);
    expect(await counted.during(() => listed(sam, counted.db))).toHaveLength(1);
    expect(await counted.during(() => listed(actor, counted.db))).toHaveLength(1);
  });

  it("reads the same list a page at a time, two events on one date included", async () => {
    for (const date of ["2026-10-01", "2026-10-02", "2026-10-02", "2026-10-02", "2026-10-03"]) await invoiceOn(date, sam.userId);
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listInvoicesPage(db, sam, undefined, { cursor, limit: 2 });
      expect(page.rows.length).toBeLessThanOrEqual(2);
      ids.push(...page.rows.map((row) => row.id));
      cursor = page.next ?? undefined;
    } while (cursor);
    expect(ids).toEqual((await listed(sam)).map((row) => row.id));
    expect(new Set(ids).size).toBe(5);
  });

  it("answers more invoices than two portions hold in portions, to an Admin and to a salesperson, and one event's own whole", async () => {
    await manyEvents(db, 1_202, { mine: sam.userId, theirs: rae.userId });
    await db.execute(sql`
      insert into invoices (event_id, number, amount_total, balance_due, document_id, content, template, company, event_title, event_date, client_name, recipient, created_at)
      select e.id, 'INV-MANY-' || ${eventNumber}, 100000, 100000, e.id, '{"lines":[],"adjustments":[],"paymentText":""}', '{}', '{"name":"Example Catering","address":"","logo":null}',
        e.title, e.starts_at::date, 'Example Client', '', now() - (${eventNumber} % 3) * interval '1 minute'
      from events e
    `);
    await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.title, "Event 10"));
    await db.update(schema.invoices).set({ archivedAt: new Date() }).where(eq(schema.invoices.eventTitle, "Event 11"));
    const every = await db.select({ id: schema.invoices.id, at: schema.invoices.eventDate, createdAt: schema.invoices.createdAt, title: schema.invoices.eventTitle, eventId: schema.invoices.eventId, owner: schema.events.assignedSalespersonId })
      .from(schema.invoices).innerJoin(schema.events, eq(schema.events.id, schema.invoices.eventId));
    const live = every.filter((row) => row.title !== "Event 10" && row.title !== "Event 11");
    expect(live).toHaveLength(1_200);
    const asked = (as: typeof actor) => {
      const app = createApp({ withDb: (_env, run) => run(db), resolveActor: async () => as });
      return (path: string) => app.request(path, {}, { ASSETS: { fetch } });
    };
    const idOf = (row: { id: string }) => row.id;
    await expectPortions(asked(actor), "/api/invoices", LIST_PAGE.invoices, idOf, latestFirst(live));
    await expectPortions(asked(sam), "/api/invoices", LIST_PAGE.invoices, idOf, latestFirst(live.filter((row) => row.owner === sam.userId)));
    // An archived event's own invoice still shows on the event.
    const own = await asked(actor)(`/api/invoices?eventId=${every.find((row) => row.title === "Event 10")!.eventId}`);
    expect(((await own.json()) as { eventTitle: string }[]).map((row) => row.eventTitle)).toEqual(["Event 10"]);
    expect(own.headers.get("X-Has-More")).toBeNull();
  });
});
