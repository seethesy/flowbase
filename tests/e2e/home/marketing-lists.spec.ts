import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { cancelEditing, saveAndExit, startEditing, tableSettings } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";

// Batch marketing-lists on the real Worker and database: Marketing › Events
// (its fit and bar), Partners and Orders. Synthetic data only.
const staffUser = () => seedUsers.find((user) => user.role === "staff")!;
const table = (page: Page) => page.getByRole("table").first();
// The bar above Marketing › Events' table.
const eventsBar = (page: Page) => page.locator('.filter-row[data-filter-row="marketing.events-table"]');

// A movie night flagged for the tab, dated well ahead so it is upcoming.
const movieNight = () => ({
  ...fallGala(),
  id: "e0000000-0000-4000-8000-0000000007a0",
  title: "Movie night: Casablanca",
  date: "2027-03-20",
  startTime: "19:00",
  startsAt: "2027-03-20T23:00:00.000Z",
  client: null,
  pocContactId: null,
  internal: true,
  marketing: true,
});

async function newEventFromTab(page: Page, title: string) {
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  // Here it starts with Event type Internal (Client reads Internal) and
  // "Show on Marketing › Events" on.
  await expect(form.getByRole("combobox", { name: "Event type" })).toHaveText("Internal");
  await expect(form.getByRole("textbox", { name: "Client" })).toHaveValue("Internal");
  await expect(form.getByRole("switch", { name: "Show on Marketing › Events" })).toBeChecked();
  await form.getByRole("textbox", { name: "Title" }).fill(title);
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await form.getByRole("combobox", { name: "Start time hour" }).click();
  await page.keyboard.type("7");
  await page.keyboard.press("Tab");
  await page.keyboard.type("00");
  await page.keyboard.press("Tab");
  await page.keyboard.press("p");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(form).toHaveCount(0);
}

test("New event from the tab lists it with Scheduled, menu and schedule links", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala(), movieNight()] });
  await page.goto("/#/marketing/events");
  const rows = table(page).getByRole("row");
  // Only the flagged event; the gala stays off the tab.
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  await expect(table(page).getByText("Fall gala")).toHaveCount(0);
  await expect(rows.filter({ hasText: "Casablanca" }).getByText("Scheduled")).toBeVisible();
  await expect(rows.filter({ hasText: "Casablanca" }).getByRole("link", { name: "Add menu" })).toHaveAttribute("href", `#/kitchen/events/${movieNight().id}`);
  await expect(rows.filter({ hasText: "Casablanca" }).getByRole("link", { name: "Add schedule" })).toHaveAttribute("href", `#/events/${movieNight().id}/operations?tab=timeline`);

  // New event from the tab opens the event page; the new event is internal and listed.
  await newEventFromTab(page, "Pop-up tasting");
  await expect(page).toHaveURL(/#\/events\//);
  await expect(page.getByText("Internal event").first()).toBeVisible();
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Pop-up tasting")).toBeVisible();
  // Show past events is a filter: both are ahead, so the table says no rows match it.
  await page.getByRole("checkbox", { name: "Show past events" }).check();
  await expect(page.getByText(/match these filters\./)).toBeVisible();
  await expect(table(page).getByText("Pop-up tasting")).toHaveCount(0);
});

test("the Poster card shows on a flagged event, takes one of its files, and the tab shows it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala(), movieNight()] });
  const posterId = "a0000000-0000-4000-8000-0000000007a1";
  await browserDb((db) => db.insert(s.attachments).values({
    id: posterId, recordType: "event", recordId: movieNight().id, fileName: "casablanca-poster.jpg", status: "ready",
    variants: [{ name: "thumb", key: `${posterId}/thumb`, contentType: "image/jpeg", size: 10 }, { name: "display", key: `${posterId}/display`, contentType: "image/jpeg", size: 20 }],
  }));
  // The gala isn't flagged: no Poster card by default.
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Event details" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Poster" })).toHaveCount(0);

  await page.goto(`/#/events/${movieNight().id}`);
  await expect(page.getByRole("heading", { name: "Poster" })).toBeVisible();
  await expect(page.getByText("No poster yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload poster" })).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Use a file" }), posterId);
  await expect(page.getByRole("img", { name: "Poster: casablanca-poster.jpg" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove poster" })).toBeVisible();

  await page.goto("/#/marketing/events");
  await expect(table(page).getByRole("img", { name: "Poster: casablanca-poster.jpg" })).toBeVisible();
});

test("Marketing › Events at 1280×800 with the editor open", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [movieNight()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(table(page));
  await expectNoCrowding(eventsBar(page));
  await expect(page.getByRole("button", { name: "New event" })).toBeVisible();
  await cancelEditing(page);
});

// The table's default columns and its fit.
const defaultColumns = ["Poster", "Event", "Date", "Time", "Status", "Venue", "Guests", "Menu", "Schedule"];
// A long-named event that isn't internal, with an end time, beside the movie night.
const openHouse = () => ({
  ...fallGala(),
  id: "e0000000-0000-4000-8000-0000000008a2",
  title: "Spring open house and tasting on the garden terrace with the pastry team",
  date: "2027-04-17",
  startTime: "19:00",
  endTime: "23:00",
  startsAt: "2027-04-17T23:00:00.000Z",
  endsAt: "2027-04-18T03:00:00.000Z",
  status: "pending" as const,
  marketing: true,
});
const boxOf = async (locator: Locator) => (await locator.boundingBox())!;
const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
// How many lines a cell's text takes: the line tops of its text, not of the
// boxes around it (a name bubble's border sits above its text's line).
const linesOf = (cell: Locator) => cell.evaluate((element) => {
  const tops = new Set<number>();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top));
  }
  return tops.size;
});

