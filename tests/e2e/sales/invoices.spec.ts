import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { invoices, payments } from "../../../worker/db/schema";
import { eq } from "drizzle-orm";
import { baseInvoiceContent } from "../../../shared/document-template";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
const id = "e5400000-0000-4000-8000-000000000001";
async function seedInvoice() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await browserDb(async (db) => {
    await db.insert(invoices).values({ id, eventId: fallGala().id, number: "INV-1114", amountTotal: 100000, balanceDue: 100000, method: "zelle", documentId: id, content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 100000 }], adjustments: [], paymentText: "Pay Example Catering" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null }, eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com" });
  });
}
test("pending invoices, disabled sending, full payment and review at 1280 with editor open", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/invoices");
  await expect(page.getByRole("row").filter({ hasText: "INV-1114" })).toContainText("$1,000.00");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await startEditing(page);
  // FLOW-735: the shared pill filter row.
  await expectNoCrowding(page.locator('.filter-row[data-filter-row="invoices.table"]'));
  await expectNoCrowding(page.locator(".invoice-actions").first());
  await cancelEditing(page);
  await page.getByRole("link", { name: "Review", exact: true }).click();
  // FLOW-610: no Review screen or "Save invoice"; the Line items card has its
  // own Edit, with Save at the card's foot.
  const lineItems = page.locator('[data-block-id="document"]');
  await expect(lineItems.getByRole("table", { name: "Line items" })).toContainText("Garden salad");
  await expect(page.getByRole("button", { name: "Save invoice", exact: true })).toHaveCount(0);
  await lineItems.getByRole("button", { name: "Edit", exact: true }).click();
  const description = lineItems.getByRole("textbox", { name: "Description", exact: true });
  await expect(description).toHaveValue("Garden salad");
  await startEditing(page);
  await expectNoCrowding(lineItems.getByRole("table", { name: "Line items" }).locator("tbody tr").first());
  await cancelEditing(page);
  await description.fill("Garden salad and soup");
  await lineItems.getByRole("button", { name: "Save", exact: true }).click();
  await expect(description).toHaveCount(0);
  await expect(lineItems.getByRole("table", { name: "Line items" })).toContainText("Garden salad and soup");
  await expect.poll(async () => (await browserDb((db) => db.select().from(invoices)))[0].content.lines[0].description).toBe("Garden salad and soup");
  await page.goto("/#/sales/invoices");
  await page.getByRole("button", { name: "Mark paid", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("1000.00");
  await expectNoCrowding(page.getByRole("dialog"));
  await page.getByRole("button", { name: "Record payment" }).click();
  await expect(page.getByRole("row").filter({ hasText: "INV-1114" })).toContainText("Paid");
});
// FLOW-707: a part-paid invoice shows one balance on the list, its page and in
// Mark paid, read from the server even when the stored balance is out of date;
// the notice sits above the table and the Actions column is in view at 1280.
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
  await expect(page.getByRole("note").filter({ hasText: "Sending is unavailable" })).toBeVisible();
  await startEditing(page);
  // AC3: the whole of each button is on screen (sub-pixel rounding aside).
  for (const name of ["Send", "Mark paid"])
    await expect(row.getByRole("button", { name, exact: true })).toBeInViewport({ ratio: 0.99 });
  await expectNoCrowding(row.locator(".invoice-actions"));
  await cancelEditing(page);
  await page.goto(`/#/sales/invoices/${id}`);
  await expect(page.locator('[data-invoice-figure="balance"]')).toHaveText("$2,425.00");
  await expect(page.locator('[data-block-id="at-a-glance"]')).toContainText("$2,425.00");
  await page.getByRole("button", { name: "Mark paid", exact: true }).click();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("2425.00");
  await page.getByLabel("Amount", { exact: true }).fill("425.00");
  await page.getByRole("button", { name: "Record payment" }).click();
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
  await page.goto("/#/settings?view=company");
  await startEditing(page);
  await expect(page.getByLabel("Zelle", { exact: true })).toBeVisible();
  await expectNoCrowding(page.locator(".invoice-payment-settings"));
});

// FLOW-704: Settings › Company Email and Phone print in the invoice PDF header.
test("company email and phone save, fit with the editor open and print on the invoice PDF", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?view=company");
  const profile = page.locator("form.settings-form").filter({ has: page.getByLabel("Company name *") });
  const email = profile.getByLabel("Email", { exact: true });
  const phone = profile.getByLabel("Phone", { exact: true });
  await email.fill("office@example-catering.test");
  await phone.fill("(555) 010-0100");
  await profile.getByRole("button", { name: "Save company profile" }).click();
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
  // FLOW-837: the "#" prints in the fallback face, its own text run in the PDF.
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

// FLOW-826 AC4/AC5: the invoice page's header by the record header rule: the
// status once, beside the number; Mark paid, Documents and More (View PDF,
// Send greyed out); the back row with Collapse at its right end.
test("FLOW-826 AC4, AC5: the invoice header shows Mark paid, Documents and More, the status once and a back row", async ({ page }) => {
  await seedInvoice();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/sales/invoices/${id}`);
  const header = page.locator('[data-page-header="sales.invoice"]');
  await expect(header.getByRole("heading", { name: "INV-1114", level: 1 })).toBeVisible();
  const actions = () => header.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(await actions()).toEqual(["sales.invoice.mark-paid", "events.docs.menu", "record-header.more"]);
  await expect(header.getByRole("button", { name: "Mark paid", exact: true })).toBeEnabled();
  // AC5: the status shows once, beside the number, and not again in the glance.
  await expect(header.locator(".record-title-line .status-pill")).toHaveText("Pending");
  await expect(page.locator('[data-glance="status"]')).toHaveCount(0);
  await expect(page.locator('[data-glance="sent"]')).toContainText("Not sent yet");
  // The back row, with Collapse moved onto it.
  const back = page.locator("#main-content .page-top-row").first();
  await expect(back.getByRole("link", { name: "← Invoices" })).toHaveAttribute("href", "#/sales/invoices");
  await expect(back.getByRole("button", { name: "Collapse", exact: true })).toBeVisible();
  // More: View PDF, then Send greyed out with why on hover.
  await header.getByRole("combobox", { name: "More", exact: true }).click();
  const options = page.getByRole("listbox", { name: "More" }).getByRole("option");
  await expect(options).toHaveText(["View PDF", "Send"]);
  await expect(options.last()).toHaveAttribute("aria-disabled", "true");
  await expect(options.last()).toHaveAttribute("title", /Sending is unavailable/);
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
  await expect(header.getByRole("button", { name: "Mark paid", exact: true })).toHaveCount(0);
  expect(await actions()).toEqual(["events.docs.menu", "record-header.more"]);
});
