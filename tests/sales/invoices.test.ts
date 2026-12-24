import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { invoiceBalance, invoiceEditSchema, invoiceNumber, invoiceSchema, invoiceTotal, type InvoiceStatement } from "../../shared/invoices";
import { baseInvoiceContent, templateContentSchema } from "../../shared/document-template";
import { companyProfileSchema } from "../../shared/settings";
import { buildInvoiceModel, imageSize, invoiceChecks, invoiceContentOf, invoiceDraftOf, invoiceFigures, statementRows } from "../../shared/invoice-model";
import { plainText } from "../../shared/doc-model";
import { renderPdf } from "../../shared/doc-pdf";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

const id = "b5400000-0000-4000-8000-000000000001";
const content = { lines: [{ id: "catering", section: "Catering quote", description: "Garden salad\nRoasted vegetables", amountCents: 100000 }], adjustments: [{ label: "Service charge", amountCents: 10000, type: "fee" as const }, { label: "Tax", amountCents: 6000, type: "tax" as const }], paymentText: "Zelle instructions" };
const invoice = () => invoiceSchema.parse({ id, eventId: id, documentId: id, number: "INV-1231", status: "pending", eventTitle: "Example gala", eventDate: "2026-12-31", clientName: "Alex Example", recipient: "alex@example.com", amountTotal: 116000, balanceDue: 66000, paidToDate: 50000, method: "zelle", sentAt: null, paidAt: null, createdAt: "2026-12-31T12:00:00Z", updatedAt: "2026-12-31T12:00:00Z", needsLines: false, content, template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null } });
describe("invoice totals and output", () => {
  it("numbers by event date with collision suffixes", () => {
    expect(invoiceNumber("2026-12-31")).toBe("INV-1231");
    expect(invoiceNumber("2027-12-31", 3)).toBe("INV-1231-3");
  });
  it("calculates deposit, partial, full and excess payments without negative balances", () => {
    expect(invoiceTotal(content)).toBe(116000);
    expect(invoiceBalance(invoiceTotal(content), 50000)).toBe(66000);
    expect(invoiceBalance(116000, 116000)).toBe(0);
    expect(invoiceBalance(116000, 120000)).toBe(0);
  });
  it("validates line amounts and the aggregate storage limit", () => {
    expect(invoiceEditSchema.safeParse({ content: { ...content, lines: [...content.lines, ...content.lines] }, updatedAt: invoice().updatedAt }).success).toBe(false);
    expect(invoiceEditSchema.safeParse({ content: { ...content, lines: [{ ...content.lines[0], amountCents: -1 }] }, updatedAt: invoice().updatedAt }).success).toBe(false);
    expect(invoiceEditSchema.safeParse({ content: { ...content, lines: [{ ...content.lines[0], amountCents: 2_000_000_000 }] }, updatedAt: invoice().updatedAt }).success).toBe(false);
  });
  it.each(["zelle", "check"] as const)("prints configured %s instructions, the fee row, totals and balance", (method) => {
    const company = companyProfileSchema.parse({ name: "Example Catering", invoicePaymentText: { [method]: `${method} payment details` } });
    const sample = invoice();
    const model = buildInvoiceModel({ ...sample, method, content: { ...sample.content, paymentText: company.invoicePaymentText[method] } });
    const output = plainText([...model.header, ...model.body]);
    for (const text of ["Example Catering", "100 Example Way", "Invoice #INV-1231", "Alex Example", "Food", "Service charge", "Tax", "$1,160.00", "Balance due", "$660.00", `${method} payment details`]) expect(output).toContain(text);
    // Menu item lists stay on the Invoice page.
    expect(output).not.toContain("Garden salad");
  });
  it("uses the document renderer to produce a PDF and handles quotes in client names", async () => {
    const sample = invoice();
    sample.clientName = 'Alex "Example" \\ Catering';
    sample.template = templateContentSchema.parse({ ...sample.template, blocks: [...sample.template.blocks, { id: "thanks", kind: "locked", content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Thank you {clientName}" }] }] } }] });
    const model = buildInvoiceModel(sample);
    expect(plainText(model.body)).toContain(`Thank you ${sample.clientName}`);
    const { bytes } = await renderPdf(model, async () => { throw new Error("Standard font needs no network"); }, "Example CRM", sample.number);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  });
});

// The statement layout, checked in the PDF's own text.
describe("invoice statement PDF", () => {
  const pdfText = async (model: ReturnType<typeof buildInvoiceModel>) => {
    const { bytes } = await renderPdf(model, nodeFonts, "Example CRM", "INV-1231");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const pages: string[] = [];
    for (let number = 1; number <= pdf.numPages; number++)
      pages.push((await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " "));
    return pages;
  };
  const statement = (overrides: Partial<InvoiceStatement> = {}): InvoiceStatement => ({
    customer: { name: "Juniper Events LLC", contact: "Alex Example", email: "alex@example.com", phone: "(555) 010-0199" },
    details: { venue: "Example Hall", guestCount: 80, salesperson: "Sam Seller" },
    acceptedMethods: ["Card (Square)", "Zelle"], payments: [], company: { email: "", phone: "" }, ...overrides,
  });
  const sectioned = {
    lines: [
      { id: "catering_quote", section: "Catering quote", description: "Garden salad\nRoasted vegetables", amountCents: 200000 },
      { id: "drinks", section: "Drinks", description: "Full bar", amountCents: 150000 },
      { id: "staffing", section: "Staffing", description: "Server: 4 × 5 hours", amountCents: 80000 },
      { id: "rentals", section: "Rentals", description: "Chairs × 80", amountCents: 40000 },
      { id: "fees:delivery", section: "Fees", description: "Delivery fee", amountCents: 15000 },
    ],
    adjustments: [{ label: "Service charge", amountCents: 94000, type: "fee" as const }, { label: "Sales tax", amountCents: 31900, type: "tax" as const }],
    paymentText: "Zelle to pay@example.com",
  };

  it("one item row per section and per fee, with quantity, price and amount; totals match the Invoice page", async () => {
    const rows = statementRows(sectioned);
    expect(rows.items).toEqual([
      { label: "Food", amountCents: 200000 }, { label: "Beverages", amountCents: 150000 }, { label: "Staffing", amountCents: 80000 },
      { label: "Rentals", amountCents: 40000 }, { label: "Delivery fee", amountCents: 15000 }, { label: "Service charge", amountCents: 94000 },
    ]);
    expect(rows.totals).toEqual([{ label: "Sales tax", amountCents: 31900 }]);
    expect(rows.subtotal + rows.totals[0].amountCents).toBe(invoiceFigures(sectioned, 0).total);
    // Lines of one section are added together; a fee line is its own row.
    expect(statementRows({ ...sectioned, lines: [...sectioned.lines, { id: "extra", section: "staffing", description: "Bartender", amountCents: 5000 }, { id: "fees:setup", section: "Fees", description: "Setup fee\nnotes", amountCents: 2500 }] }).items.map((row) => [row.label, row.amountCents]))
      .toEqual([["Food", 200000], ["Beverages", 150000], ["Staffing", 85000], ["Rentals", 40000], ["Delivery fee", 15000], ["Setup fee", 2500], ["Service charge", 94000]]);
    // An older invoice has one line for all the fees.
    expect(statementRows({ ...sectioned, lines: [{ id: "fees", section: "Fees", description: "Delivery fee\nSetup fee", amountCents: 20000 }] }).items[0]).toEqual({ label: "Fees", amountCents: 20000 });
    const total = invoiceFigures(sectioned, 0).total;
    const [page] = await pdfText(buildInvoiceModel({ ...invoice(), content: sectioned, amountTotal: total, paidToDate: 0, balanceDue: total }, statement()));
    for (const text of ["Items", "Quantity", "Price", "Amount", "Food 1 $2,000.00 $2,000.00", "Beverages 1 $1,500.00 $1,500.00", "Staffing 1 $800.00 $800.00", "Rentals 1 $400.00 $400.00", "Delivery fee 1 $150.00 $150.00", "Service charge 1 $940.00 $940.00", "Subtotal $5,790.00", "Sales tax $319.00", "Total $6,109.00", "Balance due $6,109.00"])
      expect(page).toContain(text);
    for (const text of ["Customer", "Juniper Events LLC", "Alex Example", "(555) 010-0199", "Invoice details", "Example Hall", "80 guests", "Salesperson: Sam Seller", "Payment", "Accepted: Card (Square), Zelle", "Zelle to pay@example.com", "Example gala", "Invoice #INV-1231", "Issue date"])
      expect(page).toContain(text);
    expect(page).not.toContain("Garden salad");
  });

  it("no due date and no \"Needs lines\", even with no lines", async () => {
    const empty = { ...invoice(), needsLines: true, content: { lines: [], adjustments: [], paymentText: "" }, amountTotal: 0, paidToDate: 0, balanceDue: 0 };
    const [page] = await pdfText(buildInvoiceModel(empty, statement()));
    expect(page).not.toMatch(/needs lines/i);
    expect(page).not.toMatch(/due date|\bdue\b [A-Z]/i);
    expect(page).toContain("Subtotal $0.00");
    expect(page).toContain("Page 1 of 1");
  });

  it("company email and phone print in the header; blank ones leave no gap or label", async () => {
    const both = buildInvoiceModel({ ...invoice(), company: { ...invoice().company, email: "hello@example-catering.test", phone: "(555) 010-0100" } }, statement());
    expect(plainText(both.body.slice(0, 1))).toContain("hello@example-catering.test | (555) 010-0100");
    const phoneOnly = buildInvoiceModel({ ...invoice(), company: { ...invoice().company, email: "", phone: "(555) 010-0100" } }, statement());
    expect(plainText(phoneOnly.body.slice(0, 1))).toContain("100 Example Way\n(555) 010-0100");
    const blank = buildInvoiceModel(invoice(), statement());
    expect(plainText(blank.body.slice(0, 1)).split(" | ")[0]).toBe("Example Catering\n100 Example Way");
    // An invoice made before the fields existed uses the company's current ones.
    const older = buildInvoiceModel(invoice(), statement({ company: { email: "office@example-catering.test", phone: "" } }));
    expect(plainText(older.body.slice(0, 1))).toContain("100 Example Way\noffice@example-catering.test");
    const [page] = await pdfText(both);
    expect(page).toContain("hello@example-catering.test | (555) 010-0100");
  });

  it("a fully paid invoice shows Total paid, Balance due $0.00 and the payment", async () => {
    const total = invoiceFigures(sectioned, 0).total;
    const paid = { ...invoice(), status: "paid" as const, content: sectioned, amountTotal: total, paidToDate: total, balanceDue: 0 };
    const [page] = await pdfText(buildInvoiceModel(paid, statement({ payments: [{ receivedOn: "2026-12-30", method: "zelle", amountCents: total }] })));
    expect(page).toContain("Total paid $6,109.00");
    expect(page).toContain("Balance due $0.00");
    expect(page).toContain("Payments");
    expect(page).toContain("Dec 30, 2026 (Zelle) $6,109.00");
    const [unpaid] = await pdfText(buildInvoiceModel({ ...paid, paidToDate: 0 }, statement()));
    expect(unpaid).not.toContain("Total paid");
    expect(unpaid).not.toContain("Payments");
  });

  it("a long invoice prints Page 1 of 2 and Page 2 of 2", async () => {
    const many = { ...sectioned, lines: Array.from({ length: 45 }, (_, index) => ({ id: `fees:${index}`, section: "Fees", description: `Example fee ${index + 1}`, amountCents: 1000 })) };
    const pages = await pdfText(buildInvoiceModel({ ...invoice(), content: many }, statement()));
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain("Page 1 of 2");
    expect(pages[1]).toContain("Page 2 of 2");
  });

  it("prints the template's locked text as notes, not its INVOICE heading, and keeps its style", () => {
    const sample = invoice();
    sample.template = templateContentSchema.parse({ ...sample.template, style: { ...sample.template.style, accent: "#8DB86B" }, blocks: [...sample.template.blocks, { id: "terms", kind: "locked", content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Thank you for choosing us." }] }] } }] });
    const model = buildInvoiceModel(sample, statement());
    const text = plainText(model.body);
    expect(text).toContain("Notes\nThank you for choosing us.");
    expect(text).not.toContain("INVOICE");
    expect(model.body.find((block) => block.kind === "rule")).toMatchObject({ color: "8DB86B", width: 4 });
    expect(model.page).toMatchObject({ font: "Helvetica", pageNumbers: "of" });
  });

  it("prints View online and its QR code only while Square has an invoice for it", async () => {
    const url = "https://square.example/pay/invoice-1";
    const linksOf = async (squareInvoiceUrl: string | null) => {
      const { bytes } = await renderPdf(buildInvoiceModel({ ...invoice(), method: "card", squareInvoiceUrl }), nodeFonts, "Example CRM", "INV-1231");
      const page = await (await pdfjs.getDocument({ data: bytes.slice() }).promise).getPage(1);
      const images = (await page.getOperatorList()).fnArray.filter((one) => one === pdfjs.OPS.paintImageXObject).length;
      return { links: (await page.getAnnotations()).map((one: { url?: string }) => one.url), images };
    };
    const pictures = (squareInvoiceUrl: string | null) => plainText(buildInvoiceModel({ ...invoice(), squareInvoiceUrl }).body);
    expect(pictures(url)).toContain("View online");
    expect(pictures(null)).not.toContain("View online");
    expect(plainText(buildInvoiceModel(invoice()).body)).not.toContain("View online");
    expect(await linksOf(url)).toEqual({ links: [url], images: 1 });
    expect(await linksOf(null)).toEqual({ links: [], images: 0 });
  });
  it("sizes the logo from the image's own proportions", () => {
    const png = new Uint8Array(24);
    png.set([0, 0, 2, 88], 16); png.set([0, 0, 0, 200], 20);
    expect(imageSize(png, "png")).toEqual({ width: 600, height: 200 });
    const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 120, 1, 44, 3]);
    expect(imageSize(jpg, "jpg")).toEqual({ width: 300, height: 120 });
  });
});

// The Invoice page's Edit keeps Line items, Fees, discounts and
// taxes and Payment instructions in one draft, amounts as typed; Subtotal,
// Total and Balance due follow it, and Save changes sends all of it at once.
describe("Invoice page draft and totals", () => {
  it("adds a line and a fee: Subtotal, Total and Balance due follow the draft as it is typed", () => {
    const draft = invoiceDraftOf(content);
    expect(invoiceFigures(invoiceContentOf(draft), 50000)).toEqual({ subtotal: 100000, total: 116000, balanceDue: 66000 });
    draft.lines.push({ id: "bar", section: "Bar", description: "Full bar, 5 hours", amount: "294" });
    draft.adjustments.push({ key: "delivery", label: "Delivery fee", amount: "75.50" });
    expect(invoiceFigures(invoiceContentOf(draft), 50000)).toEqual({ subtotal: 129400, total: 152950, balanceDue: 102950 });
    // An amount still being typed counts as $0 in the totals.
    draft.lines[1].amount = "";
    expect(invoiceFigures(invoiceContentOf(draft), 50000).subtotal).toBe(100000);
  });
  it("saves every card's part in one content, keeping each fee's type", () => {
    const draft = invoiceDraftOf(content);
    expect(draft.lines[0].amount).toBe("1000.00");
    expect(invoiceContentOf(draft)).toEqual(content);
    draft.adjustments.push({ key: "discount", label: "Discount", amount: "-200" });
    draft.paymentText = "Changed";
    expect(invoiceContentOf(draft)).toEqual({ ...content, adjustments: [...content.adjustments, { label: "Discount", amountCents: -20000 }], paymentText: "Changed" });
    expect(invoiceFigures(invoiceContentOf(draft), 50000)).toEqual({ subtotal: 100000, total: 96000, balanceDue: 46000 });
    expect(invoiceFigures(content, 200000).balanceDue).toBe(0);
  });
  it("names the first line or fee that stops Save changes", () => {
    const problem = (draft: ReturnType<typeof invoiceDraftOf>) => invoiceChecks.map((check) => check(draft)).find(Boolean) ?? null;
    const draft = invoiceDraftOf(content);
    expect(problem(draft)).toBeNull();
    draft.lines.push({ id: "new", section: "", description: " ", amount: "" });
    expect(problem(draft)).toEqual({ field: "lines.new.description", message: "Line items › Line 2: enter a description." });
    draft.lines[1].description = "Dessert table";
    expect(problem(draft)).toEqual({ field: "lines.new.amount", message: "Line items › Line 2: enter an amount of $0 or more." });
    draft.lines[1].amount = "-5";
    expect(problem(draft)?.field).toBe("lines.new.amount");
    draft.lines[1].amount = "250";
    draft.adjustments.push({ key: "blank", label: "", amount: "10" });
    expect(problem(draft)).toEqual({ field: "adjustments.blank.label", message: "Fees, discounts and taxes › Row 3: enter what it is." });
  });
});
