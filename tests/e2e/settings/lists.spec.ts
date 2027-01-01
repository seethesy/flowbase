import { test, expect, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { chooseList, dragAbove, dragHandle, listField, listPanel } from "../lists";
import { cancelEditing, startEditing } from "../live-edit";
import { crowdingIn, expectNoCrowding } from "../no-crowding";
import { openEventWithRecordCard } from "./page-grid-helpers";
import { listValues } from "../../../worker/db/schema";
import type { ListKey } from "../../../shared/settings";
import { defaultSkills } from "../../../shared/skills";

// Company settings › Setup › Lists: a list is picked by section, Used In names the
// places its values are offered or shown, and its values are below.
const card = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Lists", exact: true }) });
// The card and all in it fit. The hint's link is part of a sentence, so it
// wraps with the words around it instead of standing beside them.
async function expectCardFits(page: Page) {
  await expect(card(page)).toBeVisible();
  const problems = await crowdingIn(card(page));
  expect(problems.filter(({ kind, what, other }) => kind === "outside" || ![what, other].includes('a "Locations"'))).toEqual([]);
}
const sections = ["Staffing", "Sales and Events", "Kitchen", "Inventory", "Marketing"];

test("the List picker opens on five sections of lists with their number of values", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists");
  await expect(listField(page)).toHaveText(/Staff Positions · Staffing/);
  await listField(page).click();
  const panel = listPanel(page);
  await expect(panel.getByRole("combobox", { name: "Search Lists" })).toBeFocused();
  await expect(panel.getByRole("group")).toHaveCount(sections.length);
  for (const section of sections) await expect(panel.getByRole("group", { name: section, exact: true })).toBeVisible();
  await expect(panel.getByRole("option")).toHaveCount(19);
  await expect(panel.getByRole("group", { name: "Sales and Events" }).getByRole("option", { name: /^Event Types, \d+ values$/ })).toBeVisible();
  await expect(panel.getByRole("option", { name: /^Skills, \d+ values$/ })).toBeVisible();
  await expect(panel.getByRole("option", { selected: true })).toHaveText(/^Staff Positions/);
});

test("choosing Skills closes the panel, names it with its section and shows the skills", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists");
  await chooseList(page, "Skills");
  await expect(listPanel(page)).toHaveCount(0);
  await expect(listField(page)).toHaveText(/Skills · Staffing/);
  await expect(page.getByRole("region", { name: "Kitchen" })).toBeVisible();
  // The chosen list stays after a reload.
  await page.reload();
  await expect(listField(page)).toHaveText(/Skills · Staffing/);
});

test("Used In opens the places Event Types are used, and says Vehicles are used nowhere", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists");
  await chooseList(page, "Event Types");
  const usedIn = page.getByRole("list", { name: "Used in" });
  await expect(usedIn.getByRole("link")).toHaveText(["Lead Form", "Event Page", "Proposals", "Suggested Tasks", "Sales Reports"]);
  await usedIn.getByRole("link", { name: "Suggested Tasks" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/setup\?tab=events&section=automatic-tasks$/);
  await page.goBack();
  await expect(listField(page)).toHaveText(/Event Types/);
  await chooseList(page, "Vehicles");
  await expect(page.getByText("Not used anywhere yet. Safe to leave empty.")).toBeVisible();
  await expect(usedIn).toHaveCount(0);
});

test("the picker is opened, searched and chosen from by keyboard alone", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists");
  await listField(page).focus();
  await page.keyboard.press("Enter");
  const search = listPanel(page).getByRole("combobox", { name: "Search Lists" });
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
  await page.goto("/#/company-settings/setup?tab=lists&list=event_type");
  // Nothing on the page acts while the editor is open, so the picker is opened first without it.
  await listField(page).click();
  await expectNoCrowding(listPanel(page));
  for (const section of sections) await expect(listPanel(page).getByRole("group", { name: section, exact: true })).toBeInViewport();
  await page.keyboard.press("Escape");
  await startEditing(page);
  // The editor keeps the chosen list.
  await expect(listField(page)).toHaveText(/Event Types/);
  await expectCardFits(page);
  await cancelEditing(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/company-settings/setup?tab=lists&list=allergen");
  await expect(listField(page)).toHaveText(/Allergens/);
  await expectCardFits(page);
  await listField(page).click();
  await expectNoCrowding(listPanel(page));
  const box = (await listPanel(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await listPanel(page).getByRole("option", { name: /^Photo Tags/ }).click();
  await expect(listField(page)).toHaveText(/Photo Tags · Marketing/);
});

const rowsOf = (page: Page, list: string) => page.getByRole("list", { name: list, exact: true }).getByRole("listitem");
const saved = (page: Page, notice: string) => expect(page.getByRole("status").filter({ hasText: notice })).toBeVisible();
const archivedValues = (listKey: ListKey, labels: string[]) => browserDb((db) =>
  db.insert(listValues).values(labels.map((label, index) => ({ listKey, label, sortOrder: 90 + index, archivedAt: new Date() }))));

test("a value is dragged to its place by its handle, and dropping it outside the list puts it back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=lists&list=vehicle");
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 1", "Truck 2", "Truck 3"]);
  await expect(page.locator("#main-content").getByRole("button", { name: /^Move / })).toHaveCount(0);

  // Held over the first row: lifted, with a line where it lands.
  await dragAbove(page, page, "Truck 3", "Truck 1");
  await expect(rowsOf(page, "Vehicles").filter({ hasText: "Truck 3" })).toHaveClass(/is-lifted/);
  await expect(rowsOf(page, "Vehicles").filter({ hasText: "Truck 1" })).toHaveAttribute("data-landing", "before");
  // Outside the list there is no line, and letting go changes nothing.
  await page.mouse.move(20, 20, { steps: 4 });
  await expect(page.locator("[data-landing]")).toHaveCount(0);
  await page.mouse.up();
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 1", "Truck 2", "Truck 3"]);

  await dragAbove(page, page, "Truck 3", "Truck 1");
  await page.mouse.up();
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 3", "Truck 1", "Truck 2"]);
  await saved(page, "Order saved.");
  await page.reload();
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 3", "Truck 1", "Truck 2"]);
});

