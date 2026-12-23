import { test, expect } from "../auth-fixture";
import { startEditing, selectElement, inspectorTab, saveAndExit } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";

const pages = [
  ["/settings", "Settings"], ["/company-settings/company", "Business settings"],
  ["/company-settings/staff", "Staff and roles"],
  ["/company-settings/lists", "Lists"], ["/company-settings/events", "Events"],
  ["/company-settings/inventory", "Inventory"], ["/company-settings/imports", "Imports"],
  ["/company-settings/templates", "Templates"],
  ["/company-settings/history", "History"], ["/company-settings/navigation", "Navigation"],
  ["/developer/analytics", "App analytics"], ["/developer/connections", "Connections"],
  ["/inventory", "Master inventory"], ["/inventory/bar", "Bar inventory"],
  ["/inventory/order", "Order lists"], ["/vendors", "Vendors"],
  ["/kitchen/overview", "Kitchen overview"], ["/recipes", "Recipes and menu items"],
  ["/kitchen/ingredients", "Ingredients"], ["/kitchen/menus", "Menus"],
  ["/events/overview", "Events calendar"], ["/production", "Production"],
  ["/sales/invoices", "Invoices"],
] as const;
// The Software Engineer opens every page, Developer's tabs too.
test.use({ signInAs: "software_engineer" });

test("each subtab names itself, keeps subheadings off, and fits with the editor open", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [path, title] of pages) {
    await page.goto(`/#${path}`);
    const header = page.locator(".fixed-page-header");
    await expect(header.getByRole("heading", { level: 1 })).toHaveText(title);
    // The page name only repeated the title, so it starts hidden.
    await expect(header.locator(".eyebrow")).toHaveCount(0);
    await expect(header.locator(".page-header-subheading")).toHaveCount(0);
    await startEditing(page);
    await selectElement(page, "Header");
    await expectNoCrowding(header);
    await page.getByRole("toolbar", { name: "Page editor" }).getByRole("button", { name: "Cancel", exact: true }).click();
  }
});
test("two buttons reorder, sit left with the specified gaps, wrap, and hide together", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  await startEditing(page);
  await selectElement(page, "Header");
  const layout = await inspectorTab(page, "Layout");
  const first = layout.getByRole("group", { name: "New lead", exact: true });
  const second = layout.getByRole("group", { name: "Lead dashboard", exact: true });
  await first.getByRole("button", { name: "Left", exact: true }).click();
  await second.getByRole("button", { name: "Left", exact: true }).click();
  await second.getByRole("button", { name: "Move earlier" }).click();
  await second.getByRole("button", { name: "Outline", exact: true }).click();
  const header = page.locator(".fixed-page-header");
  await expect(header.locator(".page-header-left [data-header-action]")).toHaveCount(2);
  await expect(header.locator(".page-header-left [data-header-action]").first()).toContainText("Lead dashboard");
  expect(await header.evaluate((element) => {
    const title = element.querySelector<HTMLElement>(".page-header-title")!;
    const left = element.querySelector<HTMLElement>(".page-header-left")!;
    return { afterTitle: left.offsetLeft - title.offsetLeft - title.offsetWidth, buttonGap: getComputedStyle(left).gap };
  })).toEqual({ afterTitle: 24, buttonGap: "8px" });
  await expectNoCrowding(header);
  await saveAndExit(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(header.getByRole("button", { name: "New lead", exact: true })).toBeVisible();
  await expect(header.getByRole("link", { name: "Lead dashboard", exact: true })).toBeVisible();
  await expectNoCrowding(header);
  await page.setViewportSize({ width: 1280, height: 800 });
  await startEditing(page);
  await selectElement(page, "Header");
  await (await inspectorTab(page, "Visibility")).getByLabel("Show header").uncheck();
  await expect(page.locator(".page-header-placeholder")).toContainText("2 buttons hidden with it");
  await saveAndExit(page);
  await page.reload();
  await expect(header).toHaveCount(0);
});
test("header wording and visibility persist; the header has no delete or style controls", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/inventory/bar");
  await startEditing(page);
  await selectElement(page, "Header");
  const content = await inspectorTab(page, "Content");
  await content.getByLabel("Title", { exact: true }).fill("Beverage stock");
  await content.getByLabel("Subheading", { exact: true }).fill("Stock for upcoming events");
  await content.getByLabel("Show subheading").check();
  await expect(page.getByRole("button", { name: "Delete Header", exact: true })).toHaveCount(0);
  await expectNoCrowding(page.locator(".fixed-page-header"));
  await saveAndExit(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Beverage stock", level: 1 })).toBeVisible();
  await expect(page.locator(".page-header-subheading")).toHaveText("Stock for upcoming events");
  await startEditing(page);
  await selectElement(page, "Header");
  const count = await page.locator("[data-header-action]").count();
  await (await inspectorTab(page, "Visibility")).getByLabel("Show header").uncheck();
  await expect(page.locator(".page-header-placeholder")).toContainText(`${count} buttons hidden with it`);
  await saveAndExit(page);
  await page.reload();
  await expect(page.locator(".fixed-page-header")).toHaveCount(0);
});
test("an event uses the standard header and keeps its record title", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = page.locator(".fixed-page-header");
  await expect(header.locator(".eyebrow")).toHaveText("Event");
  await expect(header.getByRole("heading", { level: 1 })).toHaveText(fallGala().title);
  await startEditing(page);
  await selectElement(page, "Header");
  await expectNoCrowding(header);
});
