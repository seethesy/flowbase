import { databaseTest as test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedDatabase, seedId } from "../../../worker/db/seed";

test("real record routes make no demo requests and inventory has no demo quick create", async ({ page }) => {
  await seedDatabase(process.env.DATABASE_URL);
  await mockBrowserAuth(page);
  const demoRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/demo/")) demoRequests.push(request.url());
  });
  await page.goto("/#/sales/network");
  await expect(page.getByRole("heading", { name: "Clients", exact: true })).toBeVisible();
  await page.goto(`/#/clients/${seedId(3, 1)}`);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Juniper & Co.");
  await page.goto("/#/inventory");
  await expect(page.getByRole("button", { name: /quick (new|create)/i })).toHaveCount(0);
  // The page's own heading (its table's organizer is titled Inventory; the page is Master inventory).
  await expect(page.getByRole("heading", { name: "Master inventory", exact: true, level: 1 })).toBeVisible();
  expect(demoRequests).toEqual([]);
});
