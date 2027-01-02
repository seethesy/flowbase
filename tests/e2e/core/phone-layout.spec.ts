import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { boxOf } from "../box";
import { test, expect, signedInUser } from "../auth-fixture";
import { browserDb, seedInventory, seedLeads, seedRecords, leadIdOf } from "../database";
import { chairs, consumable, fallGala, juniper, lead } from "../fixtures";
import { cardInCarousel, cardsOnPhone, cardsOpen, openCard } from "../cards";
import { cancelEditing, startEditing } from "../live-edit";
import { pageLoaded } from "../loading";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { seedVenue } from "../record-pages";
import { expectHiddenHeading, expectLastColumnInside, expectScreenWide } from "../screen-wide";
import { businessDay } from "../business-day";
import { openSection } from "../section-folds";
import { builtin, putLayout, row, rowsDoc, stacked, stackRow } from "../settings/page-grid-helpers";
import { smallTargets } from "../tap-targets";
import * as s from "../../../worker/db/schema";
import { baseInvoiceContent } from "../../../shared/document-template";
import { timelineKinds } from "../../../shared/event-timeline";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { dueOf, taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { seedUsers } from "../../../worker/db/seed";
import { createTask } from "../../../worker/records/tasks/tasks";
import { recipeInputSchema } from "../../../shared/recipes";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/live-templates";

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
  { name: "BEO", path: `/#/events/${fallGala().id}/beo/${beoId}`, view: "Document" },
  { name: "proposal", path: `/#/proposals/${proposalId}` },
  { name: "client", path: `/#/clients/${juniper().id}` },
  { name: "invoice", path: `/#/sales/invoices/${invoiceId}` },
];

