import { expect, test, type Page } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import { eventCard } from "../event-page";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openSection } from "../section-folds";

// The Pull Lists section of the BEO editor and the event's Pull List card share
// one set of sections. Invented records.
async function seedBeo(): Promise<string> {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  return browserDb(async (db) => {
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id }).returning();
    const [list] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    const [decor] = await db.insert(s.pullListGroups).values({ pullListId: list.id, list: "rental", name: "Decor", position: 0 }).returning();
    await db.insert(s.pullListLines).values([
      { pullListId: list.id, list: "rental", name: "Synthetic arch", quantity: 1, unload: "Tent" },
      { pullListId: list.id, list: "rental", name: "Synthetic linen", quantity: 12, groupId: decor.id, status: "pulled" },
      { pullListId: list.id, list: "bar", name: "Synthetic ice bin", quantity: 3 },
    ]);
    return beo.id;
  });
}
const lists = (page: Page) => page.getByRole("region", { name: "Pull List", exact: true });
const rental = (page: Page) => lists(page).getByRole("region", { name: "Rental Pull List" });
const nameOf = (section: string) => ({ name: `Name of the ${section} Section` });
const openEditor = async (page: Page, beoId: string) => {
  await page.goto(`/#/events/${fallGala().id}/beo/${beoId}/edit`);
  await expect(rental(page).getByRole("combobox", { name: "Add Section to Rental Pull List" })).toBeVisible();
};

test("a section added in the BEO editor is on the event's Pull List card, and one added there is in the editor", async ({ page }) => {
  const beoId = await seedBeo();
  await openEditor(page, beoId);
  await expect(lists(page).getByRole("heading")).toContainText(["Rentals", "Bar"]);
  await expect(rental(page).getByRole("textbox", nameOf("Decor"))).toHaveValue("Decor");
  await choose(rental(page).getByRole("combobox", { name: "Add Section to Rental Pull List" }), { label: "Buffet" });
  await expect(rental(page).getByRole("textbox", nameOf("Buffet"))).toHaveValue("Buffet");

  await page.goto(`/#/events/${fallGala().id}`);
  const card = eventCard(page, "pull-list");
  await expect(card.getByRole("textbox", nameOf("Buffet"))).toHaveValue("Buffet");
  await choose(card.getByRole("combobox", { name: "Add Section to Rental Pull List" }), { label: "Kitchen" });
  await expect(card.getByRole("textbox", nameOf("Kitchen"))).toHaveValue("Kitchen");
  await card.getByRole("button", { name: "Remove Section Decor" }).click();
  await expect(card.getByRole("textbox", nameOf("Decor"))).toHaveCount(0);

  await openEditor(page, beoId);
  await expect(rental(page).getByRole("textbox", nameOf("Kitchen"))).toHaveValue("Kitchen");
  await expect(rental(page).getByRole("textbox", nameOf("Decor"))).toHaveCount(0);
  await expect(rental(page).locator(".pull-item")).toHaveText(["Synthetic arch", "Synthetic linen"]);
});

test("the editor's pull lists are not crowded at 1280×800 with the page editor open, and fit a phone", async ({ page, isMobile }) => {
  const beoId = await seedBeo();
  if (!isMobile) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openEditor(page, beoId);
    await startEditing(page);
    await expectNoCrowding(lists(page));
    return;
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/events/${fallGala().id}/beo/${beoId}/edit`);
  await openSection(page, "Pull List");
  await expect(rental(page).getByRole("combobox", { name: "Add Section to Rental Pull List" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
