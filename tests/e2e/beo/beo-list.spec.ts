import { choose } from "../dropdown";
import { test, expect, signedInUser } from "../auth-fixture";
import { boxOf } from "../box";
import { caughtUp } from "../settled";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import * as s from "../../../worker/db/schema";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Sales › BEOs.
test("lists BEOs with working filters, and a saved view that filtered by status still opens them", async ({ page }) => {
  const event = { ...fallGala(), date: addLocalDays(utcToBusinessTime(new Date()).date, 10) };
  await seedRecords({ clients: [juniper()], events: [event] });
  await browserDb((db) => db.insert(s.beos).values({ eventId: event.id }));
  await page.addInitScript(([key, views]) => localStorage.setItem(key, views), [
    `flowbase.saved-views.${signedInUser.id}.beo-list.table`,
    JSON.stringify([{ id: "view-1", name: "Synthetic drafts", value: { when: "all", status: ["draft"], owner: [] }, picks: [] }]),
  ] as const);
  await page.goto("/#/beos");
  await expect(page.getByRole("heading", { name: "All BEOs", level: 1 })).toBeVisible();
  const row = page.getByRole("row", { name: /Fall gala/ });
  await expect(row).toBeVisible();
  await choose(page.getByRole("combobox", { name: "When" }), "past");
  await expect(page.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "When" }), "upcoming");
  await expect(row).toBeVisible();

  await choose(page.getByRole("combobox", { name: "Saved Views" }), { label: "Synthetic drafts" });
  await expect(page.getByRole("combobox", { name: "When" })).toHaveAttribute("data-value", "all");
  await expect(page.getByRole("combobox", { name: "Saved Views" })).toHaveText("Synthetic drafts");
  await expect(row).toBeVisible();
});

