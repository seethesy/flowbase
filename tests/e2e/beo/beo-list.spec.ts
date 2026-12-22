import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import * as s from "../../../worker/db/schema";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Sales › BEOs.
test("lists BEOs with working filters", async ({ page }) => {
  const event = { ...fallGala(), date: addLocalDays(utcToBusinessTime(new Date()).date, 10) };
  await seedRecords({ clients: [juniper()], events: [event] });
  await browserDb(async (db) => {
    await db.insert(s.beos).values({ eventId: event.id, status: "approved", approvedAt: new Date(), snapshot: {} });
  });
  await page.goto("/#/beos");
  await expect(page.getByRole("heading", { name: "All BEOs", level: 1 })).toBeVisible();
  const row = page.getByRole("row", { name: /Fall gala/ });
  await expect(row).toContainText("Approved");

  // Status picks any number; two read "Status · 2" and show either.
  const status = page.getByRole("combobox", { name: "Status", exact: true });
  await choose(status, ["draft"]);
  await expect(page.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  await choose(status, ["draft", "approved"]);
  await expect(status).toHaveText("Status · 2");
  await expect(row).toBeVisible();
  await choose(page.getByRole("combobox", { name: "When" }), "past");
  await expect(page.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "When" }), "upcoming");
  await expect(row).toBeVisible();
});

