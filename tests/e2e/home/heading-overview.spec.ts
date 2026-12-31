import { test, expect, mockBrowserAuth } from "../auth-fixture";
import type { Page } from "@playwright/test";
import { seedUsers } from "../../../worker/db/seed";
import { choose } from "../dropdown";
import { startEditing, saveAndExit, addCard, setCardHeading, cancelEditing } from "../live-edit";
import { crowdingIn, expectNoCrowding } from "../no-crowding";
import { eq } from "drizzle-orm";
import * as s from "../../../worker/db/schema";
import { browserDb, insertNote, seedRecords } from "../database";
import { newNote, noteText, typeNote } from "../notes-card";
import { fallGala } from "../fixtures";
import { businessDay } from "../business-day";

// On the real Worker and database: Marketing and Documents open on an Overview
// tab, an Admin adds a card to an Overview (Sales' too, which has no tab) in
// live edit that everyone then sees, and the other tabs keep their URLs.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;

// The Tab notes card of Marketing › Notes, and its tab picker.
const tabNotes = (page: Page) => page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Tab Notes" }) });
const tabPicker = (page: Page) => tabNotes(page).getByRole("combobox", { name: "Tab", exact: true });

const tabs = (page: Page, heading: string) =>
  page.getByRole("navigation", { name: `${heading} Pages` }).getByRole("link");

