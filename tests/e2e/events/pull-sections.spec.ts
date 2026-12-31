import type { Page } from "@playwright/test";
import { asc } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import * as phoneCards from "../cards";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose } from "../dropdown";
import { eventCard, openEventTab } from "../event-page";
import { dragAbove, dragHandle } from "../lists";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The Pull List card's sections: added from the menu, dragged or moved by the
// keyboard with their lines, and read by the people who only check lines off.
// Invented records.
const card = (page: Page) => eventCard(page, "pull-list");
const add = (page: Page, list = "Rental") => card(page).getByRole("combobox", { name: `Add Section to ${list} Pull List` });
const bands = (page: Page) => card(page).locator(".pull-lines > .pull-band");
// The list from top to bottom, its sections in brackets.
const rows = (page: Page) => card(page).locator(".pull-lines > li").evaluateAll((all) => all.map((row) => {
  const name = row.querySelector(".pull-band-name");
  return name ? `[${name instanceof HTMLInputElement ? name.value : name.textContent}]` : row.querySelector(".pull-item")?.textContent;
}));

// Rentals: Arch, then the lines of each section named.
async function seedList(sections: Record<string, string[]> = {}, pullerId?: string) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    const [list] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values({ pullListId: list.id, list: "rental", name: "Synthetic arch", quantity: 1 });
    for (const [position, [name, lines]] of Object.entries(sections).entries()) {
      const [group] = await db.insert(s.pullListGroups).values({ pullListId: list.id, list: "rental", name, position }).returning();
      if (lines.length)
        await db.insert(s.pullListLines).values(lines.map((line, place) => ({ pullListId: list.id, list: "rental" as const, name: line, quantity: 12, notes: "Synthetic note", groupId: group.id, position: place })));
    }
    if (pullerId) await db.insert(s.pullListPullers).values({ pullListId: list.id, list: "rental", userId: pullerId });
  });
}
const decorAndBuffet = { Decor: ["Synthetic linen", "Synthetic napkin"], Buffet: ["Synthetic lamp"] };
async function openCard(page: Page) {
  await page.goto(`/#/events/${fallGala().id}`);
  await card(page).scrollIntoViewIfNeeded();
  await expect(card(page).locator(".pull-item").first()).toBeVisible();
}