test("At a glance is a label/value list on a phone, with no sideways scroll, and a strip on desktop", async ({ page }) => {
  await seedGlancePages();
  for (const { name, path, view } of glancePages) {
    await test.step(`${name} page at 390px`, async () => {
      await page.setViewportSize(phone);
      await page.goto(path);
      if (view) await page.getByRole("radio", { name: view, exact: true }).click();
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

test.describe("the Tasks page as a person first sees it", () => {
  test.use({ openCards: false });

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
    // A task due later is in Upcoming, folded until it is opened.
    await expect(card("Fold napkins")).toHaveCount(0);
    await allTasks.getByRole("button", { name: "Upcoming 1" }).click();
    await expect(card("Fold napkins").locator(".task-card-due")).not.toContainText("Overdue");
    await expectScreenWide(page);
    // The card opens the task.
    await card("Fold napkins").locator(".task-card-due").click();
    await expect(page).toHaveURL(/#\/tasks\/[0-9a-f-]{36}$/);
  });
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

  // The Calendar's own title names it in the bar.
  await back.click();
  await expect(page).toHaveURL(/#\/events\/overview$/);
  await expect(trail.locator('[aria-current="page"]')).toHaveText("Events Calendar");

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

test.describe("times and the dots between facts", () => {
  // The dots on the page a person sees: how many, and the ones with no text
  // beside them on their line, at its start or its end. A dot is seen when it is
  // drawn at its place, also under the room a finger has around a link; one cut
  // off at a line's start isn't.
  const dotsOf = (page: Page) => page.locator("#main-content").evaluate((main) => {
    const part = (node: Node, from: number, to: number) => {
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, to);
      return range;
    };
    const texts = (root: Node) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const found: Text[] = [];
      while (walker.nextNode()) found.push(walker.currentNode as Text);
      return found;
    };
    let seen = 0;
    const stray: string[] = [];
    for (const node of texts(main)) for (const { index } of node.data.matchAll(/·/g)) {
      const parent = node.parentElement!;
      // Scrolling to a card out of view would change the carousel's open card.
      if (parent.closest("[data-carousel-card]:not([data-open])")) continue;
      parent.scrollIntoView({ block: "center", behavior: "instant" });
      const dot = part(node, index, index + 1).getBoundingClientRect();
      const middle = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
      if (!dot.width || !document.elementsFromPoint(middle.x, middle.y).some((drawn) => parent.contains(drawn))) continue;
      seen += 1;
      // The line of facts: the nearest element with text before and after the dot.
      let line: Element = parent;
      const sides = () => {
        const all = texts(line);
        const at = all.indexOf(node);
        return [
          [...all.slice(0, at).map((text) => part(text, 0, text.length)), part(node, 0, index)],
          [part(node, index + 1, node.length), ...all.slice(at + 1).map((text) => part(text, 0, text.length))],
        ].map((ranges) => ranges.filter((range) => range.toString().replaceAll("·", "").trim()));
      };
      while (line !== main && sides().some((ranges) => !ranges.length)) line = line.parentElement!;
      const [before, after] = sides().map((ranges) => ranges.flatMap((range) => [...range.getClientRects()])
        .filter((rect) => rect.width > 0 && rect.top < middle.y && rect.bottom > middle.y));
      if (!before.some((rect) => rect.left < dot.left) || !after.some((rect) => rect.right > dot.right)) stray.push(line.textContent ?? "");
    }
    return { seen, stray };
  });

  // Names of many lengths, so a line of facts breaks at each of its dots.
  const names = ["Gala", "Harbor lunch", "Autumn garden party", "Riverside charity dinner", "Winter rooftop cocktail hour", "Annual volunteer thank you luncheon",
    "Neighborhood association summer picnic day", "Botanical society members evening reception", "Synthetic foundation fiftieth anniversary garden dinner with friends"];

  async function expectNoStrayDots(page: Page, path: string, row: Locator) {
    await page.goto(`/#${path}`);
    await expect(row.first()).toBeVisible();
    await pageLoaded(page);
    await expect.poll(async () => (await dotsOf(page)).stray, { message: `dots at a line's edge on ${path}` }).toEqual([]);
    expect((await dotsOf(page)).seen, `dots on ${path}`).toBeGreaterThan(0);
  }

  test("no line of facts starts or ends with a dot on Tasks and Production, whatever the names' length", async ({ page }) => {
    test.setTimeout(60_000);
    const day = businessDay();
    const events = names.map((title, index) => ({ ...fallGala(), id: `e0000000-0000-4000-8000-00000000091${index}`, title, date: day.date(2) }));
    await seedRecords({ clients: [juniper()], events });
    for (const [index, event] of events.entries())
      await seedTask({ title: `Pack crates ${index + 1}`, type: "production", eventId: event.id, dueAt: day.at("09:00", index % 2 ? 1 : -1).toISOString() });
    await page.setViewportSize(phone);
    const main = page.locator("#main-content");
    for (const path of ["/tasks", "/tasks/all"])
      await expectNoStrayDots(page, path, main.locator(".table-phone-card").filter({ hasText: "Pack crates" }));
    await expectNoStrayDots(page, "/production", main.locator(".production-work > li").filter({ hasText: "Pack crates" }));
  });

  test("no line of facts starts or ends with a dot on Leads and Pipeline, whatever the names' length", async ({ page }) => {
    test.setTimeout(60_000);
    await seedLeads((["pitching", "negotiation"] as const).flatMap((status) => names.map((eventName, index) => (
      lead({ name: `Casey Example ${index + 1}`, eventName, status, assignedSalespersonId: index % 2 ? signedInUser.id : null })))));
    await page.setViewportSize(phone);
    for (const path of ["/leads", "/sales/pipeline"])
      await expectNoStrayDots(page, path, page.locator("#main-content .table-phone-card").filter({ hasText: "Casey Example" }));
  });

  // Every box of every time: its digits fit in it, and nothing covers them.
  async function expectWholeTimes(page: Page, minutes: string[]) {
    const editor = page.locator(".structured-editor");
    for (const label of minutes) await expect(editor.getByRole("combobox", { name: `${label} Minute`, exact: true })).toHaveValue("00");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => editor.locator(".time-input").evaluateAll((times) => times.flatMap((time) => [
        ...[...time.querySelectorAll("input")].filter((input) => input.scrollWidth > input.clientWidth).map((input) => `${input.getAttribute("aria-label")} is cut`),
        ...[...time.querySelectorAll(".time-input__period")].filter((period) => period.getBoundingClientRect().right > document.documentElement.clientWidth)
          .map((period) => `${period.getAttribute("aria-label")} is off the screen`),
      ])), { message: `times at ${width}px` }).toEqual([]);
    }
  }

  test("the proposal editor's times show hour, minutes and AM or PM in full", async ({ page }) => {
    const gala = { ...fallGala(), endTime: "22:00" };
    const version = "a0000000-0000-4000-8000-000000000713";
    await seedRecords({ clients: [juniper()], events: [gala] });
    await browserDb(async (db) => {
      await ensureBaseTemplates(db);
      const template = await defaultPublishedTemplate(db, "proposal");
      const document = structuredDocumentSchema.parse({ templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number });
      await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(gala.id), clientId: juniper().id, title: "Gala proposal" });
      await db.insert(s.proposalVersions).values({ id: version, proposalId, number: 1, status: "ready", completedAt: new Date(), document, templateVersionId: template.id,
        pdf: { key: "proposal/synthetic/phone.pdf", fileName: "Fall gala - Proposal.pdf", contentType: "application/pdf", size: 1000 } });
      await db.update(s.proposals).set({ currentVersionId: version }).where(eq(s.proposals.id, proposalId));
    });
    await page.setViewportSize(phone);
    await page.goto(`/#/proposals/${proposalId}/edit`);
    await expectWholeTimes(page, ["Start Time", "End Time"]);
  });

  test("the BEO editor's times show hour, minutes and AM or PM in full", async ({ page }) => {
    const gala = { ...fallGala(), endTime: "22:00" };
    await seedRecords({ clients: [juniper()], events: [gala] });
    await browserDb(async (db) => {
      await db.insert(s.beos).values({ id: beoId, eventId: gala.id, runOfShowMode: "on", setupStart: "15:00", setupEnd: "17:00" });
      await db.insert(s.eventTimelineEntries).values({ eventId: gala.id, kind: timelineKinds[0], activity: "Guests arrive",
        startsAt: new Date("2026-11-14T23:00:00.000Z"), endsAt: new Date("2026-11-14T23:30:00.000Z") });
    });
    await page.setViewportSize(phone);
    await page.goto(`/#/events/${gala.id}/beo/${beoId}/edit`);
    await openSection(page, "Event Summary");
    await expectWholeTimes(page, ["Start Time", "End Time", "Set Up From", "Set Up to"]);
    await openSection(page, "Schedule");
    await expectWholeTimes(page, ["Time for Timeline Row 1"]);
  });
});

// The lists that give each name a line of its own on a phone: the staffing
// sheet, a recipe's ingredients, and the Dashboard's Upcoming Events and This
// Week. Each Dashboard card is alone on the page.
test.describe("names, times and notes in lists on a phone", () => {
  const longName = "Harborview Autumn Fundraiser Dinner and Silent Auction Night";
  const oneWord = "Harborview".repeat(12);
  const note = "Meet at the side door, sign in with the captain and bring the long linens up. ".repeat(3).slice(0, 200).trim();
  const range = "6:00 PM – 10:00 PM";

  // The text of an element, line by line as it is drawn.
  const linesOf = (element: Locator) => element.evaluate((root) => {
    const lines = new Map<number, string>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      for (let at = 0; at < text.length; at++) {
        const letter = document.createRange();
        letter.setStart(node, at);
        letter.setEnd(node, at + 1);
        const [box] = letter.getClientRects();
        if (box) lines.set(Math.round(box.top), (lines.get(Math.round(box.top)) ?? "") + text[at]);
      }
    }
    return [...lines.values()].map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  });
  const letters = (line: string) => line.replace(/[^\p{L}\p{N}]/gu, "").length;

  // A name is one line, or has at least four letters on each of its lines.
  async function expectReadableNames(names: Locator, count: number) {
    await expect(names).toHaveCount(count);
    for (const name of await names.all()) {
      const lines = await linesOf(name);
      expect(lines.length === 1 || lines.every((line) => letters(line) >= 4), lines.join(" / ")).toBe(true);
    }
  }
  // Nothing drawn in a card is wider than the box it is in. What a finger reaches
  // around a small button isn't drawn, so it ends at the button here.
  async function expectInsideCard(card: Locator) {
    await expect.poll(() => card.evaluate((root) => {
      const { style } = document.documentElement;
      style.setProperty("--tap-fit", "0px");
      const wider = [root, ...root.querySelectorAll<HTMLElement>("*")]
        .filter((element) => element.clientWidth > 1 && !["hidden", "clip"].includes(getComputedStyle(element).overflowX))
        .filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => `${element.tagName.toLowerCase()}.${element.className}`);
      style.removeProperty("--tap-fit");
      return wider;
    }), "wider than their box").toEqual([]);
  }
  async function expectCutWord(name: Locator, word: string) {
    await expect(name).toHaveAttribute("title", word);
    expect(await linesOf(name)).toHaveLength(1);
    const cut = await name.locator(".record-bubble__name").evaluate((element) => ({ style: getComputedStyle(element).textOverflow, hidden: element.scrollWidth > element.clientWidth }));
    expect(cut).toEqual({ style: "ellipsis", hidden: true });
  }

  const expectUnder = (below: Locator, above: Locator) => expect(async () => {
    const top = await box(above);
    expect((await box(below)).y).toBeGreaterThanOrEqual(top.y + top.height - 1);
  }).toPass({ timeout: 5_000 });

  const long = () => ({ ...fallGala(), title: longName });
  const word = () => ({ ...fallGala(), id: "e0000000-0000-4000-8000-0000000009b1", title: oneWord });
  async function seedSoon() {
    const day = businessDay();
    await seedRecords({ clients: [juniper()], events: [long(), word()].map((event) => ({ ...event, date: day.today, startsAt: day.at("18:00", 2).toISOString() })) });
  }
  // The person's Dashboard with one card on it.
  const ownCards = ["approvals", "my-leads", "my-tasks", "all-tasks", "upcoming-events", "working-staff"];
  const onlyCard = (id: string) => browserDb((db) => db.insert(s.dashboardLayouts)
    .values({ userId: signedInUser.id, layout: { columns: [[id]], hidden: ownCards.filter((card) => card !== id) } }));

  test("the staffing sheet: a person on a line of their own, the time whole or broken after its dash, a long note inside the card", async ({ page }) => {
    await seedSoon();
    const day = businessDay();
    const person = { personName: "Maximiliana Montgomery-Fitzgerald or Bartholomew Featherstonehaugh" };
    await browserDb(async (db) => {
      const [shift] = await db.insert(s.eventShifts).values({ eventId: fallGala().id, kind: "event_day", startsAt: day.at("18:00", 2), endsAt: day.at("22:00", 2) }).returning({ id: s.eventShifts.id });
      await db.insert(s.eventStaffSlots).values([
        { shiftId: shift.id, position: "Captain", department: "service", assigneeId: signedInUser.id, timeText: range, note },
        { shiftId: shift.id, position: "Event Production Coordinator", department: "service", ...person, timeText: range, sortOrder: 1 },
      ]);
    });
    await page.setViewportSize(phone);
    await page.goto("/#/staffing/schedule");
    const sheet = page.getByRole("table", { name: "Staffing Sheet" });
    const roles = sheet.locator("li.sheet-view-role");
    await expect(roles).toHaveCount(2);
    await expectReadableNames(sheet.locator(".sheet-event .record-bubble"), 2);
    await expectReadableNames(roles.locator(".sheet-view-person"), 2);
    await expectCutWord(sheet.locator(".sheet-event .record-bubble", { hasText: oneWord }), oneWord);
    for (const role of await roles.all()) {
      const time = role.locator(".sheet-view-time");
      expect([range, "6:00 PM – / 10:00 PM"]).toContain((await linesOf(time)).join(" / "));
      // The name has the line to itself; the time is under it.
      await expectUnder(time, role.locator(".sheet-view-person"));
    }
    await expect(roles.first().locator(".sheet-view-note")).toContainText(note);
    await expectInsideCard(sheet);
    await expectScreenWide(page);
    await page.setViewportSize({ width: 320, height: 700 });
    await expectInsideCard(sheet);
    await expectScreenWide(page);
    // A computer keeps the columns.
    await page.setViewportSize(desktop);
    await expect(sheet.getByRole("columnheader", { name: "Event", exact: true })).toBeVisible();
    await expect.poll(async () => Math.abs((await box(roles.first().locator(".sheet-view-person"))).y - (await box(roles.first().locator(".sheet-view-time"))).y)).toBeLessThan(12);
  });

  test("a recipe's ingredients: the name, then its note, quantity and cost under it", async ({ page }) => {
    const items = ["Free-Range Chicken Breast Fillets with the Skin Left On", "Extra Virgin Olive Oil"].map((name) => consumable(name, { unit: "lb" }));
    await seedInventory({ items });
    const recipe = await browserDb((db) => createRecipe(db, { userId: signedInUser.id, role: "admin" }, recipeInputSchema.parse({
      name: "Synthetic Tuscan Chicken", category: "Mains", steps: ["Roast."], yield: { servings: 10, portionSize: "6 oz" },
      lines: items.map((item, index) => ({ itemId: item.id, quantity: 2, unit: "lb", prepNote: index ? "" : note })),
    })));
    await page.setViewportSize(phone);
    await page.goto(`/#/recipes/${recipe.id}`);
    const card = page.locator('[data-block-id="ingredients"]');
    await expectReadableNames(card.locator('td[data-line="name"] .record-bubble'), 2);
    const chicken = card.getByRole("row").filter({ hasText: "Free-Range" });
    const [name, quantity] = [chicken.locator('td[data-line="name"]'), chicken.getByText("2 lb", { exact: true })];
    await expectUnder(quantity, name);
    await expect(name.getByText(note)).toBeVisible();
    await expectUnder(chicken.getByText("No Cost", { exact: true }), name);
    await expectInsideCard(card);
    await expectScreenWide(page);
    await page.setViewportSize({ width: 320, height: 700 });
    await expectInsideCard(card);
    await expectScreenWide(page);
    // A computer has the quantity before the name.
    await page.setViewportSize(desktop);
    await expect(async () => {
      const [amount, item] = [await box(quantity), await box(name)];
      expect(amount.x + amount.width).toBeLessThanOrEqual(item.x);
      expect(Math.abs(amount.y - item.y)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5_000 });
  });

  for (const [title, id, names] of [
    ["Upcoming Events", "upcoming-events", ".dashboard-card--events td[data-line='name']"],
    ["This Week", "calendar.page/this-week", ".calendar-week-table td[data-line='name']"],
  ] as const) {
    test(`the Dashboard's ${title}: each event's name, then its date and the rest under it`, async ({ page }) => {
      await seedSoon();
      await onlyCard(id);
      await page.setViewportSize(phone);
      await page.goto("/#/");
      const card = page.locator(`[data-block-id="${id}"]`);
      await expectReadableNames(card.locator(names), 2);
      await expectCutWord(card.locator(".record-bubble", { hasText: oneWord }), oneWord);
      const row = card.getByRole("row", { name: new RegExp(longName) });
      for (const cell of await row.locator("td:not([data-line])").all()) await expectUnder(cell, row.locator('td[data-line="name"]'));
      await expectInsideCard(card);
      await expectScreenWide(page);
      await page.setViewportSize({ width: 320, height: 700 });
      await expectInsideCard(card);
      await expectScreenWide(page);
      await page.setViewportSize(desktop);
      await expect(card.getByRole("columnheader", { name: "Guests" })).toBeVisible();
    });
  }
});

