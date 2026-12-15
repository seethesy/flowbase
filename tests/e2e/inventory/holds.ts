import type { Page } from "@playwright/test";
import { expect } from "../auth-fixture";

// An event's Equipment holds card shows a placeholder with the same
// heading until it scrolls near, then the loaded card replaces it, so the first
// heading can leave the page mid-scroll. Scroll again until the loaded card's
// form is there.
export async function scrollToHolds(page: Page) {
  await expect(async () => {
    await page.getByRole("heading", { name: "Equipment holds" }).scrollIntoViewIfNeeded({ timeout: 2_000 });
    await expect(page.getByRole("form", { name: "Hold equipment" })).toBeAttached({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
}
