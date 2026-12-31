import type { Locator, Page } from "@playwright/test";
import { boxOf } from "../box";
import { test, expect, signedInUser } from "../auth-fixture";
import { browserDb, seedInventory, seedLeads, seedRecords, leadIdOf } from "../database";
import { chairs, fallGala, juniper, lead } from "../fixtures";
import { cardsOnPhone } from "../cards";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedVenue } from "../record-pages";
import { expectHiddenHeading, expectLastColumnInside, expectScreenWide } from "../screen-wide";
import { businessDay } from "../business-day";
import { builtin, putLayout, row, rowsDoc, stacked, stackRow } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { baseInvoiceContent } from "../../../shared/document-template";
import { taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { createTask } from "../../../worker/records/tasks/tasks";

// The phone layout batch, at 390×844 unless a step says
// otherwise: At a glance as a label/value list, lists as cards, a back arrow
// and the page name in the top bar, bigger back arrows, and the calendar's
// week cards stacked, and the Proposals list's table scrolling inside its own
// box. Desktop keeps its layout; 1280×800 with the editor open
// checks the changed controls for crowding.

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };
const glance = (page: Page) => page.locator('section[aria-label="At a Glance"]').first();
const box = boxOf;

// No value breaks inside a word. A word split over two lines
// has two boxes.
async function expectWholeWords(scope: Locator) {
  const broken = await scope.evaluate((root) => {
    const found: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (const match of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
        if (lines.size > 1) found.push(match[0]);
      }
    }
    return found;
  });
  expect(broken, "words broken over two lines").toEqual([]);
}

// On a phone each glance fact is a line: its label left of its value. Both
// boxes are measured in one go: a notice arriving above the section between
// two measurements would move the second one down.
async function expectGlanceList(page: Page) {
  const tiles = glance(page).locator(".glance-tile");
  await expect(tiles.first()).toBeVisible();
  for (const tile of await tiles.all()) {
    const { label, value } = await tile.evaluate((element) => {
      const rect = (selector: string) => {
        const { x, y, width } = element.querySelector(selector)!.getBoundingClientRect();
        return { x, y, width };
      };
      return { label: rect(".field-label"), value: rect(".field-value") };
    });
    const which = `${await tile.getAttribute("data-glance")} tile`;
    expect(label.x + label.width, which).toBeLessThanOrEqual(value.x);
    expect(Math.abs(label.y - value.y), which).toBeLessThan(12);
  }
  await expectWholeWords(glance(page));
}

const invoiceId = "e6100000-0000-4000-8000-000000000713";
const proposalId = "c3000000-0000-4000-8000-000000000713";
const beoId = "b0000000-0000-4000-8000-000000000713";
async function seedGlancePages() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await browserDb(async (db) => {
    await db.insert(s.beos).values({ id: beoId, eventId: fallGala().id });
    await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    await db.insert(s.invoices).values({
      id: invoiceId, eventId: fallGala().id, number: "INV-1713", amountTotal: 742500, balanceDue: 742500, method: "zelle", documentId: invoiceId,
      content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 742500 }], adjustments: [], paymentText: "Pay Example Catering" },
      template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
      eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com",
    });
  });
}
const glancePages = [
  { name: "event", path: `/#/events/${fallGala().id}` },
  { name: "BEO", path: `/#/events/${fallGala().id}/beo/${beoId}` },
  { name: "proposal", path: `/#/proposals/${proposalId}` },
  { name: "client", path: `/#/clients/${juniper().id}` },
  { name: "invoice", path: `/#/sales/invoices/${invoiceId}` },
];

test("At a glance is a label/value list on a phone, with no sideways scroll, and a strip on desktop", async ({ page }) => {
  await seedGlancePages();
  for (const { name, path } of glancePages) {
    await test.step(`${name} page at 390px`, async () => {
      await page.setViewportSize(phone);
      await page.goto(path);
      await expectGlanceList(page);
      await expectScreenWide(page);
    });
    await test.step(`${name} page at 1280px keeps one row of tiles`, async () => {
      await page.setViewportSize(desktop);
      const tiles = glance(page).locator(".glance-tile");
      await expect(tiles.first()).toBeVisible();
      const tops = await Promise.all((await tiles.all()).map(async (tile) => Math.round((await box(tile)).y)));
      expect(new Set(tops).size).toBe(1);
    });
  }
  // The 1280×800 editor-open check on the event page's glance.
  await page.goto(glancePages[0].path);
  await startEditing(page);
  await expectNoCrowding(glance(page));
});

