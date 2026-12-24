import type { Browser, Locator, Page } from "@playwright/test";
import { expect, mockBrowserAuth } from "./auth-fixture";
import { seedUsers } from "../../worker/db/seed";

// The Notes card on an event and a lead, the Notes tabs and a note's own page:
// the same switch and the same editor, which saves by itself.

export const notesCard = (page: Page) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: "Notes", exact: true }) }).first();
// A side of the switch, by how many notes it has.
export const space = (scope: Locator, name: "Company" | "My Notes", count: number) =>
  scope.getByRole("radio", { name: `${name} · ${count}`, exact: true });
export const noteText = (scope: Locator, title: string) => scope.getByRole("textbox", { name: title, exact: true });

export const personOf = (role: (typeof seedUsers)[number]["role"]) => seedUsers.find((user) => user.role === role)!;
// Someone else, signed in with a browser of their own. Close it with
// page.context().close().
export async function openAs(browser: Browser, role: (typeof seedUsers)[number]["role"]) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId: personOf(role).id });
  return page;
}

// A new note's title is ready to be typed over, in a card or on its own page.
export async function nameNote(page: Page, title: string, scope: Locator = page.locator("#main-content")) {
  await expect(scope.getByRole("textbox", { name: "Note Title" })).toBeFocused();
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(noteText(scope, title)).toBeVisible();
}
// A new note in the space that shows.
export async function newNote(page: Page, scope: Locator, title: string) {
  await scope.getByRole("button", { name: "New Note" }).first().click();
  await nameNote(page, title, scope);
}

// A note made on a Notes tab, open on its own page.
export async function newTabNote(page: Page, heading: "staffing" | "marketing" | "documents", title: string) {
  await page.goto(`/#/${heading}/notes`);
  // The list's own button: Marketing's Tab notes card has one too.
  await page.locator("section.notes-list").getByRole("button", { name: "New Note" }).click();
  await expect(page).toHaveURL(/#\/notes\/[0-9a-f-]+$/);
  await nameNote(page, title);
}

// Types at the end of an open note and waits until it has saved itself.
export async function typeNote(page: Page, scope: Locator, title: string, text: string) {
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PUT" && /\/api\/notes\/[0-9a-f-]+$/.test(response.url()) && response.ok());
  await noteText(scope, title).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
  await saved;
  await expect(scope.getByRole("status")).toHaveText(/^Saved at \d/);
}
