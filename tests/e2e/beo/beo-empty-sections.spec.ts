import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { expect, test, type Page } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { expectPdfPrinted, stubPdfFramePrint } from "../print";
import { beoHeadings, blobBytes, drawnHeadings, drawnLines, keepBlobs, pdfHeadings } from "./printed-sections";

// A section with nothing in it is on none of the BEO's pages or files, and its
// card in the BEO editor says so. Drinks alone always prints, and says that there
// are none. Invented names only.

// A BEO with something in its Event summary and cleanup checklist alone: no
// staff, timeline or equipment, an area that is only a name, and placeholders.
async function seedBeo(text: Partial<typeof s.beos.$inferInsert> = {}) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  return browserDb(async (db) => {
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id, runOfShowMode: "on", components: "food, drinks", setupDetails: "None", additionalNotes: "TBD", ...text }).returning();
    await db.insert(s.beoAreas).values({ beoId: beo.id, eventId: fallGala().id, kind: "layout", name: "Ballroom" });
    await db.insert(s.beoChecklistItems).values({ beoId: beo.id, eventId: fallGala().id, section: "Load-out", label: "Strip linens" });
    return beo.id;
  });
}
const beoPage = (beoId: string) => `/#/events/${fallGala().id}/beo/${beoId}`;
const documentCard = (page: Page) => page.locator('[data-block-id="document"]');
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const empty = ["Food", "Staff", "Setup and Decor List", "Schedule", "Run of the Show", "Layout", "Pull List", "Photos of the Space", "Custom Sections", "Additional Notes"];
// The guest restrictions print whatever they hold: not reviewed is something to read.
const filled = ["Event Summary", "Drinks", "Cleanup Checklist"];
const mark = (page: Page, name: string) => section(page, name).getByText("Not Printing", { exact: true });

test("empty sections are on none of the BEO page, the print view, Print, Open PDF, the PDF and Word", async ({ page, isMobile }) => {
  test.skip(isMobile, "The files are the same on every viewport.");
  // Drawing the pages in the browser takes longer than a usual step.
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const printed = ["GUEST RESTRICTIONS", "EVENT SUMMARY", "DRINKS", "CLEANUP CHECKLIST"];
  const beoId = await seedBeo();
  await stubPdfFramePrint(page);
  await keepBlobs(page);
  await page.goto(beoPage(beoId));
  const card = documentCard(page);
  const lines = await drawnLines(card);
  expect(await drawnHeadings(card)).toEqual(printed);
  expect(lines).toEqual(expect.arrayContaining(["BANQUET EVENT ORDER", "Fall gala", "No Drinks Added"]));
  expect(lines.join(" ")).not.toContain("Ballroom");

  await choose(card.getByRole("combobox", { name: "Print", exact: true }), "color");
  await expectPdfPrinted(page);
  expect(await pdfHeadings(await blobBytes(page, (await page.locator("iframe.print-pdf-frame").getAttribute("src"))!))).toEqual(printed);
  // Print made the PDF, so Open PDF is its link.
  const open = card.getByRole("link", { name: "Open PDF" });
  await expect(open).toHaveAttribute("href", /^blob:/);
  expect(await pdfHeadings(await blobBytes(page, (await open.getAttribute("href"))!))).toEqual(printed);

  // The BEO page with the page editor open.
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="beo.detail"] .page-header-right'));
  await expectNoCrowding(card.locator(".section-heading").first());
  await cancelEditing(page);

  // The print view is the page's document, line for line, and so are its files.
  await page.goto(`/#/print/events/${fallGala().id}/beo`);
  const view = page.locator(".offline-page");
  expect(await drawnLines(view)).toEqual(lines);
  const menu = view.locator(".download-menu");
  const download = async (format: string) => {
    await menu.getByLabel("Download BEO Fall gala", { exact: true }).click();
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), menu.getByRole("button", { name: format }).click()]);
    return readFile((await file.path())!);
  };
  expect(await pdfHeadings(await download("PDF"))).toEqual(printed);
  const xml = strFromU8(unzipSync(await download("Word (.docx)"))["word/document.xml"]);
  expect(beoHeadings.filter((heading) => xml.includes(`>${heading}`))).toEqual(printed);
});

test("the BEO editor shows every section, the empty ones marked as not printing until they have something", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const beoId = await seedBeo();
  await page.goto(`${beoPage(beoId)}/edit`);
  const notes = section(page, "Additional Notes").getByRole("textbox");
  await expect(notes).toBeEnabled();
  for (const name of empty) await expect(mark(page, name), name).toBeVisible();
  for (const name of filled) {
    await expect(section(page, name)).toBeVisible();
    await expect(mark(page, name), name).toHaveCount(0);
  }

  // The mark goes as soon as there is something to print, and comes back.
  await notes.fill("Synthetic: bring extra ice");
  await expect(mark(page, "Additional Notes")).toHaveCount(0);
  await notes.fill("Not set.");
  await expect(mark(page, "Additional Notes")).toBeVisible();
  await notes.fill("Synthetic: bring extra ice");
  await section(page, "Setup and Decor List").getByLabel("Setup details").fill("Synthetic: linens on all tables");
  await expect(mark(page, "Setup and Decor List")).toHaveCount(0);
  await page.locator(".structured-editor").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });

  // Each prints in its own place.
  await page.goto(beoPage(beoId));
  await expect.poll(() => drawnHeadings(documentCard(page))).toEqual(["GUEST RESTRICTIONS", "EVENT SUMMARY", "DRINKS", "SETUP AND DECOR LIST", "ADDITIONAL NOTES", "CLEANUP CHECKLIST"]);
});

test("the editor's marked cards are not crowded at 1280×800 with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${beoPage(await seedBeo())}/edit`);
  await expect(section(page, "Additional Notes").getByRole("textbox")).toBeEnabled();
  // A custom section has its own mark: its title alone prints nothing.
  await choose(page.getByRole("combobox", { name: "Add Section", exact: true }), { label: "Custom Section" });
  await page.getByLabel("Title of Custom Section 1").fill("Synthetic parking");
  await expect(mark(page, "Custom Sections")).toHaveCount(1);
  await startEditing(page);
  await expect(mark(page, "Staff")).toBeVisible();
  for (const name of [...filled, ...empty]) await expectNoCrowding(section(page, name));
});
