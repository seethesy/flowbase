import { test, expect, type Page } from "../auth-fixture";
import { cancelEditing, startEditing, phoneToggle } from "../live-edit";
import { openAs } from "../notes-card";

// Every Settings card with a title bar has a fold arrow at its top right.
// Settings cards start open; a fold is remembered on this device.

const card = (page: Page, title: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });

test("every Settings card folds to its title bar and back, by mouse and keyboard", async ({ page, browser }) => {
  for (const [path, titles] of [
    ["/company-settings/company", ["Company Profile"]],
    ["/settings", ["My Notifications"]],
    ["/company-settings/company?tab=defaults", ["Tasks", "Rentals", "Readiness Checks"]],
    ["/company-settings/company?tab=sms", ["Urgent Notifications By Text"]],
    ["/company-settings/setup?tab=lists", ["Lists"]],
    ["/company-settings/setup?tab=events", ["Fields"]],
    ["/company-settings/setup?tab=inventory", ["Per-Guest Ratio Defaults", "Categories and Types", "Locations"]],
    ["/company-settings/history", ["Deleted Records", "Recent Changes"]],
  ] as const) {
    await page.goto(`/#${path}`);
    for (const title of titles)
      await expect(card(page, title).getByRole("button", { name: `Fold ${title}` })).toHaveAttribute("aria-expanded", "true");
  }
  // The Developer pages' cards, which only a Software Engineer opens.
  const engineer = await openAs(browser, "software_engineer");
  await engineer.goto("/#/developer/imports");
  await expect(card(engineer, "Imports").getByRole("button", { name: "Fold Imports" })).toHaveAttribute("aria-expanded", "true");
  await engineer.context().close();
  await page.goto("/#/company-settings/company");

  const company = card(page, "Company Profile");
  await company.getByRole("button", { name: "Fold Company Profile" }).click();
  await expect(company.getByRole("heading", { name: "Company Profile" })).toBeVisible();
  await expect(company.getByRole("textbox").first()).toBeHidden();
  const unfold = company.getByRole("button", { name: "Unfold Company Profile" });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");

  // Remembered on this device after a reload.
  await page.reload();
  await expect(unfold).toHaveAttribute("aria-expanded", "false");

  // Keyboard: focus the arrow, Enter and Space toggle.
  await unfold.focus();
  await page.keyboard.press("Enter");
  await expect(company.getByRole("button", { name: "Fold Company Profile" })).toHaveAttribute("aria-expanded", "true");
  await expect(company.getByRole("textbox").first()).toBeVisible();
  await page.keyboard.press(" ");
  await expect(unfold).toHaveAttribute("aria-expanded", "false");
});

test("a folded card keeps its live-edit chrome", async ({ page }) => {
  await page.goto("/#/company-settings/history");
  await card(page, "Recent Changes").getByRole("button", { name: "Fold Recent Changes" }).click();
  await startEditing(page);
  await expect(await phoneToggle(page, "Recent Changes")).toBeVisible();
  await page.getByRole("toolbar", { name: "Recent Changes Tools" }).getByRole("button", { name: "Delete Recent Changes", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete Recent Changes?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(card(page, "Recent Changes")).toHaveCount(0);
  await cancelEditing(page);
  await expect(card(page, "Recent Changes")).toHaveCount(1);
});

test("Collapse persists on Company settings and a manual fold updates the toggle", async ({ page }) => {
  await page.goto("/#/company-settings/company");
  const all = page.getByRole("button", { name: "Collapse", exact: true });
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await all.click();
  await expect(page.getByRole("button", { name: "Expand", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(card(page, "Company Profile").getByRole("button", { name: "Unfold Company Profile" })).toBeVisible();
  await page.getByRole("button", { name: "Expand", exact: true }).click();
  await card(page, "Company Profile").getByRole("button", { name: "Fold Company Profile" }).click();
  await expect(page.getByRole("button", { name: "Expand", exact: true })).toBeVisible();
});