test("the arrow keys on a handle move a value one place and say where it is", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists&list=vehicle");
  await dragHandle(page, "Truck 1").focus();
  await page.keyboard.press("ArrowDown");
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 2", "Truck 1", "Truck 3"]);
  await expect(page.getByText("Truck 1 is now 2 of 3.")).toBeAttached();
  await expect(dragHandle(page, "Truck 1")).toBeFocused();
  await saved(page, "Order saved.");
  await page.reload();
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 2", "Truck 1", "Truck 3"]);
});

test("Rename and Archive are icon buttons with names, and Rename edits in place", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists&list=vehicle");
  const row = rowsOf(page, "Vehicles").first();
  await expect(row.getByRole("button", { name: "Archive Truck 1", exact: true })).toHaveAttribute("title", "Archive Truck 1");
  // Only archived values can be deleted.
  await expect(page.getByRole("button", { name: /^Delete / })).toHaveCount(0);
  await row.getByRole("button", { name: "Rename Truck 1", exact: true }).click();
  await row.getByRole("textbox", { name: "New Name for Truck 1" }).fill("Box Truck");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await saved(page, "Renamed.");
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Box Truck", "Truck 2", "Truck 3"]);
});

test("an archived value is deleted for good only once confirmed, and an event keeps its text", async ({ page }) => {
  await archivedValues("event_type", ["Brunch"]);
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), eventType: "Brunch" }] });
  await page.goto("/#/company-settings/setup?tab=lists&list=event_type");
  await page.getByRole("button", { name: /^Archived/ }).click();
  await page.getByRole("button", { name: "Delete Brunch", exact: true }).click();
  const asked = page.getByRole("alertdialog");
  await expect(asked).toContainText("Delete Brunch for good?");
  await expect(asked).toContainText("Records that already use it keep the text. This cannot be undone.");
  await asked.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restore Brunch", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Delete Brunch", exact: true }).click();
  await asked.getByRole("button", { name: "Delete", exact: true }).click();
  await saved(page, "Brunch deleted.");
  await page.reload();
  await expect(rowsOf(page, "Event Types").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Archived/ })).toHaveCount(0);
  await expect(await openEventWithRecordCard(page, fallGala().id, "Kind of event", ["eventType"])).toContainText("Brunch");
  await page.goto("/#/company-settings/history");
  await expect(page.getByText("Event Types: Brunch").first()).toBeVisible();
});

test("Delete All takes every archived value of the list after one confirmation", async ({ page }) => {
  await archivedValues("vehicle", ["Old Van", "Trailer", "Truck 9"]);
  await page.goto("/#/company-settings/setup?tab=lists&list=vehicle");
  await expect(page.getByRole("button", { name: /^Archived/ })).toHaveText(/3 hidden from new records/);
  await page.getByRole("button", { name: "Delete All", exact: true }).click();
  const asked = page.getByRole("alertdialog");
  await expect(asked).toContainText("Delete all 3 archived values for good?");
  await expect(asked).toContainText("Records that already use them keep the text. This cannot be undone.");
  await asked.getByRole("button", { name: "Delete All", exact: true }).click();
  await saved(page, "Archived values deleted.");
  await expect(page.getByRole("button", { name: /^Archived/ })).toHaveCount(0);
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 1", "Truck 2", "Truck 3"]);
});

