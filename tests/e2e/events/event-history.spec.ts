import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { boxOf } from "../box";
import { expect, mockBrowserAuth, signedInUser, test } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { answerDialog } from "../dialog";
import { choose } from "../dropdown";
import { editEvent, eventHeader, openEventHistory, saveEvent } from "../event-page";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { fakeRealtime } from "../realtime";
import { eventWithRecordCard, putLayout } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { addLocalDays, businessTimeToUtc, formatBusinessWeekdayDate, utcToBusinessTime } from "../../../shared/time";

// More › History on the event page: every change to the event, its menu, its
// staffing, its payments and its files in a dialog, grouped by day, on the real Worker and
// database. Invented data only.
const today = utcToBusinessTime(new Date()).date;
const day = (back: number) => addLocalDays(today, -back);
const days = (page: Page) => page.locator("section.event-history-day");
const entries = (page: Page) => page.locator("li.event-history-entry");

// A change to the event saved `back` days ago by the signed-in user.
const eventChange = (back: number, time: string, changes: Record<string, { before: unknown; after: unknown }>, createdBy: string | null = signedInUser.id) => ({
  entityType: "event", entityId: fallGala().id, action: "update" as const, changes, createdBy, createdAt: businessTimeToUtc(day(back), time),
});

test("History opens from More, and Escape closes it with the focus back on More", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const dialog = await openEventHistory(page);
  await expect(dialog.getByRole("radio")).toHaveText(["All", "Details", "Menu", "Staffing", "Payments", "Files"]);
  await expect(dialog.getByText("No changes recorded yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(eventHeader(page).getByRole("combobox", { name: "More", exact: true })).toBeFocused();
});

test("a change to the guests shows under Today with who made it and when", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  expect((await putLayout(page, "events.detail", eventWithRecordCard("Numbers", ["guestCount"]))).status).toBe(200);
  await page.reload();
  await editEvent(page);
  await page.locator('[data-card-id="card-1"]').getByRole("spinbutton", { name: "Guests" }).fill("140");
  await saveEvent(page);
  await openEventHistory(page);
  await expect(days(page).first().getByRole("heading")).toHaveText("Today");
  const entry = days(page).first().locator("li.event-history-entry").filter({ hasText: "changed Guests from 120 to 140" });
  await expect(entry).toHaveCount(1);
  await expect(entry.locator(".event-history-who")).toHaveText("Test Admin");
  await expect(entry.locator("time")).toHaveText(/\d{1,2}:\d{2} [AP]M/);
});

test("changes on three days have three headings, newest first", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.auditLog).values([
    eventChange(5, "10:00", { title: { before: "Gala", after: "Fall gala" } }),
    eventChange(1, "09:00", { address: { before: "", after: "100 Garden Way, Arlington, VA" } }),
    eventChange(1, "15:00", { guestCount: { before: 100, after: 120 } }),
    eventChange(0, "00:00", { dressCode: { before: "", after: "Garden party" } }),
  ]));
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventHistory(page);
  await expect(days(page).getByRole("heading")).toHaveText(["Today", "Yesterday", formatBusinessWeekdayDate(day(5))]);
  await expect(days(page).nth(0)).toContainText("set Dress Code to Garden party");
  // Within a day, newest first too.
  await expect(days(page).nth(1).locator("li")).toHaveText([/changed Guests from 100 to 120/, /set Address to 100 Garden Way/]);
  await expect(days(page).nth(2)).toContainText("changed Name from Gala to Fall gala");
});

test("Staffing shows only the staffing changes, and All shows every change", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    const [shift] = await db.insert(s.eventShifts).values({ eventId: fallGala().id, kind: "event_day",
      startsAt: businessTimeToUtc(fallGala().date, "16:00"), endsAt: businessTimeToUtc(fallGala().date, "23:00") }).returning({ id: s.eventShifts.id });
    const [slot] = await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Bartender", department: "bar" }).returning({ id: s.eventStaffSlots.id });
    await db.insert(s.auditLog).values([
      eventChange(1, "09:00", { guestCount: { before: 100, after: 120 } }),
      { entityType: "event_staff_slot", entityId: slot.id, action: "create", changes: {}, createdBy: signedInUser.id, createdAt: businessTimeToUtc(day(1), "11:00") },
    ]);
  });
  await page.goto(`/#/events/${fallGala().id}`);
  const dialog = await openEventHistory(page);
  await expect(entries(page)).toHaveCount(2);
  await dialog.getByRole("radio", { name: "Staffing", exact: true }).click();
  await expect(entries(page)).toHaveText([/added a Bartender position/]);
  await dialog.getByRole("radio", { name: "All", exact: true }).click();
  await expect(entries(page)).toHaveCount(2);
  await dialog.getByRole("radio", { name: "Payments", exact: true }).click();
  await expect(dialog.getByText("No changes recorded yet.")).toBeVisible();
});

