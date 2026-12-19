import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { eq } from "drizzle-orm";
import { browserDb } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import { halfWidthAndMove } from "./page-grid-helpers";
import { saveAndExit, startEditing, phoneToggle } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";

test("Admin Settings tabs keep their URL and show only their own cards", async ({ page }) => {
  await page.goto("/#/settings");
  await expect(page.getByRole("heading", { name: "Business settings", level: 1 })).toHaveCount(1);
  // Lists, Events, Inventory and Imports replace Records; Connections.
  await expect(page.getByRole("tablist").first().getByRole("tab")).toHaveText(["Company", "My settings", "Staff", "Lists", "Events", "Inventory", "Imports", "Templates", "Connections", "History", "Navigation"]);
  const cards = page.locator("#record-panel section.panel h2");
  // Company's cards are sub-tabs, one card each.
  const sections = page.getByRole("tablist", { name: "Sections" });
  await expect(sections.getByRole("tab")).toHaveText(["Company", "Defaults", "SMS"]);
  await expect(cards).toHaveText(["Company profile"]);
  for (const [tab, card] of [["Defaults", "Defaults"], ["SMS", "SMS settings"]]) {
    await sections.getByRole("tab", { name: tab }).click();
    await expect(page).toHaveURL(new RegExp(`tab=${tab.toLowerCase()}$`));
    await expect(cards).toHaveText([card]);
  }

  await page.getByRole("tablist").first().getByRole("tab", { name: "Staff" }).click();
  await expect(page).toHaveURL(/view=staff$/);
  // Users and Roles & permissions are cards here; on three
  // sub-tabs.
  await expect(sections.getByRole("tab")).toHaveText(["People", "Roles & access", "Navigation"]);
  await expect(cards).toHaveText(["Invite a user", "Staff access", "Time tracking"]);
  await expect(page.getByRole("link", { name: "Staff directory" })).toHaveCount(0);
  await sections.getByRole("tab", { name: "Roles & access" }).click();
  await expect(page).toHaveURL(/view=staff&tab=roles$/);
  await expect(cards).toHaveText(["Roles", "Areas", "Dashboard and custom cards"]);
  await sections.getByRole("tab", { name: "Navigation" }).click();
  await expect(cards).toHaveText(["Navigation"]);
  await page.goBack();
  await expect(sections.getByRole("tab", { name: "Roles & access" })).toHaveAttribute("aria-selected", "true");

  // Each of Records' former cards is on exactly one tab.
  await page.getByRole("tab", { name: "Lists" }).click();
  await expect(page).toHaveURL(/view=lists$/);
  await expect(cards).toHaveText(["Lists"]);
  await expect(page.getByRole("button", { name: "Fold Lists" })).toBeVisible();
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page).toHaveURL(/view=events/);
  await expect(cards).toHaveText(["Fields", "Event cards"]);
  await page.getByRole("tab", { name: "Inventory" }).click();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Inventory" })).toHaveAttribute("aria-selected", "true");
  await expect(cards).toHaveText(["Categories and types", "Locations", "Per-guest ratio defaults", "Pull list buffer", "Drink packages"]);
  const categories = await page.getByRole("heading", { name: "Categories and types", exact: true }).boundingBox();
  const ratios = await page.getByRole("heading", { name: "Per-guest ratio defaults", exact: true }).boundingBox();
  const drinks = await page.getByRole("heading", { name: "Drink packages", exact: true }).boundingBox();
  expect(ratios!.x).toBeGreaterThan(categories!.x + categories!.width);
  expect(Math.abs(ratios!.y - categories!.y)).toBeLessThan(5);
  expect(drinks!.y).toBeGreaterThan(categories!.y);
  await page.getByRole("tab", { name: "Imports" }).click();
  await expect(cards).toHaveText(["Imports", "Recent imports"]);
  await expect(page.getByRole("heading", { name: "Heading", exact: true })).toHaveCount(0);

  await page.getByRole("tab", { name: "History" }).click();
  await expect(cards).toHaveText(["Deleted records", "Archived roles", "Recent changes"]);
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Imports" })).toHaveAttribute("aria-selected", "true");
});

