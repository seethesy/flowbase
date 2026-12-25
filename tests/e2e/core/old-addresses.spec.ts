import { test, expect } from "../auth-fixture";
import { pageLoaded } from "../loading";
import type { Page } from "@playwright/test";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { navigationGroups } from "../../../src/app/navigation";
import { isRemovedAddress, removedAddresses, removedItemAddresses } from "../../fixtures/removed-addresses";

// The old addresses that only forwarded to a newer page are gone.
const tabs = (page: Page, heading: string) =>
  page.getByRole("navigation", { name: `${heading} Pages` }).getByRole("link");
const escaped = (path: string) => path.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

test("every removed address shows Not found and stays where it is", async ({ page }) => {
  for (const path of removedAddresses) {
    await page.goto(`/#${path}`);
    await expect(page, path).toHaveURL(new RegExp(`#${escaped(path)}$`));
    // Below /inventory an old address reads as an item id: "Item not found."
    // Anywhere else it is the router's catch-all: Page not found.
    const notFound = (removedItemAddresses as readonly string[]).includes(path)
      ? page.getByRole("alert").filter({ hasText: "not found" })
      : page.getByRole("heading", { name: "Page Not Found", level: 1 });
    await expect(notFound, path).toBeVisible();
  }
});

// One test per nav group, so that each opens a handful of pages.
const linkedFrom = [
  ...navigationGroups.map((group) => ({ name: `${group.name} pages`, paths: group.tabs.map((tab) => tab.to) })),
  { name: "Settings and inventory approvals", paths: ["/settings", "/settings?tab=profile", "/inventory/order/approvals"] },
  // The record pages whose back links pointed at an old address.
  { name: "a client's and an event's page", paths: [`/clients/${juniper().id}`, `/events/${fallGala().id}`] },
];
for (const { name, paths } of linkedFrom) {
  test(`no link on ${name} goes to a removed address`, async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    const found: string[] = [];
    for (const path of new Set(paths)) {
      await page.goto(`/#${path}`);
      await expect(page.locator("#main-content"), path).toBeVisible();
      await pageLoaded(page);
      const hrefs = await page.locator("a[href^='#/']").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
      for (const href of hrefs) if (isRemovedAddress(href.slice(1))) found.push(`${path} → ${href}`);
    }
    expect(found).toEqual([]);
  });
}

test("a client's page goes back to Network, and an event's keeps Overview highlighted", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/clients/${juniper().id}`);
  await expect(page.getByRole("heading", { name: juniper().name, level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "← All Clients" }).click();
  await expect(page).toHaveURL(/#\/sales\/network$/);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(tabs(page, "Events").filter({ hasText: "Overview" })).toHaveAttribute("aria-current", "page");
});