test("the rows fit with Archived open at 1280×800 with the editor open, and on a phone, where a touch drags", async ({ page }) => {
  await archivedValues("vehicle", ["Old Van", "Trailer"]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=lists&list=vehicle");
  await startEditing(page);
  await expect(page.getByRole("button", { name: "Delete Trailer", exact: true })).toBeVisible();
  await expectCardFits(page);
  await cancelEditing(page);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/company-settings/setup?tab=lists&list=vehicle");
  await page.getByRole("button", { name: /^Archived/ }).click();
  await expect(page.getByRole("button", { name: "Delete Trailer", exact: true })).toBeVisible();
  await expectCardFits(page);
  // A finger on the handle drags instead of scrolling.
  const handle = dragHandle(page, "Truck 1");
  await expect(handle).toHaveCSS("touch-action", "none");
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!;
  const to = (await dragHandle(page, "Truck 2").boundingBox())!;
  const touch = (x: number, y: number) => ({ pointerId: 7, pointerType: "touch", isPrimary: true, button: 0, clientX: x, clientY: y, bubbles: true });
  await handle.dispatchEvent("pointerdown", touch(from.x + 10, from.y + 10));
  for (const y of [from.y + 20, to.y + to.height - 4]) await page.locator("html").dispatchEvent("pointermove", touch(to.x + 10, y));
  await expect(rowsOf(page, "Vehicles").filter({ hasText: "Truck 3" })).toHaveAttribute("data-landing", "before");
  await page.locator("html").dispatchEvent("pointerup", touch(to.x + 10, to.y + to.height - 4));
  await expect(rowsOf(page, "Vehicles")).toHaveText(["Truck 2", "Truck 1", "Truck 3"]);
});

test("a Staff Position's row has no skills to pick", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists");
  const row = rowsOf(page, "Staff Positions").filter({ hasText: "Bartender" });
  await expect(row.getByRole("button")).toHaveCount(3);
  await expect(row.getByRole("combobox")).toHaveCount(0);
});

const category = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const categoryToggle = (page: Page, name: string) => category(page, name).getByRole("button", { name: new RegExp(`^${name} · \\d+ skills?$`) });

test("Skills opens and closes by category, and keeps it after a reload", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=lists&list=skills");
  // The summary counts what is below.
  const skills = defaultSkills.flatMap((group) => group.skills);
  await expect(page.getByText(`${defaultSkills.length} categories, ${skills.length} skills`)).toBeVisible();
  await expect(categoryToggle(page, "Bar")).toHaveText("Bar · 3 skills");
  await expect(card(page)).not.toContainText(/\d+ people/);
  await expect(categoryToggle(page, "Bar")).toHaveAttribute("aria-expanded", "true");
  await expect(categoryToggle(page, "Kitchen")).toHaveAttribute("aria-expanded", "true");
  await expect(categoryToggle(page, "Service")).toHaveAttribute("aria-expanded", "false");

  await categoryToggle(page, "Bar").click();
  await expect(category(page, "Bar").getByText("Bartending")).toHaveCount(0);
  await categoryToggle(page, "Service").click();
  await expect(category(page, "Service").getByText("Serving", { exact: true })).toBeVisible();
  await page.reload();
  await expect(categoryToggle(page, "Bar")).toHaveAttribute("aria-expanded", "false");
  await expect(categoryToggle(page, "Service")).toHaveAttribute("aria-expanded", "true");

  await page.getByRole("button", { name: "Expand All", exact: true }).click();
  for (const { category: name } of defaultSkills) await expect(categoryToggle(page, name)).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Collapse All", exact: true }).click();
  await expect(page.getByRole("button", { name: "Expand All", exact: true })).toBeVisible();
  await expect(category(page, "Kitchen").getByText("Grill")).toHaveCount(0);
});

test("a skill is added in its category and dragged into place there, and categories are dragged too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto("/#/company-settings/setup?tab=lists&list=skills");
  const bar = category(page, "Bar");
  await bar.getByRole("textbox", { name: "New Skill in Bar" }).fill("Coffee");
  await bar.getByRole("button", { name: "Add to Bar", exact: true }).click();
  await saved(page, "Coffee added.");
  await expect(categoryToggle(page, "Bar")).toHaveText("Bar · 4 skills");
  await expect(rowsOf(page, "Bar Skills")).toHaveText(["Bartending", "Barback", "Mixology", "Coffee"]);

  await dragAbove(page, bar, "Coffee", "Bartending");
  await page.mouse.up();
  await expect(rowsOf(page, "Bar Skills")).toHaveText(["Coffee", "Bartending", "Barback", "Mixology"]);
  await saved(page, "Order saved.");

  await page.getByRole("button", { name: "Expand All", exact: true }).click();
  await page.getByRole("button", { name: "Collapse All", exact: true }).click();
  await dragAbove(page, page, "Kitchen", "Bar");
  const ordered = page.waitForResponse((response) => response.url().endsWith("/api/skills/categories/order"));
  await page.mouse.up();
  expect((await ordered).status()).toBe(200);
  await page.reload();
  await expect(page.getByRole("list", { name: "Skill Categories" }).getByRole("region").first()).toHaveAccessibleName("Kitchen");
  await categoryToggle(page, "Bar").click();
  await expect(rowsOf(page, "Bar Skills")).toHaveText(["Coffee", "Bartending", "Barback", "Mixology"]);
});

test("Skills fits at 1280×800 with the editor open, and on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=lists&list=skills");
  await startEditing(page);
  await expect(category(page, "Kitchen").getByText("Grill")).toBeVisible();
  await expectCardFits(page);
  await cancelEditing(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/company-settings/setup?tab=lists&list=skills");
  await expect(categoryToggle(page, "Bar")).toBeVisible();
  await expectCardFits(page);
});
