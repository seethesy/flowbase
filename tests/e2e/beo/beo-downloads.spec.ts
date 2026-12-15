import { choose } from "../dropdown";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { beoPartLabels, beoParts } from "../../../shared/beo";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";

// FLOW-402 AC2/AC3: a BEO downloads as a PDF of its print layout (made in the
// browser, not the print dialog) and as a Word file with every section, from the
// print view and from the BEO page.

const seedBeo = async () => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  return browserDb(async (db) => {
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id, status: "approved", approvedAt: new Date(), components: "food, drinks" }).returning();
    await db.insert(s.beoAreas).values({ beoId: beo.id, eventId: fallGala().id, kind: "layout", name: "Ballroom" });
    await db.insert(s.beoChecklistItems).values({ beoId: beo.id, eventId: fallGala().id, section: "Load-out", label: "Strip linens" });
    return beo;
  });
};
const labels = beoParts.filter((part) => part !== "header").map((part) => beoPartLabels[part].toUpperCase());

test("the print view downloads the BEO as a PDF and as Word", async ({ page }) => {
  // Drawing the pages in the browser takes longer than a usual step.
  test.setTimeout(120_000);
  await seedBeo();
  await page.goto(`/#/print/events/${fallGala().id}/beo`);
  await expect(page.getByRole("heading", { name: "BEO Fall gala", level: 1 })).toBeVisible();
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["data:", "blob:"].includes(url.protocol) && url.origin !== new URL(page.url()).origin) outside.push(request.url());
  });
  const menu = page.locator(".print-toolbar .download-menu");

  await menu.getByLabel("Download BEO Fall gala", { exact: true }).click();
  const [pdf] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), menu.getByRole("button", { name: "PDF" }).click()]);
  expect(pdf.suggestedFilename()).toBe("Fall gala - BEO.pdf");
  const bytes = await readFile((await pdf.path())!);
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  // A real PDF of Letter pages.
  const made = await PDFDocument.load(bytes);
  expect(made.getPageCount()).toBeGreaterThanOrEqual(1);
  expect(made.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  // The off-screen copy used to draw it is gone.
  await expect(page.locator(".beo-pdf-host")).toHaveCount(0);

  await menu.getByLabel("Download BEO Fall gala", { exact: true }).click();
  const [word] = await Promise.all([page.waitForEvent("download"), menu.getByRole("button", { name: "Word (.docx)" }).click()]);
  expect(word.suggestedFilename()).toBe("Fall gala - BEO.docx");
  const document = strFromU8(unzipSync(await readFile((await word.path())!))["word/document.xml"]);
  for (const label of labels) expect(document).toContain(label);
  expect(document).toContain("BEO Fall gala");
  expect(document).toContain("Strip linens");
  expect(document).toContain("food, drinks");
  expect(outside).toEqual([]);
});

test("the BEO page's More downloads Word and PDF (FLOW-612)", async ({ page }) => {
  test.setTimeout(120_000);
  const beo = await seedBeo();
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  const more = page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "More", exact: true });
  const [word] = await Promise.all([page.waitForEvent("download"), choose(more, { label: "Download Word" })]);
  expect(word.suggestedFilename()).toBe("Fall gala - BEO.docx");
  const [pdf] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), choose(more, { label: "Download PDF" })]);
  expect(pdf.suggestedFilename()).toBe("Fall gala - BEO.pdf");
});