test("old Records links open Lists, or the tab holding the card they name", async ({ page }) => {
  await page.goto("/#/settings?view=records");
  await expect(page).toHaveURL(/#\/settings\?view=lists$/);
  await expect(page.getByRole("tab", { name: "Lists" })).toHaveAttribute("aria-selected", "true");
  await page.goto("/#/settings?view=records&card=drink-packages");
  await expect(page).toHaveURL(/#\/settings\?view=inventory$/);
  await expect(page.getByRole("heading", { name: "Drink packages", exact: true })).toBeVisible();
  // The Lists hint links to Locations on Inventory.
  await page.goto("/#/settings?view=lists");
  await page.locator("#record-panel").getByRole("link", { name: "Locations", exact: true }).click();
  await expect(page).toHaveURL(/#\/settings\?view=inventory$/);
});

// Event types' built-in Internal: last, with a lock and an ⓘ hint, and no
// Rename, Archive or move buttons.
test("Lists shows Event types' Internal last and locked, with no rename, archive or move", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/settings?view=lists");
  await choose(page.getByLabel(/^List/), { label: "Event types" });
  const list = page.getByRole("list", { name: "Event types" });
  const rows = list.getByRole("listitem");
  await expect(rows.last()).toContainText("Internal");
  const internal = rows.filter({ hasText: "Internal" });
  await expect(internal.locator(".lucide-lock")).toBeVisible();
  await expect(internal.getByRole("button", { name: "About Internal" })).toBeVisible();
  await internal.getByRole("button", { name: "About Internal" }).focus();
  await expect(page.getByRole("tooltip")).toHaveText("Built in. Choosing it makes an event internal.");
  for (const name of ["Rename", "Archive", "Move Internal up", "Move Internal down"])
    await expect(internal.getByRole("button", { name, exact: true })).toHaveCount(0);
  // The value above it can't move below it.
  await expect(rows.filter({ hasText: "Private" }).getByRole("button", { name: "Move Private down" })).toBeDisabled();
  // Opening the editor would remount the card on its first list, so the
  // crowding check runs at 1280×800 in view mode.
  await expectNoCrowding(internal);
});

test("each new tab fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const view of ["lists", "events", "inventory", "imports"]) {
    await page.goto(`/#/settings?view=${view}`);
    await startEditing(page);
    const panel = page.locator("#record-panel");
    await expect(panel.locator("section.panel").first()).toBeVisible();
    for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
    await expectNoCrowding(page.getByRole("tablist").first());
    await page.getByRole("toolbar", { name: "Page editor" }).getByRole("button", { name: "Cancel", exact: true }).click();
  }
});

// Anyone but an Admin has "My settings" as their only tab.
test("staff see only My settings and an inaccessible view falls back", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const staff = seedUsers.find((user) => user.role === "staff")!;
    await mockBrowserAuth(page, { userId: staff.id });
    await page.goto("/#/settings?view=records");
    await expect(page.getByRole("heading", { name: "My settings", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveText(["My settings"]);
    await expect(page.getByRole("tab", { name: "My settings" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "My notifications" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Company profile" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Time tracking" })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("moving a Company card saves only the Company layout", async ({ page }) => {
  await page.goto("/#/settings?view=staff");
  await startEditing(page);
  await (await phoneToggle(page, "Time tracking")).click();
  await saveAndExit(page);
  const staffBefore = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "settings.staff")));
  expect(staffBefore).toHaveLength(1);

  await page.getByRole("tablist").first().getByRole("tab", { name: "Company" }).click();
  await startEditing(page);
  await halfWidthAndMove(page, "settings.company", "Company");
  await saveAndExit(page);
  const company = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "settings.company")));
  const staffAfter = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "settings.staff")));
  expect(company).toHaveLength(1);
  expect(staffAfter[0].layout).toEqual(staffBefore[0].layout);
});

const section = (page: Page, name: string) => page.getByRole("tablist", { name: "Sections" }).getByRole("tab", { name, exact: true });

