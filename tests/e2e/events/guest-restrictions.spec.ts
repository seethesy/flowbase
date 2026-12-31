import { test, expect } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { answerDialog } from "../dialog";
import { choose, optionTexts } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { notesCard, noteText, openAs } from "../notes-card";
import { restrictionsCard, sampleRestrictions, saveRestrictions } from "../restrictions";
import { noteFromText } from "../../../shared/notes";
import { defaultListValues } from "../../../shared/settings";
import * as s from "../../../worker/db/schema";

// The event page's Guest restrictions card: allergies and dietary needs picked
// from the Settings lists, a line for the kitchen, or none reported.
const path = `/#/events/${fallGala().id}`;
const noteTyped = "Two vegan guests, no peanuts";
const seed = () => seedRecords({ clients: [juniper()], events: [{ ...fallGala(), eventNotes: noteFromText(noteTyped) }] });

test("an event starts Not reviewed yet; picked tags and the kitchen's line save and read back, and its notes stay as they were", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(path);
  const card = restrictionsCard(page);
  await expect(card).toContainText("Not reviewed yet");
  await card.getByRole("button", { name: "Edit Guest Restrictions" }).click();
  await expect(card.getByRole("spinbutton")).toHaveCount(0);
  for (const label of ["Peanuts", "Milk"]) await choose(card.getByRole("combobox", { name: "Add an Allergy" }), { label });
  await choose(card.getByRole("combobox", { name: "Add a Dietary Need" }), { label: "Vegan" });
  await card.getByLabel("Detail for the Kitchen (Optional)").fill("Synthetic: shared fry oil");
  await expect(card.getByRole("checkbox", { name: "No Restrictions Reported By the Client" })).toBeDisabled();
  await card.getByRole("button", { name: "Save Guest Restrictions" }).click();
  await expect(card.getByRole("button", { name: "Edit Guest Restrictions" })).toBeVisible();
  await page.reload();
  await expect(card.locator('[data-tag-tone="allergy"]')).toHaveText(["Peanuts", "Milk"]);
  await expect(card.locator('[data-tag-tone="dietary"]')).toHaveText(["Vegan"]);
  await expect(card.locator("[data-tag-tone] svg")).toHaveCount(3);
  await expect(card).toContainText("Synthetic: shared fry oil");
  await expect(noteText(notesCard(page), "Event notes")).toHaveText(noteTyped);
});

test("the pickers offer the Settings lists' tags, a new one included", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await browserDb((db) => db.insert(s.listValues).values({ listKey: "allergen", label: "Synthetic kiwi", sortOrder: 99 }));
  await page.goto(path);
  const card = restrictionsCard(page);
  await card.getByRole("button", { name: "Edit Guest Restrictions" }).click();
  expect(await optionTexts(card.getByRole("combobox", { name: "Add an Allergy" }))).toEqual([...defaultListValues.allergen, "Synthetic kiwi"]);
  expect(await optionTexts(card.getByRole("combobox", { name: "Add a Dietary Need" }))).toEqual([...defaultListValues.dietary_tag]);
});

test("none reported says who confirmed it, and leaving with unsaved tags asks first", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(path);
  const card = restrictionsCard(page);
  await card.getByRole("button", { name: "Edit Guest Restrictions" }).click();
  await card.getByRole("checkbox", { name: "No Restrictions Reported By the Client" }).check();
  await card.getByRole("button", { name: "Save Guest Restrictions" }).click();
  await expect(card).toContainText("No guest restrictions reported");
  await expect(card).toContainText(/Confirmed by .+, [A-Z][a-z]{2} \d{1,2}\./);

  await card.getByRole("button", { name: "Edit Guest Restrictions" }).click();
  await choose(card.getByRole("combobox", { name: "Add an Allergy" }), { label: "Milk" });
  await expect(card.getByRole("checkbox", { name: "No Restrictions Reported By the Client" })).not.toBeChecked();
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").first().click();
  await answerDialog(page, "Keep Editing");
  await expect(card.locator('[data-tag-tone="allergy"]')).toHaveText(["Milk"]);
});

test("a role that only reads the event sees the tags and no Edit", async ({ browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await saveRestrictions(fallGala().id);
  const reader = await openAs(browser, "marketing");
  await reader.goto(path);
  await expect(restrictionsCard(reader).locator('[data-tag-tone="allergy"]')).toHaveText(sampleRestrictions.guestAllergies);
  await expect(restrictionsCard(reader).getByRole("button", { name: "Edit Guest Restrictions" })).toHaveCount(0);
  await reader.context().close();
});

test("the card being edited fits a phone, where Add opens a sheet, and is uncrowded with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "Sets its own sizes.");
  await seed();
  await saveRestrictions(fallGala().id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await openCard(page, "guest-restrictions");
  const card = restrictionsCard(page);
  await card.getByRole("button", { name: "Edit Guest Restrictions" }).click();
  await card.getByRole("button", { name: "Add an Allergy" }).click();
  const sheet = page.getByRole("dialog", { name: "Add an Allergy" });
  await sheet.getByRole("button", { name: "Eggs" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(card.locator('[data-tag-tone="allergy"]')).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(card.getByRole("combobox", { name: "Add an Allergy" })).toBeVisible();
  await startEditing(page);
  await expect(card.locator('[data-tag-tone="allergy"]')).toHaveCount(4);
  await expectNoCrowding(card.locator(".guest-restrictions--editing"));
});