// Every default heading inside the card, the table not scrolling
// sideways, and the page not either.
async function expectEventsTableFits(page: Page) {
  await expect(table(page).getByRole("columnheader")).toHaveText(defaultColumns.map((name) => new RegExp(`^${name}`)));
  const fit = await table(page).evaluate((element) => {
    const scroll = element.closest(".table-scroll")!;
    const frame = scroll.getBoundingClientRect();
    return {
      scrollWidth: scroll.scrollWidth,
      clientWidth: scroll.clientWidth,
      cut: [...element.querySelectorAll("thead th")]
        .filter((th) => {
          const box = th.getBoundingClientRect();
          return box.left < frame.left - 1 || box.right > frame.right + 1;
        })
        .map((th) => th.textContent),
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(fit.cut).toEqual([]);
  expect(fit.scrollWidth).toBe(fit.clientWidth);
  expect(fit.page).toBeLessThanOrEqual(0);
}

for (const size of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
  test(`at ${size.width}×${size.height} the Events table fits its card with every default heading shown`, async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [movieNight(), openHouse()] });
    await page.setViewportSize(size);
    await page.goto("/#/marketing/events");
    await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
    await expectEventsTableFits(page);
    await expect(table(page).getByRole("columnheader", { name: /Canva designs/ })).toHaveCount(0);
    // A 40px poster; the long name ends in "…" in the Event column; date and
    // time on one line each.
    const row = table(page).getByRole("row").filter({ hasText: "Spring open house" });
    const poster = await boxOf(row.locator(".marketing-poster"));
    expect(Math.round(poster.width)).toBe(40);
    const cells = row.getByRole("cell");
    await expect(cells.nth(2)).toHaveText("Apr 17, 2027");
    await expect(cells.nth(3)).toHaveText("7:00 PM – 11:00 PM");
    expect(await linesOf(cells.nth(1))).toBe(1);
    expect(await linesOf(cells.nth(2))).toBe(1);
    expect(await linesOf(cells.nth(3))).toBe(1);
    // Menu and Schedule keep their links when empty.
    await expect(row.getByRole("link", { name: "Add menu" })).toBeVisible();
    await expect(row.getByRole("link", { name: "Add schedule" })).toBeVisible();
    if (size.width === 1280) {
      await expectNoCrowding(eventsBar(page));
      await expectNoCrowding(table(page).locator("thead"));
    }
  });
}