test.describe("the longest pages on a phone", () => {
  // As a person first sees them, before folding or opening anything.
  test.use({ openCards: false });

  const records = { proposal: "c3000000-0000-4000-8000-0000000009c1", version: "f0000000-0000-4000-8000-0000000009c1", beo: "b0000000-0000-4000-8000-0000000009c1" };
  const beoEditor = `/#/events/${fallGala().id}/beo/${records.beo}/edit`;
  const proposalEditor = `/#/proposals/${records.proposal}/edit`;
  const allTasks = (page: Page) => page.getByRole("region", { name: "All Tasks" });
  const editorSection = (page: Page, name: string) => page.locator(".doc-card-fold").getByRole("button", { name, exact: true });

  // A week with eight events and 21 tasks, nine of them the signed-in person's.
  // Gives the last task due later that is someone else's.
  async function seedBusyWeek() {
    const day = businessDay();
    await seedRecords({
      clients: [juniper()],
      events: Array.from({ length: 8 }, (_, n) => ({ ...fallGala(), id: `e0000000-0000-4000-8000-0000000009c${n}`, title: `Harbor gathering ${n + 1}`, date: day.date(n) })),
    });
    const helper = seedUsers.find((user) => user.role === "kitchen_lead")!.id;
    let last = "";
    for (const [person, managers, counts] of [[signedInUser.id, [signedInUser.id], [2, 2, 5]], [helper, [], [2, 2, 8]]] as const)
      for (const [group, days] of [-2, 0, 4].entries())
        for (let n = 1; n <= counts[group]; n++)
          last = await seedTask({ title: `${["Late", "Today", "Later"][group]} errand ${n} ${managers.length ? "of mine" : "of theirs"}`, assigneeIds: [person], managerIds: [...managers], ...dueOf(day.date(days)) });
    return last;
  }

  // One event's proposal and BEO, with long lists in both.
  async function seedEditors() {
    await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), endTime: "22:00" }] });
    await browserDb(async (db) => {
      await ensureBaseTemplates(db);
      const template = await defaultPublishedTemplate(db, "proposal");
      const document = structuredDocumentSchema.parse({
        templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number,
        catering: {
          perGuestCents: 4_500, customItems: [],
          menuItems: Array.from({ length: 24 }, (_, n) => ({ id: `menu-${n}`, recipeId: null, name: `Harbor dish ${n + 1}`, group: ["Appetizers", "Entrées", "Desserts"][n % 3] })),
        },
        staffing: Array.from({ length: 10 }, (_, n) => ({ id: `staff-${n}`, position: `Harbor station ${n + 1}`, hourlyRateCents: 3_000, hours: 5, count: 2 })),
      });
      await db.insert(s.proposals).values({ id: records.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
      await db.insert(s.proposalVersions).values({
        id: records.version, proposalId: records.proposal, number: 1, status: "ready", completedAt: new Date(), document, templateVersionId: template.id,
        pdf: { key: "proposal/synthetic/long.pdf", fileName: "Fall gala - Proposal.pdf", contentType: "application/pdf", size: 1000 },
      });
      await db.update(s.proposals).set({ currentVersionId: records.version }).where(eq(s.proposals.id, records.proposal));
      await db.insert(s.beos).values({ id: records.beo, eventId: fallGala().id, runOfShowMode: "on" });
      await db.insert(s.beoRunOfShow).values(Array.from({ length: 12 }, (_, n) => ({ beoId: records.beo, eventId: fallGala().id, time: `${10 + n}:00`, cue: `Harbor cue ${n + 1}`, owner: "Casey", sortOrder: n })));
      await db.insert(s.beoChecklistItems).values(Array.from({ length: 20 }, (_, n) => ({ beoId: records.beo, eventId: fallGala().id, section: "Load-out", label: `Harbor step ${n + 1}`, sortOrder: n })));
    });
  }

  const nothing = async () => undefined;
  // What a page's part takes to be in view: a card out of view is opened first.
  for (const { name, path, seed, reach = nothing, shown, as = "admin" as const } of [
    { name: "the Tasks page", path: "/#/tasks", seed: seedBusyWeek, shown: (page: Page) => allTasks(page).getByRole("button", { name: "Overdue 4" }) },
    { name: "the Dashboard", path: "/#/", seed: seedBusyWeek, reach: (page: Page) => openCard(page, "all-tasks"), shown: (page: Page) => page.locator(".dashboard-card--all-tasks").getByRole("link", { name: "View All 12" }) },
    { name: "the BEO editor", path: beoEditor, seed: seedEditors, shown: (page: Page) => editorSection(page, "Run of the Show") },
    { name: "the proposal editor", path: proposalEditor, seed: seedEditors, shown: (page: Page) => editorSection(page, "CATERING QUOTE") },
    { name: "the Navigation settings", path: "/#/developer/navigation", as: "software_engineer" as const, seed: nothing, shown: (page: Page) => page.getByRole("list", { name: "Sidebar Headings" }).getByRole("button", { name: /\d+ pages?$/ }).first() },
  ]) {
    test.describe(() => {
      test.use({ signInAs: as });

      test(`${name} opens under 4,000 pixels tall, each fold a finger tall`, async ({ page }) => {
        await seed();
        await page.setViewportSize(phone);
        await page.goto(path);
        await reach(page);
        await expect(shown(page)).toBeVisible();
        await pageLoaded(page);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(4_000);
        for (const fold of await page.locator(".fold-group__toggle").all()) expect((await boxOf(fold)).height).toBeGreaterThanOrEqual(44);
        await expectScreenWide(page);
      });
    });
  }

  test("a group of tasks, an editor's section and a sidebar heading that were opened are open after a reload", async ({ page, browser }) => {
    await seedEditors();
    await seedTask({ title: "Fold napkins", ...dueOf(businessDay().date(3)) });
    await page.setViewportSize(phone);
    await page.goto("/#/tasks");
    const upcoming = allTasks(page).getByRole("button", { name: "Upcoming 1" });
    await expect(upcoming).toHaveAttribute("aria-expanded", "false");
    await upcoming.click();
    await expect(allTasks(page).locator(".table-phone-card").filter({ hasText: "Fold napkins" })).toBeVisible();
    await page.reload();
    await expect(upcoming).toHaveAttribute("aria-expanded", "true");
    await expect(allTasks(page).locator(".table-phone-card").filter({ hasText: "Fold napkins" })).toBeVisible();

    await page.goto(beoEditor);
    await openSection(page, "Run of the Show");
    await expect(page.getByText("Harbor cue 1", { exact: true })).toBeVisible();
    await page.reload();
    await expect(editorSection(page, "Run of the Show")).toHaveAttribute("aria-expanded", "true");
    await expect(editorSection(page, "Event Summary")).toHaveAttribute("aria-expanded", "false");

    const engineer = await openAs(browser, "software_engineer");
    await engineer.setViewportSize(phone);
    await engineer.goto("/#/developer/navigation");
    const heading = engineer.getByRole("list", { name: "Sidebar Headings" }).getByRole("button", { name: /\d+ pages?$/ }).nth(1);
    await heading.click();
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await engineer.reload();
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    await engineer.context().close();
  });

  for (const { name, path, chip, own, other, saves } of [
    { name: "the BEO editor", path: beoEditor, chip: "Summary", own: "Event Summary", other: "Run of the Show", saves: `**/api/events/${fallGala().id}` },
    { name: "the proposal editor", path: proposalEditor, chip: "Details", own: "Event details", other: "CATERING QUOTE", saves: `**/api/leads/${leadIdOf(fallGala().id)}` },
  ]) {
    test(`${name}: a save error opens the folded section it comes from, beside the one that was opened`, async ({ page }) => {
      await seedEditors();
      // The refusal waits until the other section is open: its message moves the
      // page, and a press it comes in the middle of would miss the section.
      let refuse = () => {};
      const pressed = new Promise<void>((resolve) => { refuse = resolve; });
      await page.route(saves, async (route) => {
        if (route.request().method() === "GET") return route.fallback();
        await pressed;
        return route.fulfill({ status: 400, json: { error: { code: "INVALID_REQUEST", message: "Synthetic: this count can't be saved.", requestId: randomUUID() } } });
      });
      await page.setViewportSize(phone);
      await page.goto(path);
      await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: chip, exact: true }).click();
      const guests = page.getByRole("region", { name: own, exact: true }).getByLabel("# of Guests");
      await expect(guests).toBeEnabled();
      await guests.fill("75");
      // Opening another section leaves the field, which saves it, and folds its section.
      await openSection(page, other);
      await expect(editorSection(page, other)).toHaveAttribute("aria-expanded", "true");
      await expect(editorSection(page, own)).toHaveAttribute("aria-expanded", "false");
      refuse();
      await expect(page.getByText("Synthetic: this count can't be saved.")).toBeVisible();
      await expect(guests).toBeVisible();
      await expect(editorSection(page, own)).toHaveAttribute("aria-expanded", "true");
      await expect(editorSection(page, other)).toHaveAttribute("aria-expanded", "true");
    });
  }

  test("a link to a task opens the folded group it is in, brings the task into view and focuses it", async ({ page }) => {
    const id = await seedBusyWeek();
    await page.setViewportSize(phone);
    await page.goto(`/#/tasks?task=${id}`);
    const task = allTasks(page).locator(".table-phone-card").filter({ hasText: "Later errand 8 of theirs" });
    await expect(task).toBeInViewport();
    await expect(task).toBeFocused();
    // The person's own choice for the group stays: folded without the link.
    await page.goto("/#/tasks");
    await expect(allTasks(page).getByRole("button", { name: "Upcoming 13" })).toHaveAttribute("aria-expanded", "false");
  });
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
  // The two columns, in the line of the page that holds the card `first`. A
  // column with one card is that card.
  const columnsOf = (page: Page, key: string, first: string) => page.locator(`.page-grid[data-page-layout="${key}"] > .grid-line`)
    .filter({ has: page.locator(`[data-block-id="${first}"]`) }).locator("> :is(.grid-stack, [data-block-id])");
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
      await pageLoaded(page);
      const columns = await columnsOf(page, key, first).evaluateAll((all) => (all as HTMLElement[]).map((column) => (column.dataset.blockId ? [column.dataset.blockId]
        : [...column.querySelectorAll<HTMLElement>(":scope > .grid-subrow > [data-block-id]")].map((card) => card.dataset.blockId!))));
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
      const columns = columnsOf(page, key, first);
      await expect(columns).toHaveCount(2);
      await pageLoaded(page);
      const [wide, side] = [await box(columns.first()), await box(columns.last())];
      expect(side.x).toBeGreaterThanOrEqual(wide.x + wide.width);
      expect(Math.abs(side.y - wide.y)).toBeLessThanOrEqual(1);
      // Two thirds and one third.
      expect(Math.abs(wide.width - 2 * side.width)).toBeLessThanOrEqual(2);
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