test("Decor and Buffet added to Rentals are shaded rows there, checked in its menu and not in Bar's", async ({ page }) => {
  await seedList();
  await openCard(page);
  await expect(card(page).getByRole("button", { name: /^Reorder / })).toHaveCount(0);
  for (const name of ["Decor", "Buffet"]) {
    await choose(add(page), { label: name });
    await expect(card(page).getByRole("textbox", { name: `Name of the ${name} Section` })).toHaveValue(name);
  }
  expect(await rows(page)).toEqual(["Synthetic arch", "[Decor]", "[Buffet]"]);
  await expect(bands(page)).toHaveCount(2);
  await expect(bands(page).first()).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await add(page).click();
  const menu = page.getByRole("listbox", { name: "Add Section to Rental Pull List" });
  await expect(menu.getByRole("option")).toHaveText(["Bar", "Buffet", "Decor", "Transport", "Rentals", "3rd Party", "Kitchen", "Misc"]);
  await expect(menu.locator('[aria-selected="true"][aria-disabled="true"]')).toHaveText(["Buffet", "Decor"]);
  // The event's own name, in the same menu.
  await page.getByRole("textbox", { name: "Custom Name, This Event Only" }).fill("Photo Booth");
  await page.keyboard.press("Enter");
  await expect(bands(page)).toHaveCount(3);
  await openEventTab(page, "pull-list", "Bar");
  await add(page, "Bar").click();
  await expect(page.getByRole("listbox", { name: "Add Section to Bar Pull List" }).locator('[aria-selected="true"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.pullListGroups).orderBy(asc(s.pullListGroups.position))).map((row) => `${row.list}:${row.name}`)))
    .toEqual(["rental:Decor", "rental:Buffet", "rental:Photo Booth"]);
});

test("a line dragged from Decor to Buffet is in Buffet after a reload", async ({ page, isMobile }) => {
  test.skip(isMobile, "On a phone the handle's keys and the Section choice are the way.");
  await seedList(decorAndBuffet);
  await openCard(page);
  await dragAbove(page, card(page), "Synthetic linen", "Synthetic lamp");
  await expect(card(page).locator('[data-landing="before"] .pull-item')).toHaveText("Synthetic lamp");
  const saved = page.waitForResponse((response) => response.url().endsWith("/move") && response.request().method() === "POST");
  await page.mouse.up();
  await saved;
  const moved = ["Synthetic arch", "[Decor]", "Synthetic napkin", "[Buffet]", "Synthetic linen", "Synthetic lamp"];
  await expect.poll(() => rows(page)).toEqual(moved);
  await page.reload();
  await expect.poll(() => rows(page)).toEqual(moved);

  // A section dragged above another takes its lines with it.
  await dragAbove(page, card(page), "Buffet", "Decor");
  await page.mouse.up();
  await expect.poll(() => rows(page)).toEqual(["Synthetic arch", "[Buffet]", "Synthetic linen", "Synthetic lamp", "[Decor]", "Synthetic napkin"]);
});

test("the same moves work by keyboard and from a line's details, and are kept", async ({ page }) => {
  await seedList(decorAndBuffet);
  await openCard(page);
  await dragHandle(card(page), "Synthetic napkin").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByText("Synthetic napkin is now 1 of 2 in Buffet.")).toBeAttached();
  await expect(dragHandle(card(page), "Synthetic napkin")).toBeFocused();
  await dragHandle(card(page), "Decor").focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => rows(page)).toEqual(["Synthetic arch", "[Buffet]", "Synthetic napkin", "Synthetic lamp", "[Decor]", "Synthetic linen"]);
  await card(page).getByRole("button", { name: "More for Synthetic arch" }).click();
  await choose(card(page).getByRole("combobox", { name: "Section of Synthetic arch" }), { label: "Decor" });
  const moved = ["[Buffet]", "Synthetic napkin", "Synthetic lamp", "[Decor]", "Synthetic linen", "Synthetic arch"];
  await expect.poll(() => rows(page)).toEqual(moved);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.pullListLines)).filter((line) => line.groupId === null))).toEqual([]);
  await page.reload();
  await expect.poll(() => rows(page)).toEqual(moved);
  // The × keeps the lines.
  await card(page).getByRole("button", { name: "Remove Section Decor" }).click();
  await expect.poll(() => rows(page)).toEqual(["Synthetic linen", "Synthetic arch", "[Buffet]", "Synthetic napkin", "Synthetic lamp"]);
});

databaseTest("someone who only checks lines off sees the sections and can't change them", async ({ page }) => {
  const puller = seedUsers.find((user) => user.role === "technical")!;
  await seedList(decorAndBuffet, puller.id);
  await mockBrowserAuth(page, { userId: puller.id });
  await openCard(page);
  expect(await rows(page)).toEqual(["Synthetic arch", "[Decor]", "Synthetic linen", "Synthetic napkin", "[Buffet]", "Synthetic lamp"]);
  await expect(card(page).getByRole("combobox")).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: /^(Reorder|Remove|More for) / })).toHaveCount(0);
  await expect(bands(page).locator("input")).toHaveCount(0);
});

test("on a phone the sections stay inside the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedList(decorAndBuffet);
  await page.goto(`/#/events/${fallGala().id}`);
  await phoneCards.openCard(page, "pull-list");
  await expect(bands(page)).toHaveCount(2);
  expect(await card(page).evaluate((element) => {
    const edge = element.getBoundingClientRect();
    return [...element.querySelectorAll(".pull-lines > li > *, .pull-band-body > *, .pull-add-section > *")]
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.width > 0 && (box.left < edge.left - 1 || box.right > edge.right + 1)).length;
  })).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("a list with sections is not crowded at 1280×800 with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedList(decorAndBuffet);
  await openCard(page);
  await startEditing(page);
  await expect(bands(page)).toHaveCount(2);
  await expectNoCrowding(card(page).locator(".pull-table"));
});
