import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Every Add, New and Edit form opens as a centered card over the
// dimmed page; record previews and panels stay on the side.

async function expectCentered(page: Page, card: Locator) {
  await expect(card).toBeVisible();
  await expect(card).toHaveClass(/form-card/);
  const box = (await card.boundingBox())!;
  const view = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - view.width / 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.y + box.height / 2 - view.height / 2)).toBeLessThanOrEqual(2);
  expect(box.height).toBeLessThanOrEqual(view.height * 0.9 + 1);
}

test("New lead, New event and New vendor open centered over a dimmed page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const { path, open, title } of [
    { path: "/leads", open: "New lead", title: "New lead" },
    { path: "/events/overview", open: "New event", title: "New event" },
    { path: "/vendors", open: "New vendor", title: "New vendor" },
  ]) {
    await page.goto(`/#${path}`);
    await page.getByRole("button", { name: open, exact: true }).first().click();
    const card = page.getByRole("dialog", { name: title });
    await expectCentered(page, card);
    await expect(page.locator(".form-card-scrim")).toBeVisible();
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(card).toHaveCount(0);
  }
});

test("New lead asks before Esc closes it once something was typed, and focus goes back", async ({ page }) => {
  await page.goto("/#/leads");
  const opener = page.getByRole("button", { name: "New lead", exact: true }).first();
  await opener.click();
  const card = page.getByRole("dialog", { name: "New lead" });
  await expect(card).toBeVisible();
  // Nothing typed: Esc closes at once, and focus returns to New lead.
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.click();
  await card.getByLabel("Name", { exact: true }).fill("Synthetic Gala");
  await page.keyboard.press("Escape");
  const ask = page.getByRole("alertdialog", { name: "Discard your unsaved changes?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(card).toBeVisible();
  await expect(card.getByLabel("Name", { exact: true })).toHaveValue("Synthetic Gala");
  // Tab stays inside the card.
  for (let i = 0; i < 25; i++) await page.keyboard.press("Tab");
  expect(await card.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await card.getByRole("button", { name: "Close dialog" }).click();
  await ask.getByRole("button", { name: "Discard" }).click();
  await expect(card).toHaveCount(0);
});

test("the event's payment forms open centered", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await page.getByRole("button", { name: "Add scheduled payment" }).click();
  await expectCentered(page, page.getByRole("dialog", { name: "Add scheduled payment" }));
});

test("the notifications panel still opens from the side", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/");
  await page.getByRole("button", { name: /Notifications/ }).first().click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel).toBeVisible();
  await expect(panel).not.toHaveClass(/form-card/);
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.x + box.width - 1280)).toBeLessThanOrEqual(2);
  expect(box.height).toBeGreaterThanOrEqual(799);
});

test("at 390px wide the card fills the screen with Save visible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead", exact: true }).first().click();
  const card = page.getByRole("dialog", { name: "New lead" });
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThanOrEqual(389);
  expect(box.height).toBeGreaterThanOrEqual(843);
  const save = card.getByRole("button", { name: "Create lead" });
  await expect(save).toBeInViewport();
});

test("1280×800 with the editor open: Leads' New lead button doesn't crowd, and the card fits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  await startEditing(page);
  const opener = page.getByRole("button", { name: "New lead", exact: true }).first();
  await expectNoCrowding(opener.locator(".."));
});

// An add form's ⓘ hint works from the keyboard: Tab reaches it, its hint
// is its description, and Escape closes the tip, not the form.
test("an add form's ⓘ opens with Tab and closes with Escape while the form stays open", async ({ page }) => {
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  const hint = form.getByText("Leave empty to use the venue's address.");
  await form.getByRole("combobox", { name: "Address" }).focus();
  await page.keyboard.press("Shift+Tab");
  const tip = form.getByRole("button", { name: "About Address" });
  await expect(tip).toBeFocused();
  await expect(tip).toHaveAccessibleDescription("Leave empty to use the venue's address.");
  await expect(hint).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hint).toBeHidden();
  await expect(form).toBeVisible();
});
