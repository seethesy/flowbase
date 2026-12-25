import { test, expect } from "../auth-fixture";
import { juniper } from "../fixtures";
import { seedRecords } from "../database";
import { APP_VERSION } from "../../../shared/version";
test("sidebar, page search, client search, detail tabs, and browser history", async ({
  page,
  isMobile,
}) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
  if (isMobile)
    await page.getByRole("button", { name: "Open Navigation" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sales", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible();
  // Clients are on Network, a page without a tab: search opens it.
  await page.getByRole("button", { name: "Search Anything" }).click();
  await page.getByPlaceholder("Search pages, clients, leads, events, venues, items, vendors, recipes…").fill("network");
  await page.getByRole("region", { name: "Pages" }).getByRole("button", { name: "Network" }).click();
  await page.getByPlaceholder("Search clients or contacts…").fill("Juniper");
  await page.getByRole("row", { name: /Juniper & Co\./ }).getByRole("cell").first().click();
  await expect(page.getByText("Olivia Bennett", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Clients", exact: true }),
  ).toBeVisible();
});
test("Worker health and SPA share an origin", async ({ page, request }) => {
  const response = await request.get("/api/health");
  expect(response.ok()).toBeTruthy();
  // Fails in the lane only, to show a red lane once; the next push repairs it.
  expect(process.env.E2E_SHARD).not.toBe("lane");
  expect(await response.json()).toMatchObject({
    ok: true,
    version: APP_VERSION,
    database: "reachable",
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Dashboard", exact: true }),
  ).toBeVisible();
});

test("a client page and the Sales tracker's filters open from their own addresses", async ({ page }) => {
  // The old /crm and /contracts addresses are gone: tests/e2e/core/old-addresses.spec.ts.
  await page.goto("/#/clients/cli-1");
  // Prototype ids aren't real client ids, so the page explains it can't load one.
  await expect(page.getByRole("link", { name: "← All Clients" })).toBeVisible();
  await page.goto("/#/sales/analytics?view=table&stage=Sent");
  // The Sales tracker is under Sales › Analytics.
  await expect(page).toHaveURL(/#\/sales\/analytics\?view=table&stage=Sent$/);
  await expect(
    page.getByRole("heading", { name: "Sales Tracker", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Contracts", exact: true }),
  ).toHaveCount(0);
});
