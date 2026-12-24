import type { Page } from "@playwright/test";
import * as s from "../../../worker/db/schema";
import { expect, test } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { confirmNone, confirmer, restrictionsBlock, sampleRestrictions, saveRestrictions } from "../restrictions";
import { blobBytes, drawnHeadings, drawnLines, drawnPages, keepBlobs, pdfHeadings } from "./printed-sections";

// The guest restrictions block at the top of the BEO: its page, the print view,
// the PDF and the editor. Invented tags and names only.

async function seedBeo() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 137 }] });
  return browserDb(async (db) => {
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id, additionalNotes: "Synthetic: bring extra ice" }).returning();
    return beo.id;
  });
}
const beoPage = (beoId: string) => `/#/events/${fallGala().id}/beo/${beoId}`;
const documentCard = (page: Page) => page.locator('[data-block-id="document"]');
const words = [...sampleRestrictions.guestAllergies, ...sampleRestrictions.guestDietary];

test("the BEO opens with the event's allergy and dietary tags, on its page, in the print view and in the PDF", async ({ page, isMobile }) => {
  test.skip(isMobile, "The document is the same on every viewport.");
  test.setTimeout(120_000);
  const beoId = await seedBeo();
  await saveRestrictions(fallGala().id);
  await keepBlobs(page);
  await page.goto(beoPage(beoId));
  const card = documentCard(page);
  const lines = await drawnLines(card);
  expect((await drawnHeadings(card))[0]).toBe("GUEST RESTRICTIONS");
  // Every tag is its picture and its word, and so is each column's heading.
  for (const word of [...words, "ALLERGIES", "DIETARY"]) expect(lines).toContain(word);
  await expect(drawnPages(card).first().locator("[data-icon]")).toHaveCount(words.length + 2);
  expect(lines.join(" ")).toContain(sampleRestrictions.restrictionsDetail);
  // No count of guests in the block; the notes keep their own section.
  const block = lines.slice(lines.indexOf("GUEST RESTRICTIONS"), lines.indexOf("EVENT SUMMARY")).join(" ");
  expect(block).not.toMatch(/\d/);
  expect(block).not.toContain("extra ice");

  await page.goto(`/#/print/events/${fallGala().id}/beo`);
  expect(await drawnLines(page.locator(".offline-page"))).toEqual(lines);

  await page.goto(beoPage(beoId));
  await Promise.all([page.waitForEvent("popup"), documentCard(page).getByRole("button", { name: "Open PDF", exact: true }).click()]);
  const open = documentCard(page).getByRole("link", { name: "Open PDF", exact: true });
  await expect(open).toHaveAttribute("href", /^blob:/, { timeout: 60_000 });
  expect((await pdfHeadings(await blobBytes(page, (await open.getAttribute("href"))!)))[0]).toBe("GUEST RESTRICTIONS");
});

test("the BEO says when the restrictions aren't reviewed, and who confirmed that there are none", async ({ page }) => {
  const beoId = await seedBeo();
  await page.goto(beoPage(beoId));
  expect(await drawnLines(documentCard(page))).toContain("Guest restrictions not reviewed");
  await confirmNone(fallGala().id);
  await page.reload();
  const lines = await drawnLines(documentCard(page));
  expect(lines).toContain("No guest restrictions reported");
  expect(lines.join(" ")).toContain(`Confirmed by ${confirmer.name}, Dec 14.`);
});

test("the BEO page and its editor's card aren't crowded at 1280×800 with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The page editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const beoId = await seedBeo();
  await saveRestrictions(fallGala().id);
  await page.goto(beoPage(beoId));
  await drawnLines(documentCard(page));
  await startEditing(page);
  await expectNoCrowding(documentCard(page).locator(".section-heading").first());
  await expect(drawnPages(documentCard(page)).first()).toContainText("Peanuts");

  await page.goto(`${beoPage(beoId)}/edit`);
  await page.reload();
  await expect(restrictionsBlock(page).last()).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(restrictionsBlock(page).last());
});
