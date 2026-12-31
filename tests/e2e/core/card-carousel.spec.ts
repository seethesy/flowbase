import type { Page } from "@playwright/test";
import { test, expect, signedInUser } from "../auth-fixture";
import { boxOf } from "../box";
import { cardAtRest, cardInCarousel, cardsOnPhone, cardsOpen, carouselOf, openCard, swipe } from "../cards";
import { browserDb, seedInventory, seedRecords } from "../database";
import { glanceTile } from "../event-page";
import { chairs, fallGala, juniper } from "../fixtures";
import { pageArrived, pageLoaded } from "../loading";
import { fakeRealtime } from "../realtime";
import { block, editRecord, recordHeader } from "../record-page";
import { cardGaps, seedRecipe, seedRecordPages } from "../record-pages";
import { expectScreenWide } from "../screen-wide";
import * as s from "../../../worker/db/schema";
import { baseInvoiceContent } from "../../../shared/document-template";

// A phone's cards, one at a time: how a carousel moves and looks, the carousels
// of each kind of record page, and links, saves and Back into them. Which cards
// share a carousel is in tests/core/card-groups.test.ts. Invented data only.
const phone = { width: 390, height: 844 };
test.use({ viewport: phone });

// The recipe page has a carousel of five cards, Directions the tallest, and one
// of three.
const first = ["ingredients", "method", "notes", "photos", "associated-items"];
const second = ["dish", "tags", "scale"];
async function openRecipe(page: Page) {
  const recipe = await seedRecipe({ name: "Synthetic pesto pasta", steps: Array.from({ length: 20 }, (_, step) => `Synthetic step ${step + 1}`) });
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect.poll(() => cardsOnPhone(page)).toEqual(["at-a-glance", first, second]);
}
const step = (page: Page, id: string, way: "Next" | "Previous") => carouselOf(page, id).getByRole("button", { name: `${way} Card`, exact: true });
// The cards whose edges show left and right of the open one, with how much of
// each shows.
const edges = (page: Page, id: string) => carouselOf(page, id).locator(".card-track").evaluate((track) => {
  const strip = track.getBoundingClientRect();
  const closed = [...track.querySelectorAll<HTMLElement>("[data-carousel-card]:not([data-open])")].map((card) => ({ id: card.dataset.carouselCard, box: card.getBoundingClientRect() }));
  const seen = (shown: (box: DOMRect) => number) => closed.map((card) => [card.id, Math.round(shown(card.box))] as const).filter(([, px]) => px > 0 && px < strip.width / 2);
  return { before: seen((box) => box.right - strip.left), after: seen((box) => strip.right - box.left) };
});

test("Next and Previous go round past either end, with an edge of the card before and after in view on every card", async ({ page }) => {
  await openRecipe(page);
  expect(await cardsOpen(page)).toEqual(["ingredients", "dish"]);
  for (const [index, id] of [...first.slice(1), first[0]].entries()) {
    await step(page, "ingredients", "Next").click();
    await cardAtRest(cardInCarousel(page, id));
    await expect.poll(() => edges(page, id)).toEqual({ before: [[first[index], 20]], after: [[first[(index + 2) % first.length], 20]] });
  }
  await step(page, "ingredients", "Previous").click();
  await cardAtRest(cardInCarousel(page, "associated-items"));
  // Both are a finger's size, and the other carousel hasn't moved.
  for (const way of ["Next", "Previous"] as const) {
    const box = await boxOf(step(page, "ingredients", way));
    expect(Math.min(box.width, box.height), way).toBeGreaterThanOrEqual(44);
  }
  expect(await cardsOpen(page)).toEqual(["associated-items", "dish"]);
});

