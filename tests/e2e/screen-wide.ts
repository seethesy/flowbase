import { expect, type Page } from "@playwright/test";

// No sideways scroll: the page's scroll width is the window's width (less a
// scrollbar, where the browser draws one). A failure names the elements that
// stick out past the right edge (outside any scroll box).
export async function expectScreenWide(page: Page) {
  const { width, screen, wider } = await page.evaluate(() => {
    const screen = document.documentElement.clientWidth;
    const clipped = (element: Element) => {
      for (let parent = element.parentElement; parent; parent = parent.parentElement)
        if (getComputedStyle(parent).overflowX !== "visible") return true;
      return false;
    };
    const wider = [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > screen + 1 && !clipped(element))
      .slice(0, 8)
      .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")} (${Math.round(element.getBoundingClientRect().right)}px)`);
    return { width: document.documentElement.scrollWidth, screen, wider };
  });
  expect(width, `wider than the screen: ${wider.join(", ")}`).toBe(screen);
}
