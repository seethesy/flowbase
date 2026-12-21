import { setTime } from "../time-input";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { utcToBusinessTime } from "../../../shared/time";
import { answerDialog } from "../dialog";
import { cancelEvent, editEvent, eventBasics, saveEvent } from "../event-page";
import { noteFromText } from "../../../shared/notes";
import { typeNote } from "../notes-card";

// The event hub, reached from the client page and the event list. The
// calendar's way in is in calendar.spec.ts.
test("the event hub opens from the client page and the event list", async ({
  page,
}) => {
  const event = { ...fallGala(), date: utcToBusinessTime(new Date()).date };
  await seedRecords({ clients: [juniper()], events: [event] });
  await page.goto(`/#/clients/${juniper().id}`);
  await page.getByRole("row", { name: /Fall gala/ }).getByRole("cell").first().click();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}$`));
  await expect(
    page.getByRole("heading", { name: "Fall gala", level: 1 }),
  ).toBeVisible();
  for (const section of ["Event details", "Client", "Notes"])
    await expect(
      page.getByRole("heading", { name: section, exact: true }),
    ).toBeVisible();
  await expect(
    page.getByText("Olivia Bennett (point of contact)", { exact: true }),
  ).toBeVisible();

  await page.locator('[data-block-id="client"]').getByRole("link", { name: "Juniper & Co.", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Juniper & Co.", level: 1 }),
  ).toBeVisible();

  // The events table on Events › Overview (there is no /events list).
  await page.goto("/#/events/overview");
  // A row opens the event's page.
  await page.locator(".calendar-events-table").getByRole("row", { name: /Fall gala/ }).getByRole("cell").nth(3).click();
  await expect(
    page.getByRole("heading", { name: "Notes", exact: true }),
  ).toBeVisible();
});

// Every way back to "all events" lands on Events › Overview. The
// old /events address is gone.
test("All events opens Events › Overview; the ops page has no Archive", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/events/overview");
  await expect(page.locator(".fc-dayGridMonth-view")).toBeVisible();
  // The event page's back link.
  await page.goto(`/#/events/${fallGala().id}`);
  await page.getByRole("link", { name: "← All events" }).click();
  await expect(page).toHaveURL(/#\/events\/overview$/);
  // The ops page has no Archive; the event page's
  // More › Archive keeps the page with Restore (event-fixes.spec.ts).
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(page.locator(".record-heading").getByRole("button", { name: "Archive", exact: true })).toHaveCount(0);
});

// The page's one Edit turns the event's own fields into
// inputs in place, saved with one Save changes; Status and calculated values stay text.
test("edits the event's fields in place from the page's Edit and keeps them after a reload", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), eventNotes: noteFromText("") }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const card = (name: string) => page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });
  // Notes isn't part of the form: it saves by itself.
  await typeNote(page, card("Notes"), "Event notes", "Loading dock on the left.");
  await editEvent(page);
  const basics = eventBasics(page);
  await setTime(basics, "End time", "22:30");
  await basics.getByRole("combobox", { name: "Address" }).fill("1 Elm St, Arlington, VA");
  await basics.getByRole("spinbutton", { name: "Guests" }).fill("150");
  await saveEvent(page);
  await page.reload();
  await expect(eventBasics(page)).toContainText("10:30 PM");
  await expect(eventBasics(page)).toContainText("1 Elm St, Arlington, VA");
  await expect(eventBasics(page)).toContainText("150 guests");
  await expect(card("Notes")).toContainText("Loading dock on the left.");
});

test("Cancel on the event page discards the changes", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await eventBasics(page).getByRole("combobox", { name: "Address" }).fill("Elsewhere");
  await cancelEvent(page);
  await answerDialog(page, "Discard");
  await expect(eventBasics(page)).toContainText("100 Garden Way, Arlington, VA");
  await expect(page.getByText("Elsewhere")).toHaveCount(0);
  await page.reload();
  await expect(eventBasics(page)).toContainText("100 Garden Way, Arlington, VA");
});
