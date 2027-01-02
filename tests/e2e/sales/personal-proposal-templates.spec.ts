import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest as test, expect, mockBrowserAuth } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import { documentTemplates, documentTemplateVersions, proposals, proposalVersions } from "../../../worker/db/schema";

// Settings › My Templates: a person's own proposal templates. A salesperson
// makes their copy of the default proposal template, removes a block and
// publishes it, then New from template asks which template to start from and the
// new proposal uses the copy. E2E has no file storage: the signed links are
// answered here.

const proposalId = "f0000000-0000-4000-8000-000000000819";
const seller = () => seedUsers.find((user) => user.role === "salesperson")!;

async function storage(page: Page) {
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
}

test("a salesperson copies the default proposal template, publishes it and starts a proposal from it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: seller().id }] });
  await browserDb((db) => db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" }));
  await mockBrowserAuth(page, { userId: seller().id });
  await storage(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto("/#/settings?tab=templates");
  await page.getByRole("button", { name: "Make My Copy of Base default proposal" }).click();
  // The copy, a draft, is open in the builder.
  await expect(page).toHaveURL(/#\/settings\?tab=templates&template=[0-9a-f-]{36}$/);
  const name = page.getByRole("textbox", { name: "Template name" });
  await expect(name).toHaveValue("Copy of Base default proposal");
  await expect(page.locator(".template-builder-state")).toContainText("Not published yet");
  await name.fill("Sam's proposal");

  // The copy's builder has no style settings; the style follows the company's.
  await page.getByRole("tab", { name: "Style" }).click();
  await expect(page.getByText("Style follows Base default proposal")).toBeVisible();
  await expect(page.getByText("Body Font")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Make Default" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Blocks" }).click();
  await page.getByRole("button", { name: "Remove Photos" }).click();
  // Leaving with unsaved changes asks first.
  const back = page.getByRole("link", { name: "Back to My Templates" });
  await back.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep Editing" }).click();
  await expect(name).toHaveValue("Sam's proposal");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Live version 1")).toBeVisible();
  // 1280×800: the builder's head doesn't crowd (Edit page is the Admin's, so a
  // salesperson has no editor to open here).
  await expectNoCrowding(page.locator(".template-builder-head"));

  // Closing the builder comes back to the cards, with the copy on the list.
  await back.click();
  await expect(page).toHaveURL(/#\/settings\?tab=templates$/);
  await expect(page.getByRole("tab", { name: "My Templates" })).toHaveAttribute("aria-selected", "true");
  const mine = page.getByRole("list", { name: "My Proposal Templates" });
  await expect(mine.getByRole("listitem")).toHaveCount(1);
  await expect(mine.getByRole("listitem")).toContainText("Sam's proposal");
  await expect(mine.getByRole("listitem")).toContainText("Live v1");
  await expectNoCrowding(mine);

  // New from template asks which template, the company default first.
  await page.goto(`/#/proposals/${proposalId}/edit?new=template`);
  const picker = page.getByRole("dialog", { name: "Start from which template?" });
  await expect(picker.getByRole("region", { name: "Company Templates" }).getByRole("button", { name: /Base default proposal/ })).toBeVisible();
  await expectNoCrowding(picker);
  await picker.getByRole("region", { name: "My Templates" }).getByRole("button", { name: "Sam's proposal" }).click();
  await expect(page.getByRole("navigation", { name: "Proposal and Version" })).toContainText("New from template");
  await expect(page.getByRole("region", { name: "Contract" })).toBeVisible();
  await expect(page.getByRole("region", { name: "PHOTOS", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Save As New Version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`), { timeout: 30_000 });
  const [row] = await browserDb((db) => db.select({ template: documentTemplates.name, owner: documentTemplates.ownerId })
    .from(proposalVersions)
    .innerJoin(documentTemplateVersions, eq(documentTemplateVersions.id, proposalVersions.templateVersionId))
    .innerJoin(documentTemplates, eq(documentTemplates.id, documentTemplateVersions.templateId))
    .where(eq(proposalVersions.proposalId, proposalId)));
  expect(row).toEqual({ template: "Sam's proposal", owner: seller().id });
});

test("a salesperson starts one from scratch, duplicates it and deletes it", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seller().id });
  await page.goto("/#/settings?tab=templates");
  await page.getByRole("button", { name: "New Template" }).click();
  await page.getByRole("textbox", { name: "Name of Your Template" }).fill("Garden parties");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Garden parties");
  await page.getByRole("link", { name: "Back to My Templates" }).click();
  const mine = page.getByRole("list", { name: "My Proposal Templates" });
  await expect(mine.getByRole("listitem")).toHaveCount(1);
  await expect(mine.getByRole("listitem")).toContainText("Draft");
  await mine.getByRole("button", { name: "Duplicate Garden parties" }).click();
  await expect(mine.getByRole("listitem")).toHaveCount(2);
  await mine.getByRole("button", { name: "Delete Garden parties", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(mine.getByRole("listitem")).toHaveCount(1);
  await mine.getByRole("link", { name: "Edit Copy of Garden parties" }).click();
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Copy of Garden parties");
});

test("a link to the old place of a personal template opens it under My Templates", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seller().id });
  await page.goto("/#/settings?view=templates");
  await expect(page).toHaveURL(/#\/settings\?tab=templates$/);
  await page.getByRole("button", { name: "Make My Copy of Base default proposal" }).click();
  await expect(page.getByRole("textbox", { name: "Template name" })).toHaveValue("Copy of Base default proposal");
  const id = new URL(page.url().replace("/#/", "/")).searchParams.get("template")!;
  for (const old of [`/company-settings/templates?template=${id}`, `/settings?view=templates&template=${id}`]) {
    await page.goto(`/#${old}`);
    await expect(page, old).toHaveURL(new RegExp(`#/settings\\?template=${id}&tab=templates$`));
    await expect(page.getByRole("textbox", { name: "Template name" }), old).toHaveValue("Copy of Base default proposal");
  }
  // Company settings › Company › Templates has the company's only, and says where theirs are.
  await page.goto("/#/company-settings/company?tab=templates");
  await expect(page.getByRole("region", { name: "Email Templates" })).toBeVisible();
  await expect(page.getByText("Copy of Base default proposal")).toHaveCount(0);
  await page.getByRole("link", { name: "Your own templates are in Settings › My Templates" }).click();
  await expect(page.getByRole("list", { name: "My Proposal Templates" })).toContainText("Copy of Base default proposal");
});

test("with only the default template, New from template starts at once", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" }));
  await mockBrowserAuth(page);
  await page.goto(`/#/proposals/${proposalId}/edit?new=template`);
  await expect(page.getByRole("navigation", { name: "Proposal and Version" })).toContainText("New from template");
  await expect(page.getByRole("dialog", { name: "Start from which template?" })).toHaveCount(0);
});
