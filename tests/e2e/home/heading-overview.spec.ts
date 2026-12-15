import { test, expect, mockBrowserAuth } from "../auth-fixture";
import type { Page } from "@playwright/test";
import { seedUsers } from "../../../worker/db/seed";
import { choose } from "../dropdown";
import { startEditing, saveAndExit, addCard, setCardHeading, cancelEditing } from "../live-edit";
import { crowdingIn, expectNoCrowding } from "../no-crowding";
import { eq } from "drizzle-orm";
import * as s from "../../../worker/db/schema";
import { browserDb, seedRecords } from "../database";
import { fallGala } from "../fixtures";
import { businessDay } from "../business-day";

// FLOW-295 on the real Worker and database: Sales, Marketing, Documents and
// These headings open on an Overview tab that starts empty, an Admin adds a card there
// in live edit that everyone then sees, and the other tabs keep their URLs.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;

const tabs = (page: Page, heading: string) =>
  page.getByRole("navigation", { name: `${heading} pages` }).getByRole("link");

test("each heading opens on its Overview, and the old tabs keep their URLs (AC1, AC3)", async ({ page, isMobile }) => {
  for (const [heading, url, rest] of [
    // FLOW-328/329: Leads and Proposals moved to the Leads heading; Pricing is new.
    // FLOW-340: Past Events, Network and Analytics; FLOW-341: Marketing's areas.
    ["Sales", "/sales/overview", ["Pipeline", "Past Events", "Invoices", "Network", "Analytics", "Pricing", "Time Tracking"]],
    // FLOW-779: Influencers, Content (was Photos), Partners, Events and Orders.
    // FLOW-851: Analytics only once it holds something.
    ["Marketing", "/marketing/overview", ["Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]],
    // FLOW-356: Notes last on Marketing and Documents.
    ["Documents", "/documents/overview", ["Documents", "Templates", "Notes", "BEOs"]],
  ] as const) {
    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: heading, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${url}$`));
    await expect(tabs(page, heading)).toHaveText(["Overview", ...rest]);
    await expect(tabs(page, heading).filter({ hasText: "Overview" })).toHaveAttribute("aria-current", "page");
    // Sales › Overview shows its tiles (FLOW-708; the late-stage leads table is
    // Sales › Pipeline), Marketing's what is coming up (FLOW-851); Documents
    // starts with the pinned Notes card (FLOW-355), empty until a doc is pinned.
    if (heading === "Sales") await expect(page.getByRole("button", { name: /^Booked this month/ })).toBeVisible();
    else if (heading === "Marketing") await expect(page.getByRole("heading", { name: "Upcoming marketing events" })).toBeVisible();
    else await expect(page.getByText("No pinned note. Pin one from a Notes tab.")).toBeVisible();
  }
  // FLOW-340: the Sales tracker is under Analytics now.
  await page.goto("/#/sales/analytics");
  await expect(tabs(page, "Sales").filter({ hasText: "Analytics" })).toHaveAttribute("aria-current", "page");
  await page.goto("/#/documents");
  await expect(page.getByRole("heading", { name: "Documents", level: 1 })).toBeVisible();
  await page.goto("/#/sales/time-tracking");
  await expect(tabs(page, "Sales").filter({ hasText: "Time Tracking" })).toHaveAttribute("aria-current", "page");
  await page.goto("/#/marketing");
  await expect(tabs(page, "Marketing").filter({ hasText: "Content" })).toHaveAttribute("aria-current", "page");
});

test("an Admin adds a card to the Sales overview that everyone sees (AC2)", async ({ page, browser }) => {
  await page.goto("/#/sales/overview");
  // The tiles are there from the start (FLOW-708); the card goes around them.
  await expect(page.getByRole("button", { name: /^Booked this month/ })).toBeVisible();
  await startEditing(page);
  // The tiles and Needs action fill the grid, so Add card puts the card in a
  // new row, selected with its Content tab open (FLOW-459).
  const builder = await addCard(page);
  await setCardHeading(builder, "Pipeline at a glance");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client" }).check();
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Pipeline at a glance" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Booked this month/ })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/sales/overview");
  await expect(other.getByRole("heading", { name: "Pipeline at a glance" })).toBeVisible();
  await expect(other.getByRole("toolbar", { name: "Page layout" })).toHaveCount(0);
  await context.close();
});

// FLOW-341 AC2: each Marketing area is its own page; a card added on one shows
// there for everyone with marketing.read, and on no other tab. FLOW-853: no
// tab holds a Notes card; each header links to the tab's note on Notes.
test("an Admin adds a card to Marketing › Socials only (FLOW-341)", async ({ page, browser }) => {
  for (const area of ["socials", "influencers", "partners", "events", "orders", "seo", "website", ""]) {
    await page.goto(`/#/marketing${area ? `/${area}` : ""}`);
    await expect(page.locator(".page-heading").getByRole("link", { name: /^Notes/ })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
  }
  await page.goto("/#/marketing/socials");
  await startEditing(page);
  const builder = await addCard(page);
  await setCardHeading(builder, "Posting plan");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client" }).check();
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

// FLOW-341 A2: anyone who sees Marketing types in a tab's notes, and everyone
// sees the saved text with who saved it. FLOW-853: on Marketing › Notes' Tab
// notes, where "Add a note for a tab" starts one.
test("a salesperson types Marketing › SEO notes that an Admin then sees (FLOW-341 A2)", async ({ page, browser }) => {
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/marketing/notes");
  await choose(other.getByRole("combobox", { name: "Add a note for a tab" }), "marketing.seo");
  await other.getByRole("textbox", { name: "SEO notes" }).fill("Refresh the wedding page keywords.");
  await other.getByRole("button", { name: "Save notes" }).click();
  await expect(other.getByRole("status").filter({ hasText: "Notes saved." })).toBeVisible();
  await context.close();

  await page.goto("/#/marketing/notes");
  const seo = page.getByRole("region", { name: "SEO" });
  await expect(seo).toContainText("Refresh the wedding page keywords.");
  await expect(seo.getByText(`Last saved by ${salesperson.name}`)).toBeVisible();
  // Each tab keeps its own notes: Socials has none, so it isn't listed.
  await expect(page.getByRole("region", { name: "Socials" })).toHaveCount(0);
});

// FLOW-340 A1 / FLOW-341 A1: Marketing analytics is one page in two places.
// FLOW-851: while it holds nothing, neither place lists it, but its address
// still opens it (marketing-tabs.spec.ts adds a card and sees both list it).
test("an empty Marketing analytics is listed nowhere but still opens by its address (FLOW-340/341/851)", async ({ page }) => {
  await page.goto("/#/sales/analytics");
  await expect(page.getByRole("tab", { name: "Sales reports" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Marketing analytics" })).toHaveCount(0);
  await page.goto("/#/marketing/analytics");
  await expect(page.getByRole("heading", { name: "Marketing analytics", level: 1 })).toBeVisible();
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await expect(tabs(page, "Marketing").filter({ hasText: "Analytics" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
});

// FLOW-779 AC2/AC3: the old Movies and Other Events addresses open Events, whose
// note is its own and stays after a reload. FLOW-853: the note is written on
// Marketing › Notes, which the Events header's Notes link opens.
test("Movies and Other Events open Marketing › Events, which keeps its own note (FLOW-779)", async ({ page }) => {
  for (const old of ["movies", "other-events"]) {
    await page.goto(`/#/marketing/${old}`);
    await expect(page).toHaveURL(/#\/marketing\/events$/);
    await expect(tabs(page, "Marketing").filter({ hasText: "Events" })).toHaveAttribute("aria-current", "page");
  }
  // FLOW-790: the tab now holds the events table; empty until an event is flagged.
  await expect(page.getByText("No marketing events yet")).toBeVisible();
  await page.locator(".page-heading").getByRole("link", { name: /^Notes/ }).click();
  await expect(page).toHaveURL(/#\/marketing\/notes\?note=events$/);
  await page.getByRole("textbox", { name: "Events notes" }).fill("Friday movie night: popcorn bar.");
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Notes saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Events" })).toContainText("Friday movie night: popcorn bar.");
  await expect(page.getByRole("region", { name: "Orders" })).toHaveCount(0);
});


// ---- Marketing › Overview: what is coming up (FLOW-851) ----------------------
// Synthetic marketing events around today, open and closed orders, tags with
// and without posts, New content and the Overview's old notes text (on
// Marketing › Notes since FLOW-853).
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
const overviewCards = ["Upcoming marketing events", "Open orders", "Tagged, not posted yet", "Content to review"] as const;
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
    // What the Overview's Notes card held: it stays stored (AC7).
    await db.insert(s.areaNotes).values({ key: "marketing.overview", body: "Synthetic overview note" });
  });
  return events;
}

test("FLOW-851 AC1-AC4/AC7: Marketing › Overview shows four cards of what is coming up, and no Notes card", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const events = await seedOverview();
  await page.goto("/#/marketing/overview");
  // AC1: four cards, each with its count beside the title, two by two.
  const upcoming = overviewCard(page, "Upcoming marketing events");
  await expect(upcoming.getByRole("list", { name: "Upcoming marketing events" }).getByRole("listitem")).toHaveCount(2);
  await expect(upcoming.getByRole("listitem").first()).toContainText("Synthetic movie night");
  await expect(upcoming.getByRole("listitem").first()).toContainText("7:00 PM – 11:00 PM");
  await expect(upcoming.getByRole("listitem").first()).toContainText("Scheduled");
  await expect(upcoming.getByRole("listitem").nth(1)).toContainText("Synthetic tasting");
  await expect(upcoming.locator(".marketing-card__count")).toHaveText("2");
  const orders = overviewCard(page, "Open orders");
  // Needed soonest first; picked up and canceled orders aren't listed.
  await expect(orders.getByRole("list", { name: "Open orders" }).getByRole("listitem")).toHaveCount(2);
  await expect(orders.getByRole("listitem").first()).toContainText("Synthetic flyers");
  await expect(orders.getByRole("listitem").first()).toContainText("Synthetic print shop");
  await expect(orders.getByRole("listitem").first()).toContainText("Placed");
  await expect(orders.getByRole("listitem").nth(1)).toContainText("Synthetic banner");
  await expect(orders.locator(".marketing-card__count")).toHaveText("2");
  const tagged = overviewCard(page, "Tagged, not posted yet");
  await expect(tagged.getByRole("list", { name: "Tagged, not posted yet" }).getByRole("listitem")).toHaveCount(2);
  await expect(tagged.getByRole("listitem").first()).toContainText("Synthetic Sunny");
  await expect(tagged.getByRole("listitem").first()).toContainText("Synthetic movie night");
  await expect(tagged.getByRole("listitem").nth(1)).toContainText("Synthetic Quiet");
  const content = overviewCard(page, "Content to review");
  await expect(content.getByRole("list", { name: "Content to review" }).getByRole("listitem")).toHaveCount(3);
  await expect(content.locator(".marketing-card__count")).toHaveText("3 new");
  const [first, second, third, fourth] = await Promise.all(overviewCards.map(async (title) => (await overviewCard(page, title).boundingBox())!));
  expect(Math.abs(first.y - second.y)).toBeLessThan(2);
  expect(second.x).toBeGreaterThan(first.x + first.width - 1);
  expect(third.y).toBeGreaterThan(first.y + first.height - 1);
  expect(Math.abs(third.y - fourth.y)).toBeLessThan(2);
  // The Canva designs stay, under the four cards; no Notes card.
  const canva = (await overviewCard(page, "Canva designs").boundingBox())!;
  expect(canva.y).toBeGreaterThan(third.y + third.height - 1);
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveCount(0);
  // AC7: the Overview's notes text is still stored.
  const stored = await browserDb((db) => db.select().from(s.areaNotes).where(eq(s.areaNotes.key, "marketing.overview")));
  expect(stored.map((row) => row.body)).toEqual(["Synthetic overview note"]);

  // AC4: each footer opens its tab; "Open content" opens Content filtered to New.
  await expect(upcoming.getByRole("link", { name: "All events" })).toHaveAttribute("href", "#/marketing/events");
  await expect(orders.getByRole("link", { name: "All orders" })).toHaveAttribute("href", "#/marketing/orders");
  await expect(tagged.getByRole("link", { name: "All influencers" })).toHaveAttribute("href", "#/marketing/influencers");
  await content.getByRole("link", { name: "Open content" }).click();
  await expect(page).toHaveURL(/#\/marketing\?status=new$/);
  const status = page.getByRole("group", { name: "Status", exact: true });
  await expect(status.getByRole("button", { name: "New", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("list", { name: "Albums" }).getByRole("listitem")).toHaveText([/Synthetic movie night/]);
  await page.getByRole("list", { name: "Albums" }).getByRole("link").first().click();
  const tiles = page.getByRole("list", { name: "Photos and videos" }).getByRole("listitem");
  await expect(tiles).toHaveCount(3);
  for (const tile of await tiles.all()) await expect(tile.getByText("New", { exact: true })).toBeVisible();

  // AC2: an order marked Picked up leaves the card after a reload.
  await page.goto("/#/marketing/orders");
  await page.getByRole("table").first().getByRole("row").filter({ hasText: "Synthetic flyers" }).getByText("Synthetic flyers").click();
  const edit = page.getByRole("dialog", { name: "Edit order" });
  await choose(edit.getByRole("combobox", { name: "Status" }), { label: "Picked up" });
  await edit.getByRole("button", { name: "Save order" }).click();
  await expect(edit).toHaveCount(0);
  // AC3: recording a post takes the person off Tagged, not posted yet.
  await page.goto(`/#/events/${events[0].id}`);
  const influencers = page.getByRole("list", { name: "Influencers" });
  await influencers.getByRole("button", { name: "Add post" }).click();
  const post = page.getByRole("dialog", { name: /Add a post by Synthetic Sunny/ });
  await post.getByRole("textbox", { name: "Views" }).fill("900");
  await post.getByRole("button", { name: "Save post" }).click();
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

test("FLOW-851: each card says when it has nothing to show", async ({ page }) => {
  await page.goto("/#/marketing/overview");
  await expect(overviewCard(page, "Upcoming marketing events")).toContainText("No marketing events coming up.");
  await expect(overviewCard(page, "Open orders")).toContainText("No open orders.");
  await expect(overviewCard(page, "Tagged, not posted yet")).toContainText("Everyone tagged has a post recorded.");
  await expect(overviewCard(page, "Content to review")).toContainText("Nothing new to review.");
});

test("FLOW-851 AC5: at 390×844 the cards stack in one column with no sideways scroll", async ({ page }) => {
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
  for (const [n, top] of tops.entries()) if (n) expect(top).toBeGreaterThan(tops[n - 1] + 20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

// FLOW-779, FLOW-851: Marketing Overview with the editor open at 1280×800: the
// tabs (the row scrolls sideways, so none may overlap or touch) and the four
// cards stay clear of each other.
test("Marketing › Overview at 1280×800 with the editor open (FLOW-779/851)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOverview();
  await page.goto("/#/marketing/overview");
  await expect(tabs(page, "Marketing")).toHaveText(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]);
  await expect(overviewCard(page, "Content to review").getByRole("listitem")).toHaveCount(3);
  await startEditing(page);
  expect((await crowdingIn(page.getByRole("navigation", { name: "Marketing pages" }))).filter((problem) => problem.kind !== "outside")).toEqual([]);
  for (const title of overviewCards) await expectNoCrowding(overviewCard(page, title));
  await cancelEditing(page);
});