// Sales › BEOs, Events › BEOs and Documents › BEOs show the one
// BEO list: the same columns, filters and actions, and a row opens the BEO page.
test("the three BEOs tabs show the same list, columns and actions", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const event = { ...fallGala(), date: addLocalDays(utcToBusinessTime(new Date()).date, 10) };
  await seedRecords({ clients: [juniper()], events: [event] });
  const [beo] = await browserDb((db) => db.insert(s.beos).values({ eventId: event.id, status: "working_on", snapshot: {} }).returning());
  for (const path of ["/#/beos", "/#/events/beos", "/#/documents/beos"]) {
    await page.goto(path);
    const table = page.locator("#main-content").getByRole("table");
    await expect(table.getByRole("row", { name: /Fall gala/ })).toBeVisible();
    const headers = (await table.getByRole("columnheader").allTextContents()).map((text) => text.trim()).filter(Boolean);
    expect(headers).toEqual(["Event", "Date", "Status", "Owner", "Updated"]);
    await expect(table.getByRole("row", { name: /Fall gala/ })).toContainText("Draft");
    for (const filter of ["When", "Status", "Owner"])
      await expect(page.getByRole("combobox", { name: filter, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "New BEO" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Import BEO" })).toBeVisible();
    await expect(page.getByRole("radiogroup", { name: "View" })).toHaveCount(0);
  }
  // The editor open at 1280×800 (Documents › BEOs): the heading's actions and
  // the filters, uncrowded.
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="beos.library"] .page-header-right'));
  await expectNoCrowding(page.locator(".filter-row").first());
  await cancelEditing(page);
  // A row opens the BEO page, as on Sales › BEOs.
  await page.goto("/#/events/beos");
  await page.locator("#main-content").getByRole("table").getByRole("row", { name: /Fall gala/ }).getByRole("cell").nth(3).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}/beo/${beo.id}$`));
});

// Select BEOs, Delete skips the approved one with its reason, and
// Ctrl+Z brings the deleted one back.
test("deletes BEOs that aren't approved, and Ctrl+Z restores them", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const draft = { ...fallGala(), date };
  const signed = { ...fallGala(), id: "e0000000-0000-4000-8000-000000002881", title: "Winter dinner", date };
  await seedRecords({ clients: [juniper()], events: [draft, signed] });
  await browserDb(async (db) => {
    await db.insert(s.beos).values([
      { eventId: draft.id, status: "working_on", snapshot: {} },
      { eventId: signed.id, status: "approved", approvedAt: new Date(), snapshot: {} },
    ]);
  });
  await page.goto("/#/beos");
  const draftRow = page.getByRole("row", { name: /Fall gala/ });
  const signedRow = page.getByRole("row", { name: /Winter dinner/ });
  await expect(draftRow).toBeVisible();
  await expect(signedRow).toBeVisible();

  // Ctrl-click opens a row in a new tab here, so Shift-click selects.
  await draftRow.getByRole("cell").nth(1).click({ modifiers: ["Shift"] });
  await signedRow.getByRole("cell").nth(1).click({ modifiers: ["Shift"] });
  const bar = page.getByRole("region", { name: "Selected rows" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Delete" }).click();

  const toast = page.getByRole("status").filter({ hasText: "deleted." });
  await expect(toast).toContainText("1 deleted.");
  await expect(toast).toContainText("BEO: Winter dinner has an approved BEO");
  await expect(draftRow).toHaveCount(0);
  await expect(signedRow).toBeVisible();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(draftRow).toBeVisible();
  await expect(draftRow).toContainText("Draft");
});

// A BEO row opens the BEO page (no side preview), Ctrl or
// middle-click opens a new tab, and Back restores the list's filters, sort
// and scroll.
test("a BEO row opens the BEO page and Back restores filters, sort and scroll", async ({ page, isMobile }) => {
  test.skip(isMobile, "Modifier clicks and the editor are desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const events = Array.from({ length: 24 }, (_, n) => ({
    ...fallGala(),
    id: `e0000000-0000-4000-8000-0000000614${String(n).padStart(2, "0")}`,
    title: `Synthetic party ${String(n + 1).padStart(2, "0")}`,
    date,
  }));
  await seedRecords({ clients: [juniper()], events });
  const beos = await browserDb((db) => db.insert(s.beos).values(events.map((event, n) => ({
    eventId: event.id, snapshot: {}, status: n % 2 ? "approved" as const : "working_on" as const, ...(n % 2 ? { approvedAt: new Date() } : {}),
  }))).returning());
  const beoOf = (title: string) => beos.find((beo) => beo.eventId === events.find((event) => event.title === title)!.id)!;
  await page.goto("/#/beos");
  // The hint is the table's info tip, its text shown on hover.
  await page.getByRole("button", { name: "About this table" }).first().hover();
  await expect(page.getByText("Click opens the page · Ctrl or middle-click opens it in a new tab")).toBeVisible();
  await page.mouse.move(0, 0);
  // Filter to Approved, sort by Event descending, show 25 rows and scroll down.
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["approved"]);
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
    await target.getByRole("cell").nth(3).click(click);
    const tab = await opened;
    await expect(tab).toHaveURL(new RegExp(`#/events/${beoOf("Synthetic party 02").eventId}/beo/${beoOf("Synthetic party 02").id}$`));
    await tab.close();
  }
  await expect(page).toHaveURL(/#\/beos$/);

  // A click opens the BEO page; Back restores the list.
  // (The clicks above can scroll the page: measure where it is now, once the
  // position is saved.)
  await target.getByRole("cell").nth(3).scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const left = await page.evaluate(() => window.scrollY);
  expect(left).toBeGreaterThan(0);
  await target.getByRole("cell").nth(3).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${beoOf("Synthetic party 02").eventId}/beo/${beoOf("Synthetic party 02").id}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("combobox", { name: "Status", exact: true })).toHaveAttribute("data-value", "approved");
  await expect(rows).toHaveCount(12);
  await expect(rows.first()).toContainText("Synthetic party 24");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(left - 5);
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(left + 5);

  // A fresh visit starts the list over.
  await page.goto("/#/");
  await page.goto("/#/beos");
  await expect(page.getByRole("row", { name: /Synthetic party/ })).not.toHaveCount(12);

  // The list with the editor open at 1280×800: the info tip is visible, uncrowded.
  await startEditing(page);
  await expectNoCrowding(page.locator(".info-tip").first().locator(".."));
});
