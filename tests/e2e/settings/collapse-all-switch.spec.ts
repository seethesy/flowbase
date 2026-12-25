import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { pageLoaded } from "../loading";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, editorBar, inspectorTab, saveAndExit, selectElement, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";

// The page header's "Show collapse all" switch in live editing, on the real
// Worker and database: saved with the page's layout, so it applies to
// everyone who sees the page, and undone and redone like any other edit.
test.use({ openCards: false, viewport: { width: 1280, height: 800 } });

const titles = ["Notes", "Menu", "Staffing", "Pull List", "Financials"];
const foldAll = (page: Page) => page.getByRole("button", { name: /^(Collapse|Expand)$/ });
// Every event card has mounted and registered its fold before the control is
// looked for.
async function openEvent(page: Page) {
  await page.goto(`/#/events/${fallGala().id}`);
  for (const title of titles) await expect(page.getByRole("button", { name: `Fold ${title}`, exact: true })).toBeVisible();
  await pageLoaded(page);
}
// The header's Content tab, with the editor open.
async function headerSettings(page: Page) {
  await startEditing(page);
  await selectElement(page, "Header");
  return inspectorTab(page, "Content");
}

test("Show collapse all off removes the page's Collapse for everyone, cards still fold one by one, and on brings it back", async ({ page, browser }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openEvent(page);
  await expect(foldAll(page)).toBeVisible();

  const content = await headerSettings(page);
  const box = content.getByRole("checkbox", { name: "Show Collapse All" });
  await expect(box).toBeChecked();
  await expect(content.getByText(/No card on this page can collapse/)).toHaveCount(0);
  await expectNoCrowding(content);
  await box.uncheck();
  await expectNoCrowding(content);
  await expectNoCrowding(page.locator(".fixed-page-header"));
  await saveAndExit(page);
  await expect(foldAll(page)).toHaveCount(0);

  await page.reload();
  for (const title of titles) await expect(page.getByRole("button", { name: `Fold ${title}`, exact: true })).toBeVisible();
  await expect(foldAll(page)).toHaveCount(0);
  // A card still collapses from its own header.
  await page.getByRole("button", { name: "Fold Financials", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unfold Financials", exact: true })).toHaveAttribute("aria-expanded", "false");

  // Someone else, signed in on their own device.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await other.goto(`/#/events/${fallGala().id}`);
  await expect(other.locator(".fixed-page-header").getByRole("heading", { level: 1 })).toHaveText(fallGala().title);
  await expect(other.getByRole("button", { name: /^Fold / }).first()).toBeVisible();
  await pageLoaded(other);
  await expect(foldAll(other)).toHaveCount(0);
  await context.close();

  const again = (await headerSettings(page)).getByRole("checkbox", { name: "Show Collapse All" });
  await expect(again).not.toBeChecked();
  await again.check();
  await saveAndExit(page);
  await page.reload();
  await expect(foldAll(page)).toBeVisible();
});

test("Undo puts the switch back where it was, and Redo moves it again", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openEvent(page);
  const box = (await headerSettings(page)).getByRole("checkbox", { name: "Show Collapse All" });
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(box).not.toBeChecked();
  await editorBar(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(box).toBeChecked();
  await editorBar(page).getByRole("button", { name: "Redo", exact: true }).click();
  await expect(box).not.toBeChecked();
  await editorBar(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(box).toBeChecked();
  await cancelEditing(page);
  await expect(foldAll(page)).toBeVisible();
});