test("the Events bar is filters, then actions with New event last; Clear shows once a filter is set and resets them all", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [movieNight(), openHouse()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  const bar = eventsBar(page);
  const status = bar.getByRole("combobox", { name: /^Status/ });
  const from = bar.getByLabel("From", { exact: true });
  const to = bar.getByLabel("To", { exact: true });
  const internal = bar.getByRole("combobox", { name: "Internal events" });
  const past = bar.getByRole("checkbox", { name: "Show past events" });
  const clear = bar.getByRole("button", { name: "Clear all filters" });
  // No filter set: no Clear.
  await expect(clear).toHaveCount(0);

  // Row one the filters and the count, row two the actions; each on one line.
  const rowOne = await Promise.all([status, from, to, internal, bar.locator("label.checkbox-filter"), bar.getByText("2 events")].map(boxOf));
  const rowTwo = await Promise.all([
    bar.getByRole("combobox", { name: "Saved views" }),
    bar.getByRole("button", { name: "Export CSV" }),
    bar.getByRole("button", { name: "New event" }),
  ].map(boxOf));
  for (const line of [rowOne, rowTwo])
    for (const item of line) expect(Math.abs(middle(item) - middle(line[0]))).toBeLessThan(8);
  const rowOneBottom = Math.max(...rowOne.map((item) => item.y + item.height));
  expect(Math.min(...rowTwo.map((item) => item.y))).toBeGreaterThanOrEqual(rowOneBottom - 1);
  // Nothing on a third row.
  const frame = await boxOf(bar);
  expect(frame.y + frame.height).toBeLessThanOrEqual(Math.max(...rowTwo.map((item) => item.y + item.height)) + 2);
  // Saved views, Export CSV, then New event at the right end of row two.
  const [saved, exported, created] = rowTwo;
  expect(saved.x + saved.width).toBeLessThanOrEqual(exported.x + 1);
  expect(exported.x + exported.width).toBeLessThanOrEqual(created.x + 1);
  expect(frame.x + frame.width - (created.x + created.width)).toBeLessThan(40);
  // The card's fold arrow is level with row one.
  const fold = await boxOf(page.getByRole("button", { name: "Fold Events" }));
  expect(middle(fold)).toBeGreaterThan(rowOne[0].y);
  expect(middle(fold)).toBeLessThan(rowOneBottom);
  await expectNoCrowding(bar);
  await expectNoCrowding(table(page).locator("thead"));

  // Status set to Scheduled shows Clear.
  await choose(status, ["preparation"]);
  await expect(status).toContainText("Status · 1");
  await expect(clear).toBeVisible();
  await expect(table(page).getByText(openHouse().title)).toHaveCount(0);
  // With every other filter set too, Clear resets them all.
  await from.fill("2027-01-01");
  await to.fill("2027-12-31");
  await choose(internal, "only");
  await past.check();
  await expectNoCrowding(bar);
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(status).not.toContainText("·");
  await expect(from).toHaveValue("");
  await expect(to).toHaveValue("");
  await expect(internal).toContainText("Internal: shown");
  await expect(past).not.toBeChecked();
  await expect(table(page).getByText(openHouse().title)).toBeVisible();
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
});

