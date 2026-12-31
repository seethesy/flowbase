import type { Page } from "@playwright/test";

// On a phone the proposal and BEO editors fold their sections to their names,
// one open at a time. Opens a folded one from its name.
export async function openSection(page: Page, name: string) {
  await page.locator(".doc-card-fold").getByRole("button", { name, exact: true, expanded: false }).click();
}

// Every section's name, in the page's order.
export const sectionNames = (page: Page) =>
  page.locator(".structured-editor-blocks > section").evaluateAll((sections) => sections.map((section) => section.getAttribute("aria-label") ?? ""));
