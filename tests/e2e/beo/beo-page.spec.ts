import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { setTime } from "../time-input";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { openCard } from "../cards";
import { smallTargets } from "../tap-targets";
import { databaseTest, expect, mockBrowserAuth, signedInUser, test, type Page } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { timelineKinds } from "../../../shared/event-timeline";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { glanceTile } from "../event-page";
import { expectPdfPrinted, stubPdfFramePrint, watchNewPages } from "../print";
import { colorsIn } from "../../fixtures/documents/pdf-colors";
import { blobBytes, keepBlobs } from "./printed-sections";
import { builtin, row, rowsDoc, stacked, stackRow } from "../settings/page-grid-helpers";

// The BEO's own page, where time is credited to the BEO, laid out like the Proposal page, with its editor at /edit.
const header = (page: Page) => page.locator('[data-page-header="beo.detail"]');
const card = (page: Page, id: string) => page.locator(`#main-content [data-block-id="${id}"]`);
const tile = (page: Page, key: string) => page.locator(`[data-glance="${key}"]`);
const beoPath = (beoId: string) => `/#/events/${fallGala().id}/beo/${beoId}`;
// The page's cards from top to bottom, and the space between each and the next.
const cardsOnPage = (page: Page) => page.locator("#main-content .page-grid .grid-line > [data-block-id]").evaluateAll((nodes) =>
  nodes.map((node) => ({ id: node.getAttribute("data-block-id"), box: node.getBoundingClientRect() }))
    .map(({ id, box }, index, all) => ({ id, left: Math.round(box.left), gap: index ? Math.round(box.top - all[index - 1].box.bottom) : 0 })));

test("the event's BEO tile opens the BEO page, which refuses another BEO's id", async ({
  page,
}) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const [beo] = await browserDb((db) =>
    db.insert(s.beos).values({ eventId: fallGala().id }).returning(),
  );
  await page.goto(`/#/events/${fallGala().id}`);
  await glanceTile(page, "beo").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${beo.id}$`));
  await expect(
    page.getByRole("heading", { name: "Fall gala · BEO", level: 1 }),
  ).toBeVisible();

  await page.goto(
    `/#/events/${fallGala().id}/beo/b0000000-0000-4000-8000-0000000000ff`,
  );
  await expect(page.getByRole("alert")).toHaveText("BEO not found.");
});

// Edit on a BEO made from its event: the Event summary's own times and components
// save with it, and the event's trucks are under Transportation.
test("Edit saves the BEO's components and times, which the BEO page then shows", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.beos).values({ eventId: fallGala().id });
    const [truck] = await db.insert(s.trucks).values({ name: "Synthetic Truck 7" }).returning();
    await db.insert(s.truckAssignments).values({ truckId: truck.id, eventId: fallGala().id,
      departsAt: new Date("2026-11-14T18:00:00Z"), returnsAt: new Date("2026-11-15T05:00:00Z") });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  await glanceTile(page, "beo").getByRole("link").click();
  await card(page, "document").getByRole("link", { name: "Edit", exact: true }).click();
  const summary = page.getByRole("region", { name: "Event Summary", exact: true });
  await expect(summary).toContainText("Synthetic Truck 7");
  await expect(summary.getByLabel("Components")).toBeEnabled();
  await summary.getByLabel("Components").fill("food, drinks, staffing");
  await setTime(summary, "Set Up From", "15:00");
  await setTime(summary, "Set Up to", "17:00");
  await setTime(summary, "Breakdown From", "23:00");
  await setTime(summary, "Breakdown to", "23:59");
  await page.locator(".structured-editor").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.locator(".back-link").click();
  await expect(page).toHaveURL(/\/beo\/[0-9a-f-]+$/);
  const pages = page.locator('[data-block-id="document"] svg.document-preview-page');
  for (const text of ["food, drinks, staffing", "3:00 PM – 5:00 PM", "11:00 PM – 11:59 PM"]) await expect(pages.getByText(text).first()).toBeVisible();
});

