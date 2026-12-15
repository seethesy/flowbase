import { test, expect } from "../auth-fixture";
import type { GoogleCalendarStatus } from "../../../shared/google-calendar";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Google Calendar is connected from Settings › My settings; the calendar keeps
// only a one-line notice when the connection needs reconnecting. Google's
// status answer is stubbed (the test Worker has no Google secrets).
const notConnected: GoogleCalendarStatus = { configured: true, connected: false, needsReconnect: false, lastSyncedAt: null };

test("the calendar has no Connect button, and a refused token shows the reconnect notice", async ({ page }) => {
  await page.route("**/api/google-calendar", (route) => route.fulfill({ json: notConnected }));
  await page.goto("/#/events/overview");
  await expect(page.getByRole("button", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect Google Calendar" })).toHaveCount(0);
  await expect(page.getByText("Google Calendar needs reconnecting.")).toHaveCount(0);

  await page.unroute("**/api/google-calendar");
  await page.route("**/api/google-calendar", (route) => route.fulfill({ json: { ...notConnected, connected: true, needsReconnect: true } }));
  await page.reload();
  await expect(page.getByText("Google Calendar needs reconnecting.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reconnect Google Calendar" })).toHaveCount(0);
  await page.getByRole("link", { name: "Reconnect in My settings" }).click();
  await expect(page).toHaveURL(/#\/settings\?view=notifications$/);
  await expect(page.getByRole("button", { name: "Reconnect Google Calendar" })).toBeVisible();
});

test("the reconnect notice fits at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/api/google-calendar", (route) => route.fulfill({ json: { ...notConnected, connected: true, needsReconnect: true } }));
  await page.goto("/#/events/overview");
  await startEditing(page);
  const notice = page.getByRole("status").filter({ hasText: "Google Calendar needs reconnecting." });
  await expect(notice.getByRole("link", { name: "Reconnect in My settings" })).toBeVisible();
  await expectNoCrowding(notice);
});
