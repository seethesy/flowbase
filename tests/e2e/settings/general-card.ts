import type { Page } from "@playwright/test";

// Settings' General card, whose title starts hidden: the card of setting rows.
export const generalCard = (page: Page) => page.locator("#record-panel section.panel").filter({ has: page.locator(".setting-row") });
