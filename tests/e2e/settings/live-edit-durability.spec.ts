import { test, expect, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import * as s from "../../../worker/db/schema";
import { openPanel, startEditing } from "../live-edit";

// Saved edits that no longer match a screen, on the real Worker and
// database, and the nav label kept by its fixed key.
const notice = (page: Page) => page.getByRole("region", { name: "Saved Edits That No Longer Match a Screen" });

test("lists orphaned edits; Delete removes one and Move to key re-keys another", async ({ page }) => {
  await browserDb(async (db) => {
    await db.insert(s.uiCopy).values([
      { key: "retired.screen.title", text: "Old title" },
      { key: "retired.screen.heading", text: "Our venues" },
    ]);
    await db.insert(s.uiLayout).values({
      pageKey: "venues.list",
      layout: { version: 1, blocks: [{ kind: "builtin", id: "gone-section", x: 0, y: 0, w: 12, h: 8 }], tables: {}, fieldBoxes: {} },
    });
  });
  await page.goto("/#/sales/network?view=venues");
  await startEditing(page);
  // They are listed in the editor panel's Deleted tab.
  await openPanel(page, "Deleted");
  await expect(notice(page).getByText("Saved Edits That No Longer Match a Screen (3)")).toBeVisible();

  const title = notice(page).getByRole("listitem").filter({ hasText: "Old title" });
  await title.getByRole("button", { name: "Delete" }).click();
  await expect(notice(page).getByText("Saved Edits That No Longer Match a Screen (2)")).toBeVisible();

  const heading = notice(page).getByRole("listitem").filter({ hasText: "Our venues" });
  await heading.getByRole("button", { name: "Move to Key" }).click();
  await heading.getByRole("textbox", { name: "New Wording Key" }).fill("nav.proposals");
  await heading.getByRole("button", { name: "Move", exact: true }).click();
  await expect(notice(page).getByText("Saved Edits That No Longer Match a Screen (1)")).toBeVisible();
  // The moved text now names the Proposals tab.
  await expect(page.getByRole("navigation", { name: "Sales Pages" }).getByText("Our venues")).toBeVisible();

  await notice(page).getByRole("listitem").filter({ hasText: "gone-section" }).getByRole("button", { name: "Delete" }).click();
  await expect(notice(page).getByText("Every saved edit matches a screen.")).toBeVisible();
  const rows = await browserDb((db) => db.select({ key: s.uiCopy.key }).from(s.uiCopy));
  expect(rows.map((row) => row.key)).toEqual(["nav.proposals"]);
});

test("keeps the saved Tasks label under its fixed key", async ({ page, isMobile }) => {
  test.skip(isMobile, "The section tabs are the same on phones; one viewport is enough.");
  await browserDb((db) => db.insert(s.uiCopy).values({ key: "nav.tasks", text: "Today" }));
  await page.goto("/#/tasks");
  await expect(page.getByRole("navigation", { name: "Dashboard Pages" }).getByText("Today", { exact: true })).toBeVisible();
});
