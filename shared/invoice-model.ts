import { invoiceBalance, invoiceTotal, type Invoice, type InvoiceContent, type InvoiceStatement } from "./invoices";
import { fillTokens, pricedSectionLabels, type RichNode } from "./document-template";
import { formatCents, paymentMethodLabels } from "./payments";
import { formatLongDate } from "./time";
import { cell, paragraph, rule, text, type DocBlock, type DocCell, type DocImage, type DocModel, type DocParagraph, type DocTable } from "./doc-model";
import { qrImage } from "./qr-image";
import { imageFromSrc, tiptapToModel } from "./tiptap-doc";
import { counted } from "./plural";

// The invoice PDF is a fixed statement, like a payment processor's:
// company header, the event as title, Customer / Invoice details / Payment
// columns, one item row per section and per fee, the totals, the payments and
// "Page X of Y". The template gives only its style (fonts, accent colour) and
// its locked text, printed as notes at the end. A card invoice that is out in
// Square ends with its "View online" link and QR code. No due date, and never
// "Needs lines" (the Invoice page still warns).

export type StatementRow = { label: string; amountCents: number };

// Section names as the statement prints them.
const statementLabels: Record<string, string> = {
  [pricedSectionLabels.catering_quote.toLowerCase()]: "Food",
  [pricedSectionLabels.drinks.toLowerCase()]: "Beverages",
};
const isFeeSection = (section: string) => section.trim().toLowerCase() === pricedSectionLabels.fees.toLowerCase();

// Item rows: the lines grouped by section in their order (Food, Beverages,
// Staffing, Rentals…), each fee line and each "fee" adjustment as its own row.
// Totals: every other adjustment (discounts, taxes, untyped), under Subtotal.
export function statementRows(content: InvoiceContent) {
  const items: StatementRow[] = [];
  const bySection = new Map<string, StatementRow>();
  for (const line of content.lines) {
    if (isFeeSection(line.section)) {
      // An older invoice has one "fees" line for all of them.
      items.push({ label: line.id === "fees" ? pricedSectionLabels.fees : line.description.split("\n")[0].trim() || "Fee", amountCents: line.amountCents });
      continue;
    }
    const name = line.section.trim() || "Other";
    const key = name.toLowerCase();
    const row = bySection.get(key);
    if (row) row.amountCents += line.amountCents;
    else {
      const made = { label: statementLabels[key] ?? name, amountCents: line.amountCents };
      bySection.set(key, made);
      items.push(made);
    }
  }
  for (const line of content.adjustments) if (line.type === "fee") items.push({ label: line.label, amountCents: line.amountCents });
  const totals = content.adjustments.filter((line) => line.type !== "fee").map((line) => ({ label: line.label, amountCents: line.amountCents }));
  return { items, subtotal: items.reduce((sum, row) => sum + row.amountCents, 0), totals };
}

// The statement's facts when none were read (the template preview).
export const statementFrom = (invoice: Invoice): InvoiceStatement => ({
  customer: { name: invoice.clientName, contact: "", email: invoice.recipient, phone: "" },
  details: { venue: "", guestCount: null, salesperson: "" },
  acceptedMethods: invoice.method ? [paymentMethodLabels[invoice.method]] : [],
  payments: [],
  company: { email: "", phone: "" },
});

const TEXT = "1f2328";
const MUTED = "5f6670";
const DIVIDER = "d0d4d9";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (date: string) => {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  return year && month && day ? `${MONTHS[month - 1]} ${day}, ${year}` : date;
};
const lines = (values: (string | false | null | undefined)[]) => values.filter((value): value is string => Boolean(value && value.trim()));
const para = (value: string, style: { bold?: boolean; size?: number; color?: string } = {}, align?: DocParagraph["align"]) =>
  paragraph([text(value, style)], align ? { align } : {});
const grid = (rows: DocCell[][], widths: number[]): DocTable => ({ kind: "table", borders: false, widths, rows: rows.map((cells) => ({ cells })) });

