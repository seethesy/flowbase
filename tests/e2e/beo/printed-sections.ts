import { expect, type Locator, type Page } from "@playwright/test";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

// Which of a BEO's sections are on its drawn pages and in its PDF. The Menu's
// heading can name the guests ("MENU FOR 64 GUESTS"); here it is MENU.

export const beoHeadings = [
  "GUEST RESTRICTIONS", "EVENT SUMMARY", "MENU", "DRINKS", "STAFF", "TIMELINE", "RUN OF SHOW", "LAYOUT", "SETUP / DECOR", "CLEANUP CHECKLIST",
  "INVENTORY PULL LISTS", "PHOTOS", "ADDITIONAL NOTES",
];
const headingOf = (line: string) => beoHeadings.find((heading) => line === heading || (heading === "MENU" && /^MENU FOR \d+ GUESTS$/.test(line)));

// The drawn pages in `root`: the BEO page's Document card, the print view or the offline copy.
export const drawnPages = (root: Page | Locator) => root.locator("svg.document-preview-page");
export async function drawnLines(root: Page | Locator): Promise<string[]> {
  await expect(drawnPages(root).first()).toBeVisible();
  return (await drawnPages(root).locator("text").allTextContents()).map((line) => line.trim()).filter(Boolean);
}
export const drawnHeadings = async (root: Page | Locator) => (await drawnLines(root)).flatMap((line) => headingOf(line) ?? []);

// Keeps what the page makes blob: links of, so that a file can be read with the
// network off too. Call it before the first page.goto.
type Kept = { keptBlobs: Record<string, Blob> };
export const keepBlobs = (page: Page) =>
  page.addInitScript(() => {
    const kept: Record<string, Blob> = {};
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (source) => {
      const url = make(source);
      if (source instanceof Blob) kept[url] = source;
      return url;
    };
    Object.assign(window, { keptBlobs: kept });
  });
export const blobBytes = async (page: Page, url: string) =>
  Uint8Array.from(await page.evaluate(async (from) => Array.from(new Uint8Array(await (window as unknown as Kept).keptBlobs[from].arrayBuffer())), url));

// A PDF's sections, in the order they are drawn.
export async function pdfHeadings(bytes: Uint8Array): Promise<string[]> {
  const pdf = await pdfjs.getDocument({ data: Uint8Array.from(bytes) }).promise;
  let text = "";
  for (let number = 1; number <= pdf.numPages; number += 1)
    text += (await (await pdf.getPage(number)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join("");
  // Spaces aren't always in a PDF's text.
  const squashed = text.replace(/\s+/g, "");
  return beoHeadings.map((heading) => ({ heading, at: squashed.indexOf(heading.replace(/\s+/g, "")) }))
    .filter((one) => one.at >= 0).sort((a, b) => a.at - b.at).map((one) => one.heading);
}
