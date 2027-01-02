import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { cancelEditing, saveAndExit, startEditing, tableSettings } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";
import { businessDay } from "../business-day";

// Marketing › Events (its fit, order and search), Partners, Orders and
// Influencers on the real Worker and database, and the Marketing pages'
// headers. Synthetic data only.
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
  await page.getByRole("button", { name: "New Event" }).click();
  const form = page.getByRole("dialog", { name: "New Event" });
  // Here it starts with Event type Internal (Client reads Internal) and
  // "Show on Marketing › Events" on.
  await expect(form.getByRole("combobox", { name: "Event Type" })).toHaveText("Internal");
  await expect(form.getByRole("textbox", { name: "Client" })).toHaveValue("Internal");
  await expect(form.getByRole("switch", { name: "Show on Marketing › Events" })).toBeChecked();
  await form.getByRole("textbox", { name: "Title" }).fill(title);
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await form.getByRole("combobox", { name: "Start Time Hour" }).click();
  await page.keyboard.type("7");
  await page.keyboard.press("Tab");
  await page.keyboard.type("00");
  await page.keyboard.press("Tab");
  await page.keyboard.press("p");
  await form.getByRole("button", { name: "Create Event" }).click();
  await expect(form).toHaveCount(0);
}

test("New event from the tab lists it with Confirmed, menu and schedule links", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala(), movieNight()] });
  await page.goto("/#/marketing/events");
  const rows = table(page).getByRole("row");
  // Only the flagged event; the gala stays off the tab.
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  await expect(table(page).getByText("Fall gala")).toHaveCount(0);
  await expect(rows.filter({ hasText: "Casablanca" }).getByText("Confirmed")).toBeVisible();
  await expect(rows.filter({ hasText: "Casablanca" }).getByRole("link", { name: "Add Menu" })).toHaveAttribute("href", `#/kitchen/events/${movieNight().id}`);
  await expect(rows.filter({ hasText: "Casablanca" }).getByRole("link", { name: "Add Schedule" })).toHaveAttribute("href", `#/events/${movieNight().id}/operations?tab=timeline`);

  // New event from the tab opens the event page; the new event is internal and listed.
  await newEventFromTab(page, "Pop-up tasting");
  await expect(page).toHaveURL(/#\/events\//);
  await expect(page.getByText("Internal Event").first()).toBeVisible();
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Pop-up tasting")).toBeVisible();
  // A search nothing matches: the table says no rows match.
  await page.getByRole("textbox", { name: "Search events, venues or menus" }).fill("no such event");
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
  // The card reads the names of the event's files and the poster itself, never
  // every file with its links.
  const read: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === "GET" && pathname.startsWith("/api/attachments")) read.push(pathname);
  });
  // The gala isn't flagged: no Poster card by default.
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Poster" })).toHaveCount(0);

  await page.goto(`/#/events/${movieNight().id}`);
  await expect(page.getByRole("heading", { name: "Poster" })).toBeVisible();
  await expect(page.getByText("No poster yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload Poster" })).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Use a File" }), posterId);
  await expect(page.getByRole("img", { name: "Poster: casablanca-poster.jpg" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Poster" })).toBeVisible();
  expect(new Set(read)).toEqual(new Set(["/api/attachments/names", `/api/attachments/${posterId}`]));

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
  await expect(page.getByRole("button", { name: "New Event" })).toBeVisible();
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
    await expect(table(page).getByRole("columnheader", { name: /Canva Designs/ })).toHaveCount(0);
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
    await expect(row.getByRole("link", { name: "Add Menu" })).toBeVisible();
    await expect(row.getByRole("link", { name: "Add Schedule" })).toBeVisible();
    if (size.width === 1280) {
      await expectNoCrowding(eventsBar(page));
      await expectNoCrowding(table(page).locator("thead"));
    }
  });
}