test("a dot opens its card, the arrow keys go to the cards beside it, and a screen reader hears which card of how many is open", async ({ page }) => {
  await openRecipe(page);
  const carousel = carouselOf(page, "ingredients");
  await expect(carousel).toHaveAttribute("aria-roledescription", "carousel");
  await openCard(page, "notes");
  await expect(carousel.getByRole("button", { name: "Open Card 3 of 5: Notes", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(carousel.getByRole("group", { name: "Card 3 of 5: Notes", exact: true })).toBeVisible();
  await expect(carousel.getByRole("status")).toHaveText("Card 3 of 5: Notes");
  // The others are out of its reach.
  await expect(carousel.getByRole("group", { name: /^Card \d of 5/ })).toHaveCount(1);

  await carousel.getByRole("group", { name: "Change Cards With the Arrow Keys", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await cardAtRest(cardInCarousel(page, "photos"));
  await page.keyboard.press("ArrowLeft");
  await cardAtRest(cardInCarousel(page, "notes"));
  await page.keyboard.press("ArrowLeft");
  await cardAtRest(cardInCarousel(page, "method"));
});

test("Tab goes through the open cards only", async ({ page }) => {
  await openRecipe(page);
  await carouselOf(page, "ingredients").getByRole("group", { name: "Change Cards With the Arrow Keys", exact: true }).focus();
  const visited = new Set<string>();
  for (let press = 0; press < 40; press += 1) {
    await page.keyboard.press("Tab");
    visited.add(await page.evaluate(() => document.activeElement?.closest<HTMLElement>("[data-carousel-card]")?.dataset.carouselCard ?? "no card"));
  }
  visited.delete("no card");
  expect([...visited].sort()).toEqual(["dish", "ingredients"]);
});

test("a carousel is as tall as its open card, so a short card after a tall one leaves no space under it", async ({ page }) => {
  await openRecipe(page);
  const height = async () => (await boxOf(carouselOf(page, "method"))).height;
  await openCard(page, "method");
  await expect.poll(height).toBeGreaterThan(400);
  expect(await cardGaps(page, "recipes.detail")).toEqual([12, 12]);
  await openCard(page, "notes");
  await expect.poll(height).toBeLessThan(300);
  await expect.poll(() => cardGaps(page, "recipes.detail")).toEqual([12, 12]);
});

test("what is typed in a card is still there after going round to it again, and changing cards saves nothing", async ({ page }) => {
  await openRecipe(page);
  await openCard(page, "scale");
  const servings = cardInCarousel(page, "scale").getByLabel("Servings", { exact: true });
  await servings.fill("24");
  const writes: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET" && request.url().includes("/api/recipes")) writes.push(request.url()); });
  for (const id of second) {
    await step(page, "scale", "Next").click();
    await cardAtRest(cardInCarousel(page, id));
  }
  await expect(servings).toHaveValue("24");
  expect(writes).toEqual([]);
  // Nor does the page think it was changed.
  await recordHeader(page, "recipes.detail").getByRole("button", { name: "Edit", exact: true }).click();
  await recordHeader(page, "recipes.detail").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("Collapse folds every card and leaves the open one open", async ({ page }) => {
  await openRecipe(page);
  await openCard(page, "notes");
  await page.getByRole("button", { name: "Collapse", exact: true }).click();
  for (const id of [...first, ...second]) await expect(page.locator(`[data-block-id="${id}"]`), id).toHaveAttribute("data-folded", "true");
  expect(await cardsOpen(page)).toEqual(["notes", "dish"]);
});

test("a section button opens its card, and going to another card moves the mark", async ({ page }) => {
  await openRecipe(page);
  const sections = page.getByRole("navigation", { name: "Jump to a Section" });
  await sections.getByRole("link", { name: "Photos", exact: true }).click();
  await cardAtRest(cardInCarousel(page, "photos"));
  await expect(page.locator("#recipe-photos")).toBeInViewport();
  await expect(sections.getByRole("link", { name: "Photos", exact: true })).toHaveAttribute("aria-current", "location");
  await step(page, "photos", "Next").click();
  await cardAtRest(cardInCarousel(page, "associated-items"));
  await expect(sections.getByRole("link", { name: "Associated Items", exact: true })).toHaveAttribute("aria-current", "location");
  await expect(sections.getByRole("link", { name: "Photos", exact: true })).not.toHaveAttribute("aria-current", "location");
});

test("with reduced motion the next card is there at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openRecipe(page);
  const after = await step(page, "ingredients", "Next").evaluate((button: HTMLButtonElement) => {
    button.click();
    const track = button.closest("section")!.querySelector(".card-track")!;
    const card = track.querySelector<HTMLElement>("[data-open]")!;
    const middle = (part: Element) => part.getBoundingClientRect().x + part.getBoundingClientRect().width / 2;
    return { card: card.dataset.carouselCard, off: Math.round(middle(card) - middle(track)) };
  });
  expect(after).toEqual({ card: "method", off: 0 });
});

test("at 641 px and wider the page has no carousel, and at 640 px it has", async ({ page }) => {
  await openRecipe(page);
  await page.setViewportSize({ width: 641, height: 844 });
  await expect(page.locator("[data-card-carousel]")).toHaveCount(0);
  for (const id of [...first, ...second]) await expect(block(page, id), id).toBeVisible();
  await expectScreenWide(page);
  await page.setViewportSize({ width: 640, height: 844 });
  await expect(page.locator("[data-card-carousel]")).toHaveCount(2);
});

test.describe("by touch", () => {
  test.use({ hasTouch: true });
  test.skip(({ browserName }) => browserName !== "chromium", "Touches are sent through Chromium's own protocol.");

  test("a swipe opens the next or the previous card, round past either end, and a swipe down the page scrolls it", async ({ page }) => {
    await openRecipe(page);
    for (const id of [...first.slice(1), first[0]]) {
      await swipe(page, page.locator('[data-carousel-card][data-open]').first(), { across: -220 });
      await cardAtRest(cardInCarousel(page, id));
    }
    await swipe(page, cardInCarousel(page, "ingredients"), { across: 220 });
    await cardAtRest(cardInCarousel(page, "associated-items"));

    await openCard(page, "method");
    await page.evaluate(() => window.scrollTo(0, 0));
    await swipe(page, cardInCarousel(page, "method"), { down: -250 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    expect(await cardsOpen(page)).toEqual(["method", "dish"]);
  });

  test("a swipe on a table wider than its card scrolls the table, and from its end opens the next card", async ({ page }) => {
    const id = "e6100000-0000-4000-8000-000000000390";
    await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
    await browserDb((db) => db.insert(s.invoices).values({
      id, eventId: fallGala().id, number: "INV-1390", amountTotal: 60000, balanceDue: 60000, method: "zelle", documentId: id,
      content: {
        lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 50000 }],
        adjustments: [{ label: "Service fee", amountCents: 10000 }], paymentText: "Pay Example Catering",
      },
      template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
      eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com",
    }));
    await page.goto(`/#/sales/invoices/${id}`);
    const table = page.getByRole("table", { name: "Line Items" });
    await expect(table.getByRole("row")).toHaveCount(3);
    await pageLoaded(page);
    // Wide whatever its columns are.
    const scrolled = (px?: number) => table.evaluate((element: HTMLElement, to) => {
      element.style.minWidth = "900px";
      const box = element.closest(".table-scroll")!;
      if (to !== null) box.scrollLeft = to;
      return Math.round(box.scrollLeft);
    }, px ?? null);
    const frame = block(page, "document").locator(".table-scroll");
    expect(await scrolled(0)).toBe(0);
    await swipe(page, frame, { across: -200 });
    await expect.poll(() => scrolled()).toBeGreaterThan(100);
    expect((await cardsOpen(page))[0]).toBe("document");

    const end = await scrolled(900);
    expect(end).toBeGreaterThan(400);
    await swipe(page, frame, { across: -200 });
    await cardAtRest(cardInCarousel(page, "adjustments"));
  });
});

test.describe("a carousel for each column", () => {
  // The cards as a wide screen has them, line by line and from left to right. A
  // line with a column of several cards is made of columns, one of them maybe a
  // card alone; the cards of any other line stand in the line themselves.
  const linesOf = (page: Page, pageKey: string) => page.locator(`.page-grid[data-page-layout="${pageKey}"]`).first().evaluate((grid) =>
    [...grid.querySelectorAll(":scope > .grid-line")].map((line) => {
      const parts = [...line.querySelectorAll<HTMLElement>(":scope > :is(.grid-stack, [data-block-id])")];
      return {
        inColumns: parts.some((part) => !part.dataset.blockId),
        parts: parts.map((part) => (part.dataset.blockId ? [part.dataset.blockId]
          : [...part.querySelectorAll<HTMLElement>(":scope > .grid-subrow > [data-block-id]")].map((card) => card.dataset.blockId!))).filter((part) => part.length),
      };
    }));

  for (const names of [["client", "lead", "event", "recipe", "menu item"], ["inventory item", "vendor", "venue", "order list", "staff"]])
    test(`the ${names.join(", ")} pages have one for each column in the columns' order, each with its own open card, and a card alone in its column has none`, async ({ page }) => {
      const pages = (await seedRecordPages()).filter(({ name }) => names.includes(name));
      expect(pages).toHaveLength(names.length);
      for (const { name, pageKey, path } of pages)
        await test.step(name, async () => {
          await page.setViewportSize({ width: 1280, height: 800 });
          await page.goto(path);
          await expect(page.locator(`.page-grid[data-page-layout="${pageKey}"] > .grid-line > .grid-stack`).first()).toBeVisible();
          await pageLoaded(page);
          const lines = await linesOf(page, pageKey);
          const columns = lines.flatMap((line) => (line.inColumns ? line.parts : []));

          await page.setViewportSize(phone);
          await expect(async () => {
            const drawn = await cardsOnPhone(page);
            expect(drawn.flat()).toEqual(lines.flatMap((line) => line.parts.flat()));
            for (const column of columns) expect(drawn).toContainEqual(column.length > 1 ? column : column[0]);
          }).toPass({ timeout: 10_000 });
          await expectScreenWide(page);
          for (const [alone] of columns.filter((column) => column.length === 1)) await expect(carouselOf(page, alone)).toHaveCount(0);

          const [from, to] = columns.find((column) => column.length > 1)!;
          const others = (await cardsOpen(page)).filter((id) => id !== from);
          await step(page, from, "Next").click();
          await cardAtRest(cardInCarousel(page, to));
          expect((await cardsOpen(page)).filter((id) => id !== to)).toEqual(others);
        });
    });
});

test.describe("links, saves and Back", () => {
  const event = `/#/events/${fallGala().id}`;
  const item = `/#/inventory/${chairs().id}`;
  const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

  test("a notification's link to an event's Notes opens Notes in its carousel, in view", async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await browserDb((db) => db.insert(s.notifications).values({ userId: signedInUser.id, type: "inventory_conflict", title: "A note on Fall gala",
      body: "Someone wrote a note.", link: `/events/${fallGala().id}?tab=event-notes`, sourceKey: "synthetic:event-note" }));
    await page.goto(event);
    await openCard(page, "kitchen-menu");
    await page.getByRole("button", { name: /^Notifications/ }).first().click();
    await page.getByRole("dialog", { name: "Notifications" }).getByText("A note on Fall gala").click();
    await expect(page).toHaveURL(/tab=event-notes$/);
    await cardAtRest(cardInCarousel(page, "event-notes"));
    await expect(block(page, "event-notes").getByRole("heading", { name: "Notes", exact: true })).toBeInViewport();
  });

  test("a ?tab= link and a # link each open the card they name and scroll to it", async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await seedInventory({ items: [chairs()] });
    for (const [address, id, heading] of [
      [`${event}?tab=pull-list`, "pull-list", "Pull List"],
      [`${event}#guest-restrictions`, "guest-restrictions", "Guest Restrictions"],
      [`${item}#stock`, "stock", "Stock By Location"],
    ]) {
      await page.goto(address);
      await cardAtRest(cardInCarousel(page, id));
      await expect(block(page, id).getByRole("heading", { name: heading, exact: true }), address).toBeInViewport();
    }
  });

  test("a refused save opens the card with the field that is missing and puts the cursor in it", async ({ page }) => {
    await seedInventory({ items: [chairs()] });
    await page.goto(item);
    await editRecord(page, "inventory.detail");
    const facts = block(page, "item-facts");
    const name = facts.getByRole("textbox", { name: "Item", exact: true });
    await facts.getByRole("textbox", { name: "Description", exact: true }).fill("Kept as typed");
    await name.fill("");
    await openCard(page, "stock");
    await recordHeader(page, "inventory.detail").getByRole("button", { name: "Save Changes", exact: true }).click();
    await cardAtRest(cardInCarousel(page, "item-facts"));
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport();
    await expect(facts.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Kept as typed");
  });

  test("Back, the page's own back link and a reload bring the event's third card back, at the same place", async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await page.goto(event);
    await openCard(page, "kitchen-menu");
    await pageLoaded(page);
    await page.evaluate(() => window.scrollTo(0, 160));
    const client = glanceTile(page, "client").getByRole("link", { name: juniper().name });
    await expect(client).toBeInViewport();
    const back = async () => {
      await cardAtRest(cardInCarousel(page, "kitchen-menu"));
      await expect.poll(async () => Math.abs((await scrollY(page)) - 160)).toBeLessThanOrEqual(2);
    };
    await back();
    const byLink = () => page.locator(".back-link").click();
    for (const goBack of [() => page.goBack(), byLink, byLink]) {
      await pageArrived(page);
      await client.click();
      await expect(page.getByRole("heading", { name: juniper().name, level: 1 })).toBeVisible();
      await goBack();
      await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
      await back();
    }
    await page.reload();
    await cardAtRest(cardInCarousel(page, "kitchen-menu"));
  });

  test("Back and a reload bring an inventory item's third card back", async ({ page }) => {
    await seedInventory({ items: [chairs()] });
    await page.goto(item);
    await openCard(page, "stock");
    await page.reload();
    await cardAtRest(cardInCarousel(page, "stock"));
    await page.locator(".back-link").click();
    await expect(cardInCarousel(page, "stock")).toHaveCount(0);
    await page.goBack();
    await cardAtRest(cardInCarousel(page, "stock"));
  });

  test("a card another person's change adds before the open one leaves the person where they are", async ({ page }) => {
    const live = await fakeRealtime(page);
    await seedRecords({ clients: [juniper()], events: [fallGala()] });
    await page.goto(event);
    await live.connected();
    await expect.poll(async () => (await cardsOnPhone(page)).at(-1)).toBe("financials");
    await pageLoaded(page);
    await block(page, "financials").scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 40);
    await browserDb((db) => db.insert(s.canvaDesigns).values({ title: "Synthetic invitation", url: "https://canva.link/synthetic-invitation", tab: "socials", eventId: fallGala().id }));
    live.ping(["marketing"]);
    await expect.poll(async () => (await cardsOnPhone(page)).at(-1), { timeout: 20_000 }).toEqual(["canva-designs", "financials"]);
    await cardAtRest(cardInCarousel(page, "financials"));
    await expect(block(page, "financials")).toBeInViewport();
  });

  for (const [name, path] of [["event", event], ["inventory item", item]])
    test(`printing the ${name} page prints every card, one under another, and no buttons or dots`, async ({ page }) => {
      await seedRecords({ clients: [juniper()], events: [fallGala()] });
      await seedInventory({ items: [chairs()] });
      await page.goto(path);
      await expect(page.locator("[data-card-carousel]").first()).toBeVisible();
      await pageLoaded(page);
      const ids = (await cardsOnPhone(page)).flat();
      await page.emulateMedia({ media: "print" });
      await expect(page.locator(".card-carousel__bar").first()).toBeHidden();
      const printed = await page.locator(".page-cards [data-block-id]").evaluateAll((cards, all) => cards.flatMap((card) => {
        const box = card.getBoundingClientRect();
        const id = (card as HTMLElement).dataset.blockId!;
        return all.includes(id) ? [{ id, top: box.top, bottom: box.bottom, shown: card.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && box.height > 20 }] : [];
      }), ids);
      expect(printed.map(({ id }) => id)).toEqual(ids);
      for (const [index, card] of printed.entries()) {
        expect(card.shown, card.id).toBe(true);
        expect(card.top, card.id).toBeGreaterThanOrEqual((printed[index - 1]?.bottom ?? card.top) - 1);
      }
    });
});
