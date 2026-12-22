import { expect, type Page } from "@playwright/test";

// The event page has one Edit, in its header left of Documents. It
// turns the name, the line under it (date, times, venue, address, guests,
// salesperson) and Event details into one form, saved with Save changes. Notes
// save by themselves (notes-card.ts).
export const eventHeader = (page: Page) => page.locator('[data-page-header="events.detail"]');
// The line under the name (view) or its inputs (Edit).
export const eventBasics = (page: Page) => eventHeader(page).getByLabel("Event basics", { exact: true });

export async function editEvent(page: Page) {
  await eventHeader(page).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(eventHeader(page).getByRole("button", { name: "Save changes", exact: true })).toBeVisible();
}

export async function saveEvent(page: Page) {
  await eventHeader(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
}

export async function cancelEvent(page: Page) {
  await eventHeader(page).getByRole("button", { name: "Cancel", exact: true }).click();
}