test("the Events bar is only the search box and New event on one row, with no fold arrow or Collapse", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [movieNight(), openHouse()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  const bar = eventsBar(page);
  const search = bar.getByRole("textbox", { name: "Search events, venues or menus" });
  const create = bar.getByRole("button", { name: "New Event" });
  await expect(search).toBeVisible();
  await expect(create).toBeVisible();
  // No filters, count, saved views or export.
  await expect(bar.getByRole("combobox")).toHaveCount(0);
  await expect(bar.getByRole("checkbox")).toHaveCount(0);
  await expect(bar.getByText(/\d+ events/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Saved Views" })).toHaveCount(0);
  // One row: the search box on the left, New event at the right end.
  const [box, button, frame] = await Promise.all([boxOf(search), boxOf(create), boxOf(bar)]);
  expect(Math.abs(middle(box) - middle(button))).toBeLessThan(8);
  expect(box.x).toBeLessThan(button.x);
  expect(frame.x + frame.width - (button.x + button.width)).toBeLessThan(40);
  // The table can't be folded away, and the page has no Collapse / Expand.
  await expect(page.getByRole("button", { name: /^Fold / })).toHaveCount(0);
  await expect(page.locator(".fold-all")).toHaveCount(0);
  await expectNoCrowding(bar);

  // New event opens the same form as before.
  await create.click();
  const form = page.getByRole("dialog", { name: "New Event" });
  await expect(form.getByRole("switch", { name: "Show on Marketing › Events" })).toBeChecked();
  await form.getByRole("button", { name: "Cancel" }).click();
});

// Flagged events around today: last week, today and next month, plus one
// archived next week.
const day = businessDay();
const datedEvent = (n: number, title: string, days: number) => ({
  ...fallGala(),
  id: `e0000000-0000-4000-8000-0000000009b${n}`,
  title,
  date: day.date(days),
  startTime: "19:00",
  endTime: null,
  startsAt: day.at("19:00", days).toISOString(),
  endsAt: null,
  marketing: true,
});
const hallId = "c0000000-0000-4000-8000-0000000009b9";

test("Events lists today, then next month, then last week (muted); archived events aren't listed; search finds a venue's events", async ({ page }) => {
  const lastWeek = datedEvent(1, "Synthetic past tasting", -7);
  const today = datedEvent(2, "Synthetic today pop-up", 0);
  const nextMonth = datedEvent(3, "Synthetic next month gala", 30);
  const archived = datedEvent(4, "Synthetic archived open house", 7);
  await browserDb((db) => db.insert(s.venues).values({ id: hallId, name: "Synthetic Maple Hall", address: "1 Synthetic Road" }));
  await seedRecords({ clients: [juniper()], events: [lastWeek, today, nextMonth, archived] });
  await browserDb(async (db) => {
    await db.update(s.events).set({ venueId: hallId }).where(eq(s.events.id, lastWeek.id));
    await db.update(s.events).set({ venueId: hallId }).where(eq(s.events.id, nextMonth.id));
    await db.update(s.events).set({ archivedAt: new Date() }).where(eq(s.events.id, archived.id));
  });
  await page.goto("/#/marketing/events");
  const body = table(page).locator("tbody tr");
  await expect(body).toHaveCount(3);
  await expect(body.nth(0)).toContainText(today.title);
  await expect(body.nth(1)).toContainText(nextMonth.title);
  await expect(body.nth(2)).toContainText(lastWeek.title);
  await expect(body.nth(2)).toHaveClass(/marketing-events__past/);
  await expect(body.nth(0)).not.toHaveClass(/marketing-events__past/);
  await expect(table(page).getByText(archived.title)).toHaveCount(0);

  // A venue's name lists only its events, the past one included.
  const search = page.getByRole("textbox", { name: "Search events, venues or menus" });
  await search.fill("maple hall");
  await expect(body).toHaveCount(2);
  await expect(body.nth(0)).toContainText(nextMonth.title);
  await expect(body.nth(1)).toContainText(lastWeek.title);
  await search.fill("");
  await expect(body).toHaveCount(3);
});

test("Canva designs is in the Columns menu, unticked, and a column set saved with it keeps it", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [movieNight()] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/events");
  await expect(table(page).getByText("Movie night: Casablanca")).toBeVisible();
  await expect(table(page).getByRole("columnheader", { name: /Canva Designs/ })).toHaveCount(0);
  await startEditing(page);
  const content = await tableSettings(page);
  const shown = content.getByRole("list", { name: "Columns" });
  const notShown = content.getByRole("list", { name: "Not Shown" });
  // Listed, unticked.
  await expect(notShown.getByRole("checkbox", { name: "Show Canva Designs", exact: true })).not.toBeChecked();
  await expect(shown.getByRole("checkbox", { name: "Show Canva Designs", exact: true })).toHaveCount(0);
  // A column set saved with it (as one saved before it left the
  // defaults) keeps it, after a reload too.
  await notShown.getByRole("checkbox", { name: "Show Canva Designs", exact: true }).click();
  await expect(shown.getByRole("checkbox", { name: "Show Canva Designs", exact: true })).toBeChecked();
  await saveAndExit(page);
  await page.reload();
  await expect(table(page).getByRole("columnheader", { name: /Canva Designs/ })).toBeVisible();
  // An extra column scrolls inside the card if it must; the page never does.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("Add partner saves a photographer with handles, shown on the tab and in Vendors", async ({ page }) => {
  await page.goto("/#/marketing/partners");
  await expect(page.getByText("No partners yet")).toBeVisible();
  await page.getByRole("button", { name: "Add Partner" }).click();
  const dialog = page.getByRole("dialog", { name: "New Vendor" });
  await dialog.getByLabel("Name", { exact: true }).fill("Lens & Light Photo");
  // Only the partner types are offered, and no ordering fields.
  await expect(dialog.getByRole("combobox", { name: /^Type\b/ })).toContainText("Photographer");
  await expect(dialog.getByLabel("Order Cutoff", { exact: true })).toHaveCount(0);
  await choose(dialog.getByRole("combobox", { name: "Status for Marketing" }), { label: "Worked With" });
  await dialog.getByRole("button", { name: "Add Handle" }).click();
  await dialog.getByRole("textbox", { name: "Handle 1" }).fill("@lensandlight");
  await dialog.getByRole("button", { name: "Add Handle" }).click();
  await choose(dialog.getByRole("combobox", { name: "Handle 2 Platform" }), { label: "Website" });
  await dialog.getByRole("textbox", { name: "Handle 2" }).fill("https://lensandlight.example");
  await dialog.getByRole("button", { name: "Create Vendor" }).click();

  // The vendor page shows the Marketing card with its chips; no Ordering instructions card.
  await expect(page).toHaveURL(/#\/vendors\//);
  await expect(page.getByRole("heading", { name: "Marketing" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ordering Instructions" })).toHaveCount(0);
  const chips = page.getByRole("list", { name: "Handles" });
  await expect(chips.getByRole("link", { name: /Instagram: @lensandlight/ })).toHaveAttribute("href", "https://www.instagram.com/lensandlight/");
  await expect(chips.getByRole("link", { name: /Website: lensandlight.example/ })).toHaveAttribute("href", "https://lensandlight.example");
  await expect(page.getByText("Worked With")).toBeVisible();

  await page.goto("/#/marketing/partners");
  const row = table(page).getByRole("row").filter({ hasText: "Lens & Light Photo" });
  await expect(row).toBeVisible();
  await expect(row.getByText("Photographer")).toBeVisible();
  await expect(row.getByText("Worked With")).toBeVisible();
  await expect(row.getByRole("link", { name: /Instagram/ })).toHaveAttribute("target", "_blank");
  // A search with no partner empties the table, which says no rows match.
  await page.getByRole("textbox", { name: "Search partners…" }).fill("no such partner");
  await expect(page.getByText(/match these filters\./)).toBeVisible();
  await expect(row).toHaveCount(0);
  // Partners are vendors: the directory lists it too.
  await page.goto("/#/vendors");
  await expect(page.getByRole("table").first().getByText("Lens & Light Photo")).toBeVisible();
});

test("Marketing › Partners at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/partners");
  await expect(page.getByRole("button", { name: "Add Partner" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "Add Partner" }).locator("xpath=ancestor::*[contains(@class,'filter-row')][1]"));
  await cancelEditing(page);
});

test("New order with a UPS tracking link and a pickup person; the pickup person sees Picked up", async ({ page, browser }) => {
  await page.goto("/#/marketing/orders");
  await expect(page.getByText("No orders yet")).toBeVisible();
  await page.getByRole("button", { name: "New Order" }).click();
  const dialog = page.getByRole("dialog", { name: "New Order" });
  await dialog.getByRole("textbox", { name: "What" }).fill("200 movie night flyers");
  await dialog.getByRole("textbox", { name: "Ordered From" }).fill("UPS Store");
  await dialog.getByLabel("Placed on", { exact: true }).fill("2026-12-01");
  await choose(dialog.getByRole("combobox", { name: "Status" }), { label: "Placed" });
  await dialog.getByRole("textbox", { name: "UPS Tracking Number" }).fill("1Z999AA10123456784");
  await choose(dialog.getByRole("combobox", { name: "Pickup By" }), staffUser().id);
  await dialog.getByLabel("Pickup Date", { exact: true }).fill("2026-12-12");
  // The chosen person shows as a bubble.
  await expect(dialog.locator(".picked-bubble .record-bubble")).toHaveText(staffUser().name);
  await dialog.getByRole("button", { name: "Create Order", exact: true }).click();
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
  const edit = page.getByRole("dialog", { name: "Edit Order" });
  await choose(edit.getByRole("combobox", { name: "Status" }), { label: "Ready for Pickup" });
  await edit.getByRole("button", { name: "Save Order" }).click();
  await expect(row.getByText("Ready for Pickup")).toBeVisible();

  // The pickup person has a notice linking to the order, sees it read-only and marks it picked up.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: staffUser().id });
  await other.goto("/#/marketing/orders");
  const theirs = other.getByRole("table").first().getByRole("row").filter({ hasText: "200 movie night flyers" });
  await expect(theirs).toBeVisible();
  await expect(other.getByRole("button", { name: "New Order" })).toHaveCount(0);
  await theirs.getByText("200 movie night flyers").click();
  const view = other.getByRole("dialog", { name: "200 movie night flyers" });
  await expect(view.getByText("Ready for Pickup")).toBeVisible();
  await view.getByRole("button", { name: "Picked Up" }).click();
  // Saved: the button has gone, and the status is all that says Picked Up.
  await expect(view.getByRole("button", { name: "Picked Up" })).toHaveCount(0);
  await expect(view.getByText("Picked Up", { exact: true })).toBeVisible();
  await view.getByRole("button", { name: "Close" }).click();
  await expect(theirs.getByText("Picked Up")).toBeVisible();
  await context.close();
});

// The form is a modal card, so the page editor can't be open behind it: the
// New order button is checked with the editor open, the form at the same
// size without it.
test("Marketing › Orders at 1280×800 with the editor open, and New order's Required box", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.marketingOrders).values([
    { title: "200 synthetic movie night flyers", orderedFrom: "Synthetic print shop", status: "ready", placedOn: "2026-12-01", trackingNumber: "1Z999AA10123456784",
      pickupById: staffUser().id, pickupDate: "2026-12-12", eventId: fallGala().id, costCents: 12_050 },
    { title: "Synthetic banner", status: "not_placed" },
  ]));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/orders");
  const opener = page.getByRole("button", { name: "New Order" });
  await expect(opener).toBeVisible();
  await expect(table(page).locator("tbody tr")).toHaveCount(2);
  await startEditing(page);
  await expectNoCrowding(opener.locator("xpath=ancestor::*[contains(@class,'filter-row')][1]"));
  await expectNoCrowding(table(page));
  await cancelEditing(page);
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "New Order" });
  const required = dialog.getByRole("region", { name: "Required" });
  await expect(required).toBeVisible();
  await expectNoCrowding(required);
  for (const label of await dialog.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expect(dialog.getByRole("button", { name: "Create Order" })).toBeInViewport();
});

