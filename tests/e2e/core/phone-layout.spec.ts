import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { boxOf } from "../box";
import { test, expect, signedInUser } from "../auth-fixture";
import { browserDb, seedLeads, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper, lead } from "../fixtures";
import { startEditing } from "../live-edit";
import { pageLoaded } from "../loading";
import { expectNoCrowding } from "../no-crowding";
import { expectHiddenHeading, expectLastColumnInside, expectScreenWide } from "../screen-wide";
import { businessDay } from "../business-day";
import * as s from "../../../worker/db/schema";
import { baseInvoiceContent } from "../../../shared/document-template";
import { timelineKinds } from "../../../shared/event-timeline";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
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
  // what the browser draws at its place; one cut off at a line's start isn't.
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
      parent.scrollIntoView({ block: "center", behavior: "instant" });
      const dot = part(node, index, index + 1).getBoundingClientRect();
      const middle = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
      const hit = document.elementFromPoint(middle.x, middle.y);
      if (!dot.width || !hit || !parent.contains(hit)) continue;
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
    await expectWholeTimes(page, ["Start Time", "End Time", "Set Up From", "Set Up to", "Time for Timeline Row 1"]);
  });
});