test("Leads show as cards with the lead's name, event, date, owner and status on a phone", async ({ page }) => {
  const owned = lead({ name: "Casey Example", eventName: "Harbor gala", status: "pitching", assignedSalespersonId: signedInUser.id });
  const open = lead({ name: "Robin Example", eventName: "Spring lunch", status: "inquiry" });
  await seedLeads([owned, open]);
  await page.setViewportSize(phone);
  await page.goto("/#/leads");
  const card = (name: string) => page.locator(".table-phone-card").filter({ hasText: name });
  await expect(card("Casey Example")).toBeVisible();
  await expect(page.locator(".lead-pipeline-table")).toHaveCount(0);
  for (const [name, event] of [["Casey Example", "Harbor gala"], ["Robin Example", "Spring lunch"]]) {
    for (const text of [name, event]) {
      const where = await box(card(name).getByText(text, { exact: true }));
      expect(where.x + where.width).toBeLessThanOrEqual(phone.width);
    }
  }
  await expect(card("Casey Example")).toContainText("Test Admin");
  await expect(card("Casey Example").locator(".status-pill")).toHaveText("Pitching");
  await expect(card("Robin Example")).toContainText("Unassigned");
  await expectScreenWide(page);
  // A tap on the card opens the lead.
  await card("Robin Example").locator(".phone-card-meta").click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${open.id}$`));
  // Wider than a phone, the table is back.
  await page.setViewportSize(desktop);
  await page.goto("/#/leads");
  await expect(page.locator(".lead-pipeline-table")).toBeVisible();
  await expect(page.locator(".table-phone-card")).toHaveCount(0);
});

const seedTask = (input: TaskInput) =>
  browserDb((db) => createTask(db, null, taskInputSchema.parse({ managerIds: [signedInUser.id], ...input })));

test("task lists show as cards; an overdue task says Overdue in the warning colour, with no red row", async ({ page }) => {
  const day = businessDay();
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await seedTask({ title: "Order dry ice", eventId: fallGala().id, dueAt: day.at("09:00", -2).toISOString() });
  await seedTask({ title: "Fold napkins", dueAt: day.at("12:00", 3).toISOString() });
  await page.setViewportSize(phone);
  await page.goto("/#/tasks");
  const allTasks = page.getByRole("region", { name: "All Tasks" });
  const card = (title: string) => allTasks.locator(".table-phone-card").filter({ hasText: title });
  await expect(card("Order dry ice")).toBeVisible();
  await expect(allTasks.getByRole("table")).toHaveCount(0);
  const overdue = card("Order dry ice").locator(".task-card-due");
  await expect(overdue).toContainText("Overdue");
  await expect(overdue).toHaveCSS("color", "rgb(146, 64, 14)");
  await expect(card("Order dry ice")).toContainText("Fall gala");
  await expect(card("Order dry ice")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(card("Order dry ice").getByRole("button", { name: "Pick Up Order dry ice" })).toBeVisible();
  await expect(card("Fold napkins").locator(".task-card-due")).not.toContainText("Overdue");
  await expectScreenWide(page);
  // The card opens the task.
  await card("Fold napkins").locator(".task-card-due").click();
  await expect(page).toHaveURL(/#\/tasks\/[0-9a-f-]{36}$/);
});

test("the phone top bar is a back arrow and the page name; back arrows are bigger with room around them", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const header = page.locator(".top-header");
  const trail = header.getByRole("navigation", { name: "Breadcrumb" });
  const topRow = page.locator(".page-top-row").first();
  const backLink = topRow.locator(".back-link");
  const title = page.locator("#main-content h1").first();
  const roomy = async (minHeight: number) => {
    const link = await box(backLink);
    expect(link.height).toBeGreaterThanOrEqual(minHeight);
    // It never touches the page title.
    expect((await box(title)).y - (link.y + link.height)).toBeGreaterThanOrEqual(8);
  };

  // Desktop keeps the breadcrumb trail; the back arrow is 36px tall.
  await page.setViewportSize(desktop);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(title).toHaveText("Fall gala");
  await expect(trail.locator('[aria-current="page"]')).toHaveText("Fall gala");
  expect(await trail.locator(".crumb").count()).toBeGreaterThan(1);
  await expect(trail.getByRole("link", { name: "Back", exact: true })).toHaveCount(0);
  await roomy(36);

  // A phone: a back arrow and the page's name, clear of the search icon.
  await page.setViewportSize(phone);
  await expect(trail.locator(".crumb")).toHaveCount(0);
  await expect(trail.locator('[aria-current="page"]')).toHaveText("Fall gala");
  const back = trail.getByRole("link", { name: "Back", exact: true });
  await expect(back).toBeVisible();
  expect((await box(back)).height).toBeGreaterThanOrEqual(44);
  const bar = await box(trail);
  expect(bar.x + bar.width).toBeLessThanOrEqual((await box(header.getByRole("button", { name: "Search Anything" }))).x);
  await roomy(44);
  await expectScreenWide(page);

  // A heading's first tab is named after its heading.
  await back.click();
  await expect(page).toHaveURL(/#\/events\/overview$/);
  await expect(trail.locator('[aria-current="page"]')).toHaveText("Events");

  // The 1280×800 editor-open check on the back arrow's row.
  await page.setViewportSize(desktop);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(title).toHaveText("Fall gala");
  await startEditing(page);
  await expectNoCrowding(topRow);
});

test("the calendar's week cards stack on a phone and their ranges don't overlap", async ({ page }) => {
  const day = businessDay();
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), date: day.today, startsAt: day.at("18:00").toISOString() }] });
  await page.setViewportSize(phone);
  await page.goto("/#/events/overview");
  const thisWeek = page.getByTestId("calendar-this-week");
  const nextWeek = page.getByTestId("calendar-next-week");
  await expect(thisWeek.getByRole("row", { name: /Fall gala/ })).toBeVisible();
  const first = await box(thisWeek);
  const second = await box(nextWeek);
  expect(first.y + first.height).toBeLessThanOrEqual(second.y);
  for (const [card, frame] of [[thisWeek, first], [nextWeek, second]] as const) {
    const range = await box(card.locator(".calendar-week-meta"));
    expect(range.x).toBeGreaterThanOrEqual(frame.x);
    expect(range.x + range.width).toBeLessThanOrEqual(frame.x + frame.width);
    // It wraps under the heading.
    expect(range.y).toBeGreaterThanOrEqual((await box(card.locator(".section-heading h2"))).y + 10);
  }
  // Time shows in full, inside the card's table area.
  const time = thisWeek.getByRole("row", { name: /Fall gala/ }).getByRole("cell").nth(1);
  await expect(time).toHaveText(/^6:00\s?PM$/);
  const cell = await box(time);
  const scroller = await box(thisWeek.locator(".table-scroll"));
  expect(cell.x + cell.width).toBeLessThanOrEqual(scroller.x + scroller.width);
  await expectScreenWide(page);

  // Desktop keeps them side by side; the editor-open check on both.
  await page.setViewportSize(desktop);
  await expect.poll(async () => Math.round((await box(nextWeek)).y)).toBe(Math.round((await box(thisWeek)).y));
  await startEditing(page);
  await expectNoCrowding(thisWeek);
  await expectNoCrowding(nextWeek);
});

// Marketing › Events on a phone: one card per event (poster,
// name, date and time, venue and guests, the status at the top right), the
// search box and New event above the list, and no sideways scroll.
test("Marketing › Events shows each event as a card on a phone, with no sideways scroll", async ({ page }) => {
  const night = {
    ...fallGala(), id: "e0000000-0000-4000-8000-0000000008a1", title: "Movie night: Casablanca",
    date: "2027-03-20", startTime: "19:00", endTime: "23:00", startsAt: "2027-03-20T23:00:00.000Z", endsAt: "2027-03-21T03:00:00.000Z",
    client: null, pocContactId: null, internal: true, marketing: true,
  };
  const tasting = {
    ...fallGala(), id: "e0000000-0000-4000-8000-0000000008a2", title: "Spring tasting",
    date: "2027-04-17", startTime: "18:00", startsAt: "2027-04-17T22:00:00.000Z", status: "pending" as const, marketing: true,
  };
  await seedRecords({ clients: [juniper()], events: [night, tasting] });
  await page.setViewportSize(phone);
  await page.goto("/#/marketing/events");
  const card = (name: string) => page.locator(".table-phone-card").filter({ hasText: name });
  await expect(card(night.title)).toBeVisible();
  await expect(page.locator("table").filter({ hasText: night.title })).toHaveCount(0);
  for (const [event, when, status] of [[night, ["Mar 20, 2027", "7:00 PM – 11:00 PM"], "Confirmed"], [tasting, ["Apr 17, 2027", "6:00 PM"], "Pending"]] as const) {
    const each = card(event.title);
    for (const text of [event.title, ...when, "100 Garden Way, Arlington, VA", "120 guests"]) await expect(each).toContainText(text);
    await expect(each.locator(".status-pill")).toHaveText(status);
    // Date and time share a line; the status sits at the top right, the poster at the left.
    const frame = await box(each);
    const date = await box(each.getByText(when[0], { exact: true }));
    const time = await box(each.getByText(when[1], { exact: true }));
    expect(Math.abs(date.y - time.y)).toBeLessThan(4);
    const pill = await box(each.locator(".status-pill"));
    expect(pill.x + pill.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(pill.y).toBeLessThan(date.y);
    expect((await box(each.locator(".marketing-poster"))).x).toBeLessThan(date.x);
  }
  // The search box and New event sit above the list.
  const button = await box(page.getByRole("button", { name: "New Event" }));
  const search = await box(page.getByRole("textbox", { name: "Search events, venues or menus" }));
  const list = await box(page.locator(".table-phone-cards"));
  expect(button.y + button.height).toBeLessThanOrEqual(list.y);
  expect(search.y + search.height).toBeLessThanOrEqual(list.y);
  await expectScreenWide(page);
  // A tap on the card opens the event.
  await card(tasting.title).locator(".phone-card-meta").first().click();
  await expect(page).toHaveURL(new RegExp(`#/events/${tasting.id}$`));
});