// A salesperson who edits Marketing, and an order for an event that isn't theirs.
databaseTest("Edit Order at 1280×800 with an event the person can't open, which the order keeps", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.rolePermissions).values({ role: "salesperson", area: "marketing_photos", level: "write" })
      .onConflictDoUpdate({ target: [s.rolePermissions.role, s.rolePermissions.area], set: { level: "write" } });
    await db.insert(s.marketingOrders).values({ title: "Synthetic gala signs", eventId: fallGala().id });
  });
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "salesperson")!.id });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/orders");
  await table(page).getByText("Synthetic gala signs").click();
  const dialog = page.getByRole("dialog", { name: "Edit Order" });
  const event = dialog.getByRole("combobox", { name: "Event" });
  await expect(event).toHaveText("An event you can't open");
  await expectNoCrowding(event.locator("xpath=ancestor::*[contains(@class,'form-field')][1]"));
  await dialog.getByRole("textbox", { name: "Notes" }).fill("Two sided");
  await dialog.getByRole("button", { name: "Save Order" }).click();
  await expect(dialog).toHaveCount(0);
  const [saved] = await browserDb((db) => db.select().from(s.marketingOrders));
  expect(saved).toMatchObject({ notes: "Two sided", eventId: fallGala().id });
});

// New order: no line under the title, What in the Required box, the rest
// optional in the order they are used, the tracking and pickup notes
// behind ⓘ; Edit order keeps its title, its line and Save order.
test("New order has What in the Required box, Create order, and its notes behind ⓘ", async ({ page }) => {
  await page.goto("/#/marketing/orders");
  await page.getByRole("button", { name: "New Order" }).click();
  const dialog = page.getByRole("dialog", { name: "New Order" });
  await expect(dialog).not.toHaveAttribute("aria-describedby");
  await expect(dialog.getByText(/^Tracked by hand/)).toBeHidden();
  await expect(dialog.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create Order"]);
  await expect(dialog.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^What\s*Required$/]);
  await expect(dialog.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child"))
    .toHaveText(["Ordered From", "Placed on", "Status", "Event", "Pickup By", "Pickup Date", "UPS Tracking Number", "Cost ($)", "Notes"]);
  const tracking = dialog.getByRole("button", { name: "About UPS tracking number" });
  await expect(tracking).toHaveAccessibleDescription("Tracked by hand: paste the UPS tracking number.");
  await tracking.hover();
  await expect(dialog.getByText("Tracked by hand: paste the UPS tracking number.")).toBeVisible();
  const pickup = dialog.getByRole("button", { name: "About Pickup By" });
  await expect(pickup).toHaveAccessibleDescription("They are told when named, and again when it is ready.");
  await pickup.hover();
  await expect(dialog.getByText("They are told when named, and again when it is ready.")).toBeVisible();
});

test("Create order with What empty shows the message under What and creates nothing", async ({ page }) => {
  await page.goto("/#/marketing/orders");
  await page.getByRole("button", { name: "New Order" }).click();
  const dialog = page.getByRole("dialog", { name: "New Order" });
  await expect(dialog.locator(".add-field__error")).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "Ordered From" }).fill("UPS Store");
  await dialog.getByRole("button", { name: "Create Order" }).click();
  await expect(dialog.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Say what was ordered."]);
  await expect(dialog.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "What" })).toBeFocused();
  expect(await browserDb((db) => db.select().from(s.marketingOrders))).toHaveLength(0);
});