// What a finger presses is at least 44px, or 24px with 8px to the next where
// two sit too close for that (tap-targets.ts measures it on the page).
test.describe("what a finger presses on a phone", () => {
  const allTasks = ".dashboard-card--all-tasks";

  // A day's work that fills the pages: an event with tasks late, today and
  // waiting for approval, leads, items and a recipe.
  async function seedWork() {
    const day = businessDay();
    const helper = seedUsers.find((user) => user.role === "kitchen_lead")!.id;
    const event = { ...fallGala(), date: day.date(2), startsAt: day.at("18:00", 2).toISOString() };
    const items = ["Free-Range Chicken Breast Fillets with the Skin Left On", "Extra Virgin Olive Oil"].map((name) => consumable(name, { unit: "lb" }));
    await seedRecords({ clients: [juniper()], events: [event] });
    await seedTask({ title: "Call the florist about the arch and the table garlands", type: "production", eventId: event.id, dueAt: day.at("09:00", -1).toISOString() });
    await seedTask({ title: "Confirm headcount", type: "production", eventId: event.id, assigneeIds: [signedInUser.id], ...dueOf(day.today) });
    await seedTask({ title: "Print menus", eventId: event.id, assigneeIds: [helper], ...dueOf(day.today) });
    await seedTask({ title: "Fold napkins", ...dueOf(day.today) });
    await seedTask({ title: "Count the forks", eventId: event.id, assigneeIds: [helper], needsApproval: true, status: "awaiting_approval", ...dueOf(day.today) });
    const receivedAt = day.at("09:00", -1).toISOString();
    await seedLeads([
      lead({ name: "Casey Example", eventName: "Harbor gala", status: "pitching", assignedSalespersonId: signedInUser.id, receivedAt }),
      lead({ name: "Robin Example", eventName: "Spring lunch", source: "Thumbtack", receivedAt }),
    ]);
    await seedInventory({ items: [chairs(), ...items] });
    const recipe = await browserDb((db) => createRecipe(db, { userId: signedInUser.id, role: "admin" }, recipeInputSchema.parse({
      name: "Synthetic Tuscan Chicken", category: "Mains", steps: ["Roast."], yield: { servings: 10, portionSize: "6 oz" },
      lines: items.map((item, index) => ({ itemId: item.id, quantity: 2, unit: "lb", prepNote: index ? "" : "Trim first" })),
    })));
    return { event: event.id, recipe: recipe.id };
  }

  const expectFingerSize = (page: Page, within = "body") =>
    expect.poll(() => page.evaluate(smallTargets, within), { message: "too small for a finger, or too close to the next", timeout: 15_000 }).toEqual([]);

  // A finger reaches only the open card of a carousel, so the others are opened
  // and measured one by one.
  async function expectClosedCardsFingerSize(page: Page) {
    const open = await cardsOpen(page);
    const cards = await page.locator("section[data-card-carousel] [data-carousel-card]").evaluateAll((all) => all.map((card) => card.dataset.carouselCard!));
    for (const id of cards.filter((card) => !open.includes(card))) {
      await openCard(page, id);
      await expectFingerSize(page, `[data-carousel-card="${id}"]`);
    }
  }

  // `shown` may be in a card that is closed, where nothing is found by role.
  for (const { name, path, swipes, shown } of [
    { name: "Settings", path: () => "/settings", swipes: false, shown: (page: Page) => page.locator('[data-block-id="general"]') },
    { name: "Settings, Profile", path: () => "/settings?tab=profile", swipes: true, shown: (page: Page) => page.locator('[data-block-id="staff-facts"]') },
    { name: "Settings, My Templates", path: () => "/settings?tab=templates", swipes: false, shown: (page: Page) => page.getByRole("button", { name: "Make My Copy of Proposal sent" }) },
    { name: "the Dashboard", path: () => "/", swipes: true, shown: (page: Page) => page.locator(allTasks).locator("a", { hasText: "Print menus" }) },
    { name: "Production", path: () => "/production", swipes: false, shown: (page: Page) => page.locator(".production-work > li").filter({ hasText: "Confirm headcount" }) },
    { name: "the Lead Dashboard", path: () => "/leads/dashboard", swipes: true, shown: (page: Page) => cardInCarousel(page, "by-source").locator("td", { hasText: "Thumbtack" }) },
    { name: "Tasks", path: () => "/tasks", swipes: true, shown: (page: Page) => cardInCarousel(page, "needs-approval").getByLabel("Approve Count the forks") },
    { name: "Inventory", path: () => "/inventory", swipes: false, shown: (page: Page) => page.locator(".table-phone-card").first() },
    { name: "an event", path: ({ event }: { event: string }) => `/events/${event}`, swipes: true, shown: glance },
    { name: "a recipe", path: ({ recipe }: { recipe: string }) => `/recipes/${recipe}`, swipes: true, shown: (page: Page) => page.locator('[data-block-id="ingredients"]').getByRole("row", { name: /Olive Oil/ }) },
  ]) {
    test(`${name}: everything to press is a finger's size`, async ({ page }) => {
      test.setTimeout(90_000);
      const records = await seedWork();
      await page.setViewportSize(phone);
      await page.goto(`/#${path(records)}`);
      await expect(shown(page)).toBeVisible();
      await pageLoaded(page);
      await expectFingerSize(page);
      await expectScreenWide(page);
      expect((await cardsOpen(page)).length > 0).toBe(swipes);
      await expectClosedCardsFingerSize(page);
    });
  }

  test("a button of 20px is named", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto("/#/settings");
    await expect(page.locator('[data-block-id="general"]')).toBeVisible();
    await pageLoaded(page);
    await page.locator("#main-content").evaluate((main) => {
      const button = document.createElement("button");
      button.setAttribute("aria-label", "Synthetic");
      button.style.cssText = "display: block; width: 20px; height: 20px; min-height: 0; margin: 60px; padding: 0; border: 0";
      main.prepend(button);
    });
    await expect.poll(() => page.evaluate(smallTargets, "body")).toContain('button "Synthetic" is 20×20');
  });

  test("the lines of the slide-in menu and of an open list are a finger's size", async ({ page }) => {
    await seedWork();
    await page.setViewportSize(phone);
    await page.goto("/#/");
    await openCard(page, "all-tasks");
    await page.locator(allTasks).getByRole("combobox", { name: "Filter All Tasks By Role" }).click();
    await expect(page.locator(".fb-select-list").getByRole("option").first()).toBeVisible();
    await expectFingerSize(page, ".fb-select-list");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Open Navigation" }).click();
    await expect(page.locator(".sidebar.mobile-open").getByRole("link", { name: "Kitchen", exact: true })).toBeVisible();
    await expectFingerSize(page, ".sidebar");
  });

  test("a row of a list is no taller than the targets in it need", async ({ page }) => {
    await seedWork();
    await page.setViewportSize(phone);
    // The task's name over its event's, inside the card's own space.
    await page.goto("/#/tasks");
    await openCard(page, "all-tasks");
    const card = page.getByRole("region", { name: "All Tasks" }).locator(".table-phone-card").filter({ hasText: "Print menus" });
    await expect(card).toBeVisible();
    await pageLoaded(page);
    expect((await box(card)).height).toBeLessThanOrEqual(2 * 44 + 26);
    // The same two and the date's line.
    await page.goto("/#/");
    await openCard(page, "all-tasks");
    const row = page.locator(`${allTasks} .dashboard-task-list > li`).filter({ hasText: "Print menus" });
    await expect(row).toBeVisible();
    await pageLoaded(page);
    expect((await box(row)).height).toBeLessThanOrEqual(2 * 44 + 20);
    // A row with nothing to press stays as tall as its words.
    await page.goto("/#/leads/dashboard");
    await openCard(page, "by-source");
    const source = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "Thumbtack", exact: true }) });
    await expect(source).toBeVisible();
    await pageLoaded(page);
    expect((await box(source)).height).toBeLessThan(45);
  });

  test("a wide screen has nothing unseen around its buttons, and a phone draws them the same size", async ({ page }) => {
    await seedWork();
    await page.setViewportSize(desktop);
    await page.goto("/#/");
    const customize = page.getByRole("button", { name: "Customize", exact: true });
    const check = page.getByRole("checkbox", { name: "Complete Print menus" });
    await expect(check).toBeVisible();
    await pageLoaded(page);
    const drawn = async () => [await box(customize), await box(check)].map(({ width, height }) => [Math.round(width), Math.round(height)]);
    const wide = await drawn();
    expect(wide).toEqual([[expect.any(Number), 38], [16, 16]]);
    // How many have something unseen around them that takes a touch.
    const grown = () => page.locator(".btn, .record-bubble, .round-check").evaluateAll((all) =>
      all.filter((element) => getComputedStyle(element, "::after").content !== "none").length);
    expect(await grown()).toBe(0);
    await page.setViewportSize(phone);
    await openCard(page, "all-tasks");
    await expect.poll(grown).toBeGreaterThan(0);
    await expect.poll(drawn).toEqual(wide);
  });
});
