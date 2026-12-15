import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose, optionTexts } from "../dropdown";
import { answerDialog } from "../dialog";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editEvent, eventHeader } from "../event-page";
import * as s from "../../../worker/db/schema";

// Internal events: training, staff meals and pickups. No client,
// proposal or invoice; Scheduled, Done or Canceled; an Internal tag on the
// page, the calendar and the Events table; off Leads, Pipeline and Sales.
// Invented data only.
const training = () => ({
  ...fallGala(),
  id: "e0000000-0000-4000-8000-000000000775",
  title: "Server training",
  date: "2026-09-17",
  startTime: "10:00",
  client: null,
  pocContactId: null,
  internal: true,
});
const gala = () => ({ ...fallGala(), date: "2026-09-17", startTime: "17:00", endTime: "22:00" });
const eventRow = async (id: string) => (await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, id))))[0];

test("New event with Internal on shows Internal as the client and makes an internal event at Scheduled", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  const internal = form.getByRole("switch", { name: "Internal event" });
  await expect(internal).not.toBeChecked();
  await expect(form.getByRole("combobox", { name: "Client" })).toBeVisible();
  await internal.check();
  // The Client box stays and reads "Internal" (a client turns Internal off).
  await expect(form.getByRole("combobox", { name: "Client" })).toHaveText("Internal");
  await expect(form.getByText(/Status starts at Scheduled/)).toBeVisible();

  await form.getByRole("textbox", { name: "Title" }).fill("Staff holiday meal");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await form.getByRole("combobox", { name: "Start time hour" }).click();
  await page.keyboard.type("1");
  await page.keyboard.press("Tab");
  await page.keyboard.type("00");
  await page.keyboard.press("Tab");
  await page.keyboard.press("p");
  await form.getByRole("button", { name: "Create event" }).click();

  await expect(page.getByRole("heading", { name: "Staff holiday meal", level: 1 })).toBeVisible();
  const [row] = await browserDb((db) => db.select().from(s.events).where(eq(s.events.title, "Staff holiday meal")));
  expect(row).toMatchObject({ internal: true, status: "closed", clientId: null });
});

test("an internal event's page: Internal event name, the tag, its three statuses and only the BEO in Documents", async ({ page }) => {
  await seedRecords({ events: [training()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${training().id}`);
  await expect(page.getByRole("heading", { name: "Server training", level: 1 })).toBeVisible();
  await expect(page.locator(".eyebrow").first()).toHaveText("Internal event");
  const meta = page.locator(".record-heading-meta");
  await expect(meta.getByText("Internal", { exact: true })).toBeVisible();
  const status = meta.getByRole("combobox", { name: "Event status" });
  await expect(status).toContainText("Scheduled");
  expect(await optionTexts(status)).toEqual(["Scheduled", "Done", "Canceled"]);
  // No client card facts and no salesperson for an internal event.
  await expect(eventHeader(page).getByText("Juniper & Co.")).toHaveCount(0);

  await page.getByRole("combobox", { name: "Documents", exact: true }).click();
  await expect(page.getByRole("option", { name: /^BEO/ })).toBeVisible();
  for (const name of [/^Active proposal/, /^Contract/, /^Payment/, /^Invoice/])
    await expect(page.getByRole("option", { name })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Canceled asks with no reason box, and the event stays on the list as Canceled.
  await choose(status, "Canceled");
  await answerDialog(page, "Mark canceled");
  await expect(status).toContainText("Canceled");
  expect((await eventRow(training().id)).status).toBe("lost");

  await startEditing(page);
  await expectNoCrowding(meta);
  await cancelEditing(page);
});

test("turning Internal on in Edit asks first, then archives the sales records and clears the client", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await browserDb((db) => db.insert(s.payments).values({ eventId: gala().id, method: "check", amountCents: 25_000, receivedOn: "2026-09-01" }));
  await page.goto(`/#/events/${gala().id}`);
  await editEvent(page);
  const internal = eventHeader(page).getByRole("switch", { name: "Internal event" });
  await internal.check();
  await eventHeader(page).getByRole("button", { name: "Save changes", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Make this an internal event?");
  await expect(confirm).toContainText("1 payment will be archived.");
  await answerDialog(page, "Archive and make internal");
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.locator(".eyebrow").first()).toHaveText("Internal event");
  const row = await eventRow(gala().id);
  expect(row).toMatchObject({ internal: true, clientId: null, status: "closed" });
  const [payment] = await browserDb((db) => db.select().from(s.payments).where(eq(s.payments.eventId, gala().id)));
  expect(payment.archivedAt).not.toBeNull();
});

test("the calendar and its table tag internal events, and Internal events hidden leaves them out", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala(), training()] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const day = page.locator('.fc-daygrid-day[data-date="2026-09-17"]');
  await expect(day.locator(".calendar-event", { hasText: "Server training" })).toContainText("Internal");
  const table = page.locator(".calendar-events-table");
  const row = table.getByRole("row", { name: /Server training/ });
  await expect(row).toContainText("Internal");
  await expect(row).toContainText("Scheduled");

  await choose(page.getByTestId("calendar-internal"), "Internal events hidden");
  await expect(day).not.toContainText("Server training");
  await expect(table.getByRole("row", { name: /Server training/ })).toHaveCount(0);
  await expect(day).toContainText("Fall gala");
  await page.reload();
  await expect(table.getByRole("row", { name: /Server training/ })).toHaveCount(0);
});

test("an internal event stays off Leads and Pipeline", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...gala(), status: "negotiation" }, { ...training(), status: "closed" }] });
  await page.goto("/#/sales/pipeline");
  await expect(page.getByRole("row").filter({ hasText: "Fall gala" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Server training" })).toHaveCount(0);
  await page.goto("/#/leads");
  await expect(page.getByRole("row").filter({ hasText: "Server training" })).toHaveCount(0);
});
