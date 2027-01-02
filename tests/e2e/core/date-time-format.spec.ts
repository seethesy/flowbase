import { readFile } from "node:fs/promises";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { choose } from "../dropdown";
import { setTime, shownTime, timeGroup } from "../time-input";
import { editEvent, eventBasics, eventHeader, glanceTile, saveEvent } from "../event-page";

// Every date reads "Nov 14, 2026". A time is saved as a real time
// and shown as "7:00 PM".
test("the event page, the events table and its CSV show Nov 14, 2026", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // The date and time are in At a glance.
  const date = glanceTile(page, "date");
  await expect(date).toContainText("Nov 14, 2026");
  await expect(date).toContainText("6:00 PM");
  await expect(date).not.toContainText("2026-11-14");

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
  // page's Edit, in At a glance.
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const details = eventBasics(page);
  expect(await shownTime(details, "Start Time")).toBe("6:00 PM");
  const minute = timeGroup(details, "Start Time").getByRole("combobox", { name: "Start Time Minute", exact: true });

  // Minute 75 is refused with the field's message, and Save is blocked.
  await minute.fill("75");
  await expect(details.getByRole("alert")).toHaveText("Use a minute from 00 to 59");
  await expect(minute).toHaveAttribute("aria-invalid", "true");
  await eventHeader(page).getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(eventHeader(page).getByRole("button", { name: "Save Changes", exact: true })).toBeVisible();
  await expect(minute).toBeFocused();

  // A one-digit minute is padded.
  await minute.fill("5");
  await minute.blur();
  await expect(minute).toHaveValue("05");
  await setTime(details, "Start Time", "19:00");
  await saveEvent(page);

  await page.reload();
  await expect(glanceTile(page, "date")).toContainText("7:00 PM");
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
    return timeGroup(eventBasics(page), "Start Time").getByRole("combobox", { name: "Start Time Minute", exact: true });
  };

  let minute = await minuteBox();
  await expect.poll(() => suggestions(minute)).toEqual(["00", "15", "30", "45"]);
  // Any other minute can still be typed.
  await minute.fill("10");
  await minute.blur();
  await expect(minute).toHaveValue("10");

  await page.goto("/#/company-settings/company?tab=defaults");
  await choose(page.getByRole("combobox", { name: "Time Suggestions Every" }), { label: "30 min" });
  await page.getByRole("button", { name: "Save Time Tracking" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Time defaults saved." })).toBeVisible();
  minute = await minuteBox();
  await expect.poll(() => suggestions(minute)).toEqual(["00", "30"]);
});