// The Proposals list stays a table on a phone. Its hidden Actions heading
// scrolls with its column, so the page is never wider than the screen.
test("the Proposals list fits a phone: its table scrolls inside its own box to the last column, and the page never scrolls sideways", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values(["Gala dinner proposal", "Gala brunch proposal", "Gala cocktail proposal"].map((title, index) => (
      { id: `c3000000-0000-4000-8000-00000000072${index}`, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title })));
  });
  await page.setViewportSize(phone);
  await page.goto("/#/proposals");
  const table = page.getByRole("table", { name: "Proposal Files" });
  await expect(table.getByRole("row")).toHaveCount(4);
  await expectScreenWide(page);
  // Five columns are wider than a phone: the box scrolls, to the row's buttons.
  expect(await expectLastColumnInside(page, table)).toBe(true);
  await expect(table.getByRole("row", { name: /Gala brunch proposal/ }).getByRole("button", { name: "Delete Gala brunch proposal" })).toBeInViewport();
  await expectHiddenHeading(table, "Actions");
  // Desktop: the same table, with the editor open too.
  await page.setViewportSize(desktop);
  await expectLastColumnInside(page, table);
  await expectHiddenHeading(table, "Actions");
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-block-id="files"]').first());
});

// A record page is one column on a phone: the wide column's cards, then the side
// column's. Cards of one column share a carousel (card-carousel.spec.ts).
test.describe("a record page's columns", () => {
  const pages = [
    { name: "inventory item", key: "inventory.detail", first: "item-facts", seed: async () => {
      await seedInventory({ items: [chairs()] });
      return `/#/inventory/${chairs().id}`;
    } },
    { name: "venue", key: "venues.detail", first: "venue-facts", seed: seedVenue },
  ];
  // The page's parts from the top (a carousel, or a card alone), each with its
  // place and the widths of the cards in it.
  const parts = (page: Page) => page.locator(".page-cards").first().evaluate((cards) => ({
    page: { x: cards.getBoundingClientRect().x, width: cards.getBoundingClientRect().width },
    parts: [...cards.children].map((part) => {
      const { x, y, width, bottom } = part.getBoundingClientRect();
      return { x, y, width, bottom, cards: [...part.querySelectorAll("[data-carousel-card]")].map((card) => card.getBoundingClientRect().width) };
    }),
  }));

  for (const { name, key, first, seed } of pages) {
    test(`on a phone the ${name} page is one column as wide as the page, the side column's cards after the wide one's`, async ({ page }) => {
      const path = await seed();
      await page.setViewportSize(desktop);
      await page.goto(path);
      await expect(page.locator(`[data-block-id="${first}"]`)).toBeVisible();
      const columns = await page.locator(`.page-grid[data-page-layout="${key}"] > .grid-line > .grid-stack`).evaluateAll((stacks) =>
        stacks.map((stack) => [...stack.querySelectorAll<HTMLElement>(":scope > .grid-subrow > [data-block-id]")].map((card) => card.dataset.blockId!)));
      expect(columns).toHaveLength(2);

      await page.setViewportSize(phone);
      await expect.poll(async () => (await cardsOnPhone(page)).flat().slice(-columns.flat().length)).toEqual(columns.flat());
      const drawn = await parts(page);
      for (const [index, part] of drawn.parts.entries()) {
        expect(Math.abs(part.x - drawn.page.x), `part ${index}`).toBeLessThanOrEqual(1);
        expect(Math.abs(part.width - drawn.page.width), `part ${index}`).toBeLessThanOrEqual(1);
        // A card in a carousel leaves room for the edges of the ones beside it.
        for (const width of part.cards) expect(width, `part ${index}`).toBeGreaterThanOrEqual(drawn.page.width - (part.cards.length > 1 ? 32 : 1));
      }
      for (const [index, part] of drawn.parts.slice(1).entries()) expect(part.y, `part ${index + 1}`).toBeGreaterThanOrEqual(drawn.parts[index].bottom);
      await expectScreenWide(page);
    });

    test(`at 1280×800 the ${name} page keeps its two columns, uncrowded with the page editor open`, async ({ page }) => {
      const path = await seed();
      await page.setViewportSize(desktop);
      await page.goto(path);
      const stacks = page.locator(`.page-grid[data-page-layout="${key}"] > .grid-line > .grid-stack`);
      await expect(stacks).toHaveCount(2);
      const [wide, side] = [await box(stacks.first()), await box(stacks.last())];
      expect(side.x).toBeGreaterThanOrEqual(wide.x + wide.width);
      expect(Math.abs(side.y - wide.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(side.width - 320)).toBeLessThanOrEqual(1);
      expect(wide.width).toBeGreaterThan(side.width);
      await startEditing(page);
      await expectNoCrowding(page.locator(`[data-block-id="${first}"]`).first());
      await cancelEditing(page);
    });
  }

  test("an arrangement saved with cards side by side is one column on a phone, column after column, and keeps its columns at 1280", async ({ page }) => {
    await page.goto(await seedVenue());
    const saved = await putLayout(page, "venues.detail", rowsDoc([
      row([10000], 1000),
      row([10000], 2000),
      row([4000, 6000], 4000, { stacks: [
        { x: 0, w: 1, rows: [stackRow([10000], 2000), stackRow([10000], 2000)] },
        { x: 1, w: 1, rows: [stackRow([10000], 2000), stackRow([10000], 2000)] },
      ] }),
    ], [
      builtin("at-a-glance", 0, 0), builtin("event-history", 0, 1),
      stacked("aerial-images", 2, 0, 0), stacked("venue-contacts", 2, 0, 1),
      stacked("venue-facts", 2, 1, 0), stacked("floor-plans", 2, 1, 1),
    ]));
    expect(saved.status).toBe(200);
    await page.setViewportSize(desktop);
    await page.reload();
    const left = page.locator('[data-block-id="aerial-images"]');
    const right = page.locator('[data-block-id="venue-facts"]');
    await expect(async () => {
      const [images, facts] = [await box(left), await box(right)];
      expect(Math.abs(images.y - facts.y)).toBeLessThanOrEqual(1);
      expect(facts.x).toBeGreaterThanOrEqual(images.x + images.width);
    }).toPass({ timeout: 5_000 });

    await page.setViewportSize(phone);
    await expect.poll(() => cardsOnPhone(page)).toEqual(["at-a-glance", "event-history", ["aerial-images", "venue-contacts"], ["venue-facts", "floor-plans"]]);
    const drawn = await parts(page);
    for (const part of drawn.parts) expect(Math.abs(part.width - drawn.page.width)).toBeLessThanOrEqual(1);
    await expectScreenWide(page);
  });
});
