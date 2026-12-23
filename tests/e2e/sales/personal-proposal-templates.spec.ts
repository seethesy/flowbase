import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest as test, expect, mockBrowserAuth } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import { documentTemplates, documentTemplateVersions, proposals, proposalVersions } from "../../../worker/db/schema";

// Personal proposal templates, as a salesperson: Make my copy of the default
// proposal template, remove a block and publish it, then New from template
// asks which template to start from and the new proposal uses the copy.
// E2E has no file storage: the signed links are answered here.

const proposalId = "f0000000-0000-4000-8000-000000000819";
const seller = () => seedUsers.find((user) => user.role === "salesperson")!;

async function storage(page: Page) {
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
}

test("a salesperson copies the default proposal template, publishes it and starts a proposal from it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: seller().id }] });
  await browserDb((db) => db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "negotiation" }));
  await mockBrowserAuth(page, { userId: seller().id });
  await storage(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto("/#/company-settings/templates");
  const mine = page.getByRole("region", { name: "My proposal templates" });
  await mine.getByRole("button", { name: "Make my copy" }).click();
  await choose(mine.getByRole("combobox", { name: "Copy of" }), "Base default proposal");
  await mine.getByRole("textbox", { name: "Name of your template" }).fill("Sam's proposal");
  await mine.getByRole("button", { name: "Make my copy" }).click();
  await expect(mine.getByRole("button", { name: /Sam's proposal/ })).toBeVisible();

  // The copy's builder has no style settings; the style follows the company's.
  await page.getByRole("tab", { name: "Style" }).click();
  await expect(page.getByText("Style follows Base default proposal")).toBeVisible();
  await expect(page.getByText("Body font")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Make default" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Blocks" }).click();
  await page.getByRole("button", { name: "Remove Photos" }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Live version 1")).toBeVisible();

  // 1280×800: the builder's head and the list don't crowd (Edit page is the
  // Admin's, so a salesperson has no editor to open here).
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Sam's proposal");
  await expectNoCrowding(page.locator(".template-builder-head"));
  await expectNoCrowding(mine);
  // The Admin's layout: their list in a column beside the
  // builder, one compact row a template, Make my copy at the list's top right.
  const [listBox, builderBox] = [(await mine.boundingBox())!, (await page.locator(".template-builder").boundingBox())!];
  expect(builderBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width);
  const mineRow = mine.getByRole("button", { name: /Sam's proposal/ });
  await expect(mineRow).toHaveAttribute("aria-current", "true");
  expect((await mineRow.boundingBox())!.height).toBeLessThanOrEqual(36);
  await expect(mineRow).toContainText("Live v1");
  // The list's title row spans the column, short of the corner the block's
  // fold arrow keeps.
  const copy = (await mine.getByRole("button", { name: "Make my copy" }).boundingBox())!;
  const head = (await mine.locator(".template-list-head").boundingBox())!;
  expect(head.width).toBeGreaterThan(listBox.width - 48);
  expect(head.x + head.width - (copy.x + copy.width)).toBeLessThanOrEqual(2);
  expect(copy.y + copy.height).toBeLessThanOrEqual((await mineRow.boundingBox())!.y);
  await expect(page.getByRole("tab", { name: "Blocks" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Blocks" }).getByRole("listitem").first()).toBeInViewport();

  // New from template asks which template, the company default first.
  await page.goto(`/#/proposals/${proposalId}/edit?new=template`);
  const picker = page.getByRole("dialog", { name: "Start from which template?" });
  await expect(picker.getByRole("region", { name: "Company templates" }).getByRole("button", { name: /Base default proposal/ })).toBeVisible();
  await expectNoCrowding(picker);
  await picker.getByRole("region", { name: "My templates" }).getByRole("button", { name: "Sam's proposal" }).click();
  await expect(page.getByRole("navigation", { name: "Proposal and version" })).toContainText("New from template");
  await expect(page.getByRole("region", { name: "Contract" })).toBeVisible();
  await expect(page.getByRole("region", { name: "PHOTOS", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`), { timeout: 30_000 });
  const [row] = await browserDb((db) => db.select({ template: documentTemplates.name, owner: documentTemplates.ownerId })
    .from(proposalVersions)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, proposalVersions.templateVersionId))
    .innerJoin(documentTemplates, eq(documentTemplates.id, documentTemplateVersions.templateId))
    .where(eq(proposalVersions.proposalId, proposalId)));
  expect(row).toEqual({ template: "Sam's proposal", owner: seller().id });
});

test("with only the default template, New from template starts at once", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "negotiation" }));
  await mockBrowserAuth(page);
  await page.goto(`/#/proposals/${proposalId}/edit?new=template`);
  await expect(page.getByRole("navigation", { name: "Proposal and version" })).toContainText("New from template");
  await expect(page.getByRole("dialog", { name: "Start from which template?" })).toHaveCount(0);
});
