import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { invoices, jobs, payments } from "../../../worker/db/schema";
import { eq } from "drizzle-orm";
import { baseInvoiceContent } from "../../../shared/document-template";
import { startEditing, cancelEditing, saveAndExit } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { answerDialog } from "../dialog";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";
import { seedUsers } from "../../../worker/db/seed";
const id = "e5400000-0000-4000-8000-000000000001";
// The invoice page (one page-wide Edit while the invoice is Pending).
const pageKey = "sales.invoice";
async function seedInvoice(method: "zelle" | "card" = "zelle") {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await browserDb(async (db) => {
    await db.insert(invoices).values({ id, eventId: fallGala().id, number: "INV-1114", amountTotal: 100000, balanceDue: 100000, method, documentId: id, content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 100000 }], adjustments: [], paymentText: "Pay Example Catering" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null }, eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com" });
  });
}
test("pending invoices, full payment and review at 1280 with editor open", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/invoices");
  await expect(page.getByRole("row").filter({ hasText: "INV-1114" })).toContainText("$1,000.00");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled();
  await startEditing(page);
  // The shared pill filter row.
  await expectNoCrowding(page.locator('.filter-row[data-filter-row="invoices.table"]'));
  await expectNoCrowding(page.locator(".invoice-actions").first());
  await cancelEditing(page);
  await page.getByRole("link", { name: "Review", exact: true }).click();
  // No Review screen or "Save invoice". The header's Edit
  // makes the lines editable, and Save changes saves them.
  const lineItems = page.locator('[data-block-id="document"]');
  await expect(lineItems.getByRole("table", { name: "Line Items" })).toContainText("Garden salad");
  await expect(page.getByRole("button", { name: "Save invoice", exact: true })).toHaveCount(0);
  await editRecord(page, pageKey);
  const description = lineItems.getByRole("textbox", { name: "Description", exact: true });
  await expect(description).toHaveValue("Garden salad");
  await startEditing(page);
  await expectNoCrowding(lineItems.getByRole("table", { name: "Line Items" }).locator("tbody tr").first());
  await cancelEditing(page);
  await description.fill("Garden salad and soup");
  await saveRecord(page, pageKey);
  await expect(description).toHaveCount(0);
  await expect(lineItems.getByRole("table", { name: "Line Items" })).toContainText("Garden salad and soup");
  await expect.poll(async () => (await browserDb((db) => db.select().from(invoices)))[0].content.lines[0].description).toBe("Garden salad and soup");
  await page.goto("/#/sales/invoices");
  await page.getByRole("button", { name: "Mark Paid", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("1000.00");
  await expectNoCrowding(page.getByRole("dialog"));
  await page.getByRole("button", { name: "Record Payment" }).click();
  await expect(page.getByRole("row").filter({ hasText: "INV-1114" })).toContainText("Paid");
});
// A part-paid invoice shows one balance on the list, its page and in
// Mark paid, read from the server even when the stored balance is out of date;
// the Actions column is in view at 1280.
test("a part-paid invoice shows the same balance on the list, its page and Mark paid", async ({ page }) => {
  await seedInvoice();
  await browserDb(async (db) => {
    await db.update(invoices).set({
      amountTotal: 742500,
      balanceDue: 742500,
      content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 742500 }], adjustments: [], paymentText: "Pay Example Catering" },
    }).where(eq(invoices.id, id));
    await db.insert(payments).values({ eventId: fallGala().id, method: "zelle", amountCents: 500000, receivedOn: "2026-11-01" });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/invoices");
  const row = page.getByRole("row").filter({ hasText: "INV-1114" });
  await expect(row).toContainText("$2,425.00");
  await startEditing(page);
  // The whole of each button is on screen (sub-pixel rounding aside).
  for (const name of ["Send", "Mark Paid"])
    await expect(row.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 0.99 });
  await expectNoCrowding(row.locator(".invoice-actions"));
  await cancelEditing(page);
  await page.goto(`/#/sales/invoices/${id}`);
  await expect(page.locator('[data-invoice-figure="balance"]')).toHaveText("$2,425.00");
  await expect(page.locator('[data-block-id="at-a-glance"]')).toContainText("$2,425.00");
  await page.getByRole("button", { name: "Mark Paid", exact: true }).click();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("2425.00");
  await page.getByLabel("Amount", { exact: true }).fill("425.00");
  await page.getByRole("button", { name: "Record Payment" }).click();
  await expect(page.locator('[data-invoice-figure="balance"]')).toHaveText("$2,000.00");
  await expect(page.locator('[data-block-id="at-a-glance"]')).toContainText("$2,000.00");
  await page.goto("/#/sales/invoices");
  await expect(row).toContainText("$2,000.00");
});
databaseTest("staff without Payments permission cannot see the tab or invoice screen", async ({ page }) => {
  const user = seedUsers.find((user) => user.role === "part_time_staff")!;
  await mockBrowserAuth(page, { userId: user.id });
  await page.goto("/#/sales/invoices");
  await expect(page.getByText("Payments permission is required.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Invoices", exact: true })).toHaveCount(0);
});
test("company invoice instructions fit with editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company");
  await startEditing(page);
  await expect(page.getByLabel("Zelle", { exact: true })).toBeVisible();
  await expectNoCrowding(page.locator(".invoice-payment-settings"));
  await expect(page.getByLabel("Invoice Email Subject", { exact: true })).toBeVisible();
  await expectNoCrowding(page.locator(".invoice-email-settings"));
});
test("the invoice email's wording, its copy address and the card due date are company settings", async ({ page }) => {
  await seedInvoice();
  await page.goto("/#/company-settings/company");
  await page.getByLabel("Invoice Email Subject", { exact: true }).fill("Your invoice, {client} ({number})");
  await page.getByLabel(/^Copy Every Emailed Invoice to/).fill("copies@example.com");
  await page.getByLabel(/^Days to Pay a Card Invoice/).fill("14");
  await page.getByRole("button", { name: "Save Invoices", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Invoice settings saved." })).toBeVisible();
  await page.goto(`/#/sales/invoices/${id}`);
  const dialog = await openSend(page);
  await expect(dialog.getByLabel("Subject", { exact: true })).toHaveValue("Your invoice, Juniper Example (INV-1114)");
  await expect(dialog).toContainText("copies@example.com");
});

// Company settings › Company Email and Phone print in the invoice PDF header.
test("company email and phone save, fit with the editor open and print on the invoice PDF", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/company");
  const profile = page.locator("form.settings-card-form").filter({ has: page.getByRole("textbox", { name: "Company Name" }) });
  const email = profile.getByLabel("Email", { exact: true });
  const phone = profile.getByLabel("Phone", { exact: true });
  await email.fill("office@example-catering.test");
  await phone.fill("(555) 010-0100");
  await profile.getByRole("button", { name: "Save Company Profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  await page.reload();
  await expect(email).toHaveValue("office@example-catering.test");
  await expect(phone).toHaveValue("(555) 010-0100");
  await startEditing(page);
  await expect(email).toBeVisible();
  await expect(phone).toBeVisible();
  await expectNoCrowding(email.locator("xpath=ancestor::*[contains(@class,'form-field')][1]"));
  await expectNoCrowding(phone.locator("xpath=ancestor::*[contains(@class,'form-field')][1]"));
  await cancelEditing(page);

  const { registerInvoiceDocuments } = await import("../../../worker/records/sales/invoice-documents");
  const { JobRegistry } = await import("../../../worker/jobs/queue");
  const { jobs } = await import("../../../worker/db/schema");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let pdf = Buffer.alloc(0);
  await browserDb(async (db) => {
    const [job] = await db.insert(jobs).values({ type: "invoice.render", payload: { id }, idempotencyKey: "invoice-statement-test" }).returning();
    const registry = new JobRegistry(); registerInvoiceDocuments(registry);
    await registry.get("invoice.render")!(job, { db, env: { FILES: { put: async (_key: string, data: ArrayBuffer) => { pdf = Buffer.from(data); } } } as never });
  });
  const document = await pdfjs.getDocument({ data: new Uint8Array(pdf) }).promise;
  const text = (await (await document.getPage(1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " ");
  for (const part of ["Example Catering", "office@example-catering.test | (555) 010-0100", "Food 1 $1,000.00 $1,000.00", "Total $1,000.00", "Balance due $1,000.00", "Page 1 of 1"])
    expect(text).toContain(part);
  // The "#" prints in the fallback face, its own text run in the PDF.
  expect(text).toMatch(/Invoice #\s?INV-1114/);
  expect(text).not.toMatch(/Needs lines|Garden salad|Due date/i);
});

test("opens the generated PDF from Documents and shows invoice status", async ({ page }) => {
  await seedInvoice();
  // Only object storage is substituted; render with the real shared renderer.
  const { registerInvoiceDocuments } = await import("../../../worker/records/sales/invoice-documents");
  const { JobRegistry } = await import("../../../worker/jobs/queue");
  const { jobs } = await import("../../../worker/db/schema");
  let pdf = Buffer.alloc(0);
  await browserDb(async (db) => {
    const [job] = await db.insert(jobs).values({ type: "invoice.render", payload: { id }, idempotencyKey: "invoice-preview-test" }).returning();
    const registry = new JobRegistry(); registerInvoiceDocuments(registry);
    await registry.get("invoice.render")!(job, { db, env: { FILES: { put: async (_key: string, data: ArrayBuffer) => { pdf = Buffer.from(data); } } } as never });
  });
  await page.route("**/invoice-storage.pdf", (route) => route.fulfill({ body: pdf, contentType: "application/pdf" }));
  await page.route(`**/api/documents/${id}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const url = new URL("/invoice-storage.pdf", route.request().url()).href;
    body.versions = body.versions.map((version: object) => ({ ...version, url, downloadUrl: url }));
    await route.fulfill({ response, json: body });
  });
  await page.goto("/#/documents");
  const row = page.getByRole("row").filter({ hasText: "INV-1114" });
  await expect(row).toContainText("Pending");
  await page.goto(`/#/documents/${id}`);
  await expect(page.getByLabel("Document PDF").locator("canvas").first()).toBeVisible();
});

// The invoice page's header by the record header rule: the
// status once, beside the number; Mark paid, Edit, Documents and
// More (View PDF, Send); the back row with Collapse at its right end.
test("the invoice header shows Mark paid, Edit, Documents and More, the status once and a back row", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/sales/invoices/${id}`);
  const header = page.locator('[data-page-header="sales.invoice"]');
  await expect(header.getByRole("heading", { name: "INV-1114", level: 1 })).toBeVisible();
  const actions = () => header.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(await actions()).toEqual(["sales.invoice.mark-paid", "sales.invoice.edit", "events.docs.menu", "record-header.more"]);
  await expect(header.getByRole("button", { name: "Mark Paid", exact: true })).toBeEnabled();
  // The status shows once, beside the number, and not again in the glance.
  await expect(header.locator(".record-title-line .status-pill")).toHaveText("Pending");
  await expect(page.locator('[data-glance="status"]')).toHaveCount(0);
  await expect(page.locator('[data-glance="sent"]')).toContainText("Not sent yet");
  // The back row, with Collapse moved onto it.
  const back = page.locator("#main-content .page-top-row").first();
  await expect(back.getByRole("link", { name: "← Invoices" })).toHaveAttribute("href", "#/sales/invoices");
  await expect(back.getByRole("button", { name: "Collapse", exact: true })).toBeVisible();
  // More: View PDF, then Send.
  await header.getByRole("combobox", { name: "More", exact: true }).click();
  const options = page.getByRole("listbox", { name: "More" }).getByRole("option");
  await expect(options).toHaveText(["View PDF", "Send"]);
  await expect(options.last()).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  // Documents marks this invoice; choosing it stays here.
  const docs = header.getByRole("combobox", { name: "Documents", exact: true });
  await docs.click();
  const current = page.getByRole("listbox", { name: "Documents" }).locator('[role="option"][data-value="invoice"]');
  await expect(current).toHaveAttribute("aria-selected", "true");
  await current.click();
  await expect(page).toHaveURL(new RegExp(`#/sales/invoices/${id}$`));
  // 1280×800 with the editor open: the header doesn't crowd.
  await startEditing(page);
  await expectNoCrowding(header.locator(".page-header-right"));
  await expectNoCrowding(back);
  await cancelEditing(page);
  // A paid invoice has no Mark paid; Documents and More stay.
  await browserDb(async (db) => {
    await db.insert(payments).values({ eventId: fallGala().id, method: "zelle", amountCents: 100000, receivedOn: "2026-11-01" });
    await db.update(invoices).set({ status: "paid", balanceDue: 0, paidAt: new Date() }).where(eq(invoices.id, id));
  });
  await page.reload();
  await expect(header.locator(".record-title-line .status-pill")).toHaveText("Paid");
  await expect(header.getByRole("button", { name: "Mark Paid", exact: true })).toHaveCount(0);
  expect(await actions()).toEqual(["events.docs.menu", "record-header.more"]);
  // Nothing is owed, so there is nothing to send: greyed out, with why on hover.
  await header.getByRole("combobox", { name: "More", exact: true }).click();
  await expect(options.last()).toHaveAttribute("aria-disabled", "true");
  await expect(options.last()).toHaveAttribute("title", "Nothing is owed on this invoice.");
});

// Sending. Gmail and Square are stood in for by the Worker (INVOICE_DELIVERY_ENGINE).
const historyList = (page: Page) => page.getByRole("list", { name: "Invoice History" });
async function openSend(page: Page, name: "Send" | "Resend" = "Send") {
  await header(page).getByRole("combobox", { name: "More", exact: true }).click();
  await page.getByRole("listbox", { name: "More" }).getByRole("option", { name, exact: true }).click();
  return page.getByRole("dialog");
}
test("Send emails the invoice with the message filled in and changed; it is then Sent, in both histories, and can be resent", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/sales/invoices/${id}`);
  const dialog = await openSend(page);
  await expect(dialog.getByRole("heading", { name: "Send INV-1114" })).toBeVisible();
  await expect(dialog.getByLabel("Subject", { exact: true })).toHaveValue("Invoice INV-1114 for Fall gala");
  await expect(dialog.getByRole("textbox", { name: "Message", exact: true })).toHaveValue(/balance due is \$1,000\.00/);
  await expect(dialog).toContainText("INV-1114.pdf");
  await expectNoCrowding(dialog);
  const to = dialog.getByRole("textbox", { name: /^To/ });
  await expect(to).toHaveValue(/@/);
  await to.fill("not an address");
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter a valid email address.");
  await to.fill("juniper@example.com, billing@example.com");
  await dialog.getByRole("textbox", { name: "Message", exact: true }).fill("The final invoice is attached.");
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(header(page).locator(".record-title-line .status-pill")).toHaveText("Sent");
  await expect(page.locator('[data-glance="sent"]')).not.toContainText("Not sent yet");
  await expect(historyList(page)).toContainText("Emailed to juniper@example.com, billing@example.com");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect((await openSend(page, "Resend")).getByRole("heading", { name: "Resend INV-1114" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await invoiceRow()).toMatchObject({ status: "sent", sendingAt: null });
});
test("a card invoice is delivered by Square, from the list too, and Mark paid says it is canceled there", async ({ page }) => {
  await seedInvoice("card");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/invoices");
  const row = page.getByRole("row").filter({ hasText: "INV-1114" });
  await row.getByRole("button", { name: "Send", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Delivered by Square");
  await expect(dialog).toContainText("$1,000.00");
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expectNoCrowding(dialog);
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText("Sent");
  await expect(row.getByRole("button", { name: "Resend", exact: true })).toBeVisible();
  expect((await invoiceRow()).squareInvoiceUrl).toMatch(/^https:\/\/square\.example\/pay\//);
  await row.getByRole("button", { name: "Mark Paid", exact: true }).click();
  await expect(dialog).toContainText("The client's Square invoice is canceled when you record this.");
  await dialog.getByRole("button", { name: "Record Payment" }).click();
  await expect(row).toContainText("Paid");
  expect((await invoiceRow()).squareInvoiceUrl).toBeNull();
  const cancels = await browserDb((db) => db.select().from(jobs).where(eq(jobs.type, "square.cancel")));
  expect(cancels).toHaveLength(1);
});

// The invoice page's one Edit (page-wide, as on the client page).
// While the invoice is Pending, the header's Edit makes Line items, Fees,
// discounts and taxes and Payment instructions editable together; one Save
// changes saves them in one update (one History entry, one PDF refresh); Mark
// paid works outside Edit; no card has its own Edit, Save or Cancel.
const invoiceCards = ["at-a-glance", "document", "adjustments", "payment-instructions", "client", "event", "payments", "history"];
const header = (page: Page) => recordHeader(page, pageKey);
const figure = (page: Page, name: "subtotal" | "total" | "balance") => page.locator(`[data-invoice-figure="${name}"]`);
const invoiceRow = async () => (await browserDb((db) => db.select().from(invoices).where(eq(invoices.id, id))))[0];
const renderJobs = async () => (await browserDb((db) => db.select().from(jobs).where(eq(jobs.type, "invoice.render"))))
  .filter((job) => (job.payload as { id?: string }).id === id);
// Counts the invoice's PUTs from here on.
const invoiceWrites = (page: Page) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(`/api/invoices/${id}`) && request.method() === "PUT") writes.push(request.url());
  });
  return writes;
};
// The stored PDF's text, rendered as View PDF's job renders it.
async function storedPdfText() {
  const { registerInvoiceDocuments } = await import("../../../worker/records/sales/invoice-documents");
  const { JobRegistry } = await import("../../../worker/jobs/queue");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let pdf = Buffer.alloc(0);
  await browserDb(async (db) => {
    const [job] = await db.insert(jobs).values({ type: "invoice.render", payload: { id }, idempotencyKey: `invoice-view-${randomUUID()}` }).returning();
    const registry = new JobRegistry(); registerInvoiceDocuments(registry);
    await registry.get("invoice.render")!(job, { db, env: { FILES: { put: async (_key: string, data: ArrayBuffer) => { pdf = Buffer.from(data); } } } as never });
  });
  const document = await pdfjs.getDocument({ data: new Uint8Array(pdf) }).promise;
  return (await (await document.getPage(1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " ");
}

test("Edit makes the lines, fees and payment instructions editable at once; Cancel leaves the invoice as it was", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/sales/invoices/${id}`);
  await expect(header(page).getByRole("heading", { name: "INV-1114", level: 1 })).toBeVisible();
  await expectNoCardEdit(page, invoiceCards);
  const writes = invoiceWrites(page);
  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Invoice · Editing");
  await expect(block(page, "document").getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Garden salad");
  await expect(block(page, "document").getByRole("spinbutton", { name: "Amount", exact: true })).toHaveValue("1000.00");
  await expect(block(page, "adjustments").getByRole("button", { name: "Add Fee, Discount or Tax" })).toBeVisible();
  await expect(block(page, "payment-instructions").getByRole("textbox", { name: "Payment Instructions" })).toHaveValue("Pay Example Catering");
  await expect(block(page, "document")).toContainText("The stored PDF refreshes after saving.");
  // Client, Event, Payments recorded and History stay as they read; Mark
  // paid, Documents and More stay in the header.
  for (const card of ["client", "event", "payments", "history"]) await expect(block(page, card).getByRole("textbox")).toHaveCount(0);
  await expect(header(page).getByRole("button", { name: "Mark Paid", exact: true })).toBeVisible();
  await expectNoCardEdit(page, invoiceCards);

  // Cancel after adding a line asks first, then leaves it as it was.
  await block(page, "document").getByRole("button", { name: "Add Line" }).click();
  await block(page, "document").getByRole("textbox", { name: "Description", exact: true }).last().fill("Late night snack");
  await block(page, "document").getByRole("spinbutton", { name: "Amount", exact: true }).last().fill("120");
  await expect(figure(page, "subtotal")).toHaveText("$1,120.00");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(block(page, "document")).not.toContainText("Late night snack");
  await expect(figure(page, "subtotal")).toHaveText("$1,000.00");
  expect(writes).toHaveLength(0);
  expect((await invoiceRow()).content.lines).toHaveLength(1);
});

test("a new line and fee save with one Save changes; the totals, the PDF and History follow once", async ({ page }) => {
  await seedInvoice();
  await page.goto(`/#/sales/invoices/${id}`);
  const writes = invoiceWrites(page);
  await editRecord(page, pageKey);
  const lines = block(page, "document");
  const fees = block(page, "adjustments");
  await lines.getByRole("button", { name: "Add Line" }).click();
  await lines.getByRole("textbox", { name: "Section", exact: true }).last().fill("Desserts");
  await lines.getByRole("textbox", { name: "Description", exact: true }).last().fill("Synthetic dessert table");
  await lines.getByRole("spinbutton", { name: "Amount", exact: true }).last().fill("250");
  await fees.getByRole("button", { name: "Add Fee, Discount or Tax" }).click();
  await fees.getByRole("textbox", { name: "Fee, Discount or Tax" }).last().fill("Delivery fee");
  await fees.getByRole("spinbutton", { name: "Amount", exact: true }).last().fill("75");
  // The totals follow while typing, and stay read-only.
  await expect(figure(page, "subtotal")).toHaveText("$1,250.00");
  await expect(figure(page, "total")).toHaveText("$1,325.00");
  await expect(page.locator('[data-glance="balanceDue"]')).toContainText("$1,325.00");
  await saveRecord(page, pageKey);
  expect(writes).toHaveLength(1);
  await expect(figure(page, "total")).toHaveText("$1,325.00");
  await expect(figure(page, "balance")).toHaveText("$1,325.00");
  await expect(lines.getByRole("cell", { name: "Synthetic dessert table" })).toBeVisible();
  await expect(fees.getByRole("cell", { name: "Delivery fee" })).toBeVisible();
  const stored = await invoiceRow();
  expect(stored.content.lines.map((line) => [line.section, line.description, line.amountCents]))
    .toEqual([["Catering quote", "Garden salad", 100000], ["Desserts", "Synthetic dessert table", 25000]]);
  expect(stored.content.adjustments).toEqual([{ label: "Delivery fee", amountCents: 7500 }]);
  expect(stored.amountTotal).toBe(132500);
  // One History entry and one PDF refresh for the one save.
  await expect(page.getByRole("list", { name: "Invoice History" }).getByRole("listitem").filter({ hasText: "Invoice edited" })).toHaveCount(1);
  expect(await renderJobs()).toHaveLength(1);
  // View PDF shows both: the stored PDF has the new section and the fee.
  const text = await storedPdfText();
  for (const part of ["Food 1 $1,000.00 $1,000.00", "Desserts 1 $250.00 $250.00", "Delivery fee $75.00", "Total $1,325.00", "Balance due $1,325.00"])
    expect(text).toContain(part);
});

test("Save changes names the first line that stops it and keeps every typed value", async ({ page }) => {
  await seedInvoice();
  await page.goto(`/#/sales/invoices/${id}`);
  const writes = invoiceWrites(page);
  await editRecord(page, pageKey);
  await block(page, "payment-instructions").getByRole("textbox", { name: "Payment Instructions" }).fill("Kept as typed");
  const description = block(page, "document").getByRole("textbox", { name: "Description", exact: true });
  await description.fill("");
  await header(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Line items › Line 1: enter a description." })).toBeVisible();
  await expect(description).toHaveAttribute("aria-invalid", "true");
  await expect(description).toBeFocused();
  await expectEditing(page, pageKey);
  await expect(block(page, "payment-instructions").getByRole("textbox", { name: "Payment Instructions" })).toHaveValue("Kept as typed");
  expect(writes).toHaveLength(0);
});

test("Mark paid works without Edit, and a paid invoice shows no Edit", async ({ page }) => {
  await seedInvoice();
  await page.goto(`/#/sales/invoices/${id}`);
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await header(page).getByRole("button", { name: "Mark Paid", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Amount", { exact: true })).toHaveValue("1000.00");
  await dialog.getByRole("button", { name: "Record Payment" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(header(page).locator(".record-title-line .status-pill")).toHaveText("Paid");
  // A paid invoice can't change, so there is no Edit.
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(header(page).getByRole("button", { name: "Save Changes", exact: true })).toHaveCount(0);
  await expect(block(page, "document").getByRole("textbox")).toHaveCount(0);
  await expectNoCardEdit(page, invoiceCards);
  await page.reload();
  await expect(header(page).getByRole("heading", { name: "INV-1114", level: 1 })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("the invoice page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/sales/invoices/${id}`);
  const cards = ["document", "adjustments", "payment-instructions"];
  await editRecord(page, pageKey);
  await block(page, "adjustments").getByRole("button", { name: "Add Fee, Discount or Tax" }).click();
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const card of cards) await expectNoCrowding(block(page, card));
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
  for (const card of [...cards, "client", "event", "payments", "history"]) await expectNoCrowding(block(page, card));
  // Wording changed on the page stays on the page; the Invoices table keeps its own heading.
  await block(page, "client").locator('[data-copy-id="invoices.client"]').dblclick();
  await page.getByRole("dialog", { name: "Edit Text" }).getByRole("textbox", { name: "Text" }).fill("Billed to");
  await saveAndExit(page);
  await page.reload();
  await expect(block(page, "client").getByRole("heading", { name: "Billed to", exact: true })).toBeVisible();
  await page.goto("/#/sales/invoices");
  await expect(page.getByRole("row").filter({ hasText: "INV-1114" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Client", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Billed to" })).toHaveCount(0);
});
