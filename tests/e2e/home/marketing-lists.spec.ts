import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";

// Batch marketing-lists on the real Worker and database: Marketing › Events,
// Partners and Orders. Synthetic data only.
const staffUser = () => seedUsers.find((user) => user.role === "staff")!;
const table = (page: Page) => page.getByRole("table").first();

// A movie night flagged for the tab, dated well ahead so it is upcoming.
const movieNight = () => ({
  ...fallGala(),
  id: "e0000000-0000-4000-8000-0000000007a0",
  title: "Movie night: Casablanca",
  date: "2027-03-20",
  startTime: "19:00",
  startsAt: "2027-03-20T23:00:00.000Z",
  client: null,
  pocContactId: null,
  internal: true,
  marketing: true,
});

async function newEventFromTab(page: Page, title: string) {
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  // Both switches start on here.
  await expect(form.getByRole("switch", { name: "Internal event" })).toBeChecked();
  await expect(form.getByRole("switch", { name: "Show on Marketing › Events" })).toBeChecked();
  await form.getByRole("textbox", { name: "Title" }).fill(title);
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await form.getByRole("combobox", { name: "Start time hour" }).click();
  await page.keyboard.type("7");
  await page.keyboard.press("Tab");
  await page.keyboard.type("00");
  await page.keyboard.press("Tab");
  await page.keyboard.press("p");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(form).toHaveCount(0);
}

test("New event from the tab lists it with Scheduled, menu and schedule links", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala(), movieNight()] });
  await page.goto("/#/marketing/events");
  const rows = table(page).getByRole("row");
  // Only the flagged event; the gala stays off the tab.
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  await expect(table(page).getByText("Fall gala")).toHaveCount(0);
  await expect(rows.filter({ hasText: "Casablanca" }).getByText("Scheduled")).toBeVisible();
  await expect(rows.filter({ hasText: "Casablanca" }).getByRole("link", { name: "Add menu" })).toHaveAttribute("href", `#/kitchen/events/${movieNight().id}`);
  await expect(rows.filter({ hasText: "Casablanca" }).getByRole("link", { name: "Add schedule" })).toHaveAttribute("href", `#/events/${movieNight().id}/operations?tab=timeline`);

  // New event from the tab opens the event page; the new event is internal and listed.
  await newEventFromTab(page, "Pop-up tasting");
  await expect(page).toHaveURL(/#\/events\//);
  await expect(page.getByText("Internal event").first()).toBeVisible();
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Pop-up tasting")).toBeVisible();
  // Show past events is a filter: both are ahead, so the table says no rows match it.
  await page.getByRole("checkbox", { name: "Show past events" }).check();
  await expect(page.getByText("No records found")).toBeVisible();
  await expect(table(page).getByText("Pop-up tasting")).toHaveCount(0);
});