test("Canva designs is in the Columns menu, unticked, and a column set saved with it keeps it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [movieNight()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  await expect(table(page).getByRole("columnheader", { name: /Canva designs/ })).toHaveCount(0);
  await startEditing(page);
  const content = await tableSettings(page);
  const shown = content.getByRole("list", { name: "Columns" });
  const notShown = content.getByRole("list", { name: "Not shown" });
  // Listed, unticked.
  await expect(notShown.getByRole("checkbox", { name: "Show Canva designs", exact: true })).not.toBeChecked();
  await expect(shown.getByRole("checkbox", { name: "Show Canva designs", exact: true })).toHaveCount(0);
  // A column set saved with it (as one saved before it left the
  // defaults) keeps it, after a reload too.
  await notShown.getByRole("checkbox", { name: "Show Canva designs", exact: true }).click();
  await expect(shown.getByRole("checkbox", { name: "Show Canva designs", exact: true })).toBeChecked();
  await saveAndExit(page);
  await page.reload();
  await expect(table(page).getByRole("columnheader", { name: /Canva designs/ })).toBeVisible();
  // An extra column scrolls inside the card if it must; the page never does.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("Add partner saves a photographer with handles, shown on the tab and in Vendors", async ({ page }) => {
  await page.goto("/#/marketing/partners");
  await expect(page.getByText("No partners yet")).toBeVisible();
  await page.getByRole("button", { name: "Add partner" }).click();
  const dialog = page.getByRole("dialog", { name: "New vendor" });
  await dialog.getByLabel("Name", { exact: true }).fill("Lens & Light Photo");
  // Only the partner types are offered, and no ordering fields.
  await expect(dialog.getByRole("combobox", { name: /^Type\b/ })).toContainText("Photographer");
  await expect(dialog.getByLabel("Order cutoff", { exact: true })).toHaveCount(0);
  await choose(dialog.getByRole("combobox", { name: "Status for Marketing" }), { label: "Worked with" });
  await dialog.getByRole("button", { name: "Add handle" }).click();
  await dialog.getByRole("textbox", { name: "Handle 1" }).fill("@lensandlight");
  await dialog.getByRole("button", { name: "Add handle" }).click();
  await choose(dialog.getByRole("combobox", { name: "Handle 2 platform" }), { label: "Website" });
  await dialog.getByRole("textbox", { name: "Handle 2" }).fill("https://lensandlight.example");
  await dialog.getByRole("button", { name: "Create vendor" }).click();

  // The vendor page shows the Marketing card with its chips; no Ordering instructions card.
  await expect(page).toHaveURL(/#\/vendors\//);
  await expect(page.getByRole("heading", { name: "Marketing" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ordering instructions" })).toHaveCount(0);
  const chips = page.getByRole("list", { name: "Handles" });
  await expect(chips.getByRole("link", { name: /Instagram: @lensandlight/ })).toHaveAttribute("href", "https://www.instagram.com/lensandlight/");
  await expect(chips.getByRole("link", { name: /Website: lensandlight.example/ })).toHaveAttribute("href", "https://lensandlight.example");
  await expect(page.getByText("Worked with")).toBeVisible();

  await page.goto("/#/marketing/partners");
  const row = table(page).getByRole("row").filter({ hasText: "Lens & Light Photo" });
  await expect(row).toBeVisible();
  await expect(row.getByText("Photographer")).toBeVisible();
  await expect(row.getByText("Worked with")).toBeVisible();
  await expect(row.getByRole("link", { name: /Instagram/ })).toHaveAttribute("target", "_blank");
  // Filters: a status with no partner empties the table, which says no rows match.
  await choose(page.getByRole("combobox", { name: /^Status/ }), ["not_a_fit"]);
  await expect(page.getByText(/match these filters\./)).toBeVisible();
  await expect(row).toHaveCount(0);
  // Partners are vendors: the directory lists it too.
  await page.goto("/#/vendors");
  await expect(page.getByRole("table").first().getByText("Lens & Light Photo")).toBeVisible();
});

test("Marketing › Partners at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/partners");
  await expect(page.getByRole("button", { name: "Add partner" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "Add partner" }).locator("xpath=ancestor::*[contains(@class,'filter-row')][1]"));
  await cancelEditing(page);
});

test("New order with a UPS tracking link and a pickup person; the pickup person sees Picked up", async ({ page, browser }) => {
  await page.goto("/#/marketing/orders");
  await expect(page.getByText("No orders yet")).toBeVisible();
  await page.getByRole("button", { name: "New order" }).click();
  const dialog = page.getByRole("dialog", { name: "New order" });
  await dialog.getByRole("textbox", { name: "What" }).fill("200 movie night flyers");
  await dialog.getByRole("textbox", { name: "Ordered from" }).fill("UPS Store");
  await dialog.getByLabel("Placed on", { exact: true }).fill("2026-12-01");
  await choose(dialog.getByRole("combobox", { name: "Status" }), { label: "Placed" });
  await dialog.getByRole("textbox", { name: "UPS tracking number" }).fill("1Z999AA10123456784");
  await choose(dialog.getByRole("combobox", { name: "Pickup by" }), staffUser().id);
  await dialog.getByLabel("Pickup date", { exact: true }).fill("2026-12-12");
  // The chosen person shows as a bubble.
  await expect(dialog.locator(".picked-bubble .record-bubble")).toHaveText(staffUser().name);
  await dialog.getByRole("button", { name: "Create order", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  const row = table(page).getByRole("row").filter({ hasText: "200 movie night flyers" });
  await expect(row).toBeVisible();
  await expect(row.getByText("Placed", { exact: true })).toBeVisible();
  await expect(row.getByText(staffUser().name)).toBeVisible();
  const tracking = row.getByRole("link", { name: /1Z999AA10123456784/ });
  await expect(tracking).toHaveAttribute("href", "https://www.ups.com/track?tracknum=1Z999AA10123456784");
  await expect(tracking).toHaveAttribute("target", "_blank");
  // Opening the row edits it (marketing.write): Ready for pickup.
  await row.getByText("200 movie night flyers").click();
  const edit = page.getByRole("dialog", { name: "Edit order" });
  await choose(edit.getByRole("combobox", { name: "Status" }), { label: "Ready for pickup" });
  await edit.getByRole("button", { name: "Save order" }).click();
  await expect(row.getByText("Ready for pickup")).toBeVisible();

  // The pickup person has a notice linking to the order, sees it read-only and marks it picked up.
  const context = await browser.newContext();
  const other = await context.newPage();
  const { mockBrowserAuth } = await import("../auth-fixture");
  await mockBrowserAuth(other, { userId: staffUser().id });
  await other.goto("/#/marketing/orders");
  const theirs = other.getByRole("table").first().getByRole("row").filter({ hasText: "200 movie night flyers" });
  await expect(theirs).toBeVisible();
  await expect(other.getByRole("button", { name: "New order" })).toHaveCount(0);
  await theirs.getByText("200 movie night flyers").click();
  const view = other.getByRole("dialog", { name: "200 movie night flyers" });
  await expect(view.getByText("Ready for pickup")).toBeVisible();
  await view.getByRole("button", { name: "Picked up" }).click();
  await expect(view.getByText("Picked up", { exact: true })).toBeVisible();
  await view.getByRole("button", { name: "Close" }).click();
  await expect(theirs.getByText("Picked up")).toBeVisible();
  await context.close();
});

// The form is a modal card, so the page editor can't be open behind it: the
// New order button is checked with the editor open, the form at the same
// size without it.
test("Marketing › Orders at 1280×800 with the editor open, and New order's Required box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/orders");
  const opener = page.getByRole("button", { name: "New order" });
  await expect(opener).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(opener.locator("xpath=ancestor::*[contains(@class,'filter-row')][1]"));
  await cancelEditing(page);
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "New order" });
  const required = dialog.getByRole("region", { name: "Required" });
  await expect(required).toBeVisible();
  await expectNoCrowding(required);
  for (const label of await dialog.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expect(dialog.getByRole("button", { name: "Create order" })).toBeInViewport();
});

