import { readFile } from "node:fs/promises";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { choose } from "../dropdown";
import { setTime, shownTime, timeGroup } from "../time-input";
import { editEvent, eventBasics, eventHeader, saveEvent } from "../event-page";

// Every date reads "Nov 14, 2026". A time is saved as a real time
// and shown as "7:00 PM".
test("the event page, the events table and its CSV show Nov 14, 2026", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // The date and time are in the line under the name.
  const basics = page.locator(".record-heading").getByRole("list", { name: "Event basics" });
  await expect(basics).toContainText("Sat, Nov 14, 2026");
  await expect(basics).toContainText("6:00 PM");
  await expect(basics).not.toContainText("2026-11-14");

  await page.goto("/#/events/overview?date=2026-11-14");
  const row = page.locator(".calendar-events-table").getByRole("row", { name: /Fall gala/ });
  await expect(row.locator(".date-time-cell__date")).toHaveText("Nov 14, 2026");
  await expect(row.locator(".date-time-cell__time")).toHaveText("6:00 PM");
  const download = page.waitForEvent("download");
  await page.locator(".calendar-events-table").getByRole("button", { name: "Export CSV" }).click();
  const csv = await readFile((await (await download).path())!, "utf8");
  expect(csv).toContain('"Nov 14, 2026, 6:00 PM"');
  expect(csv).not.toContain("2026-11-14");
});

// A time is an hour box, a minute box and AM | PM (not one typed
// box). An event at 18:00 opens showing 6 : 00 PM.
test("the start time shows 6 : 00 PM, a missing part blocks Save, and 7 : 00 PM is saved and shown on the calendar", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  // The ops page has no editor; the time is edited in the event
  // page's line under the name.
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const details = eventBasics(page);
  expect(await shownTime(details, "Start time")).toBe("6:00 PM");
  const minute = timeGroup(details, "Start time").getByRole("combobox", { name: "Start time minute", exact: true });

  // Minute 75 is refused with the field's message, and Save is blocked.
  await minute.fill("75");
  await expect(details.getByRole("alert")).toHaveText("Use a minute from 00 to 59");
  await expect(minute).toHaveAttribute("aria-invalid", "true");
  await eventHeader(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(eventHeader(page).getByRole("button", { name: "Save changes", exact: true })).toBeVisible();
  await expect(minute).toBeFocused();

  // A one-digit minute is padded.
  await minute.fill("5");
  await minute.blur();
  await expect(minute).toHaveValue("05");
  await setTime(details, "Start time", "19:00");
  await page.getByRole("textbox", { name: "Time note" }).fill("guests 6:30, band until 11");
  await saveEvent(page);

  await page.reload();
  await expect(eventBasics(page)).toContainText("7:00 PM");
  await expect(eventBasics(page)).toContainText("guests 6:30, band until 11");
  await page.goto("/#/events/overview?date=2026-11-14");
  const row = page.locator(".calendar-events-table").getByRole("row", { name: /Fall gala/ });
  await expect(row.locator(".date-time-cell__time")).toHaveText("7:00 PM");
});

// The minute box suggests the business's interval (quarter hours
// by default); Admin settings › Defaults changes it for every time.
test("the minute box suggests 00, 15, 30 and 45, and Admin settings changes the interval", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const suggestions = (box: import("@playwright/test").Locator) =>
    box.evaluate((input) => [...(input as HTMLInputElement).list!.options].map((option) => option.value));
  const minuteBox = async () => {
    await page.goto(`/#/events/${fallGala().id}`);
    await editEvent(page);
    return timeGroup(eventBasics(page), "Start time").getByRole("combobox", { name: "Start time minute", exact: true });
  };

  let minute = await minuteBox();
  await expect.poll(() => suggestions(minute)).toEqual(["00", "15", "30", "45"]);
  // Any other minute can still be typed.
  await minute.fill("10");
  await minute.blur();
  await expect(minute).toHaveValue("10");

  await page.goto("/#/company-settings/company?tab=defaults");
  await choose(page.getByLabel("Time suggestions every"), { label: "30 min" });
  await page.getByRole("button", { name: "Save defaults" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Defaults saved." })).toBeVisible();
  minute = await minuteBox();
  await expect.poll(() => suggestions(minute)).toEqual(["00", "30"]);
});
