import { setTime } from "../time-input";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";

// Event timeline and production schedule: add entries on two days, see
// them in order on the hub, then edit one, on the real Worker and database.

test("adds timeline entries on two days, shows them in order and edits one", async ({
  page,
}) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(
    page.getByRole("heading", { name: "Timeline", exact: true }),
  ).toBeVisible();

  const addEntry = async (
    kind: string,
    day: string,
    start: string,
    end: string,
    activity: string,
  ) => {
    await page.getByRole("button", { name: "Add entry" }).click();
    const dialog = page.getByRole("dialog");
    await choose(dialog.getByLabel("Kind"), { label: kind });
    await dialog.getByLabel("Date").fill(day);
    await setTime(dialog, "Start time", start);
    await setTime(dialog, "End time", end);
    await dialog.getByLabel("Activity").fill(activity);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
  };
  await addEntry("Event", "2026-11-14", "21:00", "22:00", "Cake cutting");
  await addEntry("Production", "2026-11-13", "09:00", "11:00", "Pull rentals");
  await addEntry("Event", "2026-11-14", "16:00", "17:30", "Guest arrival");

  const days = page.locator(".timeline-day");
  await expect(days).toHaveCount(2);
  await expect(days.nth(0)).toContainText("Nov 13, 2026");
  await expect(days.nth(0)).toContainText("Pull rentals");
  await expect(days.nth(1)).toContainText("Nov 14, 2026");
  await expect(days.nth(1).locator(".timeline-activity")).toHaveText([
    /Guest arrival/,
    /Cake cutting/,
  ]);

  await page.getByRole("button", { name: "Edit Guest arrival" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Activity").fill("Guest arrival and welcome drink");
  await choose(dialog.getByLabel("Who"), { label: "Role" });
  await choose(dialog.getByLabel("Role", { exact: true }), "Server");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(days.nth(1)).toContainText("Guest arrival and welcome drink");
  await expect(days.nth(1)).toContainText("Server");
});
