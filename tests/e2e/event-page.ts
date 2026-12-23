import { expect, type Page } from "@playwright/test";
import { leadIdOf } from "./database";
import { choose } from "./dropdown";

// The event page has one Edit, in its header left of Operations. It turns the
// name and At a glance's Client, Date and Venue into boxes, saved with Save
// Changes. Notes, Staffing, the menu, the pull lists and Financials save by
// themselves.
export const eventHeader = (page: Page) => page.locator('[data-page-header="events.detail"]');
// The event's Operations page has the same Edit, in its own header: pass it as
// `header` below.
export const operationsHeader = (page: Page) => page.locator('[data-page-header="events.operations"]');
// At a glance while the page is in Edit, with the boxes; none outside Edit.
export const eventBasics = (page: Page) => page.locator(".at-a-glance[data-editing]");
// One of the page's cards by its id, and one tile of At a glance.
export const eventCard = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`).first();
export const glanceTile = (page: Page, field: string) => page.locator(`.at-a-glance [data-glance="${field}"]`);

export async function editEvent(page: Page, header = eventHeader(page)) {
  await header.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(header.getByRole("button", { name: "Save Changes", exact: true })).toBeVisible();
}

export async function saveEvent(page: Page, header = eventHeader(page)) {
  await header.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
}

export async function cancelEvent(page: Page, header = eventHeader(page)) {
  await header.getByRole("button", { name: "Cancel", exact: true }).click();
}

// The lead page of a lead that has an event: from the event's Lead chip, its one way in.
export async function openLeadPage(page: Page, eventId: string, operations = false) {
  await page.goto(`/#/events/${eventId}${operations ? "/operations" : ""}`);
  await glanceTile(page, "lead").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${leadIdOf(eventId)}$`));
}

// Opens a tab of the Menu or Pull List card.
export async function openEventTab(page: Page, card: "kitchen-menu" | "pull-list", tab: "Food" | "Drinks" | "Rentals" | "Bar" | "Misc") {
  const button = eventCard(page, card).getByRole("tab", { name: tab, exact: true });
  await button.click();
  await expect(button).toHaveAttribute("aria-selected", "true");
}

// More › History, the dialog with every change to the event.
export async function openEventHistory(page: Page) {
  await choose(eventHeader(page).getByRole("combobox", { name: "More", exact: true }), { label: "History" });
  const dialog = page.getByRole("dialog", { name: "History", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}