test("New order shows the chosen event and Pickup by person as bubbles, × clears them, and the order keeps the event", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/marketing/orders");
  await page.getByRole("button", { name: "New Order" }).click();
  const dialog = page.getByRole("dialog", { name: "New Order" });
  await dialog.getByRole("textbox", { name: "What" }).fill("Gala table signs");
  await dialog.getByRole("combobox", { name: "Event" }).click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("Fall");
  await choose(dialog.getByRole("combobox", { name: "Event" }), fallGala().id);
  const eventBubble = dialog.locator(".picked-bubble").filter({ hasText: fallGala().title });
  await expect(eventBubble).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Event" })).toHaveCount(0);
  await dialog.getByRole("button", { name: `Remove ${fallGala().title}` }).click();
  await expect(eventBubble).toHaveCount(0);
  await choose(dialog.getByRole("combobox", { name: "Event" }), fallGala().id);
  await expect(eventBubble).toBeVisible();

  await choose(dialog.getByRole("combobox", { name: "Pickup By" }), staffUser().id);
  const personBubble = dialog.locator(".picked-bubble").filter({ hasText: staffUser().name });
  await expect(personBubble).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Pickup By" })).toHaveCount(0);
  await dialog.getByRole("button", { name: `Remove ${staffUser().name}` }).click();
  await expect(dialog.getByRole("combobox", { name: "Pickup By" })).toBeVisible();

  await dialog.getByRole("button", { name: "Create Order" }).click();
  await expect(dialog).toHaveCount(0);
  const [row] = await browserDb((db) => db.select().from(s.marketingOrders));
  expect(row.eventId).toBe(fallGala().id);
  expect(row.pickupById).toBeNull();
});

