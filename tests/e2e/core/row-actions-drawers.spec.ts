import { Buffer } from "node:buffer";
import { eq } from "drizzle-orm";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { browserDb, seedInventory, seedRecords, leadIdOf } from "../database";
import { openLeadPage } from "../event-page";
import { consumable, fallGala, juniper } from "../fixtures";
import { proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { syntheticBeoDocx } from "../../fixtures/beo/synthetic-beo";

// Row Delete buttons,
// one create-drawer footer, check boxes for multi-selects
// and one upload drop zone. Each changed screen is checked at
// 1280×800, with the editor open where the screen has one.

const proposalId = "e5400000-0000-4000-8000-000000000738";
const versionId = "e5400000-0000-4000-8000-000000007381";

async function editorOpenFits(page: Page, ...parts: Locator[]) {
  await startEditing(page);
  for (const part of parts) {
    await expect(part).toBeVisible();
    await expectNoCrowding(part);
  }
  await cancelEditing(page);
}

// The drawer's footer: Cancel, then the primary button, at the drawer's bottom.
async function expectSharedFooter(drawer: Locator, primary: string) {
  const foot = drawer.locator(".drawer-foot");
  await expect(foot.getByRole("button")).toHaveText(["Cancel", primary]);
  await expectNoCrowding(foot);
  const drawerBox = (await drawer.boundingBox())!;
  const footBox = (await foot.boundingBox())!;
  expect(Math.abs(drawerBox.y + drawerBox.height - (footBox.y + footBox.height))).toBeLessThanOrEqual(2);
  // Nothing is red before the first Save.
  await expect(drawer.getByRole("alert")).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("proposal, lead proposal and Deleted records rows show an outlined red Delete", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(proposalVersions).values({ id: versionId, proposalId, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala v1.docx", contentType: DOCX_TYPE, size: 10 } });
    await db.update(proposals).set({ currentVersionId: versionId }).where(eq(proposals.id, proposalId));
  });

  await page.goto("/#/proposals");
  const libraryDelete = page.getByRole("table", { name: "Proposal Files" }).getByRole("button", { name: "Delete Gala proposal" });
  await expect(libraryDelete).toHaveClass(/btn-danger-outline/);
  await editorOpenFits(page, libraryDelete);

  // The lead page's Proposals card.
  await openLeadPage(page, fallGala().id);
  const leadDelete = page.locator(".proposal-row", { hasText: "Gala proposal" }).getByRole("button", { name: "Delete Proposal" });
  await expect(leadDelete).toHaveClass(/btn-danger-ghost/);
  // It still asks first.
  await leadDelete.click();
  await page.getByRole("button", { name: "Delete Proposal", exact: true }).click();
  await expect(page.locator(".proposal-row", { hasText: "Gala proposal" })).toHaveCount(0);

  // Company settings › History: the row's Delete permanently is outlined; Clear history
  // (filled, it deletes everything) sits under the table.
  await page.goto("/#/company-settings/history");
  const row = page.getByRole("row", { name: /Gala proposal/ });
  const purge = row.getByRole("button", { name: "Delete Gala proposal Permanently" });
  await expect(purge).toHaveClass(/btn-danger-outline/);
  const clear = page.getByRole("button", { name: "Clear History" });
  expect((await clear.boundingBox())!.y).toBeGreaterThan((await row.boundingBox())!.y);
  await editorOpenFits(page, purge, clear);
});

test("the create drawers share one footer, Cancel then the primary button", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const drawers: { path: string; open: string; title: string; primary: string }[] = [
    { path: "/leads", open: "New Lead", title: "New Lead", primary: "Create Lead" },
    { path: "/events/overview", open: "New Event", title: "New Event", primary: "Create Event" },
    { path: "/sales/network", open: "New Client", title: "New Client", primary: "Create Client" },
    { path: "/proposals", open: "New Proposal", title: "New Proposal", primary: "Create Proposal" },
    { path: "/beos", open: "New BEO", title: "New BEO", primary: "Create BEO" },
    { path: "/inventory/order", open: "New Order List", title: "New Order List", primary: "Build List" },
  ];
  for (const { path, open, title, primary } of drawers) {
    await page.goto(`/#${path}`);
    await page.getByRole("button", { name: open, exact: true }).first().click();
    const drawer = page.getByRole("dialog", { name: title });
    await expect(drawer).toBeVisible();
    await expectSharedFooter(drawer, primary);
    await drawer.locator(".drawer-foot").getByRole("button", { name: "Cancel" }).click();
    await expect(drawer).toHaveCount(0);
  }
});

