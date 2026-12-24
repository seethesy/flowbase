import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { fallGala, lead } from "../fixtures";
import { seedLeads, seedRecords } from "../database";
import { seedUsers } from "../../../worker/db/seed";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Sales › Overview's four tiles and Needs action, at 1280 with the
// editor open. The pipeline table is its own tab, Sales › Pipeline.
// A page with no saved layout draws its blocks without the grid's
// data-block-id frames; live edit adds them.
test("Sales overview shows the four tiles, Needs action and See all leads at 1280 with the editor open", async ({ page }) => {
  const soon = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  // A lead at Closing has its event, Pending until the contract is signed.
  await seedRecords({ events: [{ ...fallGala(), title: "Closing gala", status: "pending", date: soon, client: null, pocContactId: null }] });
  await seedLeads([lead({ name: "Pat Pitch", status: "p_sent" })]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/overview");
  for (const name of ["Booked This Month", "Pipeline Value", "Conversion", "Events in the Next 7 Days"])
    await expect(page.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
  const needsAction = page.getByRole("list", { name: "Needs Action" });
  const closing = needsAction.getByRole("listitem").filter({ hasText: "Closing gala" });
  await expect(closing).toContainText("Contract not signed");
  await expect(page.getByRole("link", { name: "See All Leads" })).toHaveAttribute("href", "#/leads");
  // The table moved to Sales › Pipeline.
  await expect(page.getByLabel("Statuses", { exact: true })).toHaveCount(0);
  await startEditing(page);
  await expect(page.locator('[data-block-id="sales-tiles"]').getByRole("button", { name: /^Conversion/ })).toBeVisible();
  await expect(page.locator('[data-block-id="needs-action"]').getByRole("list", { name: "Needs Action" })).toBeVisible();
  await expectNoCrowding(page.locator(".sales-overview-tiles"));
  await expectNoCrowding(closing);
  await cancelEditing(page);
  await closing.getByRole("link", { name: "Closing gala" }).click();
  await expect(page).toHaveURL(/#\/events\//);
});

test("Sales › Pipeline lists the leads past Pitching at 1280 with the editor open", async ({ page }) => {
  await seedLeads([
    lead({ name: "Pat Pitch", status: "p_sent" }),
    lead({ name: "Iva Inquiry", status: "inquiry" }),
  ]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/overview");
  await page.getByRole("navigation", { name: "Sales Pages" }).getByRole("link", { name: "Pipeline", exact: true }).click();
  await expect(page).toHaveURL(/#\/sales\/pipeline$/);
  await expect(page.getByRole("heading", { name: "Pipeline", level: 1 })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Pat Pitch" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Iva Inquiry" })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-block-id="lead-table"]').getByRole("row").filter({ hasText: "Pat Pitch" }));
  await cancelEditing(page);
});

databaseTest("a role without Leads read sees no Sales tiles", async ({ page }) => {
  const user = seedUsers.find((user) => user.role === "staff")!;
  await mockBrowserAuth(page, { userId: user.id });
  await page.goto("/#/sales/overview");
  await expect(page.locator("main")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Booked This Month/ })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Needs Action" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Sales Pages" }).getByRole("link", { name: "Pipeline", exact: true })).toHaveCount(0);
});