// The page's cards, header and glance, on a BEO whose event has a venue.
async function seedVenueGala(extra: Partial<ReturnType<typeof fallGala>> = {}) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), ...extra }] });
  return browserDb(async (db) => {
    const [venue] = await db.insert(s.venues).values({ name: "Maple Hall", address: "1 Old Road, Springfield" }).returning();
    await db.update(s.events).set({ venueId: venue.id }).where(eq(s.events.id, fallGala().id));
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id }).returning();
    return { beo, venue };
  });
}

test("the BEO page has At a glance, the Document and the Change log, one under another", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { beo } = await seedVenueGala();
  await page.goto(beoPath(beo.id));
  const main = page.locator("#main-content");
  await expect(main.getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
  await expect(card(page, "document").locator("svg.document-preview-page").first()).toBeVisible();
  const cards = await cardsOnPage(page);
  expect(cards.map(({ id }) => id)).toEqual(["at-a-glance", "document", "change-log"]);
  expect(new Set(cards.map(({ left }) => left)).size).toBe(1);
  // At a glance is its tiles alone: its heading is for screen readers, and nothing folds.
  await expect(card(page, "at-a-glance").getByRole("heading")).toHaveClass("sr-only");
  await expect(card(page, "at-a-glance").getByRole("button")).toHaveCount(0);
  for (const word of [/\bstatus\b/i, /\bapprov/i, /changes? since/i]) await expect(main.getByText(word)).toHaveCount(0);
});

