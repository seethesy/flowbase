import { eq } from "drizzle-orm";
import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { choose, optionTexts } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// Changing an event's status by hand, on the event's page and in the table on
// Events › Overview: the same four statuses, and Canceled asks first and takes
// the event's lead to Lost with it. Invented data only.
const gala = () => ({ ...fallGala(), date: "2026-09-17", startTime: "17:00", endTime: "22:00" });
const training = () => ({
  ...gala(),
  id: "e0000000-0000-4000-8000-000000000983",
  title: "Server training",
  startTime: "10:00",
  endTime: null,
  client: null,
  pocContactId: null,
  internal: true,
});
const four = ["Pending", "Confirmed", "Finished", "Canceled"];
const overview = "/#/events/overview?date=2026-09-17";
const pageStatus = (page: Page) => page.locator(".record-heading").getByRole("combobox", { name: "Event status" });
const rowStatus = (page: Page, title: string) => page.locator(".calendar-events-table").getByRole("combobox", { name: `Status for ${title}` });
const statusOf = async (id: string) => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, id))))[0].status;
const leadOf = async (eventId: string) => (await browserDb((db) => db.select().from(s.leads).where(eq(s.leads.id, leadIdOf(eventId)))))[0];

// The question a client event's Canceled asks: what happens to the lead, and why.
async function answerWithReason(page: Page, reason: string) {
  const ask = page.getByRole("alertdialog", { name: "Cancel this event?" });
  await expect(ask).toContainText("Its lead moves to Lost.");
  const confirm = ask.getByRole("button", { name: "Mark canceled" });
  await expect(confirm).toBeDisabled();
  await ask.getByRole("textbox", { name: "Reason" }).fill(reason);
  await confirm.click();
  await expect(ask).toHaveCount(0);
}

// Confirmed moves the event's lead to Closed, which asks about the missing
// payment first.
const answerUnpaid = (page: Page) => page.getByRole("alertdialog").getByRole("button", { name: "Already sent" }).click();

test("a client event and an internal one offer the same four statuses on their pages, uncrowded with the editor open", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [gala(), training()] });
  for (const event of [training(), gala()]) {
    await page.goto(`/#/events/${event.id}`);
    await expect(page.getByRole("heading", { name: event.title, level: 1 })).toBeVisible();
    await expect(pageStatus(page)).toHaveText("Confirmed");
    expect(await optionTexts(pageStatus(page))).toEqual(four);
  }
  test.skip(isMobile, "The editor is a desktop tool.");
  await startEditing(page);
  await expectNoCrowding(page.locator(".record-page-heading"));
});

test("canceling an event with a lead asks first: keeping it changes nothing, confirming moves the lead to Lost with the reason", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await page.goto(`/#/events/${gala().id}`);
  await choose(pageStatus(page), "canceled");
  await page.getByRole("alertdialog", { name: "Cancel this event?" }).getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(pageStatus(page)).toHaveAttribute("data-value", "preparation");
  expect(await statusOf(gala().id)).toBe("preparation");
  expect((await leadOf(gala().id)).status).toBe("closed");

  await choose(pageStatus(page), "canceled");
  await answerWithReason(page, "Client moved away");
  await expect(pageStatus(page)).toHaveAttribute("data-value", "canceled");
  expect(await statusOf(gala().id)).toBe("canceled");
  expect(await leadOf(gala().id)).toMatchObject({ status: "lost", lostReason: "Client moved away" });

  // Set back, the event leaves its lead at Lost, and a message says so.
  await choose(pageStatus(page), "preparation");
  await expect(page.locator(".app-toast")).toContainText("Its lead is still Lost.");
  await expect(pageStatus(page)).toHaveAttribute("data-value", "preparation");
  expect((await leadOf(gala().id)).status).toBe("lost");
});

test("the status changed in the Events table shows in the row, on the calendar and on the event's page, for an internal event too", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...gala(), status: "pending" }, { ...training(), status: "pending" }] });
  for (const event of [gala(), training()]) {
    await page.goto(overview);
    const status = rowStatus(page, event.title);
    await expect(status).toHaveText("Pending");
    expect(await optionTexts(status)).toEqual(four);
    await choose(status, "preparation");
    if (!event.internal) await answerUnpaid(page);
    await expect(status).toHaveText("Confirmed");
    await expect(page.locator(".calendar-event", { hasText: event.title })).toHaveClass(/calendar-status-preparation/);
    // Neither opening the menu nor picking opens the event.
    await expect(page).toHaveURL(/#\/events\/overview/);
    await page.goto(`/#/events/${event.id}`);
    await expect(pageStatus(page)).toHaveText("Confirmed");
  }
});

test("canceling from the Events table asks the same, moves the lead to Lost and takes the row off the list with a message", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await page.goto(overview);
  await choose(rowStatus(page, "Fall gala"), "canceled");
  await answerWithReason(page, "Date fell through");
  await expect(page.locator(".app-toast")).toContainText("Fall gala is now Canceled");
  await expect(page.locator(".app-toast")).toContainText("It left this list.");
  await expect(rowStatus(page, "Fall gala")).toHaveCount(0);
  await expect(page.locator(".calendar-event", { hasText: "Fall gala" })).toHaveCount(0);
  expect(await statusOf(gala().id)).toBe("canceled");
  expect(await leadOf(gala().id)).toMatchObject({ status: "lost", lostReason: "Date fell through" });
});

databaseTest("someone who may not change the event sees its status in the table as a pill, with no menu", async ({ page }) => {
  const manager = seedUsers.find((user) => user.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  await seedRecords({ clients: [juniper()], events: [{ ...gala(), assignedSalespersonId: null }] });
  await page.goto(overview);
  const row = page.locator(".calendar-events-table").getByRole("row", { name: /Fall gala/ });
  await expect(row.locator(".status-pill")).toHaveText("Confirmed");
  await expect(row.getByRole("combobox")).toHaveCount(0);
});

test("the table's status menu works from the keyboard, and on a phone", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...gala(), status: "pending" }] });
  await page.goto(overview);
  const status = rowStatus(page, "Fall gala");
  await status.focus();
  await page.keyboard.press("Enter");
  await expect(status).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await answerUnpaid(page);
  await expect(status).toHaveText("Confirmed");
  await expect(page).toHaveURL(/#\/events\/overview/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await choose(status, "finished");
  await expect(status).toHaveText("Finished");
  await expect(page).toHaveURL(/#\/events\/overview/);
  expect(await statusOf(gala().id)).toBe("finished");
});