test("a file renamed and deleted on Content and Files shows under Files in an open History, without a reload", async ({ page, browser }) => {
  const id = randomUUID();
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.attachments).values({ id, documentId: id, recordType: "event", recordId: fallGala().id, fileName: "Floor plan.pdf",
    docType: "other", status: "ready", variants: [{ name: "original", key: "event/gala/floor-plan.pdf", contentType: "application/pdf", size: 320 * 1024 }] }));
  const realtime = await fakeRealtime(page);
  await page.goto(`/#/events/${fallGala().id}`);
  const dialog = await openEventHistory(page);
  await dialog.getByRole("radio", { name: "Files", exact: true }).click();
  await expect(dialog.getByText("No changes recorded yet.")).toBeVisible();
  await realtime.connected();

  const other = await browser.newContext();
  try {
    const files = await other.newPage();
    await mockBrowserAuth(files);
    await files.goto(`/#/events/${fallGala().id}/operations`);
    const card = files.locator('[data-hub-section="files"]').first();
    await choose(card.getByRole("combobox", { name: "Actions for Floor plan.pdf" }), "Rename");
    const name = files.getByRole("alertdialog").getByLabel("Name");
    await name.fill("Final floor plan");
    await name.press("Enter");
    await expect(card.getByRole("listitem").filter({ hasText: "Final floor plan" })).toBeVisible();
    // The test stack has no Realtime, so the ping the Worker sends is sent here.
    realtime.ping(["documents"]);
    await expect(entries(page)).toHaveText([/Test Admin renamed the document Floor plan\.pdf to Final floor plan/]);
    await choose(card.getByRole("combobox", { name: "Actions for Final floor plan" }), "Delete");
    await expect(card.getByRole("listitem").filter({ hasText: "Final floor plan" })).toHaveCount(0);
    realtime.ping(["documents"]);
    await expect(entries(page)).toHaveText([/Test Admin deleted the document Final floor plan/, /renamed the document/]);
  } finally {
    await other.close();
  }
  await dialog.getByRole("radio", { name: "Details", exact: true }).click();
  await expect(dialog.getByText("No changes recorded yet.")).toBeVisible();
});

// A page is 30 entries.
test("Show Older adds the earlier entries under their own days", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const at = (minute: number) => `10:${String(minute).padStart(2, "0")}`;
  await browserDb((db) => db.insert(s.auditLog).values([
    ...Array.from({ length: 25 }, (_, index) => eventChange(1, at(index), { guestCount: { before: 100 + index, after: 101 + index } })),
    ...Array.from({ length: 10 }, (_, index) => eventChange(4, at(index), { servingsCount: { before: 50 + index, after: 51 + index } })),
  ]));
  await page.goto(`/#/events/${fallGala().id}`);
  const dialog = await openEventHistory(page);
  await expect(entries(page)).toHaveCount(30);
  await expect(days(page).nth(1).locator("li")).toHaveCount(5);
  await dialog.getByRole("button", { name: "Show Older", exact: true }).click();
  await expect(entries(page)).toHaveCount(35);
  // The rest join the day already shown; no heading twice.
  await expect(days(page).getByRole("heading")).toHaveText(["Yesterday", formatBusinessWeekdayDate(day(4))]);
  await expect(days(page).nth(1).locator("li")).toHaveCount(10);
  await expect(entries(page).last()).toContainText("changed Servings from 50 to 51");
  await expect(dialog.getByRole("button", { name: "Show Older", exact: true })).toHaveCount(0);
});

test("a status the app changed says so; one a person changed names them", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.eventStatusHistory).values([
    { eventId: fallGala().id, fromStatus: "pending", toStatus: "preparation", manual: true, createdBy: signedInUser.id, createdAt: businessTimeToUtc(day(2), "09:00") },
    { eventId: fallGala().id, fromStatus: "preparation", toStatus: "finished", manual: false, createdBy: null, createdAt: businessTimeToUtc(day(1), "03:00") },
  ]));
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventHistory(page);
  await expect(entries(page)).toHaveCount(2);
  await expect(entries(page).first()).toContainText("changed Status from Confirmed to Finished");
  await expect(entries(page).first()).toContainText("Automatic");
  await expect(entries(page).nth(1).locator(".event-history-who")).toHaveText("Test Admin");
  await expect(entries(page).nth(1)).not.toContainText("Automatic");
});

test("on a phone History fills the screen and only its list scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.auditLog).values(
    Array.from({ length: 30 }, (_, index) => eventChange(index % 3, "00:00", { guestCount: { before: 100 + index, after: 101 + index } }))));
  await page.goto(`/#/events/${fallGala().id}`);
  const dialog = await openEventHistory(page);
  await expect(entries(page)).toHaveCount(30);
  await expect.poll(async () => {
    const box = await boxOf(dialog);
    return box.x <= 1 && box.width >= 389 && box.y <= 1 && box.height >= 843;
  }).toBe(true);
  const list = dialog.getByRole("region", { name: "Changes" });
  await list.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  // The filter and Close stay on screen, and nothing scrolls sideways.
  await expect(dialog.getByRole("radio", { name: "All", exact: true })).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "Close", exact: true }).last()).toBeInViewport();
  expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
});

test("changes made on the page appear when History is opened again, and its parts don't crowd", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await openEventHistory(page);
  await page.keyboard.press("Escape");
  await choose(eventHeader(page).getByRole("combobox", { name: "More", exact: true }), { label: "Archive" });
  await answerDialog(page, "Archive");
  await expect(page.locator(".record-heading-meta")).toContainText("Archived");
  const dialog = await openEventHistory(page);
  await expect(entries(page).first()).toContainText("archived the event");
  await expectNoCrowding(dialog.locator(".event-history-filter"));
  await page.keyboard.press("Escape");
  // The header it opens from, with the page editor open.
  await startEditing(page);
  await expectNoCrowding(eventHeader(page));
});
