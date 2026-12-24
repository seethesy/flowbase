import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import { setTime } from "../time-input";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { events } from "../../../worker/db/schema";

// The events table on Events › Overview: it lists Pending, Confirmed and
// Finished events with their status, a Canceled one only when the Status
// filter asks, and never a lead that has no event yet. The status is the event
// page's menu for those who may change it.
const at = (n: number, title: string, status: "pending" | "preparation" | "finished" | "canceled" | "negotiation") => ({
  ...fallGala(),
  id: `e0000000-0000-4000-8000-0000000007f${n}`,
  title,
  date: "2026-09-17",
  startTime: "17:00",
  endTime: "22:00",
  status,
});
const seedStatuses = () => seedRecords({
  clients: [juniper()],
  events: [
    at(1, "Pending supper", "pending"),
    at(2, "Confirmed lunch", "preparation"),
    at(3, "Finished brunch", "finished"),
    at(4, "Canceled picnic", "canceled"),
    at(5, "Negotiating dinner", "negotiation"),
  ],
});
const table = (page: Page) => page.locator(".calendar-events-table");
const rowOf = (page: Page, title: string) => table(page).getByRole("row", { name: new RegExp(title) });

test("lists Pending, Confirmed and Finished events, and a Canceled one once Canceled is ticked in the filter", async ({ page }) => {
  await seedStatuses();
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(rowOf(page, "Pending supper").locator(".status-pill")).toHaveText("Pending");
  await expect(rowOf(page, "Confirmed lunch").locator(".status-pill")).toHaveText("Confirmed");
  await expect(rowOf(page, "Finished brunch").locator(".status-pill")).toHaveText("Finished");
  await expect(rowOf(page, "Canceled picnic")).toHaveCount(0);
  // The filter offers the three statuses, then Canceled, none ticked.
  const status = page.getByRole("combobox", { name: "Status", exact: true });
  await status.click();
  const options = page.getByRole("listbox").last().getByRole("option");
  await expect(options).toHaveText(["Pending", "Confirmed", "Finished", "Canceled"]);
  await expect(options.and(page.locator('[aria-selected="true"]'))).toHaveCount(0);
  await page.keyboard.press("Escape");
  await choose(status, ["Canceled"]);
  await expect(rowOf(page, "Canceled picnic").locator(".status-pill")).toHaveText("Canceled");
  await expect(rowOf(page, "Pending supper")).toHaveCount(0);
  await choose(status, ["Pending", "Confirmed", "Finished", "Canceled"]);
  await expect(table(page).locator("tbody tr")).toHaveCount(4);
});

test("the status pills are muted pastels with dark text, uncrowded with the editor open", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStatuses();
  await page.goto("/#/events/overview?date=2026-09-17");
  const pill = (title: string) => rowOf(page, title).locator(".status-pill");
  await expect(pill("Confirmed lunch")).toHaveCSS("background-color", "rgb(243, 217, 213)");
  await expect(pill("Confirmed lunch")).toHaveCSS("color", "rgb(140, 58, 49)");
  await expect(pill("Pending supper")).toHaveCSS("background-color", "rgb(251, 228, 167)");
  await expect(pill("Pending supper")).toHaveCSS("color", "rgb(70, 59, 41)");
  await expect(pill("Finished brunch")).toHaveCSS("background-color", "rgb(226, 232, 227)");
  await expect(pill("Finished brunch")).toHaveCSS("color", "rgb(32, 84, 63)");
  test.skip(isMobile, "The editor is a desktop tool.");
  await startEditing(page);
  await expectNoCrowding(rowOf(page, "Confirmed lunch"));
  await expectNoCrowding(page.getByTestId("calendar-legend"));
});

test("a lead at Negotiation has no row", async ({ page }) => {
  await seedStatuses();
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(rowOf(page, "Confirmed lunch")).toBeVisible();
  await expect(rowOf(page, "Negotiating dinner")).toHaveCount(0);
  await expect(page.locator(".calendar-event", { hasText: "Negotiating dinner" })).toHaveCount(0);
  // Not through the Pending filter either.
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending"]);
  await expect(rowOf(page, "Pending supper")).toBeVisible();
  await expect(rowOf(page, "Negotiating dinner")).toHaveCount(0);
});

test("an event saved from the New event form shows Confirmed in the list", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/events/overview?date=2027-04-02");
  await page.getByRole("button", { name: "New Event" }).click();
  const form = page.getByRole("dialog", { name: "New Event" });
  // The form asks for no status.
  await expect(form.getByRole("combobox", { name: "Status" })).toHaveCount(0);
  await form.getByRole("textbox", { name: "Title" }).fill("Walk-in luncheon");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await setTime(form, "Start Time", "12:00");
  await form.getByRole("button", { name: "Create Event" }).click();
  await expect(page.getByRole("heading", { name: "Walk-in luncheon", level: 1 })).toBeVisible();
  const [row] = await browserDb((db) => db.select().from(events).where(eq(events.title, "Walk-in luncheon")));
  expect(row).toMatchObject({ status: "preparation", leadId: null });
  await page.goto("/#/events/overview?date=2027-04-02");
  await expect(rowOf(page, "Walk-in luncheon").locator(".status-pill")).toHaveText("Confirmed");
});