// Sales › BEOs, Events › BEOs and Documents › BEOs show the one
// BEO list: the same columns, filters and actions, and a row opens the BEO page.
test("the three BEOs tabs show the same list, columns and actions", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const event = { ...fallGala(), date: addLocalDays(utcToBusinessTime(new Date()).date, 10) };
  await seedRecords({ clients: [juniper()], events: [event] });
  const [beo] = await browserDb((db) => db.insert(s.beos).values({ eventId: event.id }).returning());
  for (const path of ["/#/beos", "/#/events/beos", "/#/documents/beos"]) {
    await page.goto(path);
    const table = page.locator("#main-content").getByRole("table");
    await expect(table.getByRole("row", { name: /Fall gala/ })).toBeVisible();
    const headers = (await table.getByRole("columnheader").allTextContents()).map((text) => text.trim()).filter(Boolean);
    expect(headers).toEqual(["Event", "Date", "Owner", "Updated"]);
    for (const filter of ["When", "Owner"])
      await expect(page.getByRole("combobox", { name: filter, exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Status", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New BEO" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Import BEO" })).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "View" })).toHaveCount(0);
  }
  // The editor open at 1280×800 (Documents › BEOs), with the line under the
  // table that a list which left BEOs out has: the heading's actions, the
  // filters and the pager, uncrowded, and the line under the pager.
  const listed = { id: beo.id, eventId: event.id, eventTitle: "Fall gala", eventStatus: "preparation", eventStartsAt: new Date(`${event.date}T23:00:00Z`).toISOString(),
    guestCount: 80, owner: null, lastEditedBy: null, updatedAt: new Date().toISOString(), pdf: null };
  const isList = (url: URL) => url.pathname === "/api/beos";
  await page.route(isList, (route) => route.fulfill({ json: [listed], headers: { "X-Has-More": "true" } }));
  await page.reload();
  const limit = page.getByText("Only the next 500 BEOs are listed.");
  await expect(limit).toBeVisible();
  await startEditing(page);
  const pager = page.locator("#main-content .pagination");
  await expectNoCrowding(pager);
  await expect(async () => {
    const [above, line] = [await boxOf(pager), await boxOf(limit)];
    expect(line.y).toBeGreaterThanOrEqual(above.y + above.height);
  }).toPass({ timeout: 5_000 });
  await expectNoCrowding(page.locator('[data-page-header="beos.library"] .page-header-right'));
  await expectNoCrowding(page.locator(".filter-row").first());
  await cancelEditing(page);
  await page.unroute(isList);
  // A row opens the BEO page, as on Sales › BEOs.
  await page.goto("/#/events/beos");
  await page.locator("#main-content").getByRole("table").getByRole("row", { name: /Fall gala/ }).getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}/beo/${beo.id}$`));
});

// Select BEOs, Delete, and Ctrl+Z brings them back.
test("deletes the selected BEOs, and Ctrl+Z restores them", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const gala = { ...fallGala(), date };
  const winter = { ...fallGala(), id: "e0000000-0000-4000-8000-000000002881", title: "Winter dinner", date };
  await seedRecords({ clients: [juniper()], events: [gala, winter] });
  await browserDb((db) => db.insert(s.beos).values([{ eventId: gala.id }, { eventId: winter.id }]));
  await page.goto("/#/beos");
  const galaRow = page.getByRole("row", { name: /Fall gala/ });
  const winterRow = page.getByRole("row", { name: /Winter dinner/ });
  await expect(galaRow).toBeVisible();
  await expect(winterRow).toBeVisible();

  // Ctrl-click opens a row in a new tab here, so Shift-click selects.
  await galaRow.getByRole("cell").nth(1).click({ modifiers: ["Shift"] });
  await winterRow.getByRole("cell").nth(1).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("toolbar", { name: "Selected Rows" });
  await expect(bar).toContainText("2 Selected");
  await bar.getByRole("button", { name: "Delete" }).click();

  const toast = page.getByRole("status").filter({ hasText: "deleted." });
  await expect(toast).toContainText("2 deleted.");
  await expect(galaRow).toHaveCount(0);
  await expect(winterRow).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(galaRow).toBeVisible();
  await expect(winterRow).toBeVisible();
});

// A BEO row opens the BEO page (no side preview), Ctrl or
// middle-click opens a new tab, and Back restores the list's filters, sort
// and scroll.
test("a BEO row opens the BEO page and Back restores filters, sort and scroll", async ({ page, isMobile }) => {
  test.skip(isMobile, "Modifier clicks and the editor are desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  // Every other one is over.
  const today = utcToBusinessTime(new Date()).date;
  const events = Array.from({ length: 24 }, (_, n) => ({
    ...fallGala(),
    id: `e0000000-0000-4000-8000-0000000614${String(n).padStart(2, "0")}`,
    title: `Synthetic party ${String(n + 1).padStart(2, "0")}`,
    date: addLocalDays(today, n % 2 ? -10 : 10),
  }));
  await seedRecords({ clients: [juniper()], events });
  const beos = await browserDb((db) => db.insert(s.beos).values(events.map((event) => ({ eventId: event.id }))).returning());
  const beoOf = (title: string) => beos.find((beo) => beo.eventId === events.find((event) => event.title === title)!.id)!;
  await page.goto("/#/beos");
  // The hint is the table's info tip, its text shown on hover.
  await page.getByRole("button", { name: "About This Table" }).first().hover();
  await expect(page.getByText("Click opens the page · Ctrl or middle-click opens it in a new tab")).toBeVisible();
  await page.mouse.move(0, 0);
  // Filter to past events, sort by Event descending and scroll down.
  const when = page.getByRole("combobox", { name: "When", exact: true });
  await choose(when, "past");
  await expect(page.getByRole("row", { name: /Synthetic party/ })).toHaveCount(12);
  await page.getByRole("columnheader", { name: /Event$/ }).getByRole("button").click();
  await page.getByRole("columnheader", { name: /Event$/ }).getByRole("button").click();
  const rows = page.getByRole("row", { name: /Synthetic party/ });
  await expect(rows.first()).toContainText("Synthetic party 24");
  const target = page.getByRole("row", { name: /Synthetic party 02/ });
  await target.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 200);

  // Ctrl-click and a middle-click open a new tab and leave the list.
  for (const click of [{ modifiers: ["ControlOrMeta" as const] }, { button: "middle" as const }]) {
    const opened = page.context().waitForEvent("page");
    await target.getByRole("cell").nth(2).click(click);
    const tab = await opened;
    await expect(tab).toHaveURL(new RegExp(`#/events/${beoOf("Synthetic party 02").eventId}/beo/${beoOf("Synthetic party 02").id}$`));
    await tab.close();
  }
  await expect(page).toHaveURL(/#\/beos$/);

  // A click opens the BEO page; Back restores the list.
  // (The clicks above can scroll the page: measure where it is now, once the
  // position is saved.)
  await target.getByRole("cell").nth(2).scrollIntoViewIfNeeded();
  await caughtUp(page);
  const left = await page.evaluate(() => window.scrollY);
  expect(left).toBeGreaterThan(0);
  await target.getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${beoOf("Synthetic party 02").eventId}/beo/${beoOf("Synthetic party 02").id}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goBack();
  await expect(when).toHaveAttribute("data-value", "past");
  await expect(rows).toHaveCount(12);
  await expect(rows.first()).toContainText("Synthetic party 24");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(left - 5);
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(left + 5);

  // A fresh visit starts the list over.
  await page.goto("/#/");
  await page.goto("/#/beos");
  await expect(when).toHaveAttribute("data-value", "upcoming");
  await expect(target).toHaveCount(0);

  // The list with the editor open at 1280×800: the info tip is visible, uncrowded.
  await startEditing(page);
  await expectNoCrowding(page.locator(".info-tip").first().locator(".."));
});