// ---- Partners, Orders and Influencers: only a search box and the add button

const barOf = (page: Page, key: string) => page.locator(`.filter-row[data-filter-row="${key}"]`);
async function expectSearchAndAddOnly(page: Page, key: string, search: string, add: string) {
  const bar = barOf(page, key);
  await expect(bar.getByRole("textbox", { name: search })).toBeVisible();
  await expect(bar.getByRole("button", { name: add })).toBeVisible();
  await expect(bar.getByRole("combobox")).toHaveCount(0);
  await expect(bar.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Saved Views" })).toHaveCount(0);
  const [box, button] = await Promise.all([boxOf(bar.getByRole("textbox", { name: search })), boxOf(bar.getByRole("button", { name: add }))]);
  expect(Math.abs(middle(box) - middle(button))).toBeLessThan(8);
  expect(box.x).toBeLessThan(button.x);
  // The table can't be folded away, and the page has no Collapse / Expand.
  await expect(page.getByRole("button", { name: /^Fold / })).toHaveCount(0);
  await expect(page.locator(".fold-all")).toHaveCount(0);
}

test("Influencers, Social leads, Partners and Orders show only a search box and their add button; archived rows aren't listed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await browserDb(async (db) => {
    await db.insert(s.influencers).values([
      { name: "Synthetic Listed Creator" },
      { name: "Synthetic Archived Creator", archivedAt: new Date() },
    ]);
    await db.insert(s.vendors).values([
      { name: "Synthetic Listed Studio", type: "photographer" },
      { name: "Synthetic Other Lens", type: "photographer" },
      { name: "Synthetic Archived Studio", type: "photographer", archivedAt: new Date() },
    ]);
    await db.insert(s.marketingOrders).values([
      { title: "Synthetic picked-up mugs", status: "picked_up", placedOn: "2026-12-10" },
      { title: "Synthetic open banner", status: "placed", placedOn: "2026-12-01" },
      { title: "Synthetic archived flyers", status: "placed", archivedAt: new Date() },
    ]);
  });

  await page.goto("/#/marketing/influencers");
  await expectSearchAndAddOnly(page, "marketing.influencers", "Search influencers…", "New Influencer");
  await expect(table(page).getByText("Synthetic Listed Creator")).toBeVisible();
  await expect(table(page).getByText("Synthetic Archived Creator")).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(barOf(page, "marketing.influencers"));
  await cancelEditing(page);
  // The switch still changes the list.
  await page.getByRole("radio", { name: "Social Leads" }).click();
  await expectSearchAndAddOnly(page, "marketing.social-leads", "Search social leads…", "New Social Lead");
  await page.getByRole("radio", { name: "Influencers" }).click();
  await expect(table(page).getByText("Synthetic Listed Creator")).toBeVisible();

  await page.goto("/#/marketing/partners");
  await expectSearchAndAddOnly(page, "marketing.partners-table", "Search partners…", "Add Partner");
  await expect(table(page).getByText("Synthetic Archived Studio")).toHaveCount(0);
  // A partner's name lists only that partner; clearing shows all.
  const search = page.getByRole("textbox", { name: "Search partners…" });
  await search.fill("Listed Studio");
  await expect(table(page).getByText("Synthetic Other Lens")).toHaveCount(0);
  await expect(table(page).getByText("Synthetic Listed Studio")).toBeVisible();
  await search.fill("");
  await expect(table(page).getByText("Synthetic Other Lens")).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(barOf(page, "marketing.partners-table"));
  await cancelEditing(page);

  await page.goto("/#/marketing/orders");
  await expectSearchAndAddOnly(page, "marketing.orders-table", "Search orders…", "New Order");
  const rows = table(page).locator("tbody tr");
  await expect(rows).toHaveCount(2);
  // Not picked up yet first, though placed earlier.
  await expect(rows.nth(0)).toContainText("Synthetic open banner");
  await expect(rows.nth(1)).toContainText("Synthetic picked-up mugs");
  await startEditing(page);
  await expectNoCrowding(barOf(page, "marketing.orders-table"));
  await cancelEditing(page);
});