// The logo at its own proportions, within 140 × 64 px.
function logoImage(src: string, alt: string): DocImage | null {
  const probe = imageFromSrc(src, 1, 1, alt);
  if (!probe) return null;
  const size = imageSize(probe.data, probe.type) ?? { width: 250, height: 100 };
  const scale = Math.min(140 / size.width, 64 / size.height);
  return { ...probe, width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}
export function imageSize(data: Uint8Array, type: DocImage["type"]): { width: number; height: number } | null {
  const at = (index: number) => (data[index] << 8) | data[index + 1];
  if (type === "png" && data.length >= 24) return { width: (at(16) << 16) | at(18), height: (at(20) << 16) | at(22) };
  if (type === "jpg") {
    for (let index = 2; index + 9 < data.length;) {
      if (data[index] !== 0xff) return null;
      const marker = data[index + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: at(index + 7), height: at(index + 5) };
      index += 2 + at(index + 2);
    }
  }
  return null;
}

// The preview and stored PDF share the document model/layout/renderer.
export function buildInvoiceModel(invoice: Invoice, statement: InvoiceStatement = statementFrom(invoice)): DocModel {
  const { content, template, company } = invoice;
  const style = template.style;
  const accent = style.accent.replace("#", "");
  const body: DocBlock[] = [];

  // Header: logo, company name, address, email and phone; invoice number and issue date.
  const email = company.email ?? statement.company.email;
  const phone = company.phone ?? statement.company.phone;
  const companyLines = [
    para(company.name, { bold: true }),
    ...lines(company.address.split("\n")).map((line) => para(line)),
    ...lines([[email, phone].filter((one) => one?.trim()).join(" | ")]).map((line) => para(line)),
  ];
  const right = cell([para(`Invoice #${invoice.number}`, { bold: true }, "right"), para(" ", {}, "right"), para("Issue date", { bold: true }, "right"), para(shortDate(invoice.createdAt), {}, "right")]);
  const logo = company.logo ? logoImage(company.logo, company.name) : null;
  body.push(logo
    ? grid([[cell([paragraph([logo])]), cell(companyLines), right]], [1.4, 3.2, 2])
    : grid([[cell(companyLines), right]], [4.6, 2]));
  body.push(rule(accent, 4, { spaceBefore: 8, spaceAfter: 14 }));

  // The event as the title.
  body.push(grid([[cell([paragraph([text(invoice.eventTitle || "Invoice", { bold: true, size: 20 })], { heading: 1 }), para(formatLongDate(invoice.eventDate), { color: MUTED })])]], [1]));
  body.push(rule(DIVIDER, 1, { spaceBefore: 10, spaceAfter: 4 }));

  // Customer, Invoice details and Payment. No due date.
  const { customer, details } = statement;
  const column = (title: string, values: string[]) => cell([para(title, { bold: true }), ...values.map((value) => para(value))]);
  body.push(grid([[
    column("Customer", lines([customer.name, customer.contact, customer.email, customer.phone])),
    column("Invoice details", lines([formatLongDate(invoice.eventDate), details.venue, details.guestCount !== null && counted(details.guestCount, "guest"), details.salesperson && `Salesperson: ${details.salesperson}`])),
    column("Payment", lines([statement.acceptedMethods.length > 0 && `Accepted: ${statement.acceptedMethods.join(", ")}`, ...content.paymentText.split("\n")])),
  ]], [1, 1, 1]));
  body.push(rule(DIVIDER, 1, { spaceBefore: 4, spaceAfter: 2 }));

  // Items: one row per section and per fee.
  const { items, subtotal, totals } = statementRows(content);
  const money = (cents: number, style: { bold?: boolean; size?: number } = {}) => cell([para(formatCents(cents), style, "right")]);
  const itemWidths = [4.4, 1.2, 1.5, 1.5];
  body.push(grid([[cell([para("Items", { bold: true })]), cell([para("Quantity", { bold: true }, "right")]), cell([para("Price", { bold: true }, "right")]), cell([para("Amount", { bold: true }, "right")])]], itemWidths));
  body.push(rule(DIVIDER, 1, { spaceBefore: 0, spaceAfter: 2 }));
  if (items.length) body.push(grid(items.map((row) => [cell([para(row.label)]), cell([para("1", {}, "right")]), money(row.amountCents), money(row.amountCents)]), itemWidths));
  body.push(rule(DIVIDER, 1, { spaceBefore: 2, spaceAfter: 2 }));

  // Totals: Subtotal, discounts and taxes, then a large Total ("Total paid"
  // once nothing is owed) and Balance due.
  const total = invoiceTotal(content);
  const balance = invoiceBalance(total, invoice.paidToDate);
  const paid = balance === 0 && total > 0;
  const totalWidths = [2.6, 3, 1.6];
  const totalRow = (label: string, cents: number, style: { bold?: boolean; size?: number } = {}) => [cell(""), cell([para(label, style)]), money(cents, style)];
  body.push(grid([totalRow("Subtotal", subtotal), ...totals.map((row) => totalRow(row.label, row.amountCents))], totalWidths));
  body.push(rule(DIVIDER, 1, { spaceBefore: 2, spaceAfter: 2 }));
  body.push(grid([totalRow(paid ? "Total paid" : "Total", total, { bold: true, size: 16 }), totalRow("Balance due", balance, { bold: true })], totalWidths));
  body.push(rule(DIVIDER, 1, { spaceBefore: 2, spaceAfter: 6 }));

  // Payments received.
  if (statement.payments.length) {
    body.push(grid([
      [cell([para("Payments", { bold: true })]), cell("")],
      ...statement.payments.map((payment) => [cell([para(`${shortDate(payment.receivedOn)} (${paymentMethodLabels[payment.method]})`)]), money(payment.amountCents)]),
    ], [5, 1.6]));
  }

  // The template's locked text, as notes.
  const values = { clientName: invoice.clientName, eventTitle: invoice.eventTitle, date: formatLongDate(invoice.eventDate), email: invoice.recipient };
  const fill = (node: RichNode): RichNode => ({ ...node, ...(node.text !== undefined && { text: fillTokens(node.text, values) }), ...(node.content && { content: node.content.map(fill) }) });
  const notes = template.blocks.flatMap((block) => block.kind === "locked" ? tiptapToModel(fill(block.content)) : [])
    .filter((block) => block.kind !== "paragraph" || block.content.some((part) => part.kind !== "text" || part.text.trim()))
    // The default template's "INVOICE" heading isn't a note.
    .filter((block) => block.kind !== "paragraph" || !/^invoice$/i.test(block.content.map((part) => (part.kind === "text" ? part.text : "")).join("").trim()))
    .map((block) => block.kind === "paragraph" && block.heading ? { ...block, heading: undefined, content: block.content.map((part) => part.kind === "text" ? { ...part, bold: true } : part) } : block);
  if (notes.length) body.push(paragraph([text("Notes", { bold: true })], { spaceBefore: 10 }), ...notes);

  // Where the client pays online, while Square has an invoice for it.
  if (invoice.squareInvoiceUrl) {
    const link = invoice.squareInvoiceUrl;
    if (statement.payments.length || notes.length) body.push(rule(DIVIDER, 1, { spaceBefore: 10, spaceAfter: 6 }));
    body.push(grid([[
      cell([paragraph([qrImage(link, 96)])]),
      cell([para(" "), paragraph([text("View online", { bold: true, underline: true, color: accent, link })]), para("Open the link or scan the code to see this invoice and pay by card.", { color: MUTED })]),
    ]], [1, 5]));
  }

  return {
    header: [], footer: [], body,
    page: { margins: { top: style.margins.top * 72, bottom: style.margins.bottom * 72, left: style.margins.side * 72, right: style.margins.side * 72 }, font: style.bodyFont, headingFont: style.headingFont, fontSize: 10, color: TEXT, pageNumbers: "of" },
  };
}

// The Invoice page's Edit: Line items, Fees, discounts and taxes
// and Payment instructions in one draft, each amount as typed ("12.50"), saved
// together in one update.
export type InvoiceDraftLine = { id: string; section: string; description: string; amount: string };
export type InvoiceDraftAdjustment = { key: string; label: string; amount: string; type?: "fee" | "discount" | "tax" };
export type InvoiceDraft = { lines: InvoiceDraftLine[]; adjustments: InvoiceDraftAdjustment[]; paymentText: string };
const dollarsOf = (cents: number) => (cents / 100).toFixed(2);
const isAmount = (amount: string) => amount.trim() !== "" && Number.isFinite(Number(amount));
const centsOf = (amount: string) => (isAmount(amount) ? Math.round(Number(amount) * 100) : 0);
export const invoiceDraftOf = (content: InvoiceContent): InvoiceDraft => ({
  lines: content.lines.map(({ id, section, description, amountCents }) => ({ id, section, description, amount: dollarsOf(amountCents) })),
  adjustments: content.adjustments.map(({ label, amountCents, type }, index) => ({ key: `adjustment-${index}`, label, amount: dollarsOf(amountCents), ...(type && { type }) })),
  paymentText: content.paymentText,
});
// The content the draft saves, and the page's totals while typing: an amount
// that isn't a number yet counts as $0 (the checks stop it being saved).
export const invoiceContentOf = (draft: InvoiceDraft): InvoiceContent => ({
  lines: draft.lines.map(({ id, section, description, amount }) => ({ id, section, description, amountCents: centsOf(amount) })),
  adjustments: draft.adjustments.map(({ label, amount, type }) => ({ label, amountCents: centsOf(amount), ...(type && { type }) })),
  paymentText: draft.paymentText,
});
// What Save changes checks, in reading order: each line (a description, an
// amount of $0 or more), then each fee, discount or tax (what it is, an
// amount). The field is the input's data-edit-field.
export type InvoiceProblem = { field: string; message: string };
export const invoiceChecks: readonly ((draft: InvoiceDraft) => InvoiceProblem | null)[] = [
  (draft) => {
    for (const [index, line] of draft.lines.entries()) {
      const where = `Line Items › Line ${index + 1}`;
      if (!line.description.trim()) return { field: `lines.${line.id}.description`, message: `${where}: enter a description.` };
      if (!isAmount(line.amount) || Number(line.amount) < 0) return { field: `lines.${line.id}.amount`, message: `${where}: enter an amount of $0 or more.` };
    }
    return null;
  },
  (draft) => {
    for (const [index, line] of draft.adjustments.entries()) {
      const where = `Fees, discounts and taxes › Row ${index + 1}`;
      if (!line.label.trim()) return { field: `adjustments.${line.key}.label`, message: `${where}: enter what it is.` };
      if (!isAmount(line.amount)) return { field: `adjustments.${line.key}.amount`, message: `${where}: enter an amount (a discount is below $0).` };
    }
    return null;
  },
];
// Subtotal (the lines), Total (with fees, discounts and taxes) and Balance due
// (after what was paid), as the page's cards and At a glance show them.
export function invoiceFigures(content: InvoiceContent, paidToDate: number) {
  const subtotal = content.lines.reduce((sum, line) => sum + line.amountCents, 0);
  const total = invoiceTotal(content);
  return { subtotal, total, balanceDue: invoiceBalance(total, paidToDate) };
}
