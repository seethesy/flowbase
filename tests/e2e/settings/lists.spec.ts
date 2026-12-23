import { test, expect } from "../auth-fixture";
import { chooseList, listField, listPanel } from "../lists";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Company settings › Lists: a list is picked by section, Used In names the
// places its values are offered or shown, and its values are below.
const card = '[data-block-id="lists"]';
const sections = ["Staffing", "Sales and Events", "Kitchen", "Inventory", "Marketing"];

test("the List picker opens on five sections of lists with their number of values", async ({ page }) => {
  await page.goto("/#/company-settings/lists");
  await expect(listField(page)).toHaveText(/Staff Positions · Staffing/);
  await listField(page).click();
  const panel = listPanel(page);
  await expect(panel.getByRole("combobox", { name: "Search lists" })).toBeFocused();
  await expect(panel.getByRole("group")).toHaveCount(sections.length);
  for (const section of sections) await expect(panel.getByRole("group", { name: section, exact: true })).toBeVisible();
  await expect(panel.getByRole("option")).toHaveCount(18);
  await expect(panel.getByRole("group", { name: "Sales and Events" }).getByRole("option", { name: /^Event Types, \d+ values$/ })).toBeVisible();
  await expect(panel.getByRole("option", { name: /^Skills, \d+ values$/ })).toBeVisible();
  await expect(panel.getByRole("option", { selected: true })).toHaveText(/^Staff Positions/);
});

test("choosing Skills closes the panel, names it with its section and shows the skills", async ({ page }) => {
  await page.goto("/#/company-settings/lists");
  await chooseList(page, "Skills");
  await expect(listPanel(page)).toHaveCount(0);
  await expect(listField(page)).toHaveText(/Skills · Staffing/);
  await expect(page.getByRole("region", { name: "Kitchen" })).toBeVisible();
  // The chosen list stays after a reload.
  await page.reload();
  await expect(listField(page)).toHaveText(/Skills · Staffing/);
});

test("Used In opens the places Event Types are used, and says Vehicles are used nowhere", async ({ page }) => {
  await page.goto("/#/company-settings/lists");
  await chooseList(page, "Event Types");
  const usedIn = page.getByRole("list", { name: "Used In" });
  await expect(usedIn.getByRole("link")).toHaveText(["Lead Form", "Event Page", "Proposals", "Suggested Tasks", "Sales Reports"]);
  await usedIn.getByRole("link", { name: "Suggested Tasks" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/events\?tab=automatic-tasks$/);
  await page.goBack();
  await expect(listField(page)).toHaveText(/Event Types/);
  await chooseList(page, "Vehicles");
  await expect(page.getByText("Not used anywhere yet. Safe to leave empty.")).toBeVisible();
  await expect(usedIn).toHaveCount(0);
});

test("the picker is opened, searched and chosen from by keyboard alone", async ({ page }) => {
  await page.goto("/#/company-settings/lists");
  await listField(page).focus();
  await page.keyboard.press("Enter");
  const search = listPanel(page).getByRole("combobox", { name: "Search lists" });
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(listPanel(page)).toHaveCount(0);
  await expect(listField(page)).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.type("allergy nuts gluten");
  await expect(listPanel(page).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(listField(page)).toHaveText(/Allergens · Kitchen/);
  await expect(page.getByRole("list", { name: "Allergens" })).toBeVisible();

  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(listField(page)).toHaveText(/Dietary Tags · Kitchen/);
});

test("Lists fits at 1280×800 with the editor open and with the picker open, and on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/lists?list=event_type");
  // Nothing on the page acts while the editor is open, so the picker is opened first without it.
  await listField(page).click();
  await expectNoCrowding(listPanel(page));
  for (const section of sections) await expect(listPanel(page).getByRole("group", { name: section, exact: true })).toBeInViewport();
  await page.keyboard.press("Escape");
  await startEditing(page);
  // The editor keeps the chosen list.
  await expect(listField(page)).toHaveText(/Event Types/);
  await expectNoCrowding(page.locator(card).first());
  await cancelEditing(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/company-settings/lists?list=allergen");
  await expect(listField(page)).toHaveText(/Allergens/);
  await expectNoCrowding(page.locator(card).first());
  await listField(page).click();
  await expectNoCrowding(listPanel(page));
  const box = (await listPanel(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await listPanel(page).getByRole("option", { name: /^Photo Tags/ }).click();
  await expect(listField(page)).toHaveText(/Photo Tags · Marketing/);
});
