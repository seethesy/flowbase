import { test, expect } from "../auth-fixture";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// The event page's one title row. Invented data only.
test.use({ openCards: false });

test("the event page's title row holds the actions, the client shows once, and the back row is All events only", async ({ page, isMobile }) => {
  test.skip(isMobile, "The title row is the desktop layout.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = page.locator('[data-page-header="events.detail"]');
  const title = header.getByRole("heading", { name: "Fall gala", level: 1 });
  await expect(title).toBeVisible();
  // At 1280px the title and Edit, Operations and More share one row.
  const edit = header.getByRole("button", { name: "Edit", exact: true });
  await expect(edit).toBeVisible();
  const [titleBox, editBox] = [(await title.boundingBox())!, (await edit.boundingBox())!];
  expect(editBox.y).toBeLessThan(titleBox.y + titleBox.height);
  expect(editBox.y + editBox.height).toBeGreaterThan(titleBox.y);
  await expect(header.getByRole("link", { name: "Operations", exact: true })).toBeVisible();
  // The back row is "← All events" only.
  const backRow = page.locator("#main-content .page-top-row").first();
  await expect(backRow.getByRole("link")).toHaveText(["← All events"]);
  // The client's name shows once, in At a glance.
  await expect(page.locator('.glance-tile[data-glance="client"]')).toContainText(juniper().name);
  expect(await page.locator("#main-content").getByText(juniper().name, { exact: true }).count()).toBe(1);
  await startEditing(page);
  await expectNoCrowding(header);
});
