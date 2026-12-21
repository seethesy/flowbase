import type { Locator, Page } from "@playwright/test";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";

// Creating a record: the main button turns into a green check with "Added",
// the form closes, the new row drops into its list and glows, and one toast
// names the record with Open. The checks read classes and the toast, not
// timings.

const toast = (page: Page) => page.locator(".app-toast");
const glowing = (scope: Page | Locator) => scope.locator(".table-row--created");

async function newTask(page: Page, title: string) {
  await page.getByRole("button", { name: "New task" }).first().click();
  const form = page.getByRole("dialog", { name: "New task" });
  await form.getByRole("textbox", { name: "Title" }).fill(title);
  await form.getByRole("button", { name: "Create task" }).click();
  return form;
}

test("a new task shows the check, drops into All tasks glowing, and its toast opens it", async ({ page }) => {
  await page.goto("/#/tasks");
  const form = await newTask(page, "Call venue about load-in");
  // The button confirms before the form closes.
  await expect(form.getByRole("button", { name: "Added" })).toHaveClass(/btn-added/);
  await expect(form).toBeHidden();
  const all = page.getByRole("region", { name: "All Tasks" });
  await expect(all.locator("tbody tr").first()).toContainText("Call venue about load-in");
  await expect(glowing(all)).toContainText("Call venue about load-in");
  // The glow is gone within about 2.5 seconds.
  await expect(glowing(page)).toHaveCount(0, { timeout: 4000 });

  await expect(toast(page)).toHaveRole("status");
  await expect(toast(page)).toHaveText(/^Task added · Call venue about load-in\s*Open$/);
  // 1280×800 with the editor open: the toast doesn't crowd the page.
  await page.setViewportSize({ width: 1280, height: 800 });
  await newTask(page, "Order linens");
  await expect(toast(page)).toContainText("Order linens");
  await startEditing(page);
  await expectNoCrowding(toast(page));
});

test("the toast's Open goes to the task, × closes it, and it leaves by itself after 4 seconds", async ({ page }) => {
  await page.goto("/#/tasks");
  await newTask(page, "Confirm the guest count");
  await toast(page).getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/#\/tasks\/[0-9a-f-]{36}$/);
  await expect(toast(page)).toHaveCount(0);

  await page.goto("/#/tasks");
  await newTask(page, "Book the rentals");
  await toast(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(toast(page)).toHaveCount(0);

  await newTask(page, "Print the BEO");
  await expect(toast(page)).toBeVisible();
  await expect(toast(page)).toHaveCount(0, { timeout: 6000 });
});

test("a task the current filter hides shows the toast and no glow", async ({ page }) => {
  // Prep tasks only: a new task (type None) isn't listed.
  await page.goto("/#/tasks/all?type=prep");
  await newTask(page, "Restock the napkins");
  await expect(toast(page)).toContainText("Task added · Restock the napkins");
  await expect(glowing(page)).toHaveCount(0);
});

test("New BEO shows the check and a BEO created toast with no Open after it opens the BEO", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const event = { ...fallGala(), date };
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  await choose(drawer.getByRole("combobox", { name: "Event" }), event.id);
  await drawer.getByRole("button", { name: "Create BEO" }).click();
  await expect(drawer.getByRole("button", { name: "Added" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}/beo/`));
  await expect(toast(page)).toHaveText(/^BEO created · Fall gala$/);
  await expect(toast(page).getByRole("link", { name: "Open" })).toHaveCount(0);
});

test.describe("with reduce motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("nothing animates while a task is created, and the toast still shows", async ({ page }) => {
    await page.goto("/#/tasks");
    const form = await newTask(page, "Call the florist");
    const added = form.getByRole("button", { name: "Added" });
    await expect(added.locator(".btn-added__check")).toHaveCSS("animation-name", "none");
    await expect(form).toBeHidden();
    const row = glowing(page.getByRole("region", { name: "All Tasks" }));
    await expect(row).toContainText("Call the florist");
    await expect(row).toHaveCSS("animation-name", "none");
    await expect(toast(page)).toContainText("Task added · Call the florist");
    await expect(toast(page)).toHaveCSS("animation-name", "none");
  });
});

// Every add form that seed data can open plays the check and its toast.
// `opener` is the button that opens the form, or the entry of the page's New
// menu (`menu`).
const forms: { name: string; path: string; opener: string; menu?: boolean; dialog: string; fill: (form: Locator) => Promise<void>; create: string; toast: RegExp }[] = [
  { name: "New task", path: "/#/tasks", opener: "New task", dialog: "New task", create: "Create task", toast: /^Task added · Pick up flowers/,
    fill: (form) => form.getByRole("textbox", { name: "Title" }).fill("Pick up flowers") },
  { name: "New client", path: "/#/sales/network", opener: "New client", dialog: "New client", create: "Create client", toast: /^Client created · Orchard Events$/,
    fill: (form) => form.getByLabel("Name", { exact: true }).fill("Orchard Events") },
  { name: "New lead", path: "/#/leads", opener: "New lead", dialog: "New lead", create: "Create lead", toast: /^Lead added · Priya Shah/,
    fill: (form) => form.getByLabel("Name", { exact: true }).fill("Priya Shah") },
  { name: "New recipe", path: "/#/recipes", opener: "Recipe", menu: true, dialog: "New recipe", create: "Create recipe", toast: /^Recipe created · Coconut Pancakes$/,
    fill: (form) => form.getByLabel("Name", { exact: true }).fill("Coconut Pancakes") },
  { name: "New menu item", path: "/#/recipes", opener: "Menu item", menu: true, dialog: "New menu item", create: "Create menu item", toast: /^Menu item created · Synthetic chip bags$/,
    fill: (form) => form.getByRole("textbox", { name: "Name", exact: true }).fill("Synthetic chip bags") },
  { name: "New order", path: "/#/marketing/orders", opener: "New order", dialog: "New order", create: "Create order", toast: /^Order added · 200 movie night flyers/,
    fill: (form) => form.getByRole("textbox", { name: "What" }).fill("200 movie night flyers") },
];
for (const each of forms)
  test(`${each.name} shows the check and its toast on Create`, async ({ page }) => {
    await page.goto(each.path);
    if (each.menu) await choose(page.getByRole("combobox", { name: "New", exact: true }), { label: each.opener });
    else await page.getByRole("button", { name: each.opener, exact: true }).first().click();
    const form = page.getByRole("dialog", { name: each.dialog });
    await each.fill(form);
    await form.getByRole("button", { name: each.create, exact: true }).click();
    await expect(form.getByRole("button", { name: "Added" })).toBeVisible();
    await expect(toast(page)).toHaveText(each.toast);
  });
