import { expect, type Page } from "@playwright/test";

// The app asks with its own centered dialog, not the browser's
// confirm(). answerDialog clicks one of the open question's buttons and waits
// for it to close.
export async function answerDialog(page: Page, button: string | RegExp) {
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: button, exact: typeof button === "string" }).click();
  await expect(dialog).toHaveCount(0);
}