test("New lead shows its required message only after Create lead", async ({ page }) => {
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New Lead", exact: true }).first().click();
  const drawer = page.getByRole("dialog", { name: "New Lead" });
  await expect(drawer.getByRole("alert")).toHaveCount(0);
  await expect(drawer.locator(".add-field__error")).toHaveCount(0);
  await drawer.getByRole("button", { name: "Create Lead" }).click();
  await expect(drawer.locator(".add-field__error")).toHaveText(["Enter the lead's name."]);
});

test("Start stock count asks Count which locations? instead of repeating its label", async ({ page }) => {
  await seedInventory({ items: [consumable("Heavy Cream", { unit: "qt" })] });
  await page.goto("/#/kitchen/ingredients");
  const start = page.getByRole("combobox", { name: "Start Stock Count" });
  await expect(start).toHaveText(/Start Stock Count/);
  await start.click();
  const list = page.getByRole("listbox");
  await expect(list.getByRole("group", { name: "Count which locations?" })).toBeVisible();
  await expect(list.getByRole("option", { name: "Start Stock Count" })).toHaveCount(0);
  expect(await list.getByRole("option").count()).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await editorOpenFits(page, start);
});

test("the profile's check boxes (positions) are square, not round", async ({ page }) => {
  await page.goto("/#/profile");
  await page.getByRole("button", { name: "Edit Work", exact: true }).click();
  const checks = page.getByRole("checkbox");
  await expect(checks.first()).toBeVisible();
  for (const check of await checks.all()) await expect(check).toHaveCSS("border-radius", "4px");

});

// Who runs imports.
test.describe("for a Software Engineer", () => {
  test.use({ signInAs: "software_engineer" });

  test("Import BEOs has a drop zone, a dropped .docx starts the review, and the crumb leads back to Imports", async ({ page }) => {
    await page.goto("/#/settings/imports/files/beos");
    const zone = page.locator(".upload-drop-zone");
    await expect(zone).toBeVisible();
    // The browser's own file control draws nothing.
    const input = page.getByLabel("BEO Files");
    expect((await input.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);
    await editorOpenFits(page, zone);

    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumbs.getByRole("link", { name: "Imports" })).toHaveAttribute("href", "#/developer/imports");
    await expect(crumbs).toContainText("Import BEOs");

    const bytes = [...Buffer.from(syntheticBeoDocx())];
    await zone.evaluate((element, data) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(data)], "harbor.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
      element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, bytes);
    await expect(page.getByRole("table", { name: "BEO Files" }).getByRole("row", { name: "harbor.docx", exact: true })).toBeVisible();

    await crumbs.getByRole("link", { name: "Imports" }).click();
    await expect(page).toHaveURL(/#\/developer\/imports$/);
  });

  test("New proposal and Import proposals use the drop zone, not the raw file input", async ({ page }) => {
    await page.goto("/#/proposals");
    await page.getByRole("button", { name: "New Proposal" }).click();
    const drawer = page.getByRole("dialog", { name: "New Proposal" });
    const zone = drawer.locator(".upload-drop-zone");
    await expect(zone).toBeVisible();
    await expectNoCrowding(zone);
    await drawer.getByLabel("Proposal Files").setInputFiles({ name: "Gala v1.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") });
    await expect(zone).toContainText("Gala v1.pdf");
    await drawer.getByRole("button", { name: "Cancel" }).click();

    await page.goto("/#/settings/imports/files/proposals");
    await expect(page.locator(".upload-drop-zone")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Import Proposals");
  });
});
