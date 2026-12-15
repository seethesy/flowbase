import { test, expect } from "../auth-fixture";
import type { Page } from "@playwright/test";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { navigationGroups } from "../../../src/app/navigation";
import { isRemovedAddress, removedAddresses, removedItemAddresses } from "../../fixtures/removed-addresses";

// The old addresses that only forwarded to a newer page are gone.
const tabs = (page: Page, heading: string) =>
  page.getByRole("navigation", { name: `${heading} pages` }).getByRole("link");
const escaped = (path: string) => path.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

test("every removed address shows Not found and stays where it is", async ({ page }) => {
  for (const path of removedAddresses) {
    await page.goto(`/#${path}`);
    await expect(page, path).toHaveURL(new RegExp(`#${escaped(path)}$`));
    if ((removedItemAddresses as readonly string[]).includes(path)) {
      // Below /inventory an old address reads as an item id: "Item not found."
      await expect(page.getByRole("alert"), path).toContainText("not found");
    } else {
      // The router's catch-all: Page not found.
      await expect(page.getByRole("heading", { name: "Page not found", level: 1 }), path).toBeVisible();
    }
  }
});

test("no link on a page in the nav goes to a removed address", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const pages = [...new Set([
    ...navigationGroups.flatMap((group) => group.tabs.map((tab) => tab.to)),
    "/settings", "/settings?view=staff", "/settings?view=lists", "/settings?view=events", "/settings?view=inventory",
    "/settings?view=imports", "/settings?view=history", "/profile", "/inventory/order/approvals",
    // The record pages whose back links pointed at an old address.
    `/clients/${juniper().id}`, `/events/${fallGala().id}`,
  ])];
  const found: string[] = [];
  for (const path of pages) {
    await page.goto(`/#${path}`);
    await expect(page.locator("#main-content"), path).toBeVisible();
    await page.waitForLoadState("networkidle");
    const hrefs = await page.locator("a[href^='#/']").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    for (const href of hrefs) if (isRemovedAddress(href.slice(1))) found.push(`${path} → ${href}`);
  }
  expect(found).toEqual([]);
});

test("Network and Overview stay highlighted on their record pages", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/clients/${juniper().id}`);
  await expect(page.getByRole("heading", { name: juniper().name, level: 1 })).toBeVisible();
  await expect(tabs(page, "Sales").filter({ hasText: "Network" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "← All clients" }).click();
  await expect(page).toHaveURL(/#\/sales\/network$/);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(tabs(page, "Events").filter({ hasText: "Overview" })).toHaveAttribute("aria-current", "page");
});
