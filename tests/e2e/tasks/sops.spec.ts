import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import { sops, tasks } from "../../../worker/db/schema";

test("creates, links, and opens an SOP from a task (FLOW-139)", async ({ page }) => {
  await page.goto("/#/sops");
  await page.getByRole("link", { name: "New SOP" }).click();
  // New SOP is the SOP page already in Edit (FLOW-830): the title in the
  // header, Category and the procedure in Procedure, Save changes in the header.
  await page.getByRole("textbox", { name: "SOP title" }).fill("Truck loading procedure");
  await page.getByRole("textbox", { name: "Category" }).fill("Production");
  await page.getByRole("textbox", { name: "SOP content" }).fill("Verify every crate against the manifest.");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Truck loading procedure" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Edit history" })).toBeVisible();
  await page.goto("/#/tasks/all");
  await page.getByRole("button", { name: "New task" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Title").fill("Load the truck");
  // FLOW-366: the New task form has no SOP field.
  await expect(form.getByLabel("SOP")).toHaveCount(0);
  await form.getByRole("button", { name: "Add task" }).click();
  await page.getByRole("link", { name: "Load the truck" }).click();
  // FLOW-609: the task page has no Linked SOP picker any more, so the link is
  // stored directly; the page's More menu offers Open SOP.
  await expect(page.getByLabel("Linked SOP")).toHaveCount(0);
  await browserDb(async (db) => {
    const [sop] = await db.select({ id: sops.id }).from(sops).where(eq(sops.title, "Truck loading procedure"));
    await db.update(tasks).set({ sopId: sop.id }).where(eq(tasks.title, "Load the truck"));
  });
  await page.reload();
  await choose(page.getByRole("combobox", { name: "More", exact: true }), { label: "Open SOP" });
  await expect(page.getByRole("heading", { name: "Truck loading procedure" })).toBeVisible();
  await expect(page.getByText("Verify every crate against the manifest.")).toBeVisible();
  // FLOW-830: the header's one Edit; the Procedure card has none of its own.
  await expect(page.getByRole("button", { name: "Edit SOP" })).toHaveCount(0);
  await expect(page.locator('[data-page-header="sops.detail"]').getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.locator('[data-block-id="procedure"]').getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});
