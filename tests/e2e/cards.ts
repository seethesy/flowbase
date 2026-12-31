import { expect, type Locator, type Page } from "@playwright/test";
import { boxOf } from "./box";

// At phone width a page's cards are in carousels, one card at a time
// (src/app/live-edit/carousel/). A card out of view is not in the accessibility
// tree, so nothing in it is found by role: open it first.

// The cards of a page by their block ids, in order: a carousel is an array with
// its cards, a card that stays plainly on the page is its id alone.
export const cardsOnPhone = (page: Page, layout = page.locator(".page-cards").first()) =>
  layout.evaluate((cards) => [...cards.children].flatMap((part): (string | string[])[] => {
    if (part.matches("[data-block-id]")) return [(part as HTMLElement).dataset.blockId!];
    const ids = [...part.querySelectorAll<HTMLElement>("[data-carousel-card]")].map((card) => card.dataset.carouselCard!);
    return ids.length ? [ids.length > 1 ? ids : ids[0]] : [];
  }));

// A card in a carousel, by its block id, whether it is open or not.
export const cardInCarousel = (page: Page, id: string) => page.locator(`[data-carousel-card="${id}"]`);
// The carousel a card is in, with its dots and buttons.
export const carouselOf = (page: Page, id: string) => page.locator("section[data-card-carousel]", { has: cardInCarousel(page, id) });

// The open card of each of the page's carousels, from the top.
export const cardsOpen = (page: Page) => page.locator("section[data-card-carousel]").evaluateAll((carousels) =>
  carousels.map((carousel) => carousel.querySelector<HTMLElement>("[data-carousel-card][data-open]")?.dataset.carouselCard));

// The card has come to rest in the middle of its carousel.
export async function cardAtRest(card: Locator) {
  await expect(card).toHaveAttribute("data-open", "");
  const middle = async (part: Locator) => {
    const box = await boxOf(part);
    return box.x + box.width / 2;
  };
  await expect(async () => {
    expect(Math.abs((await middle(card)) - (await middle(card.locator("xpath=ancestor::*[contains(@class, 'card-track')]"))))).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5_000 });
}

// Opens a card with its dot and waits until it has come to rest. The dots change
// while cards are still loading, so a press that missed is made again.
export async function openCard(page: Page, id: string) {
  const card = cardInCarousel(page, id);
  await expect(async () => {
    const name = await card.getAttribute("aria-label", { timeout: 1_000 });
    await carouselOf(page, id).getByRole("button", { name: `Open ${name}`, exact: true }).click({ timeout: 1_000 });
    await expect(card).toHaveAttribute("data-open", "", { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  await cardAtRest(card);
  return card;
}

// A finger swipes over what is in view of `target`: `across` below 0 brings the
// next card, `down` below 0 what is further down the page. Touches go through
// Chromium's own protocol, to a page opened with `hasTouch`.
export async function swipe(page: Page, target: Locator, { across = 0, down = 0 }: { across?: number; down?: number }) {
  await target.scrollIntoViewIfNeeded();
  const box = await boxOf(target);
  const screen = page.viewportSize()!;
  // Clear of the top bar and of the action bar over the page's end.
  const middle = (start: number, end: number, from: number, to: number) => (Math.max(start, from) + Math.min(end, to)) / 2;
  const x = middle(box.x, box.x + box.width, 0, screen.width) - across / 2;
  const y = middle(box.y, box.y + box.height, 70, screen.height - 110) - down / 2;
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", part = 0) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: x + across * part, y: y + down * part }] });
  await touch("touchStart");
  for (let step = 1; step <= 8; step += 1) await touch("touchMove", step / 8);
  await touch("touchEnd");
  await session.detach();
}
