import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { browserDb, seedLeads, seedRecords, leadIdOf } from "../database";
import { openLeadPage } from "../event-page";
import { invoices, proposals, uiLayout } from "../../../worker/db/schema";
import { emptyLayout } from "../../../shared/layout";
import { baseInvoiceContent } from "../../../shared/document-template";
import { fallGala, juniper, lead } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";
import { editRecord } from "../record-page";
import { eventBasics } from "../event-page";
import { cancelEditing, inspectorTab, saveAndExit, select, startEditing } from "../live-edit";
import { builtin, namedBlock, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";
import { reportBlocks, reportElements, reportTables, saveCodeLayout, sweepScreens } from "./default-styling-helpers";

// Default styling on the real Worker and
// database: one default look across every page grid.

const desktop = { width: 1280, height: 800 };
// The swept pages whose cards sit in a single row: their cards don't fold.
const singleRowScreens = ["/leads", "/proposals", "/sales/time-tracking", "/staff", "/staffing/my-schedule", "/staffing/schedule"];

async function blockAndCard(_page: Page, block: ReturnType<Page["locator"]>, card: ReturnType<Page["locator"]>) {
  const [outer, inner] = [await block.boundingBox(), await card.boundingBox()];
  return { block: outer!, card: inner! };
}

// The Data table look.
const tableLook = { headerFill: "rgb(242, 247, 243)", headerPx: "11px", cellPx: "12px", divider: "1px solid rgb(238, 242, 236)" };

test.describe("every routed page (sweep)", () => {
  // Developer's tabs too.
  test.use({ signInAs: "software_engineer" });

  test("organizers fill their cells, every organizer folds except on a single-row page, every table has one look, every element kind one look and no card's content is wider than the card", async ({ page }) => {
    test.setTimeout(5 * 60_000);
    // One page that never settles fails its own step within a minute, naming
    // the page, instead of using up the whole sweep's (and the shard's) time.
    page.setDefaultTimeout(60_000);
    page.setDefaultNavigationTimeout(60_000);
    await page.setViewportSize(desktop);
    const record = lead({ name: "Sweep lead" });
    await seedLeads([record]);
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    // Every look seen per element kind (and its shared variant).
    const looks = new Map<string, Map<string, string>>();
    for (const path of [...sweepScreens, `/leads/${record.id}`, `/clients/${juniper().id}`, `/events/${fallGala().id}`]) await test.step(path, async () => {
      await saveCodeLayout(page, path);
      for (const element of await reportElements(page)) {
        const seen = looks.get(element.kind) ?? new Map<string, string>();
        if (!seen.has(element.look)) seen.set(element.look, `${path} ${element.where}`);
        looks.set(element.kind, seen);
      }
      for (const block of await reportBlocks(page)) {
        expect.soft(block.shortBy, `${path} ${block.id}: its card stops short of the cell`).toBeLessThanOrEqual(1);
        // At a glance is the page's facts, not a card, and never folds; nor
        // does a card on a single-row page, until an Admin lets it, nor
        // Settings' General card, whose title (what folds a card) doesn't show,
        // nor a Photos card, which closes to one row of its own.
        expect.soft(block.folds, `${path} ${block.id}: fold control`).toBe(block.id !== "at-a-glance" && !(path.startsWith("/inventory") && block.id === "photos") && !singleRowScreens.includes(path) && !(path === "/settings" && block.id === "general"));
        expect.soft(block.overflow, `${path} ${block.id}: content past the card's right edge`).toEqual([]);
      }
      for (const table of await reportTables(page)) {
        // What a table doesn't have (no header, no rows yet) isn't compared.
        expect.soft(table.headerFill || tableLook.headerFill, `${path} ${table.table}: header fill`).toBe(tableLook.headerFill);
        expect.soft(table.headerPx || tableLook.headerPx, `${path} ${table.table}: header text`).toBe(tableLook.headerPx);
        expect.soft(table.cellPx || tableLook.cellPx, `${path} ${table.table}: cell text`).toBe(tableLook.cellPx);
        expect.soft(table.divider || tableLook.divider, `${path} ${table.table}: row divider`).toBe(tableLook.divider);
      }
    });
    for (const [kind, seen] of looks)
      expect.soft([...seen].map(([look, where]) => `${look} (first at ${where})`), `${kind}: more than one look`).toHaveLength(1);
    // The status bubble has its dot.
    for (const look of looks.get("status:bubble")?.keys() ?? []) expect.soft(look).toContain("dot=true");
  });
});

test.describe("organizers fill their row", () => {
  test("on Tasks each card is as tall as its row, with the editor closed and open", async ({ page }) => {
    await page.setViewportSize(desktop);
    await saveCodeLayout(page, "/tasks");
    const blocks = page.locator('.page-grid[data-page-layout="tasks.dashboard"] .page-grid-block');
    await expect(blocks.first()).toBeVisible();
    for (const block of await blocks.all()) {
      const sizes = await blockAndCard(page, block, block.locator("section.panel").first());
      expect(Math.abs(sizes.card.height - sizes.block.height), await block.getAttribute("data-block-id") ?? "").toBeLessThanOrEqual(1);
    }
    await startEditing(page);
    const frames = page.locator('[data-grid-key="page:tasks.dashboard"][data-block-id] .layout-block-body');
    await expect(frames.first()).toBeVisible();
    for (const body of await frames.all()) {
      // The editor's block body keeps a few px of padding around the card.
      const padding = await body.evaluate((element) => parseFloat(getComputedStyle(element).paddingTop) + parseFloat(getComputedStyle(element).paddingBottom));
      const sizes = await blockAndCard(page, body, body.locator("section.panel").first());
      expect(Math.abs(sizes.card.height - (sizes.block.height - padding))).toBeLessThanOrEqual(1);
    }
    await expectNoCrowding(page.locator('[data-grid-key="page:tasks.dashboard"][data-block-id]').first());
  });

  test("an empty table in a 450 px row is 450 px tall with its message centered", async ({ page }) => {
    await page.setViewportSize(desktop);
    await page.goto("/#/sales/network?view=venues");
    await expect(page.getByRole("heading", { name: "Venues" }).first()).toBeVisible();
    // 50% of the 900 px reference screen: a 450 px row (room for the filter
    // row, the table's header bar and the empty message).
    expect((await putLayout(page, "venues.list", rowsDoc([row([10000], 5000)], [builtin("list", 0, 0)]))).status).toBe(200);
    await page.reload();
    const block = viewBlock(page, "venues.list", "list");
    const empty = block.locator(".empty-state");
    await expect(empty).toBeVisible();
    const card = block.locator(".table-card");
    const [box, cardBox, emptyBox, icon, text] = await Promise.all([
      block.boundingBox(), card.boundingBox(), empty.boundingBox(), empty.locator(".empty-state__icon").boundingBox(), empty.locator(".empty-state__text").boundingBox(),
    ]);
    expect(Math.round(box!.height)).toBe(450);
    // The table's card reaches the bottom of the cell (the pager inside it at
    // its foot), and the message sits in the middle of the space it has.
    expect(Math.abs(cardBox!.y + cardBox!.height - (box!.y + box!.height))).toBeLessThanOrEqual(1);
    const above = icon!.y - emptyBox!.y;
    const below = emptyBox!.y + emptyBox!.height - (text!.y + text!.height);
    expect(Math.abs(above - below)).toBeLessThanOrEqual(2);
  });
});

test.describe("every organizer folds", () => {
  test.use({ openCards: false });

  test("a fold is kept across a reload, for that person only", async ({ page, browser }) => {
    await page.setViewportSize(desktop);
    // A table under its filter row (the organizer folds as a whole) and a
    // card that folds itself (a Section).
    await saveCodeLayout(page, "/sales/network?view=venues");
    await page.getByRole("button", { name: "Fold List" }).click();
    const block = viewBlock(page, "venues.list", "list");
    await expect(block).toHaveAttribute("data-folded", "true");
    // Folded: its title and a one-line summary.
    await expect(block.locator(".organizer-fold__title")).toHaveText("List");
    await expect(block.locator(".organizer-fold__summary")).toBeVisible();
    await saveCodeLayout(page, "/tasks");
    await page.getByRole("button", { name: "Fold My Tasks" }).click();
    for (const [path, name] of [["/sales/network?view=venues", "List"], ["/tasks", "My Tasks"]] as const) {
      await page.goto(`/#${path}`);
      await expect(page.getByRole("button", { name: `Unfold ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
    // Another person sees both open.
    const other = seedUsers.find((user) => user.role === "admin" && user.id !== seedUsers[0].id) ?? seedUsers[0];
    const context = await browser.newContext();
    const second = await context.newPage();
    await mockBrowserAuth(second, { userId: other.id });
    for (const [path, name] of [["/sales/network?view=venues", "List"], ["/tasks", "My Tasks"]] as const) {
      await second.goto(`/#${path}`);
      await expect(second.getByRole("button", { name: `Fold ${name}` })).toHaveAttribute("aria-expanded", "true");
    }
    await context.close();
  });

  test("an organizer the Admin set to start folded starts folded for someone who never touched it", async ({ page }) => {
    await page.setViewportSize(desktop);
    for (const [path, key, name] of [["/sales/network?view=venues", "venues.list", "List"], ["/tasks", "tasks.dashboard", "Managing"]] as const) {
      await saveCodeLayout(page, path);
      await startEditing(page);
      await select(page, namedBlock(page, key, name), name);
      const layout = await inspectorTab(page, "Layout");
      await layout.getByRole("group", { name: "Starts" }).getByRole("button", { name: "Collapsed", exact: true }).click();
      await saveAndExit(page);
      await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("flowbase.card-fold.")).forEach((k) => localStorage.removeItem(k)));
      await page.reload();
      await expect(page.getByRole("button", { name: `Unfold ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
  });

  test("the fold arrow doesn't crowd a card's head, with the editor open at 1280×800", async ({ page }) => {
    await page.setViewportSize(desktop);
    await saveCodeLayout(page, "/sales/network?view=venues");
    await expectNoCrowding(viewBlock(page, "venues.list", "list"));
    await startEditing(page);
    await expect(page.locator('[data-grid-key="page:venues.list"][data-block-id="list"] .section-fold')).toBeVisible();
    await expectNoCrowding(page.locator('[data-grid-key="page:venues.list"][data-block-id="list"] .layout-block-body'));
  });
});

test.describe("one table look", () => {
  test("the Sales tracker renders through DataTable, with sorting and the pager", async ({ page }) => {
    await page.setViewportSize(desktop);
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await browserDb(async (db) => {
      await db.insert(proposals).values({ id: "f0000000-0000-4000-8000-000000000001", leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal" });
    });
    await page.goto("/#/sales/analytics");
    const card = page.locator(".table-card").filter({ has: page.getByRole("columnheader", { name: "Client / Record" }) });
    await expect(card.getByText("Gala proposal")).toBeVisible();
    await expect(card.locator(".pagination")).toBeVisible();
    // Sorting: Type, ascending then descending.
    const types = () => card.locator("tbody tr td:first-child").allInnerTexts();
    const type = card.getByRole("columnheader", { name: "Type", exact: true }).getByRole("button");
    await type.click();
    const ascending = await types();
    expect(ascending).toEqual([...ascending].sort());
    await type.click();
    expect(await types()).toEqual([...ascending].sort().reverse());
  });

  test("Invoices render through DataTable, with sorting and the pager, uncrowded with the editor open", async ({ page }) => {
    await page.setViewportSize(desktop);
    const second = { ...fallGala(), id: "e0000000-0000-4000-8000-000000000002", title: "Winter gala", status: "finished" as const };
    await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }, second] });
    await browserDb(async (db) => {
      for (const [n, total, eventId] of [["INV-1114", 100000, fallGala().id], ["INV-1115", 50000, second.id]] as const)
        await db.insert(invoices).values({
          id: `e5400000-0000-4000-8000-00000000000${n.endsWith("4") ? 1 : 2}`, eventId, number: n, amountTotal: total, balanceDue: total, method: "zelle",
          documentId: `e5400000-0000-4000-8000-00000000000${n.endsWith("4") ? 1 : 2}`,
          content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: total }], adjustments: [], paymentText: "Pay Example Catering" },
          template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
          eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com",
        });
    });
    await page.goto("/#/sales/invoices");
    const card = page.locator(".table-card");
    await expect(card.getByRole("row").filter({ hasText: "INV-1114" })).toContainText("$1,000.00");
    await expect(card.locator(".pagination")).toBeVisible();
    // A number column sorts high to low first.
    await card.getByRole("columnheader", { name: "Total" }).getByRole("button").click();
    await expect(card.locator("tbody tr").first()).toContainText("INV-1114");
    await card.getByRole("columnheader", { name: "Total" }).getByRole("button").click();
    await expect(card.locator("tbody tr").first()).toContainText("INV-1115");
    await startEditing(page);
    await expect(page.getByRole("columnheader", { name: "Number" })).toBeVisible();
    // The table scrolls sideways inside its card; its controls aren't crowded.
    await expectNoCrowding(page.locator('.filter-row[data-filter-row="invoices.table"]'));
    await expectNoCrowding(page.locator(".table-card .pagination"));
    await page.locator(".invoice-actions").first().scrollIntoViewIfNeeded();
    await expectNoCrowding(page.locator(".invoice-actions").first());
  });

  test("the permission grid keeps its sticky first column and its checkboxes", async ({ browser }) => {
    const page = await openAs(browser, "software_engineer");
    await page.setViewportSize(desktop);
    await page.goto("/#/developer/roles");
    const grid = page.getByRole("table", { name: "Area Permissions By Role" });
    await expect(grid).toBeVisible();
    expect(await grid.locator("tbody tr").first().locator(":is(th, td)").first().evaluate((cell) => getComputedStyle(cell).position)).toBe("sticky");
    await expect(grid.locator("thead th").first()).toHaveCSS("background-color", tableLook.headerFill);
    await expect(grid.locator("thead th").first()).toHaveCSS("font-size", tableLook.headerPx);
    await page.context().close();
  });
});

test.describe("one look per element", () => {
  test("an event's status is the same bubble in its header, At a glance, the Events table and the calendar's legend, uncrowded with the editor open", async ({ page }) => {
    await page.setViewportSize(desktop);
    const event = { ...fallGala(), status: "pending" as const };
    await seedRecords({ clients: [juniper()], events: [event] });
    // The event page's At a glance shows Status (not a default tile).
    await browserDb((db) => db.insert(uiLayout).values({ pageKey: "events.detail", layout: { ...emptyLayout(), glance: ["status", "date"] } }));
    // The bubble's shape (corners, text, the dot).
    const bubbleShape = (locator: ReturnType<Page["locator"]>) =>
      locator.evaluate((element) => {
        const style = getComputedStyle(element);
        const dot = getComputedStyle(element, "::before");
        return [style.borderRadius, style.fontSize, style.fontWeight, style.paddingLeft, dot.content !== "none" && dot.width].join(" ");
      });
    await page.goto(`/#/events/${event.id}`);
    const header = page.locator(".record-heading-meta .status-pill").first();
    await expect(header).toContainText("Pending");
    const headerShape = await bubbleShape(header);
    expect(headerShape).toMatch(/ 6px$/);
    // Its At a glance tile.
    const tile = page.locator(".at-a-glance .glance-tile .status-pill").first();
    await expect(tile).toContainText("Pending");
    expect(await bubbleShape(tile)).toBe(headerShape);
    expect(await tile.evaluate((element) => getComputedStyle(element).backgroundColor))
      .toBe(await header.evaluate((element) => getComputedStyle(element).backgroundColor));
    await startEditing(page);
    await expectNoCrowding(page.locator(".record-heading-meta"));
    // The Events table under the calendar, on the event's month.
    await page.goto(`/#/events/overview?date=${event.date}`);
    // It lists the calendar's status, in the same bubble.
    const row = page.locator(".calendar-events-table").getByRole("row").filter({ hasText: event.title }).first();
    const inTable = row.locator(".status-pill").first();
    await expect(inTable).toBeVisible();
    expect(await bubbleShape(inTable)).toBe(headerShape);
    // The calendar shows statuses in its legend under the month.
    const legend = page.getByTestId("calendar-legend").locator(".status-pill").first();
    await expect(legend).toBeVisible();
    expect(await bubbleShape(legend)).toBe(headerShape);
  });
});

test.describe("field labels and values", () => {
  const label = { fontSize: "10.5px", fontWeight: "600", textTransform: "uppercase", letterSpacing: "0.6px", color: "rgb(122, 135, 127)" };
  const value = { fontSize: "14px", fontWeight: "500", color: "rgb(32, 44, 39)" };
  const labels = "main :is(.layout-box > small, .layout-box-input > small, .form-field > span, dl > dt, dl > div > dt, .field-label):not(.sr-only)";
  const looks = (page: Page, selector: string, props: string[]) =>
    page.locator(selector).evaluateAll((elements, keys) => elements
      .filter((element) => element.getBoundingClientRect().width > 0)
      .map((element) => Object.fromEntries(keys.map((key) => [key, getComputedStyle(element)[key as "color"]]))), props);
  async function expectLabelsAndValues(page: Page, where: string, withValues: boolean) {
    const seenLabels = await looks(page, labels, Object.keys(label));
    expect(seenLabels.length, `${where}: labels`).toBeGreaterThan(0);
    for (const seen of seenLabels) expect(seen, where).toEqual(label);
    if (!withValues) return;
    const seenValues = await looks(page, "main :is(.layout-box > strong, dl > dd, dl > div > dd, .field-value)", Object.keys(value));
    expect(seenValues.length, `${where}: values`).toBeGreaterThan(0);
    for (const seen of seenValues) expect(seen, where).toEqual(value);
    // The value sits 4 px under its label.
    const gaps = await page.locator("main :is(.layout-box:has(> small:not(.sr-only) + strong), .info-grid > div:has(> .field-label + .field-value))").evaluateAll((boxes) =>
      boxes.filter((box) => box.getBoundingClientRect().width > 0).map((box) => Math.round(box.querySelector(":scope > strong")!.getBoundingClientRect().top - box.querySelector(":scope > small")!.getBoundingClientRect().bottom)));
    for (const gap of gaps) expect(gap, where).toBe(4);
  }

  test("the Event, Staff member and Invoice pages' labels and values have the contrast look, and card edit's labels too", async ({ page }) => {
    await page.setViewportSize(desktop);
    await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
    await saveCodeLayout(page, `/events/${fallGala().id}`);
    await expect(page.locator("main :is(.layout-box > strong, .field-value)").first()).toBeVisible();
    await expectLabelsAndValues(page, "event", true);
    // The record's Edit mode, labels above the inputs (the page's one Edit).
    await page.getByRole("button", { name: "Edit", exact: true }).first().click();
    await expect(eventBasics(page)).toBeVisible();
    await expectLabelsAndValues(page, "event in Edit mode", false);
    await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
    const staff = seedUsers.find((user) => user.role === "staff")!;
    await saveCodeLayout(page, `/staff/${staff.id}`);
    await expect(page.locator("main :is(.layout-box > strong, dl > div > dd, .field-value)").first()).toBeVisible();
    await expectLabelsAndValues(page, "staff member", true);
    const id = "e5400000-0000-4000-8000-000000000001";
    await browserDb(async (db) => {
      await db.insert(invoices).values({
        id, eventId: fallGala().id, number: "INV-1114", amountTotal: 100000, balanceDue: 100000, method: "zelle", documentId: id,
        content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 100000 }], adjustments: [], paymentText: "Pay Example Catering" },
        template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
        eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com",
      });
    });
    await page.goto(`/#/sales/invoices/${id}`);
    // Line items read until the header's Edit; At a
    // glance labels show from the start.
    const lines = page.locator('[data-block-id="document"]');
    await expect(lines.getByRole("table", { name: "Line Items" })).toContainText("Garden salad");
    await expect(page.locator('.at-a-glance [data-glance="total"]')).toBeVisible();
    await expectLabelsAndValues(page, "invoice", false);
    // The Line items card while the page is in Edit.
    await editRecord(page, "sales.invoice");
    await expect(lines.getByRole("textbox", { name: "Description", exact: true })).toBeVisible();
    await expectLabelsAndValues(page, "invoice in Edit", false);
  });

  test("Field labels Plain in Page defaults changes every label on that page only, uncrowded with the editor open", async ({ page }) => {
    await page.setViewportSize(desktop);
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await saveCodeLayout(page, `/events/${fallGala().id}`);
    await expect(page.locator("main :is(.layout-box > strong, .field-value)").first()).toBeVisible();
    await startEditing(page);
    await expectNoCrowding(page.locator('[data-grid-key="page:events.detail"] .glance-tiles').first());
    await page.getByRole("toolbar", { name: "Page Editor" }).getByRole("button", { name: "Page Defaults ⌄" }).click();
    const panel = page.getByRole("region", { name: "Page Defaults" });
    await panel.getByRole("button", { name: "Plain", exact: true }).click();
    await page.keyboard.press("Escape");
    await saveAndExit(page);
    await page.reload();
    await expect(page.locator("main :is(.layout-box > strong, .field-value)").first()).toBeVisible();
    const transforms = await page.locator('.page-grid[data-page-layout="events.detail"] :is(.layout-box > small, .panel-details dt, .field-label):not(.sr-only)').evaluateAll((elements) =>
      [...new Set(elements.filter((element) => element.getBoundingClientRect().width > 0).map((element) => `${getComputedStyle(element).textTransform} ${getComputedStyle(element).letterSpacing}`))]);
    expect(transforms).toEqual(["none normal"]);
    // Another page keeps the caps.
    await saveCodeLayout(page, `/clients/${juniper().id}`);
    const other = page.locator("main :is(.layout-box > small, .field-label):not(.sr-only)").first();
    await expect(other).toBeVisible();
    await expect(other).toHaveCSS("text-transform", "uppercase");
  });
});

test.describe("rows and card heads wrap inside the card", () => {
  test("the lead page's Proposals card shows every pill inside the card with the editor open at 1280×800, and the lead's and event's card heads aren't crowded", async ({ page }) => {
    await page.setViewportSize(desktop);
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await browserDb(async (db) => {
      await db.insert(proposals).values({ id: "f0000000-0000-4000-8000-000000000001", leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal with a long title for the wedding reception and dinner" });
    });
    await saveCodeLayout(page, "the lead page", () => openLeadPage(page, fallGala().id));
    await startEditing(page);
    const card = page.locator('[data-grid-key="page:leads.detail"] section.panel').filter({ has: page.getByRole("heading", { name: "Proposals", exact: true }) }).first();
    await expect(card.locator(".proposal-row").first()).toBeVisible();
    const box = (await card.boundingBox())!;
    for (const item of await card.locator(".proposal-row :is(.status-pill, .badge, button, a)").all()) {
      const inner = await item.boundingBox();
      if (!inner || inner.width === 0) continue;
      expect(inner.x + inner.width, await item.innerText()).toBeLessThanOrEqual(box.x + box.width + 1);
    }
    await expectNoCrowding(card.locator(".proposal-row").first());
    // Every card head on the lead and event pages.
    const heads = async (pageKey: string) => {
      for (const head of await page.locator(`[data-grid-key="page:${pageKey}"] .section-heading`).all())
        if (await head.isVisible()) await expectNoCrowding(head);
    };
    await heads("leads.detail");
    await cancelEditing(page);
    await saveCodeLayout(page, `/events/${fallGala().id}`);
    await startEditing(page);
    await heads("events.detail");
  });
});
