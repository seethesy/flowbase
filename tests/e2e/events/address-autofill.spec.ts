import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { caughtUp } from "../settled";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { setTime } from "../time-input";
import { expectNoCrowding } from "../no-crowding";
import { startEditing } from "../live-edit";
import { editEvent, eventBasics, eventCard, saveEvent } from "../event-page";
import { block, editRecord } from "../record-page";
import * as s from "../../../worker/db/schema";

// Address boxes suggest Google Maps places. The Worker's /api/places
// proxy is mocked here, so no request reaches Google. Invented places only.
const picked = "120 Oak Street, Springfield, IL 62701, USA";
const venueId = "a6960000-0000-4000-8000-000000000001";

async function mockPlaces(page: Page) {
  const asked: string[] = [];
  await page.route("**/api/places/autocomplete**", async (route) => {
    const url = new URL(route.request().url());
    asked.push(url.searchParams.get("q") ?? "");
    await route.fulfill({
      json: {
        suggestions: [
          { placeId: "synthetic-oak-120", main: "120 Oak Street", secondary: "Springfield, IL, USA" },
          { placeId: "synthetic-oak-1200", main: "1200 Oak Avenue", secondary: "Springfield, IL, USA" },
        ],
      },
    });
  });
  await page.route("**/api/places/details/**", (route) =>
    route.fulfill({ json: { address: picked, location: { latitude: 39.8, longitude: -89.6 } } }));
  return asked;
}

const suggestions = (page: Page) => page.locator(".address-suggestions").getByRole("option");

test("the New event Address box lists suggestions; picking one saves its full address", async ({ page }) => {
  const asked = await mockPlaces(page);
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New Event" }).click();
  const form = page.getByRole("dialog", { name: "New Event" });
  await form.getByRole("textbox", { name: "Title" }).fill("Oak St picnic");
  await form.getByLabel("Date", { exact: true }).fill("2027-05-01");
  await setTime(form, "Start Time", "12:00");
  const address = form.getByRole("combobox", { name: "Address" });
  // Two characters ask nothing, however long the pause after them: the
  // page's clock is moved on past it.
  await page.clock.install();
  await address.fill("12");
  await page.clock.fastForward(400);
  await caughtUp(page);
  expect(asked).toEqual([]);
  await address.fill("120 Oak");
  await expect(suggestions(page)).toHaveCount(2);
  await expect(suggestions(page).first().locator(".address-suggestions__main")).toHaveText("120 Oak Street");
  await expect(suggestions(page).first().locator(".address-suggestions__secondary")).toHaveText("Springfield, IL, USA");
  await suggestions(page).first().click();
  await expect(address).toHaveValue(picked);
  await expect(suggestions(page)).toHaveCount(0);
  await form.getByRole("button", { name: "Create Event" }).click();
  await expect(page.getByRole("heading", { name: "Oak St picnic", level: 1 })).toBeVisible();
  const [row] = await browserDb((db) => db.select().from(s.events).where(eq(s.events.title, "Oak St picnic")));
  expect(row.address).toBe(picked);
});

test("typing an address and saving without picking saves the typed text", async ({ page }) => {
  await mockPlaces(page);
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New Event" }).click();
  const form = page.getByRole("dialog", { name: "New Event" });
  await form.getByRole("textbox", { name: "Title" }).fill("Typed address");
  await form.getByLabel("Date", { exact: true }).fill("2027-05-02");
  await setTime(form, "Start Time", "12:00");
  const address = form.getByRole("combobox", { name: "Address" });
  await address.fill("120 Oak behind the barn");
  await expect(suggestions(page)).toHaveCount(2);
  await address.press("Escape");
  await expect(suggestions(page)).toHaveCount(0);
  await form.getByRole("button", { name: "Create Event" }).click();
  await expect(page.getByRole("heading", { name: "Typed address", level: 1 })).toBeVisible();
  const [row] = await browserDb((db) => db.select().from(s.events).where(eq(s.events.title, "Typed address")));
  expect(row.address).toBe("120 Oak behind the barn");
});

test("the event page's Edit Address box picks with the keyboard, and doesn't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockPlaces(page);
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  const address = eventBasics(page).getByRole("combobox", { name: "Address" });
  await address.fill("120 Oak");
  await expect(suggestions(page)).toHaveCount(2);
  await expectNoCrowding(page.locator(".address-suggestions"));
  await address.press("ArrowDown");
  await address.press("Enter");
  await expect(address).toHaveValue(picked);
  await saveEvent(page);
  const [row] = await browserDb((db) => db.select().from(s.events).where(eq(s.events.id, fallGala().id)));
  expect(row.address).toBe(picked);
  // With the page editor open too.
  await startEditing(page);
  await expect(eventCard(page, "at-a-glance")).toBeVisible();
});

test("the New Venue form suggests places", async ({ page }) => {
  await mockPlaces(page);
  await page.goto("/#/sales/network?view=venues");
  await page.getByRole("button", { name: "New Venue", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Address" }).fill("120 Oak");
  await expect(suggestions(page)).toHaveCount(2);
  await suggestions(page).first().click();
  await expect(dialog.getByRole("combobox", { name: "Address" })).toHaveValue(picked);
});

test("the venue page's Edit suggests places", async ({ page }) => {
  await mockPlaces(page);
  await browserDb((db) => db.insert(s.venues).values({ id: venueId, name: "Maple Hall", address: "1 Old Road" }));
  await page.goto(`/#/venues/${venueId}`);
  await editRecord(page, "venues.detail");
  const address = block(page, "venue-facts").getByRole("combobox", { name: "Address", exact: true });
  await address.fill("120 Oak");
  await suggestions(page).first().click();
  await expect(address).toHaveValue(picked);
});