// New order: no line under the title, What in the Required box, the rest
// optional in the order they are used, the tracking and pickup notes
// behind ⓘ; Edit order keeps its title, its line and Save order.
test("New order has What in the Required box, Create order, and its notes behind ⓘ", async ({ page }) => {
  await page.goto("/#/marketing/orders");
  await page.getByRole("button", { name: "New order" }).click();
  const dialog = page.getByRole("dialog", { name: "New order" });
  await expect(dialog).not.toHaveAttribute("aria-describedby");
  await expect(dialog.getByText(/^Tracked by hand/)).toBeHidden();
  await expect(dialog.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create order"]);
  await expect(dialog.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^What\s*Required$/]);
  await expect(dialog.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child"))
    .toHaveText(["Ordered from", "Placed on", "Status", "Event", "Pickup by", "Pickup date", "UPS tracking number", "Cost ($)", "Notes"]);
  const tracking = dialog.getByRole("button", { name: "About UPS tracking number" });
  await expect(tracking).toHaveAccessibleDescription("Tracked by hand: paste the UPS tracking number.");
  await tracking.hover();
  await expect(dialog.getByText("Tracked by hand: paste the UPS tracking number.")).toBeVisible();
  const pickup = dialog.getByRole("button", { name: "About Pickup by" });
  await expect(pickup).toHaveAccessibleDescription("They are told when named, and again when it is ready.");
  await pickup.hover();
  await expect(dialog.getByText("They are told when named, and again when it is ready.")).toBeVisible();
});

test("Create order with What empty shows the message under What and creates nothing", async ({ page }) => {
  await page.goto("/#/marketing/orders");
  await page.getByRole("button", { name: "New order" }).click();
  const dialog = page.getByRole("dialog", { name: "New order" });
  await expect(dialog.locator(".add-field__error")).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Ordered from" }).fill("UPS Store");
  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Say what was ordered."]);
  await expect(dialog.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "What" })).toBeFocused();
  expect(await browserDb((db) => db.select().from(s.marketingOrders))).toHaveLength(0);
});

test("New order shows the chosen event and Pickup by person as bubbles, × clears them, and the order keeps the event", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/marketing/orders");
  await page.getByRole("button", { name: "New order" }).click();
  const dialog = page.getByRole("dialog", { name: "New order" });
  await dialog.getByRole("textbox", { name: "What" }).fill("Gala table signs");
  await dialog.getByRole("combobox", { name: "Event" }).click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("Fall");
  await choose(dialog.getByRole("combobox", { name: "Event" }), fallGala().id);
  const eventBubble = dialog.locator(".picked-bubble").filter({ hasText: fallGala().title });
  await expect(eventBubble).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Event" })).toHaveCount(0);
  await dialog.getByRole("button", { name: `Remove ${fallGala().title}` }).click();
  await expect(eventBubble).toHaveCount(0);
  await choose(dialog.getByRole("combobox", { name: "Event" }), fallGala().id);
  await expect(eventBubble).toBeVisible();

  await choose(dialog.getByRole("combobox", { name: "Pickup by" }), staffUser().id);
  const personBubble = dialog.locator(".picked-bubble").filter({ hasText: staffUser().name });
  await expect(personBubble).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Pickup by" })).toHaveCount(0);
  await dialog.getByRole("button", { name: `Remove ${staffUser().name}` }).click();
  await expect(dialog.getByRole("combobox", { name: "Pickup by" })).toBeVisible();

  await dialog.getByRole("button", { name: "Create order" }).click();
  await expect(dialog).toHaveCount(0);
  const [row] = await browserDb((db) => db.select().from(s.marketingOrders));
  expect(row.eventId).toBe(fallGala().id);
  expect(row.pickupById).toBeNull();
});