test("the Poster card shows on a flagged event, takes one of its files, and the tab shows it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala(), movieNight()] });
  const posterId = "a0000000-0000-4000-8000-0000000007a1";
  await browserDb((db) => db.insert(s.attachments).values({
    id: posterId, recordType: "event", recordId: movieNight().id, fileName: "casablanca-poster.jpg", status: "ready",
    variants: [{ name: "thumb", key: `${posterId}/thumb`, contentType: "image/jpeg", size: 10 }, { name: "display", key: `${posterId}/display`, contentType: "image/jpeg", size: 20 }],
  }));
  // The gala isn't flagged: no Poster card by default.
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Event details" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Poster" })).toHaveCount(0);

  await page.goto(`/#/events/${movieNight().id}`);
  await expect(page.getByRole("heading", { name: "Poster" })).toBeVisible();
  await expect(page.getByText("No poster yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload poster" })).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Use a file" }), posterId);
  await expect(page.getByRole("img", { name: "Poster: casablanca-poster.jpg" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove poster" })).toBeVisible();

  await page.goto("/#/marketing/events");
  await expect(table(page).getByRole("img", { name: "Poster: casablanca-poster.jpg" })).toBeVisible();
});

test("Marketing › Events at 1280×800 with the editor open", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [movieNight()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(table(page));
  await expect(page.getByRole("button", { name: "New event" })).toBeVisible();
  await cancelEditing(page);
});

test("Add partner saves a photographer with handles, shown on the tab and in Vendors", async ({ page }) => {
  await page.goto("/#/marketing/partners");
  await expect(page.getByText("No partners yet")).toBeVisible();
  await page.getByRole("button", { name: "Add partner" }).click();
  const dialog = page.getByRole("dialog", { name: "New vendor" });
  await dialog.getByLabel("Name *", { exact: true }).fill("Lens & Light Photo");
  // Only the partner types are offered, and no ordering fields.
  await expect(dialog.getByRole("combobox", { name: /^Type\b/ })).toContainText("Photographer");
  await expect(dialog.getByLabel("Order cutoff", { exact: true })).toHaveCount(0);
  await choose(dialog.getByRole("combobox", { name: "Status for Marketing" }), { label: "Worked with" });
  await dialog.getByRole("button", { name: "Add handle" }).click();
  await dialog.getByRole("textbox", { name: "Handle 1" }).fill("@lensandlight");
  await dialog.getByRole("button", { name: "Add handle" }).click();
  await choose(dialog.getByRole("combobox", { name: "Handle 2 platform" }), { label: "Website" });
  await dialog.getByRole("textbox", { name: "Handle 2" }).fill("https://lensandlight.example");
  await dialog.getByRole("button", { name: "Save vendor" }).click();

  // The vendor page shows the Marketing card with its chips; no Ordering instructions card.
  await expect(page).toHaveURL(/#\/vendors\//);
  await expect(page.getByRole("heading", { name: "Marketing" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ordering instructions" })).toHaveCount(0);
  const chips = page.getByRole("list", { name: "Handles" });
  await expect(chips.getByRole("link", { name: /Instagram: @lensandlight/ })).toHaveAttribute("href", "https://www.instagram.com/lensandlight/");
  await expect(chips.getByRole("link", { name: /Website: lensandlight.example/ })).toHaveAttribute("href", "https://lensandlight.example");
  await expect(page.getByText("Worked with")).toBeVisible();

  await page.goto("/#/marketing/partners");
  const row = table(page).getByRole("row").filter({ hasText: "Lens & Light Photo" });
  await expect(row).toBeVisible();
  await expect(row.getByText("Photographer")).toBeVisible();
  await expect(row.getByText("Worked with")).toBeVisible();
  await expect(row.getByRole("link", { name: /Instagram/ })).toHaveAttribute("target", "_blank");
  // Filters: a status with no partner empties the table, which says no rows match.
  await choose(page.getByRole("combobox", { name: /^Status/ }), ["not_a_fit"]);
  await expect(page.getByText("No records found")).toBeVisible();
  await expect(row).toHaveCount(0);
  // Partners are vendors: the directory lists it too.
  await page.goto("/#/vendors");
  await expect(page.getByRole("table").first().getByText("Lens & Light Photo")).toBeVisible();
});

test("Marketing › Partners at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/partners");
  await expect(page.getByRole("button", { name: "Add partner" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "Add partner" }).locator("xpath=ancestor::*[contains(@class,'filter-row')][1]"));
  await cancelEditing(page);
});

test("Add order with a UPS tracking link and a pickup person; the pickup person sees Picked up", async ({ page, browser }) => {
  await page.goto("/#/marketing/orders");
  await expect(page.getByText("No orders yet")).toBeVisible();
  await page.getByRole("button", { name: "Add order" }).click();
  const dialog = page.getByRole("dialog", { name: "Add order" });
  await dialog.getByRole("textbox", { name: "What" }).fill("200 movie night flyers");
  await dialog.getByRole("textbox", { name: "Ordered from" }).fill("UPS Store");
  await dialog.getByLabel("Placed on", { exact: true }).fill("2026-12-01");
  await choose(dialog.getByRole("combobox", { name: "Status" }), { label: "Placed" });
  await dialog.getByRole("textbox", { name: "UPS tracking number" }).fill("1Z999AA10123456784");
  await choose(dialog.getByRole("combobox", { name: "Pickup by" }), staffUser().id);
  await dialog.getByLabel("Pickup date", { exact: true }).fill("2026-12-12");
  await dialog.getByRole("button", { name: "Add order", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const row = table(page).getByRole("row").filter({ hasText: "200 movie night flyers" });
  await expect(row).toBeVisible();
  await expect(row.getByText("Placed", { exact: true })).toBeVisible();
  await expect(row.getByText(staffUser().name)).toBeVisible();
  const tracking = row.getByRole("link", { name: /1Z999AA10123456784/ });
  await expect(tracking).toHaveAttribute("href", "https://www.ups.com/track?tracknum=1Z999AA10123456784");
  await expect(tracking).toHaveAttribute("target", "_blank");
  // Opening the row edits it (marketing.write): Ready for pickup.
  await row.getByText("200 movie night flyers").click();
  const edit = page.getByRole("dialog", { name: "Edit order" });
  await choose(edit.getByRole("combobox", { name: "Status" }), { label: "Ready for pickup" });
  await edit.getByRole("button", { name: "Save order" }).click();
  await expect(row.getByText("Ready for pickup")).toBeVisible();

  // The pickup person has a notice linking to the order, sees it read-only and marks it picked up.
  const context = await browser.newContext();
  const other = await context.newPage();
  const { mockBrowserAuth } = await import("../auth-fixture");
  await mockBrowserAuth(other, { userId: staffUser().id });
  await other.goto("/#/marketing/orders");
  const theirs = other.getByRole("table").first().getByRole("row").filter({ hasText: "200 movie night flyers" });
  await expect(theirs).toBeVisible();
  await expect(other.getByRole("button", { name: "Add order" })).toHaveCount(0);
  await theirs.getByText("200 movie night flyers").click();
  const view = other.getByRole("dialog", { name: "200 movie night flyers" });
  await expect(view.getByText("Ready for pickup")).toBeVisible();
  await view.getByRole("button", { name: "Picked up" }).click();
  await expect(view.getByText("Picked up", { exact: true })).toBeVisible();
  await view.getByRole("button", { name: "Close" }).click();
  await expect(theirs.getByText("Picked up")).toBeVisible();
  await context.close();
});

test("Marketing › Orders at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/orders");
  await expect(page.getByRole("button", { name: "Add order" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "Add order" }).locator("xpath=ancestor::*[contains(@class,'filter-row')][1]"));
  await cancelEditing(page);
});
