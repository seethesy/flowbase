import { expect, test, type Page } from "../auth-fixture";
import { pageLoaded } from "../loading";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { boxOf } from "../settings/page-grid-helpers";

// The fold-all control is plain "Expand ⌄" / "Collapse ⌃" text at
// the right end of the back arrow's row, adding no line of its own.
test.use({ openCards: false });

const expand = (page: Page) => page.getByRole("button", { name: "Expand", exact: true });
const titles = ["Notes", "Guest Restrictions", "Menu", "Staffing", "Pull List", "Financials"];
const collapse = (page: Page) => page.getByRole("button", { name: "Collapse", exact: true });
// Every event card has mounted and registered its fold before the control is
// used.
async function openEvent(page: Page) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // Every card starts open, so each shows Fold.
  for (const title of titles) await expect(page.getByRole("button", { name: `Fold ${title}`, exact: true })).toBeVisible();
  await pageLoaded(page);
}

test("on an Event page it sits at the right end of the back arrow's row and switches its label", async ({ page }) => {
  await openEvent(page);
  // Every event card starts open, so it reads Collapse.
  const control = collapse(page);
  await expect(control).toBeVisible();
  await expect(control.locator("svg")).toHaveCount(1);
  const style = await control.evaluate((element) => {
    const css = getComputedStyle(element);
    return { border: css.borderTopStyle, background: css.backgroundColor, padding: css.paddingLeft, cursor: css.cursor };
  });
  expect(style).toEqual({ border: "none", background: "rgba(0, 0, 0, 0)", padding: "0px", cursor: "pointer" });

  const back = await boxOf(page.locator("#main-content .back-link"));
  const row = await boxOf(page.locator("#main-content .page-top-row"));
  const own = await boxOf(control);
  const main = await boxOf(page.locator(".record-heading"));
  // Same row as the back arrow, at its right end.
  expect(Math.abs(own.y + own.height / 2 - (back.y + back.height / 2))).toBeLessThanOrEqual(2);
  expect(Math.abs(own.x + own.width - (row.x + row.width))).toBeLessThanOrEqual(1);
  expect(Math.abs(row.width - main.width)).toBeLessThanOrEqual(1);
  expect(own.x).toBeGreaterThan(back.x + back.width);
  // The content doesn't move down for it: without the control the heading
  // starts at the same place.
  const shift = await control.evaluate((element) => {
    const heading = document.querySelector(".record-heading")!;
    const before = heading.getBoundingClientRect().top;
    (element as HTMLElement).style.display = "none";
    const after = heading.getBoundingClientRect().top;
    (element as HTMLElement).style.display = "";
    return before - after;
  });
  expect(Math.abs(shift)).toBeLessThanOrEqual(0.5);

  await control.click();
  await expect(expand(page)).toBeVisible();
  for (const title of titles)
    await expect(page.getByRole("button", { name: `Unfold ${title}`, exact: true })).toHaveAttribute("aria-expanded", "false");
  await expand(page).click();
  await expect(collapse(page)).toBeVisible();
  for (const title of titles)
    await expect(page.getByRole("button", { name: `Fold ${title}`, exact: true })).toHaveAttribute("aria-expanded", "true");
});

test("it is reachable and operable by keyboard with a visible focus ring", async ({ page }) => {
  await openEvent(page);
  // The back row holds only "← All events", then the control.
  await page.locator("#main-content .page-top-row").getByRole("link", { name: "← All Events", exact: true }).focus();
  await page.keyboard.press("Tab");
  const control = page.locator("#main-content button.fold-all");
  await expect(control).toBeFocused();
  await expect(control).toHaveText("Collapse");
  expect(await control.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(control).toHaveText("Expand");
  await expect(control).toBeFocused();
  await expect(page.getByRole("button", { name: "Unfold Notes", exact: true })).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press(" ");
  await expect(control).toHaveText("Collapse");
  await expect(control).toBeFocused();
  await expect(page.getByRole("button", { name: "Fold Pull List", exact: true })).toHaveAttribute("aria-expanded", "true");
});

test("without a back arrow it is right-aligned on the top row; without folding cards it is absent", async ({ page }) => {
  await page.goto("/#/company-settings/company");
  const control = collapse(page);
  await expect(control).toBeVisible();
  const headingBox = page.locator("#main-content .page-heading");
  const heading = await boxOf(headingBox);
  // The page header has inner padding; the control sits at its content edge.
  const inset = await headingBox.evaluate((element) => parseFloat(getComputedStyle(element).paddingRight));
  const own = await boxOf(control);
  expect(Math.abs(own.x + own.width - (heading.x + heading.width - inset))).toBeLessThanOrEqual(1);
  expect(own.y).toBeGreaterThanOrEqual(heading.y - 1);
  expect(own.y + own.height).toBeLessThanOrEqual(heading.y + heading.height + 1);

  await page.goto("/#/inventory/bar");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(expand(page)).toHaveCount(0);
  await expect(collapse(page)).toHaveCount(0);
});
