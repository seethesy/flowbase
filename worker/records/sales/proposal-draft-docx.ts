import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { fillPlaceholders, type DraftValues } from "../../../shared/proposal-drafts";
import { formatCents, pricingTotals, type ProposalPricing } from "../../../shared/proposal-pricing";

// Fills a Word template's [placeholders] (generator). Runs
// in the Worker, so drafts are made without a browser (option A).
// Word splits text into runs, so a placeholder can span several <w:t> elements:
// each paragraph's text is filled as a whole, written into its first text run,
// and its other text runs are emptied. Everything else in the file is kept.

const PARAGRAPH = /<w:p[\s>][\s\S]*?<\/w:p>/g;
const TEXT_RUN = /<w:t(\s[^>]*)?>([^<]*)<\/w:t>/g;
// The document body, headers and footers.
const PARTS = /^word\/(document|header\d*|footer\d*)\.xml$/;

const decode = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const encode = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function fillWordXml(xml: string, values: DraftValues) {
  const unfilled: string[] = [];
  const filled = xml.replace(PARAGRAPH, (paragraph) => {
    const runs = [...paragraph.matchAll(TEXT_RUN)];
    if (!runs.length) return paragraph;
    const text = runs.map((run) => decode(run[2])).join("");
    if (!text.includes("[")) return paragraph;
    const result = fillPlaceholders(text, values);
    unfilled.push(...result.unfilled);
    if (result.text === text) return paragraph;
    let index = 0;
    return paragraph.replace(TEXT_RUN, () =>
      index++ === 0 ? `<w:t xml:space="preserve">${encode(result.text)}</w:t>` : "<w:t></w:t>",
    );
  });
  return { xml: filled, unfilled };
}

export function fillDocxTemplate(template: Uint8Array, values: DraftValues) {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(template);
  } catch {
    throw new Error("The proposal template is not a Word (.docx) file.");
  }
  if (!entries["word/document.xml"]) throw new Error("The proposal template has no document body.");
  const unfilled: string[] = [];
  const out: Record<string, Uint8Array> = {};
  for (const [name, bytes] of Object.entries(entries)) {
    if (!PARTS.test(name)) {
      out[name] = bytes;
      continue;
    }
    const result = fillWordXml(strFromU8(bytes), values);
    unfilled.push(...result.unfilled);
    out[name] = strToU8(result.xml);
  }
  return { bytes: zipSync(out), unfilled: [...new Set(unfilled)] };
}

// The proposal's priced line items as a Word table, with its subtotal
// and total. A template paragraph that is only a pricing placeholder ([Pricing],
// [Pricing table], [Line items], [Prices]) is replaced by it; otherwise the table
// follows the rest of the document under a "Pricing" heading.
const PRICING_PLACEHOLDER = /^\s*\[\s*(pricing|pricing table|line items|prices|price list)\s*\]\s*$/i;
export const isPricingPlaceholder = (label: string) => PRICING_PLACEHOLDER.test(`[${label}]`);

const run = (text: string, bold = false) =>
  `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${encode(text)}</w:t></w:r>`;
const cell = (lines: string[], options: { bold?: boolean; right?: boolean } = {}) =>
  `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${(lines.length ? lines : [""]).map((text, index) =>
    `<w:p>${options.right ? '<w:pPr><w:jc w:val="right"/></w:pPr>' : ""}${run(text, options.bold && index === 0)}</w:p>`).join("")}</w:tc>`;
const row = (cells: string[], header = false) =>
  `<w:tr>${header ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells.join("")}</w:tr>`;
const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;

export function pricingTableXml(pricing: ProposalPricing) {
  const { lineTotals, percentTotals } = pricingTotals(pricing.lines, pricing.percentRows);
  const header = row(["Section", "Item", "Qty", "Unit price", "Total"].map((text, index) =>
    cell([text], { bold: true, right: index >= 2 })), true);
  const lines = pricing.lines.map((line) => row([
    cell([line.section]),
    cell([line.name, ...(line.notes.trim() ? [line.notes.trim()] : [])]),
    cell([line.quantity === null ? "" : String(line.quantity)], { right: true }),
    cell([line.unitPriceCents === null ? "—" : formatCents(line.unitPriceCents)], { right: true }),
    cell([formatCents(lineTotals.get(line.id) ?? 0)], { right: true }),
  ]));
  const sum = (label: string, cents: number) => row([
    cell([]), cell([label], { bold: true }), cell([]), cell([]), cell([formatCents(cents)], { bold: true, right: true }),
  ]);
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders></w:tblPr>`
    + `<w:tblGrid>${'<w:gridCol w:w="1800"/><w:gridCol w:w="3600"/><w:gridCol w:w="900"/><w:gridCol w:w="1500"/><w:gridCol w:w="1500"/>'}</w:tblGrid>`
    + header + lines.join("") + sum("Subtotal", pricing.subtotalCents)
    + pricing.percentRows.map((row) => sum(`${row.label} (${row.percent}%)`, percentTotals.get(row.id) ?? 0)).join("")
    + sum("Total", pricing.totalCents)
    + "</w:tbl>";
}

// Puts the pricing table into a filled document's body.
export function addPricingTable(docx: Uint8Array, pricing: ProposalPricing) {
  const entries = unzipSync(docx);
  const body = entries["word/document.xml"];
  if (!body) throw new Error("The proposal template has no document body.");
  const xml = strFromU8(body);
  const table = pricingTableXml(pricing);
  let placed = false;
  let next = xml.replace(PARAGRAPH, (paragraph) => {
    if (placed) return paragraph;
    const text = [...paragraph.matchAll(TEXT_RUN)].map((match) => decode(match[2])).join("");
    if (!PRICING_PLACEHOLDER.test(text)) return paragraph;
    placed = true;
    // A table can't end a cell or the body, so a paragraph follows it.
    return `${table}<w:p/>`;
  });
  if (!placed) {
    const appended = `<w:p><w:pPr><w:spacing w:before="240"/></w:pPr>${run("Pricing", true)}</w:p>${table}<w:p/>`;
    const sectPr = next.lastIndexOf("<w:sectPr");
    const end = next.lastIndexOf("</w:body>");
    const at = sectPr > -1 && sectPr < end ? sectPr : end;
    if (at < 0) throw new Error("The proposal template has no document body.");
    next = next.slice(0, at) + appended + next.slice(at);
  }
  return zipSync({ ...entries, "word/document.xml": strToU8(next) });
}