// ---- The Marketing pages' headers

test("no Marketing page header has a Notes link or Collapse / Expand; Overview starts its cards right under the title", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["overview", "socials", "influencers", "partners", "events", "orders", "seo", "website", "analytics"]) {
    await page.goto(`/#/marketing/${path}`);
    await expect(page.locator(".page-heading").first()).toBeVisible();
    await expect(page.locator(".page-heading").getByRole("link", { name: /^Notes/ }), path).toHaveCount(0);
    await expect(page.locator(".fold-all"), path).toHaveCount(0);
  }
  // Overview: no row holding only a fold arrow; its cards keep their own.
  await page.goto("/#/marketing/overview");
  await expect(page.getByRole("heading", { name: "Upcoming Marketing Events" })).toBeVisible();
  await expect(page.locator(".organizer-fold__head")).toHaveCount(0);
  await expect(page.locator('[data-block-id="social-buttons"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Fold Upcoming Marketing Events/ })).toBeVisible();
  const header = await boxOf(page.locator(".page-heading").first());
  const firstCard = await boxOf(page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Upcoming Marketing Events" }) }));
  expect(firstCard.y - (header.y + header.height)).toBeLessThan(40);
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="marketing.overview"]').first());
  await cancelEditing(page);
  // Marketing › Notes still lists the tab notes.
  await page.goto("/#/marketing/notes");
  await expect(page.getByRole("heading", { name: "Tab Notes" })).toBeVisible();
});