test("Marketing and Documents open on their Overview, and the old tabs keep their URLs", async ({ page, isMobile }) => {
  for (const [heading, url, rest] of [
    // Influencers, Content (was Photos), Partners, Events and Orders.
    // Analytics only once it holds something.
    ["Marketing", "/marketing/overview", ["Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]],
    // Notes last on Marketing and Documents.
    ["Documents", "/documents/overview", ["Documents", "Templates", "Notes", "BEOs"]],
  ] as const) {
    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open Navigation" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: heading, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${url}$`));
    await expect(tabs(page, heading)).toHaveText(["Overview", ...rest]);
    await expect(tabs(page, heading).filter({ hasText: "Overview" })).toHaveAttribute("aria-current", "page");
    // Marketing's Overview shows what is coming up; Documents'
    // starts with the pinned Notes card, empty until a doc is pinned.
    await expect(heading === "Marketing" ? page.getByRole("heading", { name: "Upcoming Marketing Events" }) : page.getByText("No pinned note. Pin one from a Notes tab.")).toBeVisible();
  }
  await page.goto("/#/documents");
  await expect(page.getByRole("heading", { name: "Documents", level: 1 })).toBeVisible();
  await page.goto("/#/sales/time-tracking");
  await expect(tabs(page, "Sales").filter({ hasText: "Time Tracking" })).toHaveAttribute("aria-current", "page");
  await page.goto("/#/marketing");
  await expect(tabs(page, "Marketing").filter({ hasText: "Content" })).toHaveAttribute("aria-current", "page");
});

test("an Admin adds a card to the Sales overview that everyone sees", async ({ page, browser }) => {
  await page.goto("/#/sales/overview");
  // The tiles are there from the start; the card goes around them.
  await expect(page.getByRole("button", { name: /^Booked This Month/ })).toBeVisible();
  await startEditing(page);
  // The tiles and Needs action fill the grid, so Add card puts the card in a
  // new row, selected with its Content tab open.
  const builder = await addCard(page);
  await setCardHeading(builder, "Pipeline at a glance");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client", exact: true }).check();
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Pipeline at a glance" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Booked This Month/ })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/sales/overview");
  await expect(other.getByRole("heading", { name: "Pipeline at a glance" })).toBeVisible();
  await expect(other.getByRole("toolbar", { name: "Page Layout" })).toHaveCount(0);
  await context.close();
});

// Each Marketing area is its own page; a card added on one shows
// there for everyone with marketing.read, and on no other tab. No
// tab holds a Notes card, and no header links to Notes.
test("an Admin adds a card to Marketing › Socials only", async ({ page, browser }) => {
  for (const area of ["socials", "influencers", "partners", "events", "orders", "seo", "website", ""]) {
    await page.goto(`/#/marketing${area ? `/${area}` : ""}`);
    await expect(page.locator(".page-heading").first()).toBeVisible();
    await expect(page.locator(".page-heading").getByRole("link", { name: /^Notes/ })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
  }
  await page.goto("/#/marketing/socials");
  await startEditing(page);
  const builder = await addCard(page);
  await setCardHeading(builder, "Posting plan");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client", exact: true }).check();
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Posting plan" })).toBeVisible();
  await page.goto("/#/marketing/events");
  await expect(page.getByRole("heading", { name: "Events", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Posting plan" })).toHaveCount(0);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/marketing/socials");
  await expect(other.getByRole("heading", { name: "Posting plan" })).toBeVisible();
  await context.close();
});

// Anyone who sees Marketing writes a tab's Company notes, and everyone sees
// them. On Marketing › Notes' Tab notes card, whose picker names the tab.
test("a salesperson writes a Marketing › SEO company note that an Admin then sees", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/marketing/notes");
  await choose(tabPicker(other), "marketing.seo");
  await newNote(other, tabNotes(other), "Keywords");
  await typeNote(other, tabNotes(other), "Keywords", "Refresh the wedding page keywords.");
  await context.close();

  // The card opens on the first tab that has notes.
  await page.goto("/#/marketing/notes");
  await expect(tabPicker(page)).toContainText("SEO · 1");
  await expect(noteText(tabNotes(page), "Keywords")).toHaveText("Refresh the wedding page keywords.");
  // Each tab keeps its own notes: Socials has none.
  await choose(tabPicker(page), "marketing.socials");
  await expect(tabNotes(page).getByText("No company notes yet")).toBeVisible();
});

// Marketing analytics is one page in two places.
// While it holds nothing, neither place lists it, but its address
// still opens it (marketing-tabs.spec.ts adds a card and sees both list it).
test("an empty Marketing analytics is listed nowhere but still opens by its address", async ({ page }) => {
  await page.goto("/#/sales/analytics");
  await expect(page.getByRole("tab", { name: "Sales Reports" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Marketing Analytics" })).toHaveCount(0);
  await page.goto("/#/marketing/analytics");
  await expect(page.getByRole("heading", { name: "Marketing Analytics", level: 1 })).toBeVisible();
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await expect(tabs(page, "Marketing").filter({ hasText: "Analytics" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
});

// The old Movies and Other Events addresses open Events, whose
// note is its own and stays after a reload. The note is written on
// Marketing › Notes; the Events header has no Notes link.
test("Movies and Other Events open Marketing › Events, which keeps its own notes", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  for (const old of ["movies", "other-events"]) {
    await page.goto(`/#/marketing/${old}`);
    await expect(page).toHaveURL(/#\/marketing\/events$/);
    await expect(tabs(page, "Marketing").filter({ hasText: "Events" })).toHaveAttribute("aria-current", "page");
  }
  // The tab now holds the events table; empty until an event is flagged.
  await expect(page.getByText("No marketing events yet")).toBeVisible();
  await expect(page.locator(".page-heading").getByRole("link", { name: /^Notes/ })).toHaveCount(0);
  await page.goto("/#/marketing/notes?note=events");
  await expect(tabPicker(page)).toContainText("Events");
  await newNote(page, tabNotes(page), "Movie night");
  await typeNote(page, tabNotes(page), "Movie night", "Friday movie night: popcorn bar.");
  await page.reload();
  await expect(tabPicker(page)).toContainText("Events · 1");
  await expect(noteText(tabNotes(page), "Movie night")).toHaveText("Friday movie night: popcorn bar.");
  await choose(tabPicker(page), "marketing.orders");
  await expect(tabNotes(page).getByText("No company notes yet")).toBeVisible();
});


// ---- Marketing › Overview: what is coming up ----------------------
// Synthetic marketing events around today, open and closed orders, tags with
// and without posts, New content and the Overview's old notes text (on
// Marketing › Notes).
const day = businessDay();
const marketingEvent = (n: number, title: string, days: number) => ({
  ...fallGala(),
  id: `e0000000-0000-4000-8000-00000000085${n}`,
  title,
  date: day.date(days),
  startTime: "19:00",
  endTime: "23:00",
  startsAt: day.at("19:00", days).toISOString(),
  endsAt: day.at("23:00", days).toISOString(),
  client: null,
  pocContactId: null,
  internal: true,
  marketing: true,
});
const sunnyId = "1e000000-0000-4000-8000-000000000851";
const quietId = "1e000000-0000-4000-8000-000000000852";
const overviewCards = ["Upcoming Marketing Events", "Open Orders", "Tagged, Not Posted Yet", "Content to Review"] as const;
const overviewCard = (page: Page, title: string) =>
  page.locator("section.panel").filter({ has: page.getByRole("heading", { name: title }) });

async function seedOverview() {
  const events = [
    marketingEvent(1, "Synthetic movie night", 5),
    marketingEvent(2, "Synthetic tasting", 12),
    marketingEvent(3, "Synthetic launch party", -10),
    marketingEvent(4, "Synthetic summer fair", -90),
  ];
  await seedRecords({ events });
  await browserDb(async (db) => {
    await db.insert(s.marketingOrders).values([
      { title: "Synthetic flyers", orderedFrom: "Synthetic print shop", placed: true, status: "placed", pickupDate: day.date(3) },
      { title: "Synthetic banner", orderedFrom: "Synthetic sign shop", status: "not_placed" },
      { title: "Synthetic mugs", orderedFrom: "Synthetic mug shop", status: "picked_up", pickupDate: day.date(1) },
      { title: "Synthetic stickers", orderedFrom: "Synthetic sticker shop", status: "canceled", pickupDate: day.date(2) },
    ]);
    await db.insert(s.influencers).values([{ id: sunnyId, name: "Synthetic Sunny" }, { id: quietId, name: "Synthetic Quiet" }]);
    await db.insert(s.eventInfluencers).values([
      { eventId: events[0].id, influencerId: sunnyId },
      { eventId: events[2].id, influencerId: quietId },
      // More than 60 days ago: not listed.
      { eventId: events[3].id, influencerId: sunnyId },
    ]);
    await db.insert(s.attachments).values(["one", "two", "three", "four"].map((name, n) => ({
      recordType: "event",
      recordId: events[0].id,
      fileName: `synthetic-${name}.jpg`,
      docType: "photo",
      status: "ready" as const,
      contentStatus: n === 3 ? ("ready_to_post" as const) : ("new" as const),
      variants: [
        { name: "thumb" as const, key: `synthetic/${name}/thumb`, contentType: "image/jpeg", size: 10 },
        { name: "display" as const, key: `synthetic/${name}/display`, contentType: "image/jpeg", size: 20 },
      ],
    })));
    // The Overview tab's Company note: it stays a tab note.
    await insertNote(db, { title: "Tab notes", text: "Synthetic overview note", tab: "marketing.overview", source: "tab:marketing.overview" });
  });
  return events;
}

test("Open Orders counts every open order and lists the five to pick up soonest, from one answer", async ({ page }) => {
  // By title: the pickup date, and the minute it was added.
  const open: [string, string | null, number][] = [
    ["No date, added last", null, 11], ["No date, added first", null, 0], ["Third", "2027-01-12", 1], ["Second, added later", "2027-01-05", 9],
    ["Second", "2027-01-05", 3], ["First", "2027-01-02", 8], ...Array.from({ length: 6 }, (_, n): [string, null, number] => [`No date ${n}`, null, 2 + n]),
  ];
  await browserDb((db) => db.insert(s.marketingOrders).values([
    ...open.map(([title, pickupDate, minute]) => ({ title: `${title} (synthetic)`, pickupDate, status: "ready" as const, createdAt: new Date(Date.UTC(2026, 11, 1, 15, minute)) })),
    { title: "Picked up (synthetic)", pickupDate: "2027-01-01", status: "picked_up" as const },
  ]));
  const asked = new Set<string>();
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/marketing/orders")) asked.add(pathname);
  });
  const [answer] = await Promise.all([page.waitForResponse("**/api/marketing/orders/open"), page.goto("/#/marketing/overview")]);
  expect(((await answer.json()) as { orders: unknown[] }).orders).toHaveLength(5);
  const card = overviewCard(page, "Open Orders");
  await expect(card.locator(".marketing-card__count")).toHaveText("12");
  await expect(card.getByRole("listitem")).toContainText(["First", "Second", "Second, added later", "Third", "No date, added first"].map((title) => `${title} (synthetic)`));
  expect([...asked]).toEqual(["/api/marketing/orders/open"]);
});

test("Marketing › Overview shows four cards of what is coming up, and no Notes card", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const events = await seedOverview();
  await page.goto("/#/marketing/overview");
  // Four cards, each with its count beside the title, two by two.
  const upcoming = overviewCard(page, "Upcoming Marketing Events");
  await expect(upcoming.getByRole("list", { name: "Upcoming Marketing Events" }).getByRole("listitem")).toHaveCount(2);
  await expect(upcoming.getByRole("listitem").first()).toContainText("Synthetic movie night");
  await expect(upcoming.getByRole("listitem").first()).toContainText("7:00 PM – 11:00 PM");
  await expect(upcoming.getByRole("listitem").first()).toContainText("Confirmed");
  await expect(upcoming.getByRole("listitem").nth(1)).toContainText("Synthetic tasting");
  await expect(upcoming.locator(".marketing-card__count")).toHaveText("2");
  const orders = overviewCard(page, "Open Orders");
  // Needed soonest first; picked up and canceled orders aren't listed.
  await expect(orders.getByRole("list", { name: "Open Orders" }).getByRole("listitem")).toHaveCount(2);
  await expect(orders.getByRole("listitem").first()).toContainText("Synthetic flyers");
  await expect(orders.getByRole("listitem").first()).toContainText("Synthetic print shop");
  await expect(orders.getByRole("listitem").first()).toContainText("Placed");
  await expect(orders.getByRole("listitem").nth(1)).toContainText("Synthetic banner");
  await expect(orders.locator(".marketing-card__count")).toHaveText("2");
  const tagged = overviewCard(page, "Tagged, Not Posted Yet");
  await expect(tagged.getByRole("list", { name: "Tagged, Not Posted Yet" }).getByRole("listitem")).toHaveCount(2);
  await expect(tagged.getByRole("listitem").first()).toContainText("Synthetic Sunny");
  await expect(tagged.getByRole("listitem").first()).toContainText("Synthetic movie night");
  await expect(tagged.getByRole("listitem").nth(1)).toContainText("Synthetic Quiet");
  const content = overviewCard(page, "Content to Review");
  await expect(content.getByRole("list", { name: "Content to Review" }).getByRole("listitem")).toHaveCount(3);
  await expect(content.locator(".marketing-card__count")).toHaveText("3 new");
  const [first, second, third, fourth] = await Promise.all(overviewCards.map(async (title) => (await overviewCard(page, title).boundingBox())!));
  expect(Math.abs(first.y - second.y)).toBeLessThan(2);
  expect(second.x).toBeGreaterThan(first.x + first.width - 1);
  expect(third.y).toBeGreaterThan(first.y + first.height - 1);
  expect(Math.abs(third.y - fourth.y)).toBeLessThan(2);
  // The Canva designs stay, under the four cards; no Notes card.
  const canva = (await overviewCard(page, "Canva Designs").boundingBox())!;
  expect(canva.y).toBeGreaterThan(third.y + third.height - 1);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
  // The Overview's note is still the tab's, on Marketing › Notes.
  const stored = await browserDb((db) => db.select().from(s.notesDocs).where(eq(s.notesDocs.tab, "marketing.overview")));
  expect(stored.map((row) => row.title)).toEqual(["Tab notes"]);

  // Each footer opens its tab; "Open content" opens Content filtered to New.
  await expect(upcoming.getByRole("link", { name: "All Events" })).toHaveAttribute("href", "#/marketing/events");
  await expect(orders.getByRole("link", { name: "All Orders" })).toHaveAttribute("href", "#/marketing/orders");
  await expect(tagged.getByRole("link", { name: "All Influencers" })).toHaveAttribute("href", "#/marketing/influencers");
  await content.getByRole("link", { name: "Open Content" }).click();
  await expect(page).toHaveURL(/#\/marketing\?status=new$/);
  const status = page.getByRole("group", { name: "Status", exact: true });
  await expect(status.getByRole("button", { name: "New", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("list", { name: "Albums" }).getByRole("listitem")).toHaveText([/General/, /3 new.*Synthetic movie night/]);
  await page.getByRole("list", { name: "Albums" }).getByRole("link", { name: /Synthetic movie night/ }).click();
  const tiles = page.getByRole("list", { name: "Photos and Videos" }).getByRole("listitem");
  await expect(tiles).toHaveCount(3);
  for (const tile of await tiles.all()) await expect(tile.getByText("New", { exact: true })).toBeVisible();

  // An order marked Picked up leaves the card after a reload.
  await page.goto("/#/marketing/orders");
  await page.getByRole("table").first().getByRole("row").filter({ hasText: "Synthetic flyers" }).getByText("Synthetic flyers").click();
  const edit = page.getByRole("dialog", { name: "Edit Order" });
  await choose(edit.getByRole("combobox", { name: "Status" }), { label: "Picked Up" });
  await edit.getByRole("button", { name: "Save Order" }).click();
  await expect(edit).toHaveCount(0);
  // Recording a post takes the person off Tagged, not posted yet.
  await page.goto(`/#/events/${events[0].id}`);
  // Add post is in the person's ⋯ menu.
  const influencers = page.getByRole("list", { name: "Influencers" });
  await choose(influencers.getByRole("combobox", { name: "More for Synthetic Sunny" }), "add-post");
  const post = page.getByRole("dialog", { name: /Add a Post By Synthetic Sunny/ });
  await post.getByRole("textbox", { name: "Views" }).fill("900");
  await post.getByRole("button", { name: "Save Post" }).click();
  await expect(post).toHaveCount(0);
  await page.goto("/#/marketing/overview");
  await page.reload();
  await expect(orders.getByRole("listitem")).toHaveCount(1);
  await expect(orders.getByRole("listitem")).toContainText("Synthetic banner");
  await expect(orders.locator(".marketing-card__count")).toHaveText("1");
  await expect(tagged.getByRole("listitem")).toHaveCount(1);
  await expect(tagged.getByRole("listitem")).toContainText("Synthetic Quiet");
  await expect(tagged.locator(".marketing-card__count")).toHaveText("1");
});

test("each card says when it has nothing to show", async ({ page }) => {
  await page.goto("/#/marketing/overview");
  await expect(overviewCard(page, "Upcoming Marketing Events")).toContainText("No marketing events coming up.");
  await expect(overviewCard(page, "Open Orders")).toContainText("No open orders.");
  await expect(overviewCard(page, "Tagged, Not Posted Yet")).toContainText("Everyone tagged has a post recorded.");
  await expect(overviewCard(page, "Content to Review")).toContainText("Nothing new to review.");
});

test("at 390×844 the cards stack in one column with no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedOverview();
  await page.goto("/#/marketing/overview");
  for (const title of overviewCards) await expect(overviewCard(page, title).getByRole("listitem").first()).toBeVisible();
  const boxes = await Promise.all(overviewCards.map(async (title) => (await overviewCard(page, title).boundingBox())!));
  const left = Math.min(...boxes.map((box) => box.x));
  for (const box of boxes) {
    expect(Math.abs(box.x - left)).toBeLessThan(2);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  // One per line: no two cards share a line.
  const tops = boxes.map((box) => box.y).sort((a, b) => a - b);
  for (const [n, top] of tops.slice(1).entries()) expect(top).toBeGreaterThan(tops[n] + 20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

// Marketing Overview with the editor open at 1280×800: the
// tabs (the row scrolls sideways, so none may overlap or touch) and the four
// cards stay clear of each other.
test("Marketing › Overview at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOverview();
  await page.goto("/#/marketing/overview");
  await expect(tabs(page, "Marketing")).toHaveText(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]);
  await expect(overviewCard(page, "Content to Review").getByRole("listitem")).toHaveCount(3);
  await startEditing(page);
  expect((await crowdingIn(page.getByRole("navigation", { name: "Marketing Pages" }))).filter((problem) => problem.kind !== "outside")).toEqual([]);
  for (const title of overviewCards) await expectNoCrowding(overviewCard(page, title));
  await cancelEditing(page);
});