// Each Company sub-tab has its one Save.
test("Company profile, Defaults, SMS and My notifications each save from their sub-tab", async ({ page }) => {
  await page.goto("/#/settings");
  await page.getByLabel("Company name *").fill("Example Catering");
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Save company profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  await section(page, "Defaults").click();
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Save defaults" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Defaults saved." })).toBeVisible();
  // SMS settings save on their own.
  await section(page, "SMS").click();
  await expect(page.locator("#sub-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByLabel("Monthly SMS cap").fill("321");
  await page.getByRole("button", { name: "Save SMS settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SMS settings saved." })).toBeVisible();
  await page.getByRole("tablist").first().getByRole("tab", { name: "My settings" }).click();
  await expect(page.locator("#record-panel").getByRole("button", { name: /^Save\b/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Save notification settings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Notification settings saved." })).toBeVisible();
  await page.goto("/#/settings");
  await expect(page.getByLabel("Company name *")).toHaveValue("Example Catering");
  await page.goto("/#/settings?view=company&tab=sms");
  await expect(page.getByLabel("Monthly SMS cap")).toHaveValue("321");
});

// BEO key fields is a checklist of field names; it saves the same
// keys as the old one-key-per-line box.
test("BEO key fields is a checklist that saves the field keys", async ({ page }) => {
  await page.goto("/#/settings?view=company&tab=defaults");
  const fields = page.getByRole("group", { name: "BEO key fields" });
  for (const name of ["Date and time", "Location", "Guest count", "Menu"])
    await expect(fields.getByRole("checkbox", { name, exact: true })).toBeChecked();
  await expect(fields.getByRole("checkbox", { name: "Dress code", exact: true })).not.toBeChecked();
  await fields.getByRole("checkbox", { name: "Dress code", exact: true }).check();
  await fields.getByRole("checkbox", { name: "Menu", exact: true }).uncheck();
  const saved = page.waitForRequest((r) => r.url().endsWith("/api/settings/defaults") && r.method() === "PUT");
  await page.getByRole("button", { name: "Save defaults" }).click();
  expect((await saved).postDataJSON().beoKeyFields).toEqual(["date_time", "location", "guest_count", "dress_code"]);
  await expect(page.getByRole("status").filter({ hasText: "Defaults saved." })).toBeVisible();
  await page.reload();
  await expect(fields.getByRole("checkbox", { name: "Dress code", exact: true })).toBeChecked();
  await expect(fields.getByRole("checkbox", { name: "Menu", exact: true })).not.toBeChecked();
});

// Leaving a sub-tab with unsaved changes asks first; Keep editing
// stays with the draft, Discard opens the other sub-tab without saving.
test("leaving a Company sub-tab with unsaved changes asks first", async ({ page }) => {
  await page.goto("/#/settings?view=company&tab=sms");
  const cap = page.getByLabel("Monthly SMS cap");
  const saved = await cap.inputValue();
  await cap.fill("77");
  await section(page, "Defaults").click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Discard your unsaved changes?");
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(cap).toHaveValue("77");
  await expect(section(page, "SMS")).toHaveAttribute("aria-selected", "true");
  await section(page, "Defaults").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect(page.getByRole("button", { name: "Save defaults" })).toBeVisible();
  await section(page, "SMS").click();
  await expect(page.getByLabel("Monthly SMS cap")).toHaveValue(saved);
});

// Every Staff sub-tab's content is under 2,000px with seeded data (the
// clearance kept below the page for the action bar doesn't count); every
// Company and Staff sub-tab fits at 1280×800 with the editor open.
test("each Staff sub-tab is under 2,000px and every Company and Staff sub-tab fits with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["company", "company&tab=defaults", "company&tab=sms",
    "staff", "staff&tab=roles", "staff&tab=navigation"]) {
    await page.goto(`/#/settings?view=${path}`);
    const panel = page.locator("#sub-panel");
    await expect(panel.locator("section.panel").first()).toBeVisible();
    // Measure the loaded content, not a first-load placeholder.
    await expect(panel.locator("[aria-busy='true'], .placeholder-body")).toHaveCount(0);
    if (path.startsWith("staff")) {
      const { height, parts } = await page.evaluate(() => ({
        height: document.documentElement.scrollHeight
          - parseFloat(getComputedStyle(document.querySelector(".app-main")!).paddingBottom),
        // On failure, what takes the room: the page's parts and each card.
        parts: [...document.querySelectorAll(".app-main > *, #main-content > *, .page-zoom section.panel, .page-zoom table")]
          .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`
            + ` "${(element.querySelector("h2")?.textContent ?? "").slice(0, 30)}"`
            + (element instanceof HTMLTableElement ? ` rows ${element.tBodies[0]?.rows.length} × ${[...element.tBodies[0]?.rows ?? []].map((row) => Math.round(row.getBoundingClientRect().height)).join("/")}` : "")
            + ` ${Math.round(element.getBoundingClientRect().height)}px`),
      }));
      expect(height, `${path}\n${parts.join("\n")}`).toBeLessThan(2000);
    }
    await startEditing(page);
    for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
    await expectNoCrowding(page.getByRole("tablist", { name: "Sections" }));
    await page.getByRole("toolbar", { name: "Page editor" }).getByRole("button", { name: "Cancel", exact: true }).click();
  }
});
