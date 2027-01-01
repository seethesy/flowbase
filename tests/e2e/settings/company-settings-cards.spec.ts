import { test, expect, type Page } from "../auth-fixture";
import { eq } from "drizzle-orm";
import { browserDb } from "../database";
import { settings } from "../../../worker/db/schema";
import { saveCodeLayout } from "./default-styling-helpers";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { expectScreenWide } from "../screen-wide";

// Company Settings' pages in the compact layout: every card with its own Save,
// short fields beside each other, and what a field or a card is for behind its ⓘ.

const pages = [
  "company", "company?tab=defaults", "company?tab=sms", "company?tab=templates", "staff",
  "setup?tab=lists", "setup?tab=events", "setup?tab=inventory", "setup?tab=compensation", "history",
];
const panel = (page: Page) => page.locator("#record-panel");
const card = (page: Page, title: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });
const opened = async (page: Page, path: string) => {
  await page.goto(`/#/company-settings/${path}`);
  await expect(panel(page).getByRole("heading").or(panel(page).getByRole("table")).or(panel(page).getByRole("list")).first()).toBeVisible();
  await expect(panel(page).locator("[aria-busy='true'], .placeholder-body")).toHaveCount(0);
};
const logo = {
  name: "logo.png", mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64"),
};
const savedLogo = () => browserDb(async (db) =>
  ((await db.select().from(settings).where(eq(settings.key, "company")))[0]?.value as { logo: string | null } | undefined)?.logo);

test("every page's headings, fields and buttons have room at 1280×800 with the editor open", async ({ page }) => {
  test.setTimeout(120_000); // ten pages
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of pages) {
    await opened(page, path);
    await startEditing(page);
    await expectNoCrowding(page.locator(".fixed-page-header"));
    if (/^(company|setup)/.test(path)) await expectNoCrowding(page.getByRole("tablist", { name: "Sections" }));
    for (const title of await panel(page).locator("section.panel h2").all()) await expect(title).toBeVisible();
    const parts = panel(page).locator(".section-heading, .settings-card-form :is(.form-field, .add-field, .settings-checks, .settings-logo, .settings-foot)");
    for (const part of await parts.all()) await expectNoCrowding(part);
    await cancelEditing(page);
  }
});

test("Company is one column, with the logo in the Company Profile card", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await opened(page, "company");
  const oneUnderTheOther = async () => {
    await expect(panel(page).locator("section.panel h2")).toHaveText(["Company Profile", "Invoices"]);
    const [profile, invoices] = await Promise.all([card(page, "Company Profile").boundingBox(), card(page, "Invoices").boundingBox()]);
    expect(Math.abs(profile!.x - invoices!.x)).toBeLessThan(1);
    expect(Math.abs(profile!.width - invoices!.width)).toBeLessThan(1);
    expect(invoices!.y - profile!.y - profile!.height).toBeGreaterThanOrEqual(12);
  };
  await oneUnderTheOther();
  // Beside the fields, not under them.
  const fields = card(page, "Company Profile");
  const [address, picture] = await Promise.all([
    fields.getByRole("textbox", { name: "Company Address" }).boundingBox(), fields.getByRole("group", { name: "Logo" }).boundingBox(),
  ]);
  expect(picture!.x).toBeGreaterThan(address!.x + address!.width);
  // The same once an Admin has saved the page's layout.
  await saveCodeLayout(page, "/company-settings/company");
  await oneUnderTheOther();
});

test("a logo is uploaded, kept after a reload, and removed", async ({ page }) => {
  await opened(page, "company");
  const profile = card(page, "Company Profile");
  const save = profile.getByRole("button", { name: "Save Company Profile" });
  const preview = profile.getByRole("img", { name: "Logo preview" });
  await expect(preview).toHaveCount(0);
  await expect(profile.getByRole("button", { name: "Remove Logo" })).toHaveCount(0);
  await profile.getByLabel("Logo File").setInputFiles(logo);
  await expect(preview).toBeVisible();
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  expect(await savedLogo()).toMatch(/^data:image\//);
  await page.reload();
  await expect(preview).toBeVisible();
  await profile.getByRole("button", { name: "Remove Logo" }).click();
  await expect(preview).toHaveCount(0);
  await save.click();
  await expect(save).toBeDisabled();
  await expect.poll(savedLogo).toBeNull();
});

test("Save waits for a change, and saving one card keeps another's unsaved edit", async ({ page }) => {
  await opened(page, "company?tab=defaults");
  for (const save of await panel(page).getByRole("button", { name: /^Save / }).all()) await expect(save).toBeDisabled();
  const before = card(page, "Rentals").getByRole("spinbutton", { name: "Hold Before the Event" });
  const terms = card(page, "Payment Terms").getByRole("textbox", { name: "Default Payment Terms" });
  await terms.fill("Half to hold the date.");
  await before.fill("4");
  await page.getByRole("button", { name: "Save Rentals" }).click();
  await expect(card(page, "Rentals").getByRole("status")).toHaveText("Rental defaults saved.");
  await expect(page.getByRole("button", { name: "Save Rentals" })).toBeDisabled();
  await expect(terms).toHaveValue("Half to hold the date.");
  await expect(page.getByRole("button", { name: "Save Payment Terms" })).toBeEnabled();
  // Only the saved card's change is there after a reload, once leaving is answered.
  page.on("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(before).toHaveValue("4");
  await expect(terms).not.toHaveValue("Half to hold the date.");
});

test("a hint opens on hover, focus and a press", async ({ page }) => {
  await opened(page, "company?tab=defaults");
  const about = page.getByRole("button", { name: "About Readiness Checks", exact: true });
  const tip = page.getByRole("tooltip").filter({ hasText: "Days before the event that each kind of readiness check starts showing." });
  await about.hover();
  await expect(tip).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await about.focus();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  const field = page.getByRole("button", { name: "About Idle Cutoff", exact: true });
  await field.click();
  await expect(page.getByRole("tooltip").filter({ hasText: "Time stops after this long without typing or clicking." })).toBeVisible();
});

test("on a phone every page is one column and nothing scrolls sideways", async ({ page }) => {
  test.setTimeout(120_000); // ten pages
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of pages) {
    await opened(page, path);
    await expectScreenWide(page);
  }
  await opened(page, "company?tab=defaults");
  const fields = await card(page, "Reminders and Alerts").getByRole("spinbutton").all();
  const lefts = await Promise.all(fields.map(async (field) => Math.round((await field.boundingBox())!.x)));
  expect(new Set(lefts).size).toBe(1);
});