test("the header has Documents and More, and More has Import BEO and Delete", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { beo } = await seedVenueGala();
  await page.goto(beoPath(beo.id));
  await expect(header(page).getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["events.docs.menu", "record-header.more"]);
  await expect(header(page).locator(".status-pill")).toHaveCount(0);
  const more = header(page).getByRole("combobox", { name: "More", exact: true });
  await expect.poll(() => optionTexts(more)).toEqual(["Import BEO", "Delete"]);

  // Import BEO opens its drawer.
  await choose(more, { label: "Import BEO" });
  await expect(page.getByRole("dialog", { name: /Import/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // Delete asks first, then leads back to the event.
  await choose(more, { label: "Delete" });
  const dialog = page.getByRole("dialog", { name: "Delete BEO?" });
  await dialog.getByRole("button", { name: "Delete BEO" }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  const [row] = await browserDb((db) => db.select({ archivedAt: s.beos.archivedAt }).from(s.beos).where(eq(s.beos.id, beo.id)));
  expect(row.archivedAt).not.toBeNull();
});

test("the glance shows the event, client, date, venue, guests and proposal", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { beo, venue } = await seedVenueGala({ endTime: "22:00" });
  const [proposal] = await browserDb((db) => db.insert(s.proposals)
    .values({ leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true }).returning());
  await page.goto(beoPath(beo.id));
  await expect(page.locator(".glance-tile small")).toHaveText(["Event", "Client", "Date", "Venue", "Guests", "Proposal"]);
  // The event and the proposal are their links alone.
  const event = tile(page, "event").getByRole("link");
  await expect(event).toHaveAttribute("href", `#/events/${fallGala().id}`);
  await expect(event).toHaveText("Fall gala");
  await expect(tile(page, "proposal").getByRole("link")).toHaveAttribute("href", `#/proposals/${proposal.id}`);
  await expect(tile(page, "proposal")).toHaveText(/^\s*Proposal\s*Gala proposal\s*$/);
  // The client's name, then the phone and email.
  const client = tile(page, "client");
  await expect(client.getByRole("link", { name: juniper().name })).toHaveAttribute("href", `#/clients/${juniper().id}`);
  await expect(client.locator('a[href^="tel:"]')).toHaveText(/202.{0,2}555.{0,2}0101/);
  await expect(client.locator('a[href^="mailto:"]')).toHaveText("olivia@juniper.example");
  await expect(client).not.toContainText(/Organization|Person/);
  // The date with its time under it, the venue with its address, the guests.
  await expect(tile(page, "date")).toContainText(/Nov\w* 14/);
  await expect(tile(page, "date")).toContainText("6:00 PM–10:00 PM");
  await expect(tile(page, "venue").getByRole("link", { name: "Maple Hall" })).toHaveAttribute("href", `#/venues/${venue.id}`);
  await expect(tile(page, "venue")).toContainText("100 Garden Way, Arlington, VA");
  await expect(tile(page, "guests")).toContainText("120");

  // Only an active proposal counts.
  await browserDb((db) => db.update(s.proposals).set({ active: false }).where(eq(s.proposals.id, proposal.id)));
  await page.reload();
  await expect(tile(page, "proposal")).toHaveText(/^\s*Proposal\s*None\s*$/);
});

test("the Venue tile shows whichever of the venue and address there is, and says when nothing is set", async ({ page }) => {
  const { beo } = await seedVenueGala();
  const change = (values: Partial<typeof s.events.$inferInsert>) =>
    browserDb((db) => db.update(s.events).set(values).where(eq(s.events.id, fallGala().id)));
  // A venue and no address: only the venue.
  await change({ address: "" });
  await page.goto(beoPath(beo.id));
  await expect(tile(page, "venue")).toHaveText(/^\s*Venue\s*Maple Hall\s*$/);
  // An address and no venue: only the address.
  await change({ venueId: null, address: "100 Garden Way, Arlington, VA" });
  await page.reload();
  await expect(tile(page, "venue")).toHaveText(/^\s*Venue\s*100 Garden Way, Arlington, VA\s*$/);
  await expect(tile(page, "venue").getByRole("link")).toHaveCount(0);
  // Neither, and no guest count.
  await change({ address: "", guestCount: null });
  await page.reload();
  await expect(tile(page, "venue")).toHaveText(/^\s*Venue\s*Not set\s*$/);
  await expect(tile(page, "guests")).toHaveText(/^\s*Guests\s*Not set\s*$/);
});

test("the Document card edits, opens and prints the BEO", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  // Drawing the pages' PDF takes longer than a usual step.
  test.setTimeout(120_000);
  const { beo } = await seedVenueGala();
  await stubPdfFramePrint(page);
  await page.goto(beoPath(beo.id));
  const documentCard = card(page, "document");
  await expect(documentCard.locator("svg.document-preview-page").first()).toBeVisible();
  await expect(documentCard.getByTestId("document-pages")).toHaveText(/^Page 1 of \d+$/);
  await expect(documentCard.getByRole("button", { name: "Make Available Offline" })).toBeVisible();

  // Print prints in place, with no new tab.
  const opened = watchNewPages(page);
  await choose(documentCard.getByRole("combobox", { name: "Print", exact: true }), "color");
  await expectPdfPrinted(page);
  expect(opened).toEqual([]);
  await expect(page).toHaveURL(new RegExp(`/beo/${beo.id}$`));

  // The PDF is made now, so Open PDF is its link, in a new tab.
  const link = documentCard.getByRole("link", { name: "Open PDF", exact: true });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("href", /^blob:/);
  const bytes = await link.evaluate(async (a: HTMLAnchorElement) => [...new Uint8Array(await (await fetch(a.href)).arrayBuffer())]);
  const made = await PDFDocument.load(Uint8Array.from(bytes));
  expect(made.getPage(0).getSize()).toEqual({ width: 612, height: 792 });

  // Edit opens the BEO editor, and its back link leads here again.
  await documentCard.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/beo/${beo.id}/edit$`));
  await page.locator(".back-link").click();
  await expect(page).toHaveURL(new RegExp(`/beo/${beo.id}$`));
});

test("Print offers Color and Black and White, and only the printout is black and white", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  // Drawing the pages' PDF takes longer than a usual step.
  test.setTimeout(120_000);
  const { beo } = await seedVenueGala();
  await stubPdfFramePrint(page);
  await keepBlobs(page);
  await page.goto(beoPath(beo.id));
  const documentCard = card(page, "document");
  const pages = documentCard.locator("svg.document-preview-page");
  await expect(pages.first()).toBeVisible();
  const drawn = await pages.evaluateAll((all) => all.map((one) => one.innerHTML));

  // By keyboard: Color comes first, and Escape prints nothing.
  const print = documentCard.getByRole("combobox", { name: "Print", exact: true });
  const options = page.getByRole("listbox", { name: "Print", exact: true }).getByRole("option");
  await print.focus();
  await page.keyboard.press("Enter");
  await expect(options).toHaveText([/^Color\s*The template as it looks here$/, /^Black and White\s*Gray and white, light on ink$/]);
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(page.locator("iframe.print-pdf-frame")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expectPdfPrinted(page);
  const inFrame = async () => colorsIn(await blobBytes(page, (await page.locator("iframe.print-pdf-frame").last().getAttribute("src"))!));
  const gray = await inFrame();
  expect(gray.operators.filter((one) => !["g", "G"].includes(one))).toEqual([]);
  expect(gray.colored).toBe(0);

  // The page and Open PDF stay in color, and so does the next Color print.
  expect(await pages.evaluateAll((all) => all.map((one) => one.innerHTML))).toEqual(drawn);
  await choose(print, "color");
  const link = documentCard.getByRole("link", { name: "Open PDF", exact: true });
  await expect(link).toHaveAttribute("href", /^blob:/, { timeout: 60_000 });
  expect((await colorsIn(await blobBytes(page, (await link.getAttribute("href"))!))).operators).toContain("rg");
  await expect.poll(async () => (await inFrame()).operators).toContain("rg");
});

test("Open PDF opens its tab at the press, before the PDF is made", async ({ page }) => {
  test.setTimeout(120_000);
  const { beo } = await seedVenueGala();
  await page.goto(beoPath(beo.id));
  const documentCard = card(page, "document");
  await expect(documentCard.locator("svg.document-preview-page").first()).toBeVisible();
  const [tab] = await Promise.all([page.waitForEvent("popup"), documentCard.getByRole("button", { name: "Open PDF", exact: true }).click()]);
  expect(tab).toBeTruthy();
  await expect(documentCard.getByRole("link", { name: "Open PDF", exact: true })).toHaveAttribute("href", /^blob:/, { timeout: 60_000 });
});

databaseTest("someone who can't change the BEO sees no Edit, Import BEO or Delete", async ({ page }) => {
  // Staff open the events they work on.
  const staff = seedUsers.find((user) => user.role === "staff")!;
  const { beo } = await seedVenueGala({ assistantLeadIds: [staff.id] });
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto(beoPath(beo.id));
  const documentCard = card(page, "document");
  await expect(documentCard.locator("svg.document-preview-page").first()).toBeVisible();
  await expect(documentCard.getByRole("combobox", { name: "Print", exact: true })).toBeVisible();
  await expect(page.locator("#main-content").getByRole("link", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(header(page).getByRole("combobox", { name: "More", exact: true })).toHaveCount(0);
});

test("a changed guest count shows on the Guests tile and at the top of the Change log", async ({ page }) => {
  const { beo } = await seedVenueGala();
  // Older changes, so the log has more than it opens with.
  await browserDb((db) => db.insert(s.beoChanges).values(Array.from({ length: 6 }, (_, index) => ({
    beoId: beo.id, eventId: fallGala().id, fieldKey: "components", fieldLabel: "Components", section: "summary",
    oldValue: `Course ${index}`, newValue: `Course ${index + 1}`, createdAt: new Date(Date.UTC(2026, 9, 1 + index)),
  }))));
  const guestChanges = () => browserDb(async (db) =>
    (await db.select({ to: s.beoChanges.newValue }).from(s.beoChanges).where(eq(s.beoChanges.fieldKey, "guest_count"))).map(({ to }) => to).sort());
  await page.goto(`${beoPath(beo.id)}/edit`);
  const count = page.getByRole("region", { name: "Event Summary", exact: true }).getByLabel("# of Guests");
  await expect(count).toBeEnabled();
  await count.fill("130");
  await count.blur();
  await expect.poll(guestChanges).toEqual(["130"]);
  await expect(count).toBeEnabled();
  await count.fill("150");
  await count.blur();
  await expect.poll(guestChanges).toEqual(["130", "150"]);

  await page.goto(beoPath(beo.id));
  await expect(tile(page, "guests")).toContainText("150");
  const log = card(page, "change-log");
  const entries = log.getByRole("list", { name: "Change Log" }).getByRole("listitem");
  await expect(entries).toHaveCount(5);
  // The newest first, with when and who.
  await expect(entries.first()).toContainText("Guest count: 130 → 150");
  await expect(entries.first().locator("small")).toContainText(signedInUser.name);
  // Show more brings the rest, the oldest last.
  await log.getByRole("button", { name: "Show More" }).click();
  await expect(entries).toHaveCount(await browserDb((db) => db.$count(s.beoChanges)));
  await expect(entries.last()).toContainText("Components: Course 0 → Course 1");
  await expect(log.getByRole("button", { name: "Show More" })).toHaveCount(0);
});

test("a layout saved with the old cards opens with the three cards and no empty row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { beo } = await seedVenueGala();
  await browserDb((db) => db.insert(s.uiLayout).values({
    pageKey: "beo.detail",
    layout: rowsDoc([
      row([10000], 1000),
      row([6667, 3333], 9000, { stacks: [
        { x: 0, w: 1, rows: [stackRow([10000], 6000), stackRow([10000], 3000)] },
        { x: 1, w: 1, rows: [stackRow([10000], 3000), stackRow([10000], 3000), stackRow([10000], 3000)] },
      ] }),
      row([10000], 2000),
    ], [
      builtin("at-a-glance", 0, 0),
      stacked("document", 1, 0, 0), stacked("beo-facts", 1, 0, 1),
      stacked("event", 1, 1, 0), stacked("client", 1, 1, 1), stacked("change-log", 1, 1, 2),
      builtin("versions", 0, 2),
    ]),
  }));
  await page.goto(beoPath(beo.id));
  await expect(card(page, "document").locator("svg.document-preview-page").first()).toBeVisible();
  const cards = await page.locator("#main-content .page-grid [data-block-id]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-block-id")));
  expect(cards).toEqual(["at-a-glance", "document", "change-log"]);
  // Every row left holds a card.
  const empty = await page.locator("#main-content .page-grid .grid-line").evaluateAll((lines) => lines.filter((line) => !line.querySelector("[data-block-id]")).length);
  expect(empty).toBe(0);
});

// The BEO on a phone: Details (.beo-details), a card for each section, or Document.
const phone = { width: 390, height: 844 };
const viewOf = (page: Page, name: "Details" | "Document") => page.getByRole("radiogroup", { name: "Show the BEO As" }).getByRole("radio", { name });
const details = (page: Page) => page.locator(".beo-details");
const inDetails = (page: Page, section: string) => details(page).locator(`[data-beo-section="${section}"]`);
const goTo = (page: Page, section: string) => details(page).getByRole("navigation").getByRole("link", { name: section, exact: true }).click();

// The gala with a captain, a schedule and two rentals to pull.
async function seedPhoneGala(extra: Parameters<typeof seedVenueGala>[0] = {}) {
  const captain = seedUsers.find((user) => user.role === "kitchen_lead")!;
  const { beo } = await seedVenueGala({ productionLeadId: captain.id, endTime: "22:00", ...extra });
  await browserDb(async (db) => {
    await db.insert(s.eventTimelineEntries).values(([
      ["Synthetic: crew call", "20:00", "20:30"], ["Synthetic: doors and first drinks", "22:15", "22:45"], ["Synthetic: dinner", "23:30", "23:59"],
    ] as const).map(([activity, from, to]) => ({
      eventId: fallGala().id, kind: timelineKinds[0], activity, startsAt: new Date(`2026-11-14T${from}:00.000Z`), endsAt: new Date(`2026-11-14T${to}:00.000Z`),
    })));
    const [pull] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values([
      { pullListId: pull.id, list: "rental", name: "Synthetic Chair", quantity: 120, unload: "Tent" },
      { pullListId: pull.id, list: "rental", name: "Synthetic Linen", quantity: 15 },
    ]);
  });
  return { beo, captain };
}

test("a BEO opens in Details on a phone, with every section large enough to read and to tap", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(phone);
  const { beo, captain } = await seedPhoneGala();
  await page.goto(beoPath(beo.id));
  await expect(viewOf(page, "Details")).toBeChecked();
  await expect(inDetails(page, "summary").getByRole("heading", { name: "Event Summary", level: 2 })).toBeVisible();
  await expect(page.locator("svg.document-preview-page")).toHaveCount(0);

  // The phone's own apps open for a call and for the way there.
  const link = (name: string) => inDetails(page, "summary").getByRole("link", { name, exact: true });
  await expect(link("Call Olivia Bennett")).toHaveAttribute("href", "tel:2025550101");
  await expect(link(`Call ${captain.name}`)).toHaveAttribute("href", `tel:${captain.mobile}`);
  await expect(link("Directions to Maple Hall")).toHaveAttribute("href", /^https:\/\/(maps\.apple\.com|www\.google\.com\/maps)\/.*destination=100%20Garden%20Way%2C%20Arlington%2C%20VA$/);

  const cards = await details(page).locator("[data-carousel-card]").evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.carouselCard!));
  expect(cards.length).toBeGreaterThan(3);
  for (const id of cards) {
    await openCard(page, id);
    const small = await page.locator(`.beo-view-bar, .beo-details .jump-links, [data-carousel-card="${id}"]`).evaluateAll((parts) => parts.flatMap((part) => {
      const found: string[] = [];
      const texts = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const [words, parent] = [texts.currentNode.nodeValue!.trim(), texts.currentNode.parentElement!];
        if (words && !parent.closest(".sr-only") && parseFloat(getComputedStyle(parent).fontSize) < 16) found.push(`${words} ${getComputedStyle(parent).fontSize}`);
      }
      return found;
    }));
    expect(small, id).toEqual([]);
    expect(await page.evaluate(smallTargets, ".beo-details"), id).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), id).toBeLessThanOrEqual(0);
  }
  expect(await page.evaluate(smallTargets, ".beo-view-bar")).toEqual([]);
});

test("a phone keeps the choice of Document for its next BEO, and a wider screen has no choice", async ({ page }) => {
  await page.setViewportSize(phone);
  const { beo } = await seedPhoneGala();
  await page.goto(beoPath(beo.id));
  await viewOf(page, "Document").click();
  await expect(card(page, "document").locator("svg.document-preview-page").first()).toBeVisible();
  await expect(details(page)).toHaveCount(0);
  await page.reload();
  await expect(viewOf(page, "Document")).toBeChecked();
  await expect(card(page, "document").locator("svg.document-preview-page").first()).toBeVisible();

  await viewOf(page, "Details").click();
  await expect(inDetails(page, "summary")).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(card(page, "document").locator("svg.document-preview-page").first()).toBeVisible();
  await expect(page.getByRole("radiogroup", { name: "Show the BEO As" })).toHaveCount(0);
  await expect(details(page)).toHaveCount(0);
});

test("Details marks the schedule's entry of now during the event", async ({ page }) => {
  // 5:20 PM at the event.
  await page.clock.setFixedTime(new Date("2026-11-14T22:20:00.000Z"));
  await page.setViewportSize(phone);
  const { beo } = await seedPhoneGala();
  await page.goto(beoPath(beo.id));
  await goTo(page, "Schedule");
  const entries = inDetails(page, "schedule").getByRole("listitem");
  await expect(entries).toHaveText([/3:00 PM.*crew call/, /5:15 PM.*first drinks/, /6:30 PM.*dinner/]);
  await expect(entries.nth(1)).toHaveAttribute("aria-current", "time");
  await expect(entries.nth(1)).toBeInViewport();
  await expect(inDetails(page, "schedule").locator("[aria-current]")).toHaveCount(1);
  expect(await entries.evaluateAll((all) => all.map((one) => one.classList.contains("is-past")))).toEqual([true, false, false]);
});

test("a pull list line checked in Details is crossed off on the event's page", async ({ page }) => {
  await page.setViewportSize(phone);
  const { beo } = await seedPhoneGala();
  await page.goto(beoPath(beo.id));
  await goTo(page, "Pull List");
  const list = inDetails(page, "pull_lists");
  await expect(list).toContainText("0 of 2");
  await list.getByRole("checkbox", { name: "Pulled: Synthetic Chair" }).click();
  await expect(list.getByRole("checkbox", { name: "Pulled: Synthetic Chair" })).toBeChecked();
  await expect(list).toContainText("1 of 2");
  const statuses = () => browserDb(async (db) => (await db.select().from(s.pullListLines)).map((line) => `${line.name} ${line.status}`).sort());
  await expect.poll(statuses).toEqual(["Synthetic Chair pulled", "Synthetic Linen to_pull"]);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("button", { name: "Cross Off Synthetic Chair" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Cross Off Synthetic Linen" })).toHaveAttribute("aria-pressed", "false");
});

databaseTest("part-time staff see the pull list in Details without boxes, and nobody's phone or email", async ({ page }) => {
  const staff = seedUsers.find((user) => user.role === "part_time_staff")!;
  const { beo, captain } = await seedPhoneGala({ assistantLeadIds: [staff.id] });
  await page.setViewportSize(phone);
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto(beoPath(beo.id));
  const summary = inDetails(page, "summary");
  await expect(summary).toContainText("Olivia Bennett");
  await expect(summary).toContainText(captain.name);
  await expect(summary.getByRole("link", { name: /^Directions to / })).toBeVisible();
  await expect(details(page).locator('a[href^="tel:"], a[href^="mailto:"]')).toHaveCount(0);
  expect(await details(page).textContent()).not.toMatch(/555|@juniper/);
  await goTo(page, "Pull List");
  await expect(inDetails(page, "pull_lists").getByText("Synthetic Chair")).toBeVisible();
  await expect(details(page).getByRole("checkbox")).toHaveCount(0);
});

test("the BEO's Document stacks on a phone, with its buttons in reach", async ({ page }) => {
  await page.setViewportSize(phone);
  const { beo } = await seedVenueGala();
  await page.goto(beoPath(beo.id));
  await viewOf(page, "Document").click();
  const documentCard = card(page, "document");
  await expect(documentCard.locator("svg.document-preview-page").first()).toBeVisible();
  const cards = await cardsOnPage(page);
  expect(cards.map(({ id }) => id)).toEqual(["at-a-glance", "document", "change-log"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const control of [
    header(page).getByRole("combobox", { name: "Documents", exact: true }),
    header(page).getByRole("combobox", { name: "More", exact: true }),
    documentCard.getByRole("link", { name: "Edit", exact: true }),
    documentCard.getByRole("button", { name: "Open PDF", exact: true }),
    documentCard.getByRole("combobox", { name: "Print", exact: true }),
    documentCard.getByRole("button", { name: "Make Available Offline" }),
  ]) {
    await control.scrollIntoViewIfNeeded();
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  await expectNoCrowding(page.locator(".glance-tiles"));
  await expectNoCrowding(documentCard.locator(".section-heading").first());
  // The Print menu opens inside the screen.
  await documentCard.getByRole("combobox", { name: "Print", exact: true }).click();
  const menu = (await page.getByRole("listbox", { name: "Print", exact: true }).locator("..").boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(390);
});

test("the BEO page isn't crowded at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { beo } = await seedVenueGala();
  await page.goto(beoPath(beo.id));
  await expect(card(page, "document").locator("svg.document-preview-page").first()).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="beo.detail"] .page-header-right'));
  await expectNoCrowding(page.locator(".glance-tiles"));
  await expectNoCrowding(card(page, "document").locator(".section-heading").first());
  await cancelEditing(page);
});

test("Documents marks this BEO and opens the event's active proposal", async ({ page }) => {
  const { beo } = await seedVenueGala();
  const proposalId = randomUUID();
  await browserDb((db) => db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true }));
  await page.goto(beoPath(beo.id));
  const docs = header(page).getByRole("combobox", { name: "Documents", exact: true });
  await docs.click();
  await expect(page.getByRole("listbox", { name: "Documents" }).locator('[role="option"][data-value="beo"]')).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  // The option is picked by its type: its label also carries the version and date.
  await choose(docs, "proposal");
  await expect(page).toHaveURL(new RegExp(`#/proposals/${proposalId}$`));
});
